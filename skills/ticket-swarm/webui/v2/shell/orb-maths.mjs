export const TAU = Math.PI * 2;
export const GOLDEN = Math.PI * (3 - Math.sqrt(5));
export const clamp = (x, lo = 0, hi = 1) => (x < lo ? lo : x > hi ? hi : x);
export const lerp = (a, b, k) => a + (b - a) * k;
export const smooth = (k) => k * k * (3 - 2 * k);
export const frac = (x) => x - Math.floor(x);
export const hash = (i, s = 0) => frac(Math.sin(i * 12.9898 + s * 78.233) * 43758.5453);
export const bell = (d, w) => Math.exp(-(d * d) / (w * w));
export const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
