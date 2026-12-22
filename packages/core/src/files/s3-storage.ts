import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  NoSuchKey,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import type { LookupFunction } from 'node:net';
import { z } from 'zod';
import { Storage, type Bucket, type StoredFile } from './storage.js';

export interface S3Options {
  /** Where this server reaches the storage. Left out for AWS S3 itself. */
  endpoint?: string;
  /** Where people reach it, for private files' links. The same as `endpoint` unless they differ. */
  linkEndpoint?: string;
  region: string;
  accessKey: string;
  secret: string;
  buckets: Record<Bucket, string>;
  /** The public bucket's address as people see it, such as a CDN: a file is at `<publicUrl>/<key>`. */
  publicUrl: string;
  /** Addresses as `<endpoint>/<bucket>/<key>`, which local storage and most providers other than AWS need. */
  pathStyle: boolean;
  /**
   * For a store's own storage, at an address the store gave: how names are looked up (refusing addresses inside a
   * network, `OutsideCalls.lookup`) and how long a call may take.
   */
  guard?: { lookup: LookupFunction | undefined; timeoutMs: number };
}

/** Why trying a storage failed: the setting that is wrong, and what happened. */
export class StorageTrialError extends Error {
  constructor(
    readonly setting: 'endpoint' | 'keys' | Bucket,
    message: string,
  ) {
    super(message);
    this.name = 'StorageTrialError';
  }
}

/** Any S3-compatible storage: Cloudflare R2, AWS S3, Backblaze B2, or SeaweedFS on this machine. */
export class S3Storage extends Storage {
  private readonly client: S3Client;
  private readonly signer: S3Client;

  constructor(private readonly options: S3Options) {
    super();
    const client = (endpoint: string | undefined) =>
      new S3Client({
        region: options.region,
        credentials: { accessKeyId: options.accessKey, secretAccessKey: options.secret },
        forcePathStyle: options.pathStyle,
        ...(endpoint ? { endpoint } : {}),
        ...(options.guard
          ? {
              maxAttempts: 2,
              requestHandler: {
                connectionTimeout: options.guard.timeoutMs,
                requestTimeout: options.guard.timeoutMs,
                httpAgent: new http.Agent({ keepAlive: true, lookup: options.guard.lookup }),
                httpsAgent: new https.Agent({ keepAlive: true, lookup: options.guard.lookup }),
              },
            }
          : {}),
      });
    this.client = client(options.endpoint);
    // A link is signed for the address people use: the signature covers the host.
    this.signer = client(options.linkEndpoint ?? options.endpoint);
  }

  protected async write(bucket: Bucket, key: string, file: StoredFile): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.options.buckets[bucket],
        Key: key,
        Body: file.body,
        ContentType: file.contentType,
        // A key is never reused, so a public file can be kept by browsers and CDNs for good.
        ...(bucket === 'public' ? { CacheControl: 'public, max-age=31536000, immutable' } : {}),
      }),
    );
  }

  protected async fetch(bucket: Bucket, key: string): Promise<StoredFile | undefined> {
    try {
      const answer = await this.client.send(new GetObjectCommand({ Bucket: this.options.buckets[bucket], Key: key }));
      return {
        body: await answer.Body!.transformToByteArray(),
        contentType: answer.ContentType ?? 'application/octet-stream',
      };
    } catch (error) {
      if (error instanceof NoSuchKey) return undefined;
      throw error;
    }
  }

  protected async erase(bucket: Bucket, key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.options.buckets[bucket], Key: key }));
  }

  protected sign(key: string, seconds: number): Promise<string> {
    return getSignedUrl(this.signer, new GetObjectCommand({ Bucket: this.options.buckets.private, Key: key }), {
      expiresIn: seconds,
    });
  }

  protected addressOf(key: string): string {
    return `${this.options.publicUrl.replace(/\/+$/, '')}/${key}`;
  }

  placeOf(bucket: Bucket): string {
    const where = this.options.endpoint ? new URL(this.options.endpoint).origin : `aws:${this.options.region}`;
    return `${where}/${this.options.buckets[bucket]}`;
  }

  async check(): Promise<void> {
    for (const bucket of Object.values(this.options.buckets)) {
      try {
        await this.client.send(new HeadBucketCommand({ Bucket: bucket }));
      } catch (error) {
        const why = error instanceof S3ServiceException ? `answered ${error.$metadata.httpStatusCode}` : String(error);
        throw new Error(
          `File storage: the bucket "${bucket}" cannot be reached (${why}). Check the STORAGE_ settings.`,
        );
      }
    }
  }

  /**
   * Writes a small file in each bucket and reads it back. The public one stays until `done`, so the caller can check
   * it is shown at the public address. Throws a `StorageTrialError` naming what is wrong.
   */
  async trial(): Promise<{ url: string; body: string; done: () => Promise<void> }> {
    const key = `platform-check/${randomUUID()}.txt`;
    const body = `commerce-platform check ${randomUUID()}`;
    const written: Bucket[] = [];
    const done = async () => {
      await Promise.allSettled(written.map((bucket) => this.erase(bucket, key)));
    };
    try {
      for (const bucket of ['public', 'private'] as const) {
        try {
          await this.write(bucket, key, { body: new TextEncoder().encode(body), contentType: 'text/plain' });
          written.push(bucket);
          const read = await this.fetch(bucket, key);
          if (!read || new TextDecoder().decode(read.body) !== body) {
            throw new StorageTrialError(bucket, 'gave back something else than was written');
          }
        } catch (error) {
          throw trialError(bucket, error);
        }
      }
    } catch (error) {
      await done();
      throw error;
    }
    return { url: this.addressOf(key), body, done };
  }

  /** Makes the buckets that are missing. Only for storage on this machine: on a server they are made by hand. */
  async makeBuckets(): Promise<void> {
    for (const bucket of Object.values(this.options.buckets)) {
      try {
        await this.client.send(new HeadBucketCommand({ Bucket: bucket }));
      } catch {
        await this.client.send(new CreateBucketCommand({ Bucket: bucket }));
      }
    }
  }
}

