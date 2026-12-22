import { MAX_PICTURE_PIXELS, PICTURE_WIDTHS, pictureSizes, storeOfKey } from '@commerce/core';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { samples } from '../pictures.js';

const A = '01900000-0000-7000-8000-00000000000a';

describe('pictures', () => {
  it('become WebP in each width, keeping their shape', async () => {
    const sizes = await pictureSizes(await samples.photo());
    expect(sizes.map(({ width, height }) => [width, height])).toEqual([
      [160, 80],
      [480, 240],
      [1200, 600],
    ]);
    for (const size of sizes) expect((await sharp(size.body).metadata()).format).toBe('webp');
  });

  it('lose their location, camera and other hidden details', async () => {
    const original = await samples.photo();
    const before = await sharp(original).metadata();
    expect(before.exif?.toString('latin1')).toContain('TestCam');
    for (const size of await pictureSizes(original)) {
      const after = await sharp(size.body).metadata();
      expect(after.exif).toBeUndefined();
      expect(after.xmp).toBeUndefined();
      expect(after.icc).toBeUndefined();
      expect(size.body.toString('latin1')).not.toContain('TestCam');
      expect(size.body.toString('latin1')).not.toContain('Someone');
    }
  });

  it('are turned upright, and never enlarged', async () => {
    const upright = await pictureSizes(await samples.sideways());
    expect(upright.map(({ width, height }) => [width, height])).toEqual([
      [160, 240],
      [200, 300],
      [200, 300],
    ]);
    const tiny = await pictureSizes(await samples.tiny());
    expect(tiny.every(({ width, height }) => width === 100 && height === 50)).toBe(true);
    // An animated picture keeps its first frame.
    const [still] = await pictureSizes(await samples.animated());
    expect((await sharp(still!.body).metadata()).pages ?? 1).toBe(1);
  });

  it('are told apart from other files by what they are, not by their name', async () => {
    await expect(pictureSizes(await samples.svg())).rejects.toMatchObject({ status: 415, code: 'NOT_A_PICTURE' });
    await expect(pictureSizes(Buffer.from('not a picture at all'))).rejects.toMatchObject({ code: 'NOT_A_PICTURE' });
    const photo = await samples.photo();
    await expect(pictureSizes(photo.subarray(0, 200))).rejects.toMatchObject({ code: 'NOT_A_PICTURE' });
  });

  it('are refused before they are opened when they claim too many pixels', async () => {
    const bomb = await samples.bomb();
    expect(bomb.length).toBeLessThan(200);
    expect(20000 * 20000).toBeGreaterThan(MAX_PICTURE_PIXELS);
    await expect(pictureSizes(bomb)).rejects.toMatchObject({ status: 422, code: 'PICTURE_TOO_LARGE' });
  });

  it('keep each width under the picture’s own key', () => {
    for (const width of PICTURE_WIDTHS) {
      expect(storeOfKey(`stores/${A}/pictures/01900000-0000-7000-8000-000000000123/${width}.webp`)).toBe(A);
    }
    expect(storeOfKey(`stores/${A}/pictures/01900000-0000-7000-8000-000000000123/../x.webp`)).toBeUndefined();
  });
});
