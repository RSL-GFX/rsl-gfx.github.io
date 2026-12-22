// The Ronaldo career goals counter, redrawn from m27's template (1080 x 1920, 25 fps, "ronaldo 1000 2.mov"). f, d and end are frames of that template.
// In: the measured movement. Out: the same movement backwards. When a goal goes in, the number spins to the next one (hit()).
import { clamp } from './core.js?v=1797978604';

export const IN = 30, SETTLE = 40; // frames: how long the way in (and out) takes, and how long a new number needs before it may leave again
const L = 141, R = 941, TOP = 1345, H = 150, BOTTOM = TOP + H, RADIUS = 20, YELLOW = '#ffe100', NAVY = '#00215a';
const BAR = [141, 148.1, 177.4, 251.9, 396.6, 541, 640.4, 710.6, 762.9, 803, 835, 860.6, 881, 897.5, 910.6, 920.9, 928.6, 934.3, 938, 940.2, 941]; // right edge of the white bar
const FILL = [0, 0, 0, 0, .016, .117, .259, .396, .506, .591, .657, .712, .757, .796, .829, .856, .879, .9, .917, .932, .946, .957, .967, .976, .982, .988, .992, .996, .998, .999, 1]; // of the yellow
const COUNT = [0, 0, 0, 0, .02, .136, .319, .446, .546, .624, .686, .736, .777, .813, .842, .868, .889, .908, .925, .939, .951, .962, .971, .978, .984, .989, .993, .996, .998, .999, 1]; // of the number
const LABEL = [0, .03, .11, .235, .37, .51, .66, .79, .9, .976, 1], HEAD = [120, 95, 73, 55, 42.2, 31, 23.4, 17.7, 13.7, 10.6, 8.2, 6.2, 4.7, 3.3, 2.3, 1.6, 1, .5, .2, .05, 0];

const width = n => n <= 992 ? 762 * Math.max(0, n) / 992 : Math.min(800, 762 + 38 * (n - 992) / 8); // the yellow is full at 1000
const wave = (d, fade, speed) => d <= 0 ? 0 : Math.exp(-d / fade) * Math.sin(d * speed); // a hit that swings out
const ease = x => 1 - (1 - clamp(x, 0, 1)) ** 3, soft = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
const box = (ctx, x, y, w, h, r) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); };
const numFont = s => `${s}px "Lama Num",sans-serif`;

// ---------- the number ----------
let ruler = null; const wide = {};
const adv = c => wide[c] ??= (ruler = ruler || new OffscreenCanvas(8, 8).getContext('2d'), ruler.font = numFont(114), ruler.measureText(c).width);
export const forget = () => { for (const k in wide) delete wide[k]; };
const digits = n => [...String(n)].reverse().map(Number); // units first
function columns(n) { let x = 0; return digits(n).map(c => { const w = adv(c), m = x - w / 2; x -= w; return m; }); } // the middle of each digit, from the right edge
const LAND = [18, 14, 11, 9], PITCH = 118;
function number(ctx, right, a, b, d) { // from a to b, d frames after the goal. b = null: only a
  ctx.fillStyle = NAVY; ctx.font = numFont(114); ctx.textAlign = 'center';
  const A = digits(a), cA = columns(a), put = (c, x, y) => ctx.fillText(c, x, 1461 + y);
  if (b === null || d <= 0) { A.forEach((c, i) => put(c, right + cA[i], 0)); return; }
  const B = digits(b), cB = columns(b), t = soft(d / 14);
  B.forEach((to, i) => {
    const from = A[i], steps = 10 + (to - (from ?? 0) + 10) % 10, land = LAND[Math.min(i, 3)], roll = q => { const x = clamp(q / land, 0, 1); return steps * ease(x) + .16 * Math.sin(Math.PI * clamp((x - .55) / .45, 0, 1)) * (x < 1 ? 1 : 0); };
    const x = right + (cA[i] ?? cB[i]) * (1 - t) + cB[i] * t, u = roll(d), v = u - roll(d - .5), n = clamp(Math.ceil(Math.abs(v) * PITCH / 3), 1, 24); // moving digits are smeared, as a camera would see them
    ctx.globalAlpha = n === 1 ? 1 : 1.5 / n;
    for (let s = 0; s < n; s++) { const w = u - v * s / n, k0 = Math.floor(w); for (const k of [k0, k0 + 1]) if (k >= 0 && k <= steps && !(k === 0 && from === undefined)) put((k === steps ? to : ((from ?? 0) + k) % 10), x, (k - w) * PITCH); }
    ctx.globalAlpha = 1;
  });
}

