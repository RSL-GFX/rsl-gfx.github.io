// Small bright things that were somewhere else a moment before and are somewhere else a moment later, once the camera movement is taken out.
// A ball that is hit hard is a blur the ball finder misses, but it always shows up here, also in front of the boards, the net and the crowd.
// core.js (flights) picks out the ones that fly like a ball.
import { SW as W, SH as H } from './spots.js?v=1798038016';
const STEP = 12, inv = m => { const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = f * g - d * i, C = d * h - e * g; return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d]; };
// One picture, ready to be compared: its brightness, and the brightest neighbour of every point (forgives an error of a pixel in the camera movement)
export function plate(d) { // d = RGBA, W x H
  const L = new Uint8Array(W * H), R = new Uint8Array(W * H), M = new Uint8Array(W * H);
  for (let i = 0, j = 0; j < L.length; i += 4, j++) L[j] = (d[i] * 3 + d[i + 1] * 2 + d[i + 2] * 3) >> 3;
  for (let p = 1; p < L.length - 1; p++) { const a = L[p - 1], b = L[p], c = L[p + 1], m = a > b ? a : b; R[p] = m > c ? m : c; }
  for (let p = W; p < L.length - W; p++) { const a = R[p - W], b = R[p], c = R[p + W], m = a > b ? a : b; M[p] = m > c ? m : c; }
  return { L, M };
}
const D = new Uint8Array(W * H), spots = new Int32Array(W * H);
// camA: camera movement from the picture before to this one, camB: from this one to the next
export function findMovers(before, now, after, camA, camB) {
  const A = inv(camA), B = camB, L = now.L; let n = 0;
  for (let y = 1; y < H - 1; y++) {
    const Y = (y + 0.5) / H, a0 = A[1] * Y + A[2], a1 = A[4] * Y + A[5], a2 = A[7] * Y + A[8], b0 = B[1] * Y + B[2], b1 = B[4] * Y + B[5], b2 = B[7] * Y + B[8];
    for (let x = 1, p = y * W + 1; x < W - 1; x++, p++) {
      const v = L[p] - STEP; if (v < 40) continue; const X = (x + 0.5) / W;
      let w = A[6] * X + a2, i = ((A[0] * X + a0) / w * W) | 0, j = ((A[3] * X + a1) / w * H) | 0; if (i < 1 || j < 1 || i > W - 2 || j > H - 2) continue;
      const e = v - before.M[j * W + i]; if (e < 0) continue;
      w = B[6] * X + b2; i = ((B[0] * X + b0) / w * W) | 0; j = ((B[3] * X + b1) / w * H) | 0; if (i < 1 || j < 1 || i > W - 2 || j > H - 2) continue;
      const f = v - after.M[j * W + i]; if (f < 0) continue;
      D[p] = (e < f ? e : f) + STEP; spots[n++] = p;
    }
  }
  const out = [], st = [];
  for (let k = 0; k < n; k++) {
    if (!D[spots[k]]) continue; let c = 0, s = 0, sx = 0, sy = 0, m = 0, x0 = W, x1 = 0, y0 = H, y1 = 0; st.push(spots[k], D[spots[k]]); D[spots[k]] = 0;
    while (st.length) {
      const v = st.pop(), p = st.pop(), x = p % W, y = (p / W) | 0; c++; s += v; sx += v * x; sy += v * y; if (v > m) m = v; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const q of [p - 1, p + 1, p - W, p + W, p - W - 1, p - W + 1, p + W - 1, p + W + 1]) if (D[q]) { st.push(q, D[q]); D[q] = 0; }
    }
    if (c >= 3 && c <= 220 && m >= STEP + 6 && x1 - x0 < 40 && y1 - y0 < 30) out.push({ x: (sx / s + 0.5) / W, y: (sy / s + 0.5) / H, w: (x1 - x0 + 1) / W, h: (y1 - y0 + 1) / H, n: c, m });
  }
  return out.length > 150 ? out.sort((a, b) => b.m * Math.sqrt(b.n) - a.m * Math.sqrt(a.n)).slice(0, 150) : out;
}
