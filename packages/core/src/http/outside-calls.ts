import { lookup, type LookupAddress, type LookupOptions } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';

/** Why a call to an outside address did not get an answer. The message follows the name of what was called. */
export type OutsideCallProblem = 'address' | 'timeout' | 'size' | 'redirect' | 'network';

export class OutsideCallError extends Error {
  constructor(
    readonly problem: OutsideCallProblem,
    message: string,
  ) {
    super(message);
    this.name = 'OutsideCallError';
  }
}

/**
 * Addresses inside a network, on this machine, or reserved: never called, so nobody can reach our own servers. The IPv4
 * rules also catch the same address written inside IPv6 (::ffff:127.0.0.1).
 */
const inside = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  inside.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96],
  ['100::', 64],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  inside.addSubnet(network, prefix, 'ipv6');
}

/** True for an address anyone on the internet could reach. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  return family !== 0 && !inside.check(address, family === 4 ? 'ipv4' : 'ipv6');
}

export interface OutsideRequest {
  method: 'GET' | 'POST' | 'PUT';
  headers?: Record<string, string>;
  body?: string;
}

export interface OutsideAnswer {
  status: number;
  body: string;
}

/**
 * Calls addresses that stores and developers give: their services. Only https, only public addresses (checked again
 * when connecting, so a name that changes its address between the check and the call gets nowhere), at most 10
 * seconds, at most 1 MB back, and no redirects.
 */
export class OutsideCalls {
  private readonly allowLocal: boolean;
  private readonly timeoutMs: number;
  private readonly maxBytes: number;

  constructor(options: { allowLocal?: boolean; timeoutMs?: number; maxBytes?: number } = {}) {
    this.allowLocal = options.allowLocal ?? false;
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.maxBytes = options.maxBytes ?? 1_000_000;
  }

  /**
   * How a client that makes its own connections, such as a storage SDK, looks names up: refusing any that leads inside
   * a network. Undefined where local addresses are allowed.
   */
  get lookup(): typeof publicLookup | undefined {
    return this.allowLocal ? undefined : publicLookup;
  }

  /** How long a call may take. */
  get timeout(): number {
    return this.timeoutMs;
  }

  /** Whether an address may be called at all, before trying. Null when it may; otherwise what is wrong with it. */
  refuses(address: string): string | null {
    let url: URL;
    try {
      url = new URL(address);
    } catch {
      return 'Use a full address, starting with https://';
    }
    if (url.protocol !== 'https:' && !(this.allowLocal && url.protocol === 'http:')) {
      return 'Use an address starting with https://';
    }
    if (url.username || url.password) return 'Leave the name and password out of the address';
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (!this.allowLocal && (host === 'localhost' || host.endsWith('.localhost'))) return 'Use a public address';
    if (!this.allowLocal && isIP(host) !== 0 && !isPublicAddress(host)) return 'Use a public address';
    return null;
  }

  request(address: string, request: OutsideRequest): Promise<OutsideAnswer> {
    const refused = this.refuses(address);
    if (refused) return Promise.reject(new OutsideCallError('address', refused));
    const url = new URL(address);
    const body = request.body === undefined ? undefined : Buffer.from(request.body);
    const client = url.protocol === 'https:' ? https : http;

    return new Promise((resolve, reject) => {
      const fail = (error: unknown) =>
        reject(error instanceof OutsideCallError ? error : new OutsideCallError('network', 'could not be reached'));
      const call = client.request(
        url,
        {
          method: request.method,
          headers: {
            'user-agent': 'commerce-platform',
            accept: 'application/json',
            ...request.headers,
            ...(body ? { 'content-length': String(body.length) } : {}),
          },
          lookup: this.allowLocal ? undefined : publicLookup,
          agent: false,
        },
        (response) => {
          const status = response.statusCode ?? 0;
          if (status >= 300 && status < 400) {
            response.destroy();
            return fail(new OutsideCallError('redirect', 'sent us to another address'));
          }
          const chunks: Buffer[] = [];
          let size = 0;
          response.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > this.maxBytes) {
              response.destroy();
              fail(new OutsideCallError('size', 'sent an answer that is too large'));
            } else chunks.push(chunk);
          });
          response.on('end', () => resolve({ status, body: Buffer.concat(chunks).toString('utf8') }));
          response.on('error', fail);
        },
      );
      const timer = setTimeout(
        () => call.destroy(new OutsideCallError('timeout', `did not answer within ${this.timeoutMs / 1000} seconds`)),
        this.timeoutMs,
      );
      call.on('close', () => clearTimeout(timer));
      call.on('error', fail);
      call.end(body);
    });
  }
}

/** Looks a name up and refuses it when any of its addresses is inside a network. The connection uses what it found. */
export function publicLookup(
  hostname: string,
  options: LookupOptions,
  callback: (error: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void,
): void {
  lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, '');
    if (addresses.length === 0 || addresses.some((each) => !isPublicAddress(each.address))) {
      return callback(new OutsideCallError('address', 'is not on a public address'), '');
    }
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0]!.address, addresses[0]!.family);
  });
}
