// Goal 1000: the counter bursts open and fills the whole picture, 1000 slams in digit by digit, and everything goes back into the box.
// d = frames (25 a second) after the ball went in. The build-up is drawn by the counter itself, this is what comes from BURST on.
import { clamp } from './core.js?v=1798817016';
import { adv, box, ease, NAVY, numFont, soft, wave, wideOf } from './counter.js?v=1798817016';

export const BURST = 26, BACK = 15, LEAST = 92, FULL = 124; // frames: the box bursts, the way back into the box, and the room the whole thing needs, at least and at best
export const holdOf = room => clamp(room - BACK - 6, LEAST - BACK - 6, FULL - BACK - 6); // when it starts to go back
const LANDS = [16, 21, 26, 31], WORD = 36; // frames after the burst at which each digit hits, and the word below
const mix = (a, b, t) => a + (b - a) * t, inOut = x => { x = clamp(x, 0, 1); return x < .5 ? 8 * x ** 4 : 1 - 8 * (1 - x) ** 4; };

let art = null, artOf = null; // the big cut-out, running out into nothing below the shoulders
function cutout(face) {
  if (artOf === face) return art; const cv = new OffscreenCanvas(face.width, face.height), c = cv.getContext('2d', { willReadFrequently: true }), h = face.height; c.drawImage(face, 0, 0);
  c.globalCompositeOperation = 'destination-out'; const g = c.createLinearGradient(0, h * .57, 0, h * .71); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, '#000'); c.fillStyle = g; c.fillRect(0, h * .57, h, h * .43);
  artOf = face; return art = cv;
}
let strip = null; // one row of outlined 1000s, for the background
function row() {
  if (strip) return strip; const w = 4 * (adv(0) * 3 + adv(1) + 46), cv = new OffscreenCanvas(Math.ceil(w), 130), c = cv.getContext('2d', { willReadFrequently: true }); c.font = numFont(114); c.strokeStyle = '#f5b700'; c.lineWidth = 2.5; c.textBaseline = 'alphabetic';
  for (let i = -1; i < 5; i++) c.strokeText('1000', i * w / 4 + 20, 108); return strip = cv;
}

