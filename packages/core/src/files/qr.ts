/**
 * A QR code (ISO/IEC 18004) of some text: byte mode, error correction level M, the smallest version (1 to 40) it fits
 * in, and the mask with the lowest penalty. Gives the modules, `true` for dark, row by row; draw them with a quiet zone
 * of four modules around. Written here so PDFs need no package for it.
 */
export function qrCode(text: string): boolean[][] {
  const data = new TextEncoder().encode(text);
  let version = 1;
  for (; version <= 40; version++) {
    const countBits = version <= 9 ? 8 : 16;
    if (4 + countBits + data.length * 8 <= dataCodewords(version) * 8) break;
  }
  if (version > 40) throw new RangeError('The text is too long for a QR code');

  // The bits: mode, count, the bytes, the terminator, then padding to fill the capacity.
  const bits: number[] = [];
  const put = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  put(0b0100, 4);
  put(data.length, version <= 9 ? 8 : 16);
  for (const byte of data) put(byte, 8);
  const capacity = dataCodewords(version) * 8;
  put(0, Math.min(4, capacity - bits.length));
  put(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) put(pad, 8);
  const codewords: number[] = [];
  for (let i = 0; i < bits.length; i += 8)
    codewords.push(bits.slice(i, i + 8).reduce((byte, bit) => (byte << 1) | bit, 0));

  const symbol = new QrSymbol(version);
  symbol.drawFunctionPatterns();
  symbol.drawCodewords(withErrorCorrection(version, codewords));
  let best = 0;
  let lowest = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    symbol.applyMask(mask);
    symbol.drawFormatBits(mask);
    const penalty = symbol.penalty();
    if (penalty < lowest) {
      lowest = penalty;
      best = mask;
    }
    symbol.applyMask(mask);
  }
  symbol.applyMask(best);
  symbol.drawFormatBits(best);
  return symbol.modules;
}

// Capacity, for level M ----------------------------------------------------------------------------------------------

/** Error correction codewords in each block, by version. */
const ECC_PER_BLOCK = [
  0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28,
  28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28,
];
/** Blocks, by version. */
const BLOCKS = [
  0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33,
  35, 37, 38, 40, 43, 45, 47, 49,
];

/** Modules left for data and error correction once the function patterns are drawn. */
function rawModules(version: number) {
  let result = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const aligns = Math.floor(version / 7) + 2;
    result -= (25 * aligns - 10) * aligns - 55;
    if (version >= 7) result -= 36;
  }
  return result;
}

const dataCodewords = (version: number) =>
  Math.floor(rawModules(version) / 8) - ECC_PER_BLOCK[version]! * BLOCKS[version]!;

/** The centres of the alignment patterns along each axis. */
function alignmentPositions(version: number): number[] {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const size = version * 4 + 17;
  const step = Math.floor((version * 8 + count * 3 + 5) / (count * 4 - 4)) * 2;
  const result = [6];
  for (let position = size - 7; result.length < count; position -= step) result.splice(1, 0, position);
  return result;
}

// Reed-Solomon over GF(256), polynomial x^8 + x^4 + x^3 + x^2 + 1 --------------------------------------------------

function multiply(x: number, y: number) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

function divisor(degree: number) {
  const result = new Array<number>(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = multiply(result[j]!, root);
      if (j + 1 < degree) result[j]! ^= result[j + 1]!;
    }
    root = multiply(root, 0x02);
  }
  return result;
}

function remainder(data: number[], by: number[]) {
  const result = new Array<number>(by.length).fill(0);
  for (const byte of data) {
    const factor = byte ^ result.shift()!;
    result.push(0);
    by.forEach((coefficient, i) => (result[i]! ^= multiply(coefficient, factor)));
  }
  return result;
}

