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
