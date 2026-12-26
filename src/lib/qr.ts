/** Draws a QR code for a short piece of text. Medium error correction, up to 287 bytes. */

/** For versions 1 to 12: how many correction bytes each block has, and how many blocks. */
const CHECK = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22];
const BLOCKS = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8];

function room(version: number) {
  let bits = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const n = Math.floor(version / 7) + 2;
    bits -= (25 * n - 10) * n - 55;
    if (version >= 7) bits -= 36;
  }
  return bits >> 3;
}

const times = (a: number, b: number) => {
  let z = 0;
  for (let i = 7; i >= 0; i--) z = (z << 1) ^ ((z >> 7) * 0x11d) ^ (((b >> i) & 1) * a);
  return z;
};

function correction(data: number[], length: number) {
  const by = Array<number>(length).fill(0);
  by[length - 1] = 1;
  for (let i = 0, root = 1; i < length; i++, root = times(root, 2))
    for (let j = 0; j < length; j++) by[j] = times(by[j], root) ^ (by[j + 1] ?? 0);
  const left = Array<number>(length).fill(0);
  for (const b of data) {
    const first = b ^ left.shift()!;
    left.push(0);
    by.forEach((c, i) => (left[i] ^= times(c, first)));
  }
  return left;
}

const MASKS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** Rows of dark squares. `mask` is picked to be easy to read unless it's given. */
export function qr(text: string, mask?: number): boolean[][] {
  const bytes = [...new TextEncoder().encode(text)];
  const version = CHECK.findIndex((c, i) => room(i + 1) - c * BLOCKS[i] >= bytes.length + (i + 1 < 10 ? 2 : 3)) + 1;
  if (!version) throw new Error("That's too long for a QR code.");
  const size = version * 4 + 17;
  const check = CHECK[version - 1];
  const count = BLOCKS[version - 1];
  const total = room(version);

  const bits: number[] = [];
  const put = (value: number, length: number) => { for (let i = length - 1; i >= 0; i--) bits.push((value >> i) & 1); };
  put(4, 4);
  put(bytes.length, version < 10 ? 8 : 16);
  bytes.forEach((b) => put(b, 8));
  const space = (total - check * count) * 8;
  put(0, Math.min(4, space - bits.length));
  put(0, -bits.length & 7);
  for (let pad = 0xec; bits.length < space; pad ^= 0xec ^ 0x11) put(pad, 8);
  const data = Array.from({ length: space / 8 }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8).join(""), 2));

  // Split into blocks, which are then taken from in turns. The first ones can be a byte shorter.
  const short = count - (total % count);
  const least = Math.floor(total / count) - check;
  let from = 0;
  const blocks = Array.from({ length: count }, (_, i) => {
    const part = data.slice(from, (from += least + (i < short ? 0 : 1)));
    return { part, check: correction(part, check) };
  });
  const all: number[] = [];
  for (let i = 0; i <= least; i++) for (const b of blocks) if (i < b.part.length) all.push(b.part[i]);
  for (let i = 0; i < check; i++) for (const b of blocks) all.push(b.check[i]);

  const dark = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const fixed = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const set = (x: number, y: number, on: boolean) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    dark[y][x] = on;
    fixed[y][x] = true;
  };
  for (let i = 0; i < size; i++) (set(6, i, i % 2 === 0), set(i, 6, i % 2 === 0));
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]])
    for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) {
      const d = Math.max(Math.abs(x), Math.abs(y));
      set(cx + x, cy + y, d !== 2 && d !== 4);
    }
  const n = version === 1 ? 0 : Math.floor(version / 7) + 2;
  const step = n > 1 ? Math.ceil((version * 4 + 4) / (n * 2 - 2)) * 2 : 0;
  const places = n ? [6, ...Array.from({ length: n - 1 }, (_, i) => size - 7 - (n - 2 - i) * step)] : [];
  places.forEach((cx, i) => places.forEach((cy, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === n - 1) || (i === n - 1 && j === 0)) return;
    for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) set(cx + x, cy + y, Math.max(Math.abs(x), Math.abs(y)) !== 1);
  }));
  const format = (m: number) => {
    // Medium correction is 0 here.
    let rest = m;
    for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >> 9) * 0x537);
    const f = ((m << 10) | rest) ^ 0x5412;
    const bit = (i: number) => ((f >> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    (set(8, 7, bit(6)), set(8, 8, bit(7)), set(7, 8, bit(8)));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
    set(8, size - 8, true);
  };
  format(0);
  if (version >= 7) {
    let rest = version;
    for (let i = 0; i < 12; i++) rest = (rest << 1) ^ ((rest >> 11) * 0x1f25);
    const v = (version << 12) | rest;
    for (let i = 0; i < 18; i++) {
      const on = ((v >> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      (set(a, b, on), set(b, a, on));
    }
  }

  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let up = 0; up < size; up++) for (let j = 0; j < 2; j++) {
      const x = right - j;
      const y = ((right + 1) & 2) === 0 ? size - 1 - up : up;
      if (!fixed[y][x] && i < all.length * 8) (dark[y][x] = ((all[i >> 3] >> (7 - (i & 7))) & 1) === 1), i++;
    }
  }
  const flip = (m: number) => { for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fixed[y][x] && MASKS[m](x, y)) dark[y][x] = !dark[y][x]; };
  const use = (m: number) => (flip(m), format(m));
  if (mask === undefined) {
    const scores = MASKS.map((_, m) => {
      use(m);
      const score = busy(dark);
      flip(m);
      return score;
    });
    mask = scores.indexOf(Math.min(...scores));
  }
  use(mask);
  return dark;
}

/** How hard a pattern is to read: long runs and solid patches, or too much of one colour. */
function busy(d: boolean[][]) {
  const size = d.length;
  let score = 0;
  for (const at of [(a: number, b: number) => d[a][b], (a: number, b: number) => d[b][a]])
    for (let a = 0; a < size; a++) for (let b = 0, run = 0; b < size; b++) {
      run = b && at(a, b) === at(a, b - 1) ? run + 1 : 1;
      if (run === 5) score += 3;
      else if (run > 5) score++;
    }
  for (let y = 1; y < size; y++) for (let x = 1; x < size; x++) if (d[y][x] === d[y - 1][x] && d[y][x] === d[y][x - 1] && d[y][x] === d[y - 1][x - 1]) score += 3;
  return score + Math.floor(Math.abs(d.flat().filter(Boolean).length / size ** 2 - 0.5) * 20) * 10;
}
