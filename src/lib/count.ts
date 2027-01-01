/** A lot of something, such as tokens, in a few letters: 840, 12k, 3.4M, 1.02B. */
export const count = (n: number) =>
  n < 1000 ? String(n)
  : n < 999_500 ? `${(n / 1e3).toFixed(n < 9950 ? 1 : 0)}k`
  : n < 999_950_000 ? `${(n / 1e6).toFixed(1)}M`
  : n < 999_995_000_000 ? `${(n / 1e9).toFixed(2)}B`
  : `${(n / 1e12).toFixed(2)}T`;