function trialError(bucket: Bucket, error: unknown): StorageTrialError {
  if (error instanceof StorageTrialError) return error;
  if (error instanceof S3ServiceException) {
    const status = error.$metadata.httpStatusCode;
    if (error.name === 'NoSuchBucket' || status === 404)
      return new StorageTrialError(bucket, 'There is no such bucket');
    if (['InvalidAccessKeyId', 'SignatureDoesNotMatch'].includes(error.name)) {
      return new StorageTrialError('keys', 'The storage refused these keys');
    }
    if (status === 401 || status === 403) {
      return new StorageTrialError(bucket, 'These keys may not write and read in this bucket');
    }
    return new StorageTrialError(bucket, `The storage answered ${status ?? error.name}`);
  }
  return new StorageTrialError('endpoint', 'The storage could not be reached at this address');
}

/** The platform's own storage, from its settings: both the API and the worker read them. */
export const storageConfig = z.object({
  /** Files: any S3-compatible storage. Where this server reaches it; left out for AWS S3 itself. */
  STORAGE_ENDPOINT: z.url().optional(),
  /** Where people reach it, for private files' links, when that differs from the endpoint. */
  STORAGE_URL: z.url().optional(),
  /** The public bucket's address as people see it: a file is at `<STORAGE_PUBLIC_URL>/<key>`. */
  STORAGE_PUBLIC_URL: z.url(),
  STORAGE_REGION: z.string().default('us-east-1'),
  STORAGE_ACCESS_KEY: z.string().min(1),
  STORAGE_SECRET: z.string().min(1),
  STORAGE_PUBLIC_BUCKET: z.string().min(3).default('commerce-public'),
  STORAGE_PRIVATE_BUCKET: z.string().min(3).default('commerce-private'),
  STORAGE_PATH_STYLE: z.stringbool().default(true),
});

export function storageFrom(config: z.output<typeof storageConfig>): S3Storage {
  return new S3Storage({
    ...(config.STORAGE_ENDPOINT ? { endpoint: config.STORAGE_ENDPOINT } : {}),
    ...(config.STORAGE_URL ? { linkEndpoint: config.STORAGE_URL } : {}),
    region: config.STORAGE_REGION,
    accessKey: config.STORAGE_ACCESS_KEY,
    secret: config.STORAGE_SECRET,
    buckets: { public: config.STORAGE_PUBLIC_BUCKET, private: config.STORAGE_PRIVATE_BUCKET },
    publicUrl: config.STORAGE_PUBLIC_URL,
    pathStyle: config.STORAGE_PATH_STYLE,
  });
}