export function drawThousand(ctx, { d, hold, F, bar, face, small }) { // F = the whole picture, bar = the box, both in the counter's own pixels. small() draws him in the box
  const t = d - BURST, back = d - hold, open = inOut(t / 11) * (1 - inOut(back / BACK)); if (t < 0) return;
  // the sizes that fit every format. In a wide picture he stands beside the number, in the others above it
  const beside = F.w / F.h > 1.5, T0 = .7, nw = beside ? F.w * .54 : Math.min(F.w * .9, F.h * .85), size = nw / (wideOf(1000) / 114), word = size * .746, all = size * 1.42;
  const M = beside ? F.h * .94 / T0 : Math.min(F.w * 1.32, (F.h * .9 - all) / T0), top = beside ? F.y + F.h * .06 : F.y + (F.h - (T0 * M + all)) / 2, mx = F.x + F.w * (beside ? .235 : .5), cx = F.x + F.w * (beside ? .675 : .5), base = (beside ? F.y + (F.h - all) / 2 : top + T0 * M) + size * .745, low = base + size * .67;
  const P = { x: mix(bar.x, F.x - 6, open), y: mix(bar.y, F.y - 6, open), w: mix(bar.w, F.w + 12, open), h: mix(bar.h, F.h + 12, open) };
  ctx.fillStyle = `rgba(0,0,0,${.55 * (1 - soft(back / BACK))})`; ctx.fillRect(F.x, F.y, F.w, F.h);
  ctx.save(); box(ctx, P.x, P.y, P.w, P.h, bar.r * (1 - open) + 1); ctx.clip();
  let g = ctx.createLinearGradient(P.x, 0, P.x + P.w, 0); g.addColorStop(0, '#ffd200'); g.addColorStop(1, '#ffe300'); ctx.fillStyle = g; ctx.fillRect(P.x, P.y, P.w, P.h);
  // every digit that lands shakes the picture
  let sx = 0, sy = 0; LANDS.forEach((l, i) => { const q = i === 3 ? 1.9 : 1; sx += q * 13 * wave(t - l, 2.8, 2.3); sy += q * 20 * wave(t - l, 2.8, 1.9); });
  const away = soft(back / (BACK * .7)), gone = clamp(back / (BACK * .6), 0, 1) ** 2, u = F.w / 1080;
  ctx.save(); ctx.translate(sx * u, sy * u); ctx.globalAlpha = 1 - away;
  { // rows of 1000 that run past each other, and light that turns behind his head
    const a = row(), n = 7, rh = F.h / n, z = rh * .8 / 130, rw = a.width * z / 4;
    ctx.save(); ctx.globalAlpha *= soft((t - 4) / 12) * .85; for (let i = 0; i < n; i++) { const go = ((i % 2 ? 1 : -1) * t * 5.5 * u + i * rw * .37) % rw; for (let x = F.x - rw * 2 + go; x < F.x + F.w + rw; x += rw * 4) ctx.drawImage(a, x, F.y + i * rh + rh * .1, rw * 4, 130 * z); } ctx.restore();
    const hx = mx, hy = top + M * .28, far = Math.hypot(F.w, F.h), grow = ease((t - 6) / 16);
    g = ctx.createRadialGradient(hx, hy, 0, hx, hy, far * .62 * grow + 1); g.addColorStop(0, 'rgba(255,255,255,.95)'); g.addColorStop(.35, 'rgba(255,246,170,.55)'); g.addColorStop(1, 'rgba(255,240,120,0)'); ctx.fillStyle = g;
    ctx.beginPath(); for (let i = 0; i < 14; i++) { const w = i * Math.PI / 7 + t * .012; ctx.moveTo(hx, hy); ctx.lineTo(hx + far * Math.cos(w), hy + far * Math.sin(w)); ctx.lineTo(hx + far * Math.cos(w + .2), hy + far * Math.sin(w + .2)); ctx.closePath(); } ctx.fill();
    ctx.beginPath(); ctx.arc(hx, hy, far * .62 * grow, 0, 7); ctx.fill();
  }
  { // him
    const up = 1 - Math.exp(-Math.max(0, t - 5) / 4.2) * Math.cos(Math.max(0, t - 5) * .2), z = (1 + .0007 * Math.max(0, t)) * (1 + .045 * wave(t - LANDS[3], 4, .55)), y = top + (1 - up) * M * .95 + gone * M * 1.3;
    if (t > 5 && gone < 1) { ctx.save(); ctx.globalAlpha = 1; ctx.translate(mx, top + T0 * M); ctx.scale(z, z); ctx.drawImage(cutout(face), -.487 * M, y - top - T0 * M, M, M); ctx.restore(); }
  }
  ctx.restore();
  if (t > WORD - 2) { // GOALS, letter by letter out of a line
    ctx.save(); ctx.translate(sx * u, sy * u); ctx.globalAlpha = 1 - soft(back / (BACK * .45)); ctx.beginPath(); ctx.rect(F.x, low - word * .78, F.w, word * .84); ctx.clip(); ctx.fillStyle = NAVY; ctx.font = `${word}px "Lama Exp",sans-serif`; ctx.textAlign = 'left';
    const full = ctx.measureText('GOALS').width; [...'GOALS'].forEach((c, i) => { const q = ease((t - WORD - i * 1.6) / 9); ctx.fillText(c, cx - full / 2 + ctx.measureText('GOALS'.slice(0, i)).width, low + (1 - q) * word); }); ctx.restore();
  }
  { // 1000: each digit falls onto the picture. On the way back the same number shrinks into its place in the box
    const q = inOut(back / BACK), s = Math.exp(mix(Math.log(size), Math.log(114), q)), x0 = mix(cx, bar.mid, q) + sx * u, y0 = mix(base, 1461, q) + sy * u, bump = 1 + .05 * wave(t - LANDS[3], 4, .6); let x = -wideOf(1000) / 2;
    ctx.fillStyle = NAVY; ctx.font = numFont(s); ctx.textAlign = 'center';
    [1, 0, 0, 0].forEach((c, i) => { const w = adv(c), m = x + w / 2; x += w; const p = clamp((t - LANDS[i] + 6) / 6, 0, 1); if (p <= 0) return; const z = (1 + 2.6 * (1 - p * p)) * bump; ctx.save(); ctx.globalAlpha = Math.min(1, p * 1.4); ctx.translate(x0 + m * s / 114 * bump, y0 - s * .37); ctx.scale(z, z); ctx.fillText(c, 0, s * .37); ctx.restore(); });
  }
  LANDS.forEach((l, i) => { // the shock of each digit
    const q = (t - l) / (i === 3 ? 20 : 12); if (q <= 0 || q >= 1) return; const m = i === 3 ? cx : cx + (-wideOf(1000) / 2 + adv(1) + (i ? (i - .5) * adv(0) : -adv(1) / 2)) * size / 114; ctx.save(); ctx.globalAlpha = (1 - q) * .9; ctx.strokeStyle = '#fff'; ctx.lineWidth = (1 - q) * size * (i === 3 ? .16 : .07); ctx.beginPath(); ctx.arc(m, base - size * .37, ease(q) * size * (i === 3 ? 3.2 : 1.1), 0, 7); ctx.stroke(); ctx.restore();
  });
  const q = (t - WORD - 14) / 20; // one shine across the finished picture
  if (q > 0 && q < 1 && back <= 0) { const wd = F.w * .45, x = F.x - wd * 1.6 + (F.w + wd * 2.6) * soft(q), s = ctx.createLinearGradient(x, F.y, x + wd, F.y + wd * .4); s.addColorStop(0, 'rgba(255,255,255,0)'); s.addColorStop(.5, 'rgba(255,255,255,.7)'); s.addColorStop(1, 'rgba(255,255,255,0)'); ctx.fillStyle = s; ctx.fillRect(F.x, F.y, F.w, F.h); }
  ctx.restore();
  if (back > BACK * .55) small(back - BACK * .55);
  const flash = Math.max(Math.exp(-t / 3.2), t > LANDS[3] ? .75 * Math.exp(-(t - LANDS[3]) / 3) : 0); if (flash > .01) { ctx.fillStyle = `rgba(255,255,255,${flash})`; ctx.fillRect(F.x, F.y, F.w, F.h); }
}
