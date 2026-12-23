// The goal: two white posts standing on the grass and a white bar between their tops. Works on the same small picture as findSpots.
const W = 960, H = 540, L = new Uint8Array(W * H), G = new Uint8Array(W * H), V = new Uint8Array(W * H), len = new Uint16Array(W * H), gap = new Uint8Array(W * H), top = new Int32Array(W * H);
// Looked at twice: strictly (unbroken posts, the full bar), and with an open mind, because advertising boards behind a post hide parts of it.
export function findGoals(d) { // d = RGBA, 960 x 540
  for (let i = 0, j = 0; j < L.length; i += 4, j++) { const r = d[i], g = d[i + 1], b = d[i + 2]; L[j] = Math.min(r, g, b); G[j] = g > 40 && g * 20 > r * 21 && g * 5 > b * 6 ? 1 : 0; }
  return [...look(2), ...look(7)];
}
function look(GAP) {
  const strict = GAP === 2;
  V.fill(0); len.fill(0);
  for (let y = 60; y < H - 12; y++) for (let x = 6, p = y * W + x; x < W - 6; x++, p++) { const v = L[p]; if (v > 95 && ((v - 20 > L[p - 4] && v - 20 > L[p + 4]) || (!strict && v - 30 > L[p - 6] && v - 30 > L[p + 6]))) V[p] = 1; }
  const posts = [];
  for (let y = 61; y < H - 12; y++) for (let x = 6, p = y * W + x; x < W - 6; x++, p++) {
    let q = p - W; if (len[q - 1] > len[q]) q = p - W - 1; if (len[p - W + 1] > len[q]) q = p - W + 1;
    if (V[p]) { if (len[q]) { len[p] = len[q] + 1; top[p] = top[q]; gap[p] = 0; } else { len[p] = 1; top[p] = p; gap[p] = 0; } }
    else if (len[p - W] && gap[p - W] < GAP) { len[p] = len[p - W]; top[p] = top[p - W]; gap[p] = gap[p - W] + 1; }
    if (len[p] >= 16 && gap[p] === GAP && !V[p + W]) { // the end of a line going down
      let green = 0; for (const k of [3, 5, 7]) for (const s of [-5, 0, 5]) green += G[p + (k - GAP) * W + s] || 0;
      const y1 = y - GAP, y0 = (top[p] / W) | 0, x0 = top[p] % W, h = y1 - y0; if (green >= 5 && h >= 16 && h < 170 && Math.abs(x - x0) < h * 0.2 && len[p] > h * (strict ? 0.75 : 0.55)) posts.push({ x0, y0, x, y: y1, h, d: Math.min(1, len[p] / h) });
    }
  }
  const P = []; for (const a of posts.sort((a, b) => b.h - a.h)) if (!P.some(b => Math.abs(a.x - b.x) < 4 && Math.abs(a.y - b.y) < 12)) P.push(a);
  const out = [];
  for (let i = 0; i < P.length && i < 60; i++) for (let j = 0; j < P.length && j < 60; j++) {
    const a = P[i], b = P[j], w = b.x - a.x; if (w < 14 || w > 330 || a.h > b.h * 1.7 || b.h > a.h * 1.7 || w < a.h * 0.35 || w > a.h * 3.6 || Math.abs(a.y - b.y) > w * 0.75 + 4) continue;
    let on = 0, n = 0; for (let x = a.x0 + 2; x < b.x0 - 1; x += 2, n++) { const y = a.y0 + (b.y0 - a.y0) * (x - a.x0) / (b.x0 - a.x0); for (let k = -2; k <= 2; k++) { const p = Math.round(y + k) * W + x; if (L[p] > 85 && L[p] - 14 > L[p - 4 * W] && L[p] - 14 > L[p + 4 * W]) { on++; break; } } }
    if (n > 4 && on / n > (strict ? 0.6 : 0.45)) out.push({ x: (a.x + b.x) / 2 / W, y: (a.y + b.y) / 2 / H, x0: a.x / W, x1: b.x / W, ya: a.y / H, yb: b.y / H, h: (a.h + b.h) / 2 / H, s: (on / n) ** 2 * (a.d * b.d) ** 2 * (strict ? 3 : 1) });
  }
  return out.sort((a, b) => b.s * b.h - a.s * a.h).slice(0, 4);
}
