/** Hue from 0 to 360, then how strong and how bright from 0 to 100. */
export type Hsv = [number, number, number];

export function toHex([h, s, v]: Hsv) {
  const part = (n: number) => {
    const k = (n + h / 60) % 6;
    return Math.round(2.55 * v * (1 - (s / 100) * Math.max(0, Math.min(k, 4 - k, 1))));
  };
  return `#${[5, 3, 1].map((n) => part(n).toString(16).padStart(2, "0")).join("")}`;
}

const parts = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

export function toHsv(hex: string): Hsv {
  const [r, g, b] = parts(hex);
  const v = Math.max(r, g, b);
  const d = v - Math.min(r, g, b);
  const h = !d ? 0 : v === r ? ((g - b) / d + 6) % 6 : v === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, v ? (d / v) * 100 : 0, v * 100];
}

/** The colour someone typed, with or without the # and in the short form too. Null while it isn't one. */
export function readHex(text: string) {
  const hex = text.trim().replace(/^#/, "").toLowerCase();
  if (/^[0-9a-f]{3}$/.test(hex)) return `#${[...hex].map((c) => c + c).join("")}`;
  return /^[0-9a-f]{6}$/.test(hex) ? `#${hex}` : null;
}

/** How much two colours stand out from each other, from 1 to 21. */
export function contrast(a: string, b: string) {
  const [x, y] = [a, b]
    .map((hex) => parts(hex).reduce((sum, v, i) => sum + (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][i], 0))
    .sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

/** One colour with some of another in it. A share of 0 is all `a`, and 1 is all `b`. */
export function mix(a: string, b: string, share: number) {
  const [x, y] = [parts(a), parts(b)];
  return `#${x.map((v, i) => Math.round((v + (y[i] - v) * share) * 255).toString(16).padStart(2, "0")).join("")}`;
}

/** The colour itself if it stands out enough from everything in `from`, or the nearest one on the way to `end` that does. */
export function reach(color: string, from: string[], least: number, end: string) {
  for (let i = 0; i < 40; i++) {
    const near = mix(color, end, i / 40);
    if (from.every((f) => contrast(near, f) >= least)) return near;
  }
  return end;
}
