import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import { z } from 'zod';
import { can } from '../access/permissions.js';
import { ENDPOINT, jsonSchema, RISKS, type EndpointOptions, type Risk } from '../http/endpoint.js';
import type { ModuleCatalog } from '../modules/catalog.js';

/** One thing staff can do in a store, which an agent can be given too: a staff endpoint, seen as a tool. */
export interface Action {
  /** Stable and unique, such as `get_products_by_id`: the tool's name for agents. */
  name: string;
  summary: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Without the version, such as `stores/:storeId/products/:id`. */
  path: string;
  /** The path's blanks other than the store, such as `id`. */
  params: string[];
  /** Null when anyone who works in the store may call it (`store-member`). */
  permission: string | null;
  risk: Risk;
  peopleOnly: boolean;
  /** Takes a file as its body, which an agent's JSON cannot carry. */
  upload: boolean;
  /** The app it belongs to, or null for the platform's own. */
  module: string | null;
  body: z.ZodType | undefined;
  query: z.ZodObject | undefined;
}

const METHODS: Partial<Record<RequestMethod, Action['method']>> = {
  [RequestMethod.GET]: 'GET',
  [RequestMethod.POST]: 'POST',
  [RequestMethod.PUT]: 'PUT',
  [RequestMethod.PATCH]: 'PATCH',
  [RequestMethod.DELETE]: 'DELETE',
};

/**
 * What an agent may be given: what its role allows, in the apps switched on, and nothing for people only. Actions
 * that move money or cannot be undone are given too, but wait for a person's approval (`needsApproval`).
 */
export const allowedToAgents = (action: Action, permissions: readonly string[], appsOn: ReadonlySet<string>) =>
  !action.peopleOnly &&
  !action.upload &&
  (action.permission === null || can(permissions, action.permission)) &&
  (action.module === null || appsOn.has(action.module));

/** Reading and changing are the role's to allow. Money and what cannot be undone wait, unless the key may skip that. */
export const needsApproval = (risk: Risk | undefined, withoutApproval: readonly string[] = []) =>
  risk !== 'read' && risk !== 'change' && !(risk !== undefined && withoutApproval.includes(risk));

/**
 * A path blank an agent fills in: an id or a name (a report's is `sales.sales`), never anything that could reach
 * another address: no slash, and never `.` or `..` alone.
 */
const BLANK = /^(?!\.{1,2}$)[\w.-]{1,200}$/;

/** The action's address in a store with the agent's blanks filled in, or the name of the blank that is not an id. */
export function fillPath(action: Action, storeId: string, input: Record<string, unknown>) {
  let path = action.path.replace(':storeId', storeId);
  const params: Record<string, string> = {};
  for (const param of action.params) {
    const value = input[param];
    if (typeof value !== 'string' || !BLANK.test(value)) return { bad: param };
    params[param] = value;
    path = path.replace(`:${param}`, value);
  }
  return { path, params };
}

/** The API's own address for an action, on the same server, with its query. */
export function ownUrl(port: number | undefined, path: string, query: unknown): URL {
  const url = new URL(`http://127.0.0.1:${port}/v1/${path}`);
  if (query && typeof query === 'object') {
    for (const [name, value] of Object.entries(query)) {
      for (const each of Array.isArray(value) ? value : [value]) {
        if (each === undefined || each === null) continue;
        url.searchParams.append(name, typeof each === 'object' ? JSON.stringify(each) : String(each));
      }
    }
  }
  return url;
}

/** What came back from an action taken through the API: its status and its answer as text. */
export type Taken = { status: number; text: string } | { bad: string } | { late: true };

/**
 * Takes an action through the API itself, on the same server, with the caller's own sign-in or key: it passes exactly
 * the checks a direct call does (the caller, the role, the app being on, the input and the store). `bad` names a path
 * blank that is not an id; `late` means it did not answer in time.
 */
export async function takeAction(
  action: Action,
  storeId: string,
  input: Record<string, unknown>,
  from: { port: number | undefined; authorization: string; timeoutMs: number; signal?: AbortSignal },
): Promise<Taken> {
  const filled = fillPath(action, storeId, input);
  if ('bad' in filled) return { bad: String(filled.bad) };
  const url = ownUrl(from.port, filled.path, action.query ? input['query'] : undefined);
  const body = action.body ? JSON.stringify(input['body'] ?? {}) : undefined;
  const timeout = AbortSignal.timeout(from.timeoutMs);
  try {
    const answer = await fetch(url, {
      method: action.method,
      headers: {
        authorization: from.authorization,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body }),
      redirect: 'manual',
      signal: from.signal ? AbortSignal.any([timeout, from.signal]) : timeout,
    });
    return { status: answer.status, text: await answer.text() };
  } catch {
    return { late: true };
  }
}

