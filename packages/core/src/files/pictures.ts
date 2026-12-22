import { randomUUID } from 'node:crypto';
import { Controller, Inject, Injectable, Post, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import sharp, { type Metadata } from 'sharp';
import { z } from 'zod';
import type { Staff } from '../access/callers.js';
import { audit } from '../audit/audit.js';
import { Database } from '../db/database.js';
import { AppError } from '../errors.js';
import { CurrentStaff, Endpoint, Input, type CommerceRequest } from '../http/endpoint.js';
import { Storage } from './storage.js';

/** The widths every picture is kept in: thumbnails, lists, and a product's own page. */
export const PICTURE_WIDTHS = [160, 480, 1200] as const;
export const MAX_PICTURE_BYTES = 20 * 1024 * 1024;
/** More than this is refused before it is decoded: a small file can claim a picture too large to hold in memory. */
export const MAX_PICTURE_PIXELS = 40_000_000;
const QUALITY = 82;

export interface Picture {
  /** What the database keeps: `stores/<store id>/pictures/<random id>`. Each size is `<key>/<width>.webp`. */
  key: string;
  /** Of the largest size. */
  width: number;
  height: number;
}

const notAPicture = () =>
  new AppError(415, 'NOT_A_PICTURE', 'Send a JPEG, PNG, WebP, AVIF or GIF picture. SVG and other files are not taken.');

/**
 * Turns an uploaded picture into WebP in each width, upright, with its location, camera and other hidden details
 * removed. What a file is comes from its content, never its name. A picture narrower than a width is not enlarged.
 */
export async function pictureSizes(input: Uint8Array): Promise<{ width: number; height: number; body: Buffer }[]> {
  let meta: Metadata;
  try {
    // Only the header is read here, so the size it claims is checked below, before any decoding.
    meta = await sharp(input, { limitInputPixels: false }).metadata();
  } catch {
    throw notAPicture();
  }
  const accepted =
    ['jpeg', 'png', 'webp', 'gif'].includes(meta.format) ||
    // AVIF is a kind of HEIF; HEIC, the other kind, cannot be read here.
    (meta.format === 'heif' && meta.compression === 'av1');
  if (!accepted) throw notAPicture();
  if (!meta.width || !meta.height || meta.width * meta.height > MAX_PICTURE_PIXELS) {
    throw new AppError(
      422,
      'PICTURE_TOO_LARGE',
      `A picture can have at most ${MAX_PICTURE_PIXELS / 1_000_000} million pixels.`,
    );
  }
  try {
    return await Promise.all(
      PICTURE_WIDTHS.map(async (width) => {
        const { data, info } = await sharp(input, { limitInputPixels: MAX_PICTURE_PIXELS, animated: false })
          // Turned the way the camera held it, before the details that say so are removed.
          .rotate()
          .resize({ width, withoutEnlargement: true })
          .webp({ quality: QUALITY })
          // Nothing is kept from the original's metadata: no location, camera, date or colour profile.
          .toBuffer({ resolveWithObject: true });
        return { width: info.width, height: info.height, body: data };
      }),
    );
  } catch {
    // The header was fine but the picture itself is broken.
    throw notAPicture();
  }
}

/** Reads a request's body as it arrives, refusing it as soon as it is larger than allowed. */
export async function readUpload(request: CommerceRequest, maxBytes: number): Promise<Uint8Array> {
  const tooBig = () => new AppError(413, 'FILE_TOO_BIG', `A picture can be at most ${maxBytes / 1024 / 1024} MB.`);
  if (Number(request.header('content-length') ?? 0) > maxBytes) throw tooBig();
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > maxBytes) {
      request.destroy();
      throw tooBig();
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** A store's pictures, kept in the public bucket in each width. */
@Injectable()
export class Pictures {
  constructor(
    @Inject(Storage) private readonly storage: Storage,
    @Inject(Database) private readonly db: Database,
  ) {}

  async upload(by: Staff, input: Uint8Array, name?: string) {
    const sizes = await pictureSizes(input);
    const key = `stores/${by.storeId}/pictures/${randomUUID()}`;
    await Promise.all(
      sizes.map((size, i) =>
        this.storage.save(by.storeId, 'public', `${key}/${PICTURE_WIDTHS[i]}.webp`, {
          body: size.body,
          contentType: 'image/webp',
        }),
      ),
    );
    const largest = sizes[sizes.length - 1]!;
    await this.db.inStore(by.storeId, (tx) =>
      audit(tx, by, {
        storeId: by.storeId,
        action: 'picture.uploaded',
        subject: name ?? `${largest.width} × ${largest.height}`,
        details: { key },
      }),
    );
    return this.view({ key, width: largest.width, height: largest.height });
  }

  /** A picture with the address of each width. */
  view(picture: Picture) {
    return {
      ...picture,
      sizes: PICTURE_WIDTHS.map((width) => ({
        width,
        url: this.storage.publicUrl(`${picture.key}/${width}.webp`),
      })),
    };
  }
}

const uploadQuery = z.object({
  /** The file's name on the person's computer, to show in Activity. */
  name: z.string().trim().min(1).max(200).optional(),
});
export const pictureView = z.object({
  key: z.string(),
  width: z.number(),
  height: z.number(),
  sizes: z.array(z.object({ width: z.number(), url: z.string() })),
});

@ApiTags('Pictures')
@Controller('stores/:storeId/pictures')
export class PicturesController {
  constructor(@Inject(Pictures) private readonly pictures: Pictures) {}

  @Post()
  @Endpoint({
    summary:
      'Upload a picture, sent as the file itself (Content-Type image/…). It is kept as WebP in each width, without its hidden details',
    access: { permission: 'media.edit' },
    risk: 'change',
    upload: { maxBytes: MAX_PICTURE_BYTES },
    query: uploadQuery,
    returns: pictureView,
    status: 201,
  })
  async upload(
    @CurrentStaff() staff: Staff,
    @Req() request: CommerceRequest,
    @Input('query') query: z.output<typeof uploadQuery>,
  ) {
    if (!/^image\//i.test(request.header('content-type') ?? '')) throw notAPicture();
    const body = await readUpload(request, MAX_PICTURE_BYTES);
    return this.pictures.upload(staff, body, query.name);
  }
}
