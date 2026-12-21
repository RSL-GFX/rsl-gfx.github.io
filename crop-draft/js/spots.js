// Small bright things that stand alone on the grass: the ball, but also the penalty spot, a boot or a glove. The tracker sorts them out by how they move.
// (sizes)
export const SW = 960, SH = 540;
const L = new Uint8Array(SW * SH), G = new Uint8Array(SW * SH), RAD = 9, MIN = 20;
const RING = [0, 6, 3, 9, 1, 7, 4, 10, 2, 8, 5, 11].flatMap(i => [i, i + 0.5]).sort((a, b) => a % 1 - b % 1).map(i => { const a = i * Math.PI / 6; return Math.round(RAD * Math.sin(a)) * SW + Math.round(RAD * Math.cos(a)); });
export function findSpots(d) { // d = RGBA, SW x SH
  for (let i = 0, j = 0; j < L.length; i += 4, j++) { const r = d[i], g = d[i + 1], b = d[i + 2]; L[j] = (r * 3 + b * 5) >> 3; G[j] = g > 40 && g * 20 > r * 21 && g * 5 > b * 6 ? 1 : 0; }
  const hits = new Set(), out = [], st = [];
  for (let y = RAD + 1; y < SH - RAD - 1; y++) for (let x = RAD + 1, p = y * SW + x; x < SW - RAD - 1; x++, p++) {
    const v = L[p] - MIN; if (v < 40) continue; // red + blue light: dark on grass, bright on a white ball
    let bad = 0, k = 0; for (; k < 24; k++) { const q = p + RING[k]; if (L[q] > v || (!G[q] && ++bad > 2)) break; }
    if (k === 24) hits.add(p);
  }
  for (const h of hits) {
    hits.delete(h); st.push(h); let n = 0, s = 0, sx = 0, sy = 0, m = 0, x0 = SW, x1 = 0, y0 = SH, y1 = 0;
    while (st.length) {
      const p = st.pop(), x = p % SW, y = (p / SW) | 0, v = L[p]; n++; s += v; sx += v * x; sy += v * y; if (v > m) m = v;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const q of [p - 1, p + 1, p - SW, p + SW, p - SW - 1, p - SW + 1, p + SW - 1, p + SW + 1]) if (hits.delete(q)) st.push(q);
    }
    const w = x1 - x0 + 1, hh = y1 - y0 + 1;
    if (n >= 7 && hh >= 2 && w >= 2 && w <= 20 && hh <= 16 && n > w * hh * 0.45) out.push({ x: sx / s / SW, y: sy / s / SH, w: w / SW, h: hh / SH, n, c: m });
  }
  return out;
}
