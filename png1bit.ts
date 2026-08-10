/**
 * Minimal 1-bit grayscale PNG encoder.
 *
 * Why not just use canvas.toBuffer('image/png'): that emits 8-bit RGBA (32 bits per
 * pixel plus a fully-opaque alpha channel we never use). A TSP100IV rejected those
 * with "511 Media Decoding Error" on larger slips while accepting smaller ones.
 *
 * Our ticket content is already hard-thresholded to pure black/white, so 1 bit per
 * pixel is lossless here — and it is the simplest thing an embedded decoder can be
 * asked to handle: no alpha, no palette, ~5-8x smaller on the wire.
 *
 * PNG colour type 0 (grayscale), bit depth 1: bit set = white, bit clear = black.
 */

import zlib from 'node:zlib';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndData), 0);
  return Buffer.concat([len, typeAndData, crc]);
}

/**
 * @param rgba  Raw RGBA pixel data, 4 bytes per pixel, length = width*height*4.
 * @param threshold Luma below this becomes black.
 */
export function encode1BitPng(
  rgba: Uint8ClampedArray | Buffer,
  width: number,
  height: number,
  threshold: number,
): Buffer {
  const rowBytes = Math.ceil(width / 8);
  // Each scanline is prefixed with a filter-type byte (0 = None).
  const raw = Buffer.alloc((rowBytes + 1) * height);

  let p = 0;
  for (let y = 0; y < height; y++) {
    const rowStart = y * (rowBytes + 1);
    raw[rowStart] = 0; // filter: None
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const luma = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
      if (luma >= threshold) {
        // white -> set the bit; black leaves it clear
        raw[rowStart + 1 + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
    p = rowStart;
  }
  void p;

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 1; // bit depth
  ihdr[9] = 0; // colour type: grayscale
  ihdr[10] = 0; // compression: deflate
  ihdr[11] = 0; // filter method: adaptive
  ihdr[12] = 0; // interlace: none

  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
