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
export const applyH = (H, x, y) => { const w = H[6] * x + H[7] * y + H[8]; return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w]; };
function fitPerspective(P, H0) { // least squares, held lightly to H0 where the points say little
  const A = Array.from({ length: 8 }, () => new Float64Array(9)), add = (r, v, w) => { for (let i = 0; i < 8; i++) if (r[i]) { for (let j = 0; j < 8; j++) A[i][j] += w * r[i] * r[j]; A[i][8] += w * r[i] * v; } };
  for (const [x, y, dx, dy] of P) { const u = x + dx, v = y + dy; add([x, y, 1, 0, 0, 0, -x * u, -y * u], u, 1); add([0, 0, 0, x, y, 1, -x * v, -y * v], v, 0.3); }
  for (let i = 0; i < 8; i++) { const w = i > 5 ? 0.02 : 0.002; A[i][i] += w; A[i][8] += w * H0[i]; }
  for (let i = 0; i < 8; i++) {
    let p = i; for (let j = i + 1; j < 8; j++) if (Math.abs(A[j][i]) > Math.abs(A[p][i])) p = j; [A[i], A[p]] = [A[p], A[i]]; if (Math.abs(A[i][i]) < 1e-12) return null;
    for (let j = 0; j < 8; j++) if (j !== i) { const f = A[j][i] / A[i][i]; if (f) for (let k = i; k < 9; k++) A[j][k] -= f * A[i][k]; }
  }
  return [...A.map((r, i) => r[8] / r[i]), 1];
}
// Slides a patch to a fraction of a pixel (Lucas-Kanade), so small errors don't add up over seconds of panning.
function refine(P, Q, x, y, dx, dy) {
  let xx = 0, xy = 0, yy = 0; const X0 = dx, Y0 = dy;
  if (x < R + 1 || y < R + 1 || x >= MW - R - 1 || y >= MH - R - 1) return null;
  for (let j = -R; j <= R; j++) for (let i = -R, p = (y + j) * MW + x - R; i <= R; i++, p++) { const a = (P[p + 1] - P[p - 1]) / 2, b = (P[p + MW] - P[p - MW]) / 2; xx += a * a; xy += a * b; yy += b * b; }
  const D = xx * yy - xy * xy; if (D < 1e3) return null;
  for (let it = 0; it < 6; it++) {
    const u = x + dx, v = y + dy, X = Math.floor(u), Y = Math.floor(v), f = u - X, g = v - Y; let ex = 0, ey = 0;
    if (X < R + 1 || Y < R + 1 || X >= MW - R - 2 || Y >= MH - R - 2) return null;
    for (let j = -R; j <= R; j++) for (let i = -R, p = (y + j) * MW + x - R, q = (Y + j) * MW + X - R; i <= R; i++, p++, q++) {
      const e = P[p] - ((Q[q] * (1 - f) + Q[q + 1] * f) * (1 - g) + (Q[q + MW] * (1 - f) + Q[q + MW + 1] * f) * g);
      ex += e * (P[p + 1] - P[p - 1]) / 2; ey += e * (P[p + MW] - P[p - MW]) / 2;
    }
    const mx = (yy * ex - xy * ey) / D, my = (xx * ey - xy * ex) / D; dx += mx; dy += my;
    if (Math.abs(dx - X0) > 1.5 || Math.abs(dy - Y0) > 1.5) return null; if (Math.abs(mx) + Math.abs(my) < 0.01) break;
  }
  return [dx, dy];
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
    if (bs > 4 && !(by < 30 && bx < 110) && !(by > 150 && bx < 34)) pts.push([bx, by]); // skip the score bug and the league logo, they move with the screen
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
        const f = ok && refine(P[0], Q[0], px, py, dx, dy); if (f) [dx, dy] = f; else ok = false;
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
  // a turning camera also bends the picture a little: refine to a full perspective match, so far-apart moments still line up
  let H = [best.s, 0, best.tx, 0, best.s, best.ty, 0, 0, 1], use = I;
  for (let it = 0; it < 4 && use.length >= 12; it++) {
    const N = fitPerspective(use, H); if (!N) break; H = N;
    use = M.filter(m => { const [x, y] = applyH(H, m[0], m[1]); return Math.abs(x - m[0] - m[2]) < 0.0014 && Math.abs(y - m[1] - m[3]) < 0.0025; });
  }
  best.H = H;
  return best;
}
// How much of the area around a point is grass (0..1). d = RGBA of the small frame.
export function grassAt(d, x, y) {
  let g = 0, n = 0; const X = Math.round(x * MW), Y = Math.round(y * MH);
  for (let j = -5; j <= 5; j++) for (let i = -6; i <= 6; i++) { const u = X + i, v = Y + j; if (u < 0 || v < 0 || u >= MW || v >= MH) continue; const p = (v * MW + u) * 4; n++; if (d[p + 1] > d[p] * 1.05 && d[p + 1] > d[p + 2] * 1.2 && d[p + 1] > 40) g++; }
  return n ? g / n : 0;
}