// ---------- what flies out when the number changes ----------
const rnd = i => { const x = Math.sin(i * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x); };
const SPARKS = Array.from({ length: 44 }, (_, i) => { const late = i % 3 === 0 ? 0 : 16, side = rnd(i) * 2 - 1; return { late, x: late ? 720 + side * 170 : 541 + side * 390, y: rnd(i + 50) < .72 ? TOP + 12 : BOTTOM - 12, vx: side * (5 + 9 * rnd(i + 100)), vy: 9 + 17 * rnd(i + 150), turn: rnd(i + 200) * 6.3, spin: (rnd(i + 250) - .5) * .5, size: 9 + 15 * rnd(i + 300), life: 20 + 14 * rnd(i + 350), color: [YELLOW, '#fff', YELLOW, '#ffc400', NAVY][i % 5] }; });
function sparks(ctx, d) {
  for (const s of SPARKS) {
    const t = d - s.late; if (t <= 0 || t >= s.life) continue;
    const drag = (1 - Math.exp(-t * .11)) / .11, up = s.y < 1400 ? -1 : .6, k = 1 - (t / s.life) ** 2;
    ctx.save(); ctx.translate(s.x + s.vx * drag, s.y + up * s.vy * drag + .16 * t * t); ctx.rotate(s.turn + s.spin * t); ctx.scale(k, k); ctx.fillStyle = s.color;
    ctx.beginPath(); ctx.moveTo(-s.size, -s.size * .22); ctx.lineTo(s.size, -s.size * .42); ctx.lineTo(s.size * .82, s.size * .42); ctx.lineTo(-s.size * .86, s.size * .16); ctx.closePath(); ctx.fill(); ctx.restore(); // the shape of the league's petals
  }
}
function ring(ctx, d) { if (d <= 0 || d >= 15) return; const g = 58 * ease(d / 15), a = 1 - d / 15; ctx.globalAlpha = a; ctx.strokeStyle = YELLOW; ctx.lineWidth = 1 + 9 * a; box(ctx, L - g, TOP - g, R - L + 2 * g, H + 2 * g, RADIUS + g); ctx.stroke(); ctx.globalAlpha = 1; }

