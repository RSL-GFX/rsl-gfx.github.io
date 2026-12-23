// The Ronaldo career goals counter, redrawn from m27's template (1080 x 1920, 25 fps, "ronaldo 1000 2.mov"). f, d and end are frames of that template.
// In: the measured movement. Out: the same movement backwards. When a goal goes in, the number spins to the next one (hit()).
import { clamp } from './core.js?v=1797985193';
import { BACK, BURST, drawThousand, holdOf } from './thousand.js?v=1797985193';

export const IN = 30, SETTLE = 40; // frames: how long the way in (and out) takes, and how long a new number needs before it may leave again
const MAN = 268, MAN_X = 112, OUT = 40; // the cut-out: its size, its left side, and how much of his head is out of the box. The box cuts him off below the shoulders
const L = 141, R = 941, TOP = 1345, H = 150, BOTTOM = TOP + H, RADIUS = 20, YELLOW = '#ffe100';
export const NAVY = '#00215a';
const BAR = [141, 148.1, 177.4, 251.9, 396.6, 541, 640.4, 710.6, 762.9, 803, 835, 860.6, 881, 897.5, 910.6, 920.9, 928.6, 934.3, 938, 940.2, 941]; // right edge of the white bar
const FILL = [0, 0, 0, 0, .016, .117, .259, .396, .506, .591, .657, .712, .757, .796, .829, .856, .879, .9, .917, .932, .946, .957, .967, .976, .982, .988, .992, .996, .998, .999, 1]; // of the yellow
const COUNT = [0, 0, 0, 0, .02, .136, .319, .446, .546, .624, .686, .736, .777, .813, .842, .868, .889, .908, .925, .939, .951, .962, .971, .978, .984, .989, .993, .996, .998, .999, 1]; // of the number
const HEAD = [1, 1, 1, 1, .79, .58, .438, .331, .256, .198, .153, .116, .088, .062, .043, .03, .019, .009, .004, .001, 0]; // how far down he still is: the template's own curve

const width = n => n <= 992 ? 762 * Math.max(0, n) / 992 : Math.min(800, 762 + 38 * (n - 992) / 8); // the yellow is full at 1000
export const wave = (d, fade, speed) => d <= 0 ? 0 : Math.exp(-d / fade) * Math.sin(d * speed); // a hit that swings out
export const ease = x => 1 - (1 - clamp(x, 0, 1)) ** 3, soft = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
export const box = (ctx, x, y, w, h, r) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); };
export const numFont = s => `${s}px "Lama Num",sans-serif`;

// ---------- the number ----------
let ruler = null; const wide = {};
export const adv = c => wide[c] ??= (ruler = ruler || new OffscreenCanvas(8, 8).getContext('2d'), ruler.font = numFont(114), ruler.measureText(c).width);
export const forget = () => { for (const k in wide) delete wide[k]; };
const digits = n => [...String(n)].reverse().map(Number); // units first
function columns(n) { let x = 0; return digits(n).map(c => { const w = adv(c), m = x - w / 2; x -= w; return m; }); } // the middle of each digit, from the right edge
const PITCH = 118; // the way from one digit to the next
export const wideOf = n => digits(n).reduce((w, c) => w + adv(c), 0);
// The build-up to 1000: 999 spins faster and faster and does not stop.
function spin(ctx, mid, d) {
  ctx.fillStyle = NAVY; ctx.font = numFont(114); ctx.textAlign = 'center'; const c = columns(999), right = mid + wideOf(999) / 2;
  c.forEach((x, i) => { const roll = q => .03 * Math.max(0, q - i * 1.5) ** 2, u = roll(d), v = u - roll(d - .5), n = clamp(Math.ceil(v * PITCH / 3), 1, 24); ctx.globalAlpha = n === 1 ? 1 : 1.5 / n; for (let s = 0; s < n; s++) { const w = u - v * s / n, k0 = Math.floor(w); for (const k of [k0, k0 + 1]) ctx.fillText((9 + k) % 10, right + x, 1461 + (k - w) * PITCH); } });
  ctx.globalAlpha = 1;
}
function number(ctx, mid, a, b, d) { // from a to b, d frames after the goal. b = null: only a
  ctx.fillStyle = NAVY; ctx.font = numFont(114); ctx.textAlign = 'center';
  const A = digits(a), cA = columns(a), t = b === null ? 0 : soft(d / 14), right = mid + (wideOf(a) * (1 - t) + wideOf(b ?? a) * t) / 2, put = (c, x, y) => ctx.fillText(c, x, 1461 + y);
  if (b === null || d <= 0) { A.forEach((c, i) => put(c, right + cA[i], 0)); return; }
  const B = digits(b), cB = columns(b);
  let late = 0; // only the digits that change flip: a small dip, then a whip up to the new one
  B.forEach((to, i) => {
    const from = A[i], x = right + (cA[i] ?? cB[i]) * (1 - t) + cB[i] * t; if (from === to) { put(to, x, 0); return; }
    const wait = 2 * late++, roll = q => { q -= wait; if (q < 5) return -.15 * soft(q / 5); const z = clamp((q - 5) / 11, 0, 1) - 1; return -.15 + 1.15 * (1 + 2.5 * z ** 3 + 1.5 * z * z); };
    const u = roll(d), v = u - roll(d - .5), n = clamp(Math.ceil(Math.abs(v) * PITCH / 3), 1, 24); // a moving digit is smeared, as a camera would see it
    ctx.globalAlpha = n === 1 ? 1 : 1.5 / n;
    for (let s = 0; s < n; s++) { const w = u - v * s / n; if (from !== undefined && w < 1) put(from, x, -w * PITCH); if (w > 0) put(to, x, (1 - w) * PITCH); }
    ctx.globalAlpha = 1;
  });
}

