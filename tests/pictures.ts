import { crc32 } from 'node:zlib';
import sharp from 'sharp';

/** Sample pictures for the tests, made here rather than kept as files. */
export const samples = {
  /** 2000 × 1000, with a camera, its owner and a place in its hidden details. */
  photo: () =>
    sharp({ create: { width: 2000, height: 1000, channels: 3, background: '#3a7' } })
      .jpeg()
      .withExif({
        IFD0: { Make: 'TestCam', Model: 'X1', Artist: 'Someone' },
        IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '25/1 12/1 0/1' },
      })
      .toBuffer(),
  /** Stored 300 × 200, taken with the camera on its side: upright it is 200 × 300. */
  sideways: () =>
    sharp({ create: { width: 300, height: 200, channels: 3, background: '#a37' } })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer(),
  tiny: () =>
    sharp({ create: { width: 100, height: 50, channels: 4, background: '#00000000' } })
      .png()
      .toBuffer(),
  /** Two frames. */
  animated: () =>
    sharp({ create: { width: 40, height: 40, channels: 3, background: '#f00' } })
      .gif()
      .toBuffer()
      .then((frame) =>
        sharp([frame, frame], { join: { animated: true } })
          .gif()
          .toBuffer(),
      ),
  svg: () =>
    Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>'),
  /** A real PNG that says it is 20000 × 20000: tiny as a file, 400 million pixels once opened. */
  bomb: async () => {
    const png = await sharp({ create: { width: 1, height: 1, channels: 3, background: '#000' } })
      .png()
      .toBuffer();
    png.writeUInt32BE(20000, 16);
    png.writeUInt32BE(20000, 20);
    png.writeUInt32BE(crc32(png.subarray(12, 29)), 29);
    return png;
  },
};