// ---------- all of it ----------
// n = the number before the goals, hits = frames at which a goal goes in, end = frames until the counter is gone, k = the scale it is drawn at, face = the cut-out
export function drawCounter(ctx, { n, hits, f, end, k, face, at }) {
  if (f <= 0 || end <= 0) return;
  const e = Math.min(f, end), i = hits.filter(h => h < f).length - 1, d = i < 0 ? -1 : f - hits[i], a = i < 0 ? n : n + i, b = i < 0 ? null : a + 1;
  const jump = d < 0 ? 0 : (d < 34 ? 1 - Math.exp(-d / 2.6) * Math.cos(d * .42) : 1) * (1 - soft((d - 24) / 13)); // he jumps out of the bar
  const w = b === null ? width(a) : width(a) + (width(b) - width(a)) * soft(d / 16), rush = d < 0 ? 0 : ease(d / 7) * (1 - soft((d - 13) / 13)), full = w + (800 - w) * rush;
  const bar = at(BAR, e), fill = at(FILL, e), yellow = L + fill * full, label = at(LABEL, e);
  const pulse = 1 + .075 * wave(d, 4.5, .55) + .05 * wave(d - 16, 4, .6);
  ctx.save(); ctx.translate(541, 1420); ctx.scale(pulse, pulse); ctx.translate(-541, -1420); ctx.textBaseline = 'alphabetic'; ctx.letterSpacing = '0px'; ctx.direction = 'ltr';
  const whole = () => box(ctx, L, TOP, R - L, H, RADIUS);

  if (d >= 0) { ring(ctx, d); ring(ctx, d - 16); sparks(ctx, d); }
  if (d > 14 && d < 52) { // +1
    const t = d - 14, s = 1 - Math.exp(-t / 2.4) * Math.cos(t * .5), y = 1338 - 16 * ease(t / 8) - 14 * t / 38;
    ctx.save(); ctx.globalAlpha = clamp((52 - d) / 8, 0, 1); ctx.translate(690, y); ctx.scale(s, s); ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = 14 * k; ctx.fillStyle = YELLOW; ctx.font = numFont(74); ctx.textAlign = 'left'; ctx.fillText('1', 2, 0);
    ctx.fillRect(-46, -34, 40, 13); ctx.fillRect(-32.5, -47.5, 13, 40); ctx.restore();
  }
  // the bar
  ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.115)'; ctx.shadowBlur = 74 * k; ctx.shadowOffsetY = 4 * k; ctx.fillStyle = '#f4f4f4'; box(ctx, L, TOP, bar - L, H, [RADIUS, bar > R - RADIUS ? RADIUS : 0, bar > R - RADIUS ? RADIUS : 0, RADIUS].map(r => Math.min(r, (bar - L) / 2))); ctx.fill(); ctx.restore();
  ctx.save(); whole(); ctx.clip(); ctx.beginPath(); ctx.rect(L - 1, TOP - 1, bar - L + 1, H + 2); ctx.clip();
  let g = ctx.createLinearGradient(L, 0, R, 0); g.addColorStop(0, '#fbfbfb'); g.addColorStop(1, '#e7e7e7'); ctx.fillStyle = g; ctx.fillRect(L - 1, TOP - 1, 802, H + 2);
  if (yellow > L) {
    g = ctx.createLinearGradient(yellow - 762, 0, yellow, 0); g.addColorStop(0, '#ffd200'); g.addColorStop(1, '#ffe300'); ctx.fillStyle = g; box(ctx, yellow - 900, TOP - 1, 900, H + 2, RADIUS); ctx.fill();
    ctx.save(); box(ctx, yellow - 900, TOP, 900, H, RADIUS); ctx.clip();
    const right = L + fill * w - 33, pop = d < 0 ? 1 : 1 + .05 * soft(d / 5) * (1 - soft((d - 40) / 10)) + .3 * wave(d - 17, 4.2, .5), mid = right - 140;
    ctx.translate(mid, 1420); ctx.scale(pop, pop); ctx.translate(-mid, -1420);
    if (b === null) number(ctx, right, f <= end && f < IN ? Math.round(a * at(COUNT, f)) : a, null, 0); else number(ctx, right, a, b, d);
    ctx.restore();
  }
  ctx.fillStyle = NAVY; ctx.font = numFont(19.6); ctx.textAlign = 'right'; ctx.globalAlpha = d < 0 ? 1 : 1 - soft(d / 3) * (1 - soft((d - 40) / 8)); ctx.fillText('1000', 921.5, 1485.5); ctx.globalAlpha = 1;
  if (d >= 0 && d < 34) { // light: a flash, and a shine that runs through the bar
    const flash = .95 * Math.exp(-d / 2.4) + (d > 16 ? .6 * Math.exp(-(d - 16) / 2.6) : 0); if (flash > .01) { ctx.fillStyle = `rgba(255,255,255,${Math.min(1, flash)})`; ctx.fillRect(L, TOP, 800, H); }
    for (const s of [1, 15]) { const x = L - 260 + 1320 * soft((d - s) / 15); if (d <= s || d >= s + 15) continue; const q = ctx.createLinearGradient(x, TOP, x + 190, TOP + 70); q.addColorStop(0, 'rgba(255,255,255,0)'); q.addColorStop(.5, 'rgba(255,255,255,.85)'); q.addColorStop(1, 'rgba(255,255,255,0)'); ctx.fillStyle = q; ctx.fillRect(L, TOP, 800, H); }
  }
  ctx.restore();
  // the names above
  if (label > .003) { ctx.save(); ctx.globalAlpha = label; ctx.fillStyle = '#fff'; ctx.font = '27px "Lama Exp",sans-serif'; ctx.textAlign = 'left'; ctx.fillText('RONALDO', 140, 1325 - 44 * jump); ctx.textAlign = 'right'; ctx.fillText('GOALS', 941.5, 1325); ctx.restore(); }
  // him
  ctx.save(); ctx.beginPath(); ctx.rect(L - 1, 900, bar - L + 1, 700); ctx.clip(); whole(); if (jump > 0) ctx.rect(L + RADIUS, TOP - 260 * jump, 260, 260 * jump + 40); ctx.clip();
  const s = 1 + .24 * jump; ctx.translate(253, BOTTOM); ctx.scale(s, s); ctx.drawImage(face, 150 - 253, 1330 - BOTTOM + at(HEAD, e), 210, 165); ctx.restore();
  ctx.restore();
}