// ---------- the ring of light when the number changes ----------
function ring(ctx, d) { if (d <= 0 || d >= 15) return; const g = 58 * ease(d / 15), a = 1 - d / 15; ctx.globalAlpha = a; ctx.strokeStyle = YELLOW; ctx.lineWidth = 1 + 9 * a; box(ctx, L - g, TOP - g, R - L + 2 * g, H + 2 * g, RADIUS + g); ctx.stroke(); ctx.globalAlpha = 1; }

// ---------- what stands in the box ----------
// what he is counting to. From 1000 on he is there, so it only says GOALS
function target(ctx, there) {
  ctx.fillStyle = NAVY; if (there) { ctx.font = '27px "Lama Exp",sans-serif'; ctx.textAlign = 'right'; ctx.fillText('GOALS', 922, 1430); return; }
  ctx.font = numFont(26); ctx.textAlign = 'right'; ctx.fillText('1000', 922, 1418); ctx.font = '19.4px "Lama Exp",sans-serif'; ctx.fillText('GOALS', 922, 1441);
}
// He comes up from inside the box, and jumps when the number changes. low = how far down he still is, 0 to 1
function him(ctx, face, k, low, jump, bar) {
  ctx.save(); ctx.beginPath(); ctx.rect(L - 60, 800, bar - L + 60, TOP + H / 2 - 800); ctx.roundRect(L, TOP, R - L, H, RADIUS); ctx.clip(); ctx.beginPath(); ctx.rect(L - 60, 800, bar - L + 60, 800); ctx.clip();
  const s = 1 + .15 * jump; ctx.translate(MAN_X + MAN * .48, BOTTOM); ctx.scale(s, s); ctx.shadowColor = 'rgba(40,25,0,.13)'; ctx.shadowBlur = 9 * k; ctx.drawImage(face, -MAN * .48, -H - OUT + low * (H + OUT + 12), MAN, MAN); ctx.restore();
}