/** The data split into blocks, each followed by its error correction, interleaved as the symbol takes them. */
function withErrorCorrection(version: number, data: number[]) {
  const blocks = BLOCKS[version]!;
  const ecc = ECC_PER_BLOCK[version]!;
  const raw = Math.floor(rawModules(version) / 8);
  const shortBlocks = blocks - (raw % blocks);
  const shortLength = Math.floor(raw / blocks);
  const by = divisor(ecc);
  const split: number[][] = [];
  for (let i = 0, at = 0; i < blocks; i++) {
    const part = data.slice(at, at + shortLength - ecc + (i < shortBlocks ? 0 : 1));
    at += part.length;
    const block = [...part, ...remainder(part, by)];
    // A short block gets a placeholder where the long ones have one more byte of data, skipped below.
    if (i < shortBlocks) block.splice(shortLength - ecc, 0, 0);
    split.push(block);
  }
  const result: number[] = [];
  for (let i = 0; i < split[0]!.length; i++) {
    split.forEach((block, j) => {
      if (i !== shortLength - ecc || j >= shortBlocks) result.push(block[i]!);
    });
  }
  return result;
}

// The symbol --------------------------------------------------------------------------------------------------------

class QrSymbol {
  readonly size: number;
  readonly modules: boolean[][];
  private readonly fixed: boolean[][];

  constructor(private readonly version: number) {
    this.size = version * 4 + 17;
    this.modules = Array.from({ length: this.size }, () => new Array<boolean>(this.size).fill(false));
    this.fixed = Array.from({ length: this.size }, () => new Array<boolean>(this.size).fill(false));
  }

  private set(x: number, y: number, dark: boolean) {
    this.modules[y]![x] = dark;
    this.fixed[y]![x] = true;
  }

