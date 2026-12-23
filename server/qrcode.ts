/**
 * Self-contained offline QR Code generator (ISO/IEC 18004, Byte mode, ECC Level L,
 * Versions 1..4 supporting URLs up to 78 ASCII bytes).
 * Zero external dependencies and zero network calls.
 */

const VERSION_SPECS = [
  { version: 1, size: 21, totalCodewords: 26, dataCodewords: 19, ecCodewords: 7, align: [] as number[] },
  { version: 2, size: 25, totalCodewords: 44, dataCodewords: 34, ecCodewords: 10, align: [6, 18] },
  { version: 3, size: 29, totalCodewords: 70, dataCodewords: 55, ecCodewords: 15, align: [6, 22] },
  { version: 4, size: 33, totalCodewords: 100, dataCodewords: 80, ecCodewords: 20, align: [6, 26] },
];

// GF(256) with primitive polynomial 0x11D
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
}

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly: Uint8Array = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount);
  const rem = new Uint8Array(ecCount);
  for (const byte of data) {
    const factor = byte ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecCount - 1] = 0;
    for (let j = 0; j < ecCount; j++) {
      rem[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return rem;
}

function pushBits(buf: number[], val: number, bitLen: number): void {
  for (let i = bitLen - 1; i >= 0; i--) {
    buf.push((val >>> i) & 1);
  }
}

function computeFormatBits(mask: number): number {
  // ECC Level L = 01
  const data = (0b01 << 3) | (mask & 0b111);
  let rem = data << 10;
  const poly = 0b10100110111;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= poly << (i - 10);
  }
  return ((data << 10) | rem) ^ 0b101010000010010;
}

export function generateQrMatrix(text: string): boolean[][] {
  const bytes = Array.from(new TextEncoder().encode(text));
  const spec = VERSION_SPECS.find((v) => bytes.length + 2 <= v.dataCodewords);
  if (!spec) {
    throw new Error(`QR payload too long (${bytes.length} bytes, max 78)`);
  }

  // Build data bitstream (Byte mode 0100)
  const bits: number[] = [];
  pushBits(bits, 0b0100, 4);
  pushBits(bits, bytes.length, 8);
  for (const b of bytes) pushBits(bits, b, 8);

  const maxDataBits = spec.dataCodewords * 8;
  pushBits(bits, 0, Math.min(4, maxDataBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const dataBytes = new Uint8Array(spec.dataCodewords);
  let idx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0;
    for (let b = 0; b < 8; b++) val = (val << 1) | bits[i + b];
    dataBytes[idx++] = val;
  }
  let padToggle = true;
  while (idx < spec.dataCodewords) {
    dataBytes[idx++] = padToggle ? 0xec : 0x11;
    padToggle = !padToggle;
  }

  const ecBytes = rsRemainder(dataBytes, spec.ecCodewords);
  const codewords = new Uint8Array(spec.totalCodewords);
  codewords.set(dataBytes, 0);
  codewords.set(ecBytes, dataBytes.length);

  const size = spec.size;
  const grid: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));
  const reserved: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));

  const setModule = (r: number, c: number, dark: boolean) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      grid[r][c] = dark;
      reserved[r][c] = true;
    }
  };

  // Finder patterns + separators
  const drawFinder = (tr: number, tc: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = tr + dr;
        const c = tc + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setModule(r, c, inOuter && (onBorder || inCenter));
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setModule(6, i, i % 2 === 0);
    setModule(i, 6, i % 2 === 0);
  }

  // Alignment pattern for versions 2..4
  if (spec.align.length >= 2) {
    const ar = spec.align[spec.align.length - 1];
    const ac = spec.align[spec.align.length - 1];
    for (let dr = -2; dr <= 2; dr++) {
      for (let dc = -2; dc <= 2; dc++) {
        const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
        setModule(ar + dr, ac + dc, dark);
      }
    }
  }

  // Dark module + reserve format info strips
  setModule(size - 8, 8, true);
  for (let i = 0; i < 9; i++) {
    if (!reserved[8][i]) reserved[8][i] = true;
    if (!reserved[i][8]) reserved[i][8] = true;
  }
  for (let i = size - 8; i < size; i++) {
    reserved[8][i] = true;
    reserved[i][8] = true;
  }

  // Place data bits in upward/downward 2-col zigzag with Mask 0: (r + c) % 2 === 0
  const maskId = 0;
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (const c of [col, col - 1]) {
        if (reserved[r][c]) continue;
        let dark = false;
        if (bitIdx < totalBits) {
          const byte = codewords[bitIdx >>> 3];
          dark = ((byte >>> (7 - (bitIdx & 7))) & 1) === 1;
          bitIdx++;
        }
        if ((r + c) % 2 === 0) dark = !dark;
        grid[r][c] = dark;
      }
    }
    upward = !upward;
  }

  // Write format info
  const fmt = computeFormatBits(maskId);
  for (let i = 0; i <= 5; i++) setModule(8, i, ((fmt >>> (14 - i)) & 1) === 1);
  setModule(8, 7, ((fmt >>> 8) & 1) === 1);
  setModule(8, 8, ((fmt >>> 7) & 1) === 1);
  setModule(7, 8, ((fmt >>> 6) & 1) === 1);
  for (let i = 9; i <= 14; i++) setModule(14 - i, 8, ((fmt >>> (14 - i)) & 1) === 1);

  for (let i = 0; i <= 7; i++) setModule(8, size - 1 - i, ((fmt >>> i) & 1) === 1);
  for (let i = 0; i <= 6; i++) setModule(size - 1 - i, 8, ((fmt >>> (14 - i)) & 1) === 1);

  return grid;
}

export function renderQrSvg(text: string, cellSize = 6): string {
  const m = generateQrMatrix(text);
  const quiet = 2;
  const dim = (m.length + quiet * 2) * cellSize;
  const rects: string[] = [];
  for (let r = 0; r < m.length; r++) {
    for (let c = 0; c < m.length; c++) {
      if (m[r][c]) {
        rects.push(`<rect x="${(c + quiet) * cellSize}" y="${(r + quiet) * cellSize}" width="${cellSize}" height="${cellSize}"/>`);
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" width="${dim}" height="${dim}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#ffffff"/><g fill="#090d1b">${rects.join('')}</g></svg>`;
}

export function renderQrTerminal(text: string): string {
  const m = generateQrMatrix(text);
  const quiet = 1;
  const size = m.length + quiet * 2;
  const at = (r: number, c: number) => {
    const rr = r - quiet;
    const cc = c - quiet;
    if (rr < 0 || rr >= m.length || cc < 0 || cc >= m.length) return false;
    return m[rr][cc];
  };
  const lines: string[] = [];
  // Inverted white-on-black contrast using Unicode half-blocks (compact height!)
  for (let r = 0; r < size; r += 2) {
    let line = '  ';
    for (let c = 0; c < size; c++) {
      const top = at(r, c);
      const bot = r + 1 < size ? at(r + 1, c) : false;
      // Bright block for light module so phones scan cleanly on dark terminals
      if (!top && !bot) line += '█';
      else if (!top && bot) line += '▀';
      else if (top && !bot) line += '▄';
      else line += ' ';
    }
    lines.push(line);
  }
  return lines.join('\n');
}
