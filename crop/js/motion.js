// Camera movement between two frames, from small grey images: x' = s*x + tx, y' = s*y + ty (shares of the frame).
// Lets the tracker tell a moving ball from things that are fixed in the stadium (penalty spot, ad boards).
export const MW = 320, MH = 180;
export function toGray(d) { const g = new Float32Array(MW * MH); for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11; return g; }
function half(a, w, h) { const W = w >> 1, H = h >> 1, o = new Float32Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * 2 * w + x * 2; o[y * W + x] = (a[i] + a[i + 1] + a[i + w] + a[i + w + 1]) / 4; } return o; }
const R = 5; // patch radius
function sad(a, b, w, h, x, y, dx, dy, best) {
  let s = 0; const X = x + dx, Y = y + dy;
  if (X < R || Y < R || X >= w - R || Y >= h - R) return Infinity;
  for (let j = -R; j <= R; j++) { let p = (y + j) * w + x - R, q = (Y + j) * w + X - R; for (let i = 0; i <= 2 * R; i++) s += Math.abs(a[p++] - b[q++]); if (s >= best) return Infinity; }
  return s;
}
const median = a => { const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; };
export function pyramid(g) { const a = half(g, MW, MH), b = half(a, MW / 2, MH / 2); return [g, a, b]; }
export function estimateMotion(P, Q) {
  const pts = [];
  for (let gy = 0; gy < 9; gy++) for (let gx = 0; gx < 16; gx++) { // strongest corner in each cell
    let bx = 0, by = 0, bs = 0;
    for (let y = gy * 20 + 1; y < gy * 20 + 19; y += 2) for (let x = gx * 20 + 1; x < gx * 20 + 19; x += 2) {
      const i = y * MW + x, a = Math.abs(P[0][i + 1] - P[0][i - 1]), b = Math.abs(P[0][i + MW] - P[0][i - MW]), s = Math.min(a, b);
      if (s > bs) { bs = s; bx = x; by = y; }
    }
    if (bs > 8 && !(by < 30 && bx < 110)) pts.push([bx, by]); // skip the score bug, it moves with the screen
  }
  const M = [];
  for (const [x, y] of pts) {
    let dx = 0, dy = 0, ok = true;
    for (let l = 2; l >= 0; l--) {
      const w = MW >> l, h = MH >> l, r = l === 2 ? 12 : 2, cx = dx * 2, cy = dy * 2; let b = Infinity, bx = cx, by = cy;
      const px = x >> l, py = y >> l; if (px < R || py < R || px >= w - R || py >= h - R) { if (l) { continue; } ok = false; break; }
      for (let j = -(l === 2 ? 5 : r); j <= (l === 2 ? 5 : r); j++) for (let i = -r; i <= r; i++) { const s = sad(P[l], Q[l], w, h, px, py, cx + i, cy + j, b); if (s < b) { b = s; bx = cx + i; by = cy + j; } }
      dx = bx; dy = by;
      if (l === 0) {
        if (b > 121 * 14) ok = false;
        const f = (u, v) => sad(P[0], Q[0], w, h, px, py, u, v, Infinity), q = (a, c) => { const d = a - 2 * b + c; return isFinite(d) && d > 0 ? (a - c) / (2 * d) : 0; };
        dx += q(f(bx - 1, by), f(bx + 1, by)); dy += q(f(bx, by - 1), f(bx, by + 1));
      }
    }
    if (ok) M.push([x / MW, y / MH, dx / MW, dy / MH]);
  }
  if (M.length < 8) return null;
  // scale from pairs of points, then the shift; keep the biggest agreeing group (RANSAC, fixed order)
  let best = null, bn = 0;
  for (let i = 0; i < M.length; i++) for (let k = 1; k <= 7; k++) {
    const a = M[i], b = M[(i + k * 11) % M.length], X = b[0] - a[0], Y = b[1] - a[1], D = X * X + Y * Y; if (D < 0.04) continue;
    const s = 1 + ((b[2] - a[2]) * X + (b[3] - a[3]) * Y) / D; if (Math.abs(s - 1) > 0.15) continue;
    const tx = a[0] + a[2] - s * a[0], ty = a[1] + a[3] - s * a[1]; let n = 0;
    for (const m of M) if (Math.abs(s * m[0] + tx - m[0] - m[2]) < 0.004 && Math.abs(s * m[1] + ty - m[1] - m[3]) < 0.006) n++;
    if (n > bn) { bn = n; best = { s, tx, ty }; }
  }
  if (!best || bn < Math.max(6, M.length * 0.25)) return null;
  const I = M.filter(m => Math.abs(best.s * m[0] + best.tx - m[0] - m[2]) < 0.004 && Math.abs(best.s * m[1] + best.ty - m[1] - m[3]) < 0.006);
  best.tx = median(I.map(m => m[0] + m[2] - best.s * m[0])); best.ty = median(I.map(m => m[1] + m[3] - best.s * m[1])); best.n = bn / M.length;
  return best;
}
// How much of the area around a point is grass (0..1). d = RGBA of the small frame.
export function grassAt(d, x, y) {
  let g = 0, n = 0; const X = Math.round(x * MW), Y = Math.round(y * MH);
  for (let j = -5; j <= 5; j++) for (let i = -6; i <= 6; i++) { const u = X + i, v = Y + j; if (u < 0 || v < 0 || u >= MW || v >= MH) continue; const p = (v * MW + u) * 4; n++; if (d[p + 1] > d[p] * 1.05 && d[p + 1] > d[p + 2] * 1.2 && d[p + 1] > 40) g++; }
  return n ? g / n : 0;
}
