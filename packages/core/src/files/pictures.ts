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
import { MediaLibrary, pictureView } from './media-library.js';
import { PICTURE_WIDTHS, StoreStorage } from './store-storage.js';

export const MAX_PICTURE_BYTES = 20 * 1024 * 1024;
/** More than this is refused before it is decoded: a small file can claim a picture too large to hold in memory. */
export const MAX_PICTURE_PIXELS = 40_000_000;
const QUALITY = 82;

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
export async function readUpload(request: CommerceRequest, maxBytes: number, what = 'A picture'): Promise<Uint8Array> {
  const tooBig = () => new AppError(413, 'FILE_TOO_BIG', `${what} can be at most ${maxBytes / 1024 / 1024} MB.`);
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
    @Inject(StoreStorage) private readonly storage: StoreStorage,
    @Inject(Database) private readonly db: Database,
    @Inject(MediaLibrary) private readonly library: MediaLibrary,
  ) {}

  /** Keeps a picture in each width, where the store keeps its files now, and adds it to its media library. */
  async upload(by: Staff, input: Uint8Array, name?: string) {
    const sizes = await pictureSizes(input);
    const key = `stores/${by.storeId}/pictures/${randomUUID()}`;
    // If the store moves its files meanwhile, the record says where this one went, and the worker moves it after.
    const { storageId, storage } = await this.storage.forUpload(by.storeId);
    await Promise.all(
      sizes.map((size, i) =>
        storage.save(by.storeId, 'public', `${key}/${PICTURE_WIDTHS[i]}.webp`, {
          body: size.body,
          contentType: 'image/webp',
        }),
      ),
    );
    const largest = sizes[sizes.length - 1]!;
    const shown = name ?? `${largest.width} × ${largest.height}`;
    return this.db.inStore(by.storeId, async (tx) => {
      const row = await this.library.add(tx, by, {
        kind: 'picture',
        key,
        name: shown,
        contentType: 'image/webp',
        bytes: sizes.reduce((total, size) => total + size.body.byteLength, 0),
        width: largest.width,
        height: largest.height,
        storageId,
      });
      await audit(tx, by, { storeId: by.storeId, action: 'picture.uploaded', subject: shown, details: { key } });
      return this.library.picture(tx, row);
    });
  }
}

const uploadQuery = z.object({
  /** The file's name on the person's computer, to show in Activity. */
  name: z.string().trim().min(1).max(200).optional(),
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