// ---------- all of it ----------
// n = the number before the goals, hits = frames at which a goal goes in, end = frames until the counter is gone, k = the scale it is drawn at, face = the cut-out, frame = the whole picture in these pixels
export function drawCounter(ctx, { n, hits, f, end, k, face, big, frame, at }) {
  if (f <= 0 || end <= 0) return;
  const e = Math.min(f, end), i = hits.filter(h => h < f).length - 1; let d = i < 0 ? -1 : f - hits[i], a = i < 0 ? n : n + i, b = i < 0 ? null : a + 1, load = 0, after = 0;
  if (b === 1000) { // the big one
    const hold = holdOf(d + end - IN); after = d - hold - BACK;
    if (d >= BURST && after < 0) {
      drawThousand(ctx, { d, hold, F: frame, face: big, bar: { x: L, y: TOP, w: R - L, h: H, r: RADIUS, mid: 566 }, small: q => { ctx.globalAlpha = soft((q - 1) / 5); target(ctx, true); ctx.globalAlpha = 1; him(ctx, face, k, at(HEAD, 4 + q * 1.4), 0, R); } }); return;
    }
    if (after >= 0) { a = 1000; b = null; d = -1; } else { load = d / BURST; ctx.fillStyle = `rgba(0,0,0,${.55 * soft(load)})`; ctx.fillRect(frame.x, frame.y, frame.w, frame.h); }
  }
  const jump = load ? soft(load * 3) + .5 * load * load : d < 0 ? 0 : (d < 34 ? 1 - Math.exp(-d / 2.6) * Math.cos(d * .42) : 1) * (1 - soft((d - 24) / 13)); // he jumps out of the bar
  const w = b === null ? width(a) : width(a) + (width(b) - width(a)) * soft(d / 16), rush = d < 0 ? 0 : ease(d / 7) * (load ? 1 : 1 - soft((d - 13) / 13)), full = w + (800 - w) * rush;
  const bar = at(BAR, e), fill = at(FILL, e), yellow = L + fill * full;
  const pulse = 1 + .075 * wave(d, 4.5, .55) + (load ? .13 * load ** 3 : .05 * wave(d - 16, 4, .6)) + .06 * wave(after, 4, .6), shake = 9 * load ** 2;
  ctx.save(); ctx.translate(541 + shake * Math.sin(d * 4.1), 1420 + shake * Math.sin(d * 5.3 + 1)); ctx.scale(pulse, pulse); ctx.translate(-541, -1420); ctx.textBaseline = 'alphabetic'; ctx.letterSpacing = '0px'; ctx.direction = 'ltr';
  const whole = () => box(ctx, L, TOP, R - L, H, RADIUS);

  if (d >= 0) { ring(ctx, d); if (!load) ring(ctx, d - 16); }
  if (load) { ring(ctx, d - 9); ring(ctx, d - 16); ring(ctx, d - 21); ctx.save(); ctx.shadowColor = `rgba(255,225,0,${load})`; ctx.shadowBlur = (30 + 150 * load) * k; ctx.fillStyle = YELLOW; whole(); ctx.fill(); ctx.fill(); ctx.restore(); }
  // the bar
  ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.115)'; ctx.shadowBlur = 74 * k; ctx.shadowOffsetY = 4 * k; ctx.fillStyle = '#f4f4f4'; box(ctx, L, TOP, bar - L, H, [RADIUS, bar > R - RADIUS ? RADIUS : 0, bar > R - RADIUS ? RADIUS : 0, RADIUS].map(r => Math.min(r, (bar - L) / 2))); ctx.fill(); ctx.restore();
  ctx.save(); whole(); ctx.clip(); ctx.beginPath(); ctx.rect(L - 1, TOP - 1, bar - L + 1, H + 2); ctx.clip();
  let g = ctx.createLinearGradient(L, 0, R, 0); g.addColorStop(0, '#fbfbfb'); g.addColorStop(1, '#e7e7e7'); ctx.fillStyle = g; ctx.fillRect(L - 1, TOP - 1, 802, H + 2);
  if (yellow > L) {
    g = ctx.createLinearGradient(yellow - 762, 0, yellow, 0); g.addColorStop(0, '#ffd200'); g.addColorStop(1, '#ffe300'); ctx.fillStyle = g; box(ctx, yellow - 900, TOP - 1, 900, H + 2, RADIUS); ctx.fill();
    ctx.save(); box(ctx, yellow - 900, TOP, 900, H, RADIUS); ctx.clip();
    const mid = 566 - (1 - fill) * w, pop = d < 0 ? 1 : 1 + .05 * soft(d / 5) * (1 - soft((d - 40) / 10)) + .3 * wave(d - 17, 4.2, .5); // the number rests in the middle between him and the small 1000, and comes in with the yellow
    ctx.translate(mid, 1420); ctx.scale(pop, pop); ctx.translate(-mid, -1420);
    if (load) spin(ctx, mid, d); else if (b === null) number(ctx, mid, f <= end && f < IN ? Math.round(a * at(COUNT, f)) : a, null, 0); else number(ctx, mid, a, b, d);
    ctx.restore();
  }
  target(ctx, a >= 1000);
  if (d >= 0 && d < 34) { // light: a flash, and a shine that runs through the bar
    const flash = .95 * Math.exp(-d / 2.4) + (d > 16 && !load ? .6 * Math.exp(-(d - 16) / 2.6) : 0) + .8 * load ** 4; if (flash > .01) { ctx.fillStyle = `rgba(255,255,255,${Math.min(1, flash)})`; ctx.fillRect(L, TOP, 800, H); }
    for (const s of [1, 15]) { const x = L - 260 + 1320 * soft((d - s) / 15); if (d <= s || d >= s + 15) continue; const q = ctx.createLinearGradient(x, TOP, x + 190, TOP + 70); q.addColorStop(0, 'rgba(255,255,255,0)'); q.addColorStop(.5, 'rgba(255,255,255,.85)'); q.addColorStop(1, 'rgba(255,255,255,0)'); ctx.fillStyle = q; ctx.fillRect(L, TOP, 800, H); }
  }
  ctx.restore();
  him(ctx, face, k, at(HEAD, e), jump, bar);
  ctx.restore();
}