/**
 * Every staff endpoint of the running platform, read once at start. A staff endpoint without a risk mark stops the
 * start, so a new endpoint can never reach agents without someone deciding how careful to be with it.
 */
export class ActionCatalog {
  readonly all: readonly Action[];
  private readonly byHandler = new Map<unknown, Action>();

  constructor(controllers: readonly (abstract new (...args: never[]) => unknown)[], modules: ModuleCatalog) {
    const all: Action[] = [];
    for (const controller of controllers) {
      const base = (Reflect.getMetadata(PATH_METADATA, controller) as string | undefined) ?? '';
      const prototype = controller.prototype as Record<string, unknown>;
      for (const key of Object.getOwnPropertyNames(prototype)) {
        const handler = prototype[key];
        if (key === 'constructor' || typeof handler !== 'function') continue;
        const endpoint = Reflect.getMetadata(ENDPOINT, handler) as EndpointOptions | undefined;
        if (!endpoint || !isStaff(endpoint)) continue;
        const where = `${controller.name}.${key}`;
        if (!endpoint.risk || !RISKS.includes(endpoint.risk)) {
          throw new Error(
            `${where} is a staff endpoint with no risk mark: add risk: 'read' | 'change' | 'money' | 'final'`,
          );
        }
        const method = METHODS[Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod];
        if (!method) throw new Error(`${where} uses a method agents cannot be given`);
        const path = join(base, (Reflect.getMetadata(PATH_METADATA, handler) as string | undefined) ?? '');
        if (!path.startsWith('stores/:storeId'))
          throw new Error(`${where} is a staff endpoint outside stores/:storeId`);
        const action: Action = {
          name: actionName(method, path),
          summary: endpoint.summary,
          method,
          path,
          params: [...path.matchAll(/:(\w+)/g)].map((match) => match[1]!).filter((name) => name !== 'storeId'),
          permission: typeof endpoint.access === 'object' ? endpoint.access.permission : null,
          risk: endpoint.risk,
          peopleOnly: endpoint.peopleOnly ?? false,
          upload: !!endpoint.upload,
          module: modules.owning(controller)?.id ?? null,
          body: endpoint.body,
          query: endpoint.query,
        };
        all.push(action);
        this.byHandler.set(handler, action);
      }
    }
    const names = all.map((action) => action.name);
    const repeated = names.find((name, i) => names.indexOf(name) !== i);
    if (repeated) throw new Error(`Two endpoints make the action "${repeated}"`);
    this.all = all.sort((a, b) => a.name.localeCompare(b.name));
  }

  named(name: string): Action | undefined {
    return this.all.find((action) => action.name === name);
  }

  /** The action an endpoint's method is. */
  of(handler: unknown): Action | undefined {
    return this.byHandler.get(handler);
  }
}

const isStaff = (endpoint: EndpointOptions) =>
  endpoint.access === 'store-member' || typeof endpoint.access === 'object';

const join = (...parts: string[]) =>
  parts
    .flatMap((part) => part.split('/'))
    .filter(Boolean)
    .join('/');

/** `PATCH stores/:storeId/products/:id` → `patch_products_by_id`; the store itself → `get_store`. */
export function actionName(method: string, path: string): string {
  const words = path
    .split('/')
    .slice(2)
    .map((part) => (part.startsWith(':') ? `by_${part.slice(1)}` : part))
    .map((part) =>
      part
        .replace(/[^a-zA-Z0-9]+/g, '_')
        .replace(/([a-z])([A-Z])/g, '$1_$2')
        .toLowerCase(),
    );
  return [method.toLowerCase(), ...(words.length > 0 ? words : ['store'])].join('_');
}

/** What an agent sends to take the action: the path's blanks, then `query` and `body` as the endpoint takes them. */
export function actionInput(action: Action): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const required: string[] = [...action.params];
  for (const param of action.params) properties[param] = { type: 'string' };
  if (action.query) properties['query'] = jsonSchema(action.query, 'input', 'draft-2020-12');
  if (action.body) {
    properties['body'] = jsonSchema(action.body, 'input', 'draft-2020-12');
    if (!action.body.safeParse({}).success) required.push('body');
  }
  return { type: 'object', properties, required, additionalProperties: false };
}