  drawFunctionPatterns() {
    const size = this.size;
    for (let i = 0; i < size; i++) {
      this.set(6, i, i % 2 === 0);
      this.set(i, 6, i % 2 === 0);
    }
    for (const [x, y] of [
      [3, 3],
      [size - 4, 3],
      [3, size - 4],
    ] as const) {
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          const distance = Math.max(Math.abs(dx), Math.abs(dy));
          if (x + dx >= 0 && x + dx < size && y + dy >= 0 && y + dy < size) {
            this.set(x + dx, y + dy, distance !== 2 && distance !== 4);
          }
        }
      }
    }
    const positions = alignmentPositions(this.version);
    const last = positions.length - 1;
    positions.forEach((x, i) =>
      positions.forEach((y, j) => {
        if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) this.set(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }),
    );
    // Reserve the format areas now; their bits are drawn with the mask.
    this.drawFormatBits(0);
    if (this.version >= 7) {
      let rest = this.version;
      for (let i = 0; i < 12; i++) rest = (rest << 1) ^ ((rest >>> 11) * 0x1f25);
      const bits = (this.version << 12) | rest;
      for (let i = 0; i < 18; i++) {
        const dark = ((bits >>> i) & 1) === 1;
        const a = size - 11 + (i % 3);
        const b = Math.floor(i / 3);
        this.set(a, b, dark);
        this.set(b, a, dark);
      }
    }
  }

  /** Level M is 00 in the format bits. */
  drawFormatBits(mask: number) {
    const data = (0b00 << 3) | mask;
    let rest = data;
    for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >>> 9) * 0x537);
    const bits = ((data << 10) | rest) ^ 0x5412;
    const bit = (i: number) => ((bits >>> i) & 1) === 1;
    const size = this.size;
    for (let i = 0; i <= 5; i++) this.set(8, i, bit(i));
    this.set(8, 7, bit(6));
    this.set(8, 8, bit(7));
    this.set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) this.set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) this.set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) this.set(8, size - 15 + i, bit(i));
    this.set(8, size - 8, true);
  }

  /** The codewords in the zigzag of two-module columns, right to left, skipping the vertical timing pattern. */
  drawCodewords(codewords: number[]) {
    let i = 0;
    for (let right = this.size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let step = 0; step < this.size; step++) {
        for (let j = 0; j < 2; j++) {
          const x = right - j;
          const upward = ((right + 1) & 2) === 0;
          const y = upward ? this.size - 1 - step : step;
          if (!this.fixed[y]![x] && i < codewords.length * 8) {
            this.modules[y]![x] = ((codewords[i >>> 3]! >>> (7 - (i & 7))) & 1) === 1;
            i++;
          }
        }
      }
    }
  }

  /** Turns the data modules a mask covers over; applying it twice undoes it. */
  applyMask(mask: number) {
    const rules: ((x: number, y: number) => boolean)[] = [
      (x, y) => (x + y) % 2 === 0,
      (_x, y) => y % 2 === 0,
      (x) => x % 3 === 0,
      (x, y) => (x + y) % 3 === 0,
      (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
      (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
      (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
      (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
    ];
    const rule = rules[mask]!;
    for (let y = 0; y < this.size; y++) {
      for (let x = 0; x < this.size; x++) {
        if (!this.fixed[y]![x] && rule(x, y)) this.modules[y]![x] = !this.modules[y]![x];
      }
    }
  }

  /** The standard's four penalty rules: runs, blocks, finder-like patterns and the balance of dark and light. */
  penalty() {
    const size = this.size;
    const at = (x: number, y: number) => this.modules[y]![x]!;
    let result = 0;
    const finderLike = [true, false, true, true, true, false, true];
    for (let pass = 0; pass < 2; pass++) {
      for (let a = 0; a < size; a++) {
        const line = Array.from({ length: size }, (_, b) => (pass === 0 ? at(b, a) : at(a, b)));
        let run = 1;
        for (let b = 1; b <= size; b++) {
          if (b < size && line[b] === line[b - 1]) {
            run++;
          } else {
            if (run >= 5) result += 3 + (run - 5);
            run = 1;
          }
        }
        for (let b = 0; b + 7 <= size; b++) {
          if (!finderLike.every((dark, k) => line[b + k] === dark)) continue;
          const lightBefore = b >= 4 && line.slice(b - 4, b).every((dark) => !dark);
          const lightAfter = b + 11 <= size && line.slice(b + 7, b + 11).every((dark) => !dark);
          if (lightBefore) result += 40;
          if (lightAfter) result += 40;
        }
      }
    }
    let dark = 0;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (at(x, y)) dark++;
        if (x + 1 < size && y + 1 < size) {
          const colour = at(x, y);
          if (colour === at(x + 1, y) && colour === at(x, y + 1) && colour === at(x + 1, y + 1)) result += 3;
        }
      }
    }
    const total = size * size;
    result += (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
    return result;
  }
}

// ZATCA -------------------------------------------------------------------------------------------------------------

/**
 * The text of a Saudi simplified tax invoice's QR code (ZATCA, E-Invoicing Security Features Implementation Standards,
 * phase 1 fields): tags 1 to 5, each a one-byte tag, a one-byte length and the UTF-8 value, together in Base64.
 */
export function zatcaQrText(fields: {
  sellerName: string;
  vatNumber: string;
  /** When the invoice was issued. */
  at: Date;
  /** The invoice total with VAT, as a decimal, such as "115.00". */
  total: string;
  /** The VAT on it, as a decimal. */
  vat: string;
}): string {
  const values = [
    fields.sellerName,
    fields.vatNumber,
    fields.at.toISOString().replace(/\.\d{3}Z$/, 'Z'),
    fields.total,
    fields.vat,
  ];
  const parts: number[] = [];
  values.forEach((value, index) => {
    const bytes = clip(value, 255);
    parts.push(index + 1, bytes.length, ...bytes);
  });
  return Buffer.from(parts).toString('base64');
}

/** A text's UTF-8 bytes, cut at a whole character so there are at most `most`. */
function clip(value: string, most: number) {
  const encoder = new TextEncoder();
  let bytes = encoder.encode(value);
  let characters = [...value];
  while (bytes.length > most) {
    characters = characters.slice(0, -1);
    bytes = encoder.encode(characters.join(''));
  }
  return [...bytes];
}
