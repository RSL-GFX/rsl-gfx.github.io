// The match scoreboard, redrawn from m27's template (1080 x 1920, 25 fps, "scorebored.mov"). f, d and end are frames of that template.
// In: the measured movement. It leaves with a cut, as m27 asked.
import { clamp } from './core.js?v=1798118368';
import { adv, ease, numFont, soft } from './counter.js?v=1798118368';

export const IN = 46, SETTLE = 24, FIRST = 18; // frames: until everything stands still, the time a new score needs, and the frame at which the clock starts
const Y0 = 286, Y1 = 374, MID = 540, TILE = 96, CUT = 16, NAVY = '#111925'; // the bar from top to bottom, the club tiles and their round corners
export const BOX = { x: 250.5, y: 268, w: 579, h: 174 }; // everything it covers

// one number per original frame
const POP = [0, .0055, .0298, .0907, .2097, .3261, .4055, .4605, .5007, .5304, .5543, .5726, .5881, .5985, .6065, .6122, .6165, .6187, .62, .6206]; // the white petals. The other layers follow, each two frames later
const TURN = [120, 120, 118.91, 113.64, 100.11, 76.71, 56.82, 43.28, 33.49, 26.13, 20.26, 15.63, 11.9, 8.81, 6.3, 4.46, 2.9, 1.82, .92, .38, .07, 0]; // how far the petals still have to turn, from frame 21
const WIDE = [48, 48.4, 50.5, 59.4, 81.75, 125.6, 169.3, 199.3, 220.45, 236.3, 248.4, 258.1, 265.75, 271.9, 276.9, 280.9, 283.95, 286.35, 288, 289.2, 289.4, 289.5]; // half the width of the bar, from frame 21
const SEEN = [0, .1, .32, .64, .787, .873, .93, .963, .985, .996, 1]; // the score, from frame 27
const REST = [15, 13.8, 11.7, 9.98, 8.65, 7.78, 7.04, 6.52, 6.2, 5.87, 5.61, 5.44, 5.25, 5.11, 5, 4.93, 4.89, 4.86, 4.84, 4.83, 4.82, 4.8, 4.71, 4.38, 3.98, 3.55, 3.2, 2.85, 2.42, 2.05, 1.76, 1.55, 1.42, 1.25, 1.12, .98, .87, .79, .7, .62, .52, .41, .33, .23, .17, .11, .07, .04, .02, .01, 0]; // how far below its place it still is, from frame 28
const DROP = [67.5, 67.3, 65.4, 62.9, 51.4, 39.3, 30.85, 24.45, 19.65, 15.8, 12.5, 9.9, 7.85, 5.96, 4.45, 3.2, 2.2, 1.4, .9, .4, .1, 0]; // the clock behind the bar, from frame 30

// ---------- the clock ----------
// "31:45", "31" or "90+3" -> seconds, or null
export function seconds(s) {
  const m = /^\s*(\d{1,3})\s*(?:[:.]\s*(\d{1,2})|\+\s*(\d{1,2}))?\s*'?\s*$/.exec(s || ''); if (!m) return null;
  return (+m[1] + (+m[3] || 0)) * 60 + Math.min(59, +m[2] || 0);
}
export const clockText = s => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
// What the board says at frame f. The score and the clock know nothing of each other: goals = [{f, h, a}] = the score from there on, times = [{f, clock}] = the clock jumps there and runs on. Both in order.
// scoreWas and clockWas are what stood there before the last change, and the frame it came at.
export function stateAt({ h, a, clock, goals, times, start = FIRST, sync = null }, f) { // start = the frame at which the clock starts, sync = the frame at which it shows `clock`: before that it counts up to it
  let from = sync ?? start, base = clock, s = { h, a }, scoreWas = null, clockWas = null; const time = to => Math.max(0, Math.floor(base + (from === sync ? to - from : Math.max(0, to - from)) / 25 + 1e-6));
  for (const m of goals) if (m.f <= f) { scoreWas = { ...s, f: m.f }; s = { h: m.h, a: m.a }; }
  for (const m of times) if (m.f <= f) { clockWas = { clock: time(m.f), f: m.f }; base = m.clock; from = m.f; }
  return { ...s, clock: time(f), scoreWas, clockWas };
}
// the clock at frame f with its fraction, for cutting a scoreboard in two
export const exactAt = ({ clock, times, start = FIRST, sync = null }, f) => { const m = times.filter(m => m.f <= f).pop(); return Math.max(0, m ? m.clock + (f - m.f) / 25 : sync !== null ? clock + (f - sync) / 25 : clock + Math.max(0, f - start) / 25); };
function clockFace(ctx, s, y) { // only the last digit moves from second to second, the rest stands still
  const [m, sec] = clockText(s).split(':'), size = 40, z = size / 114, slot = adv(0) * z, dot = 13, gap = 1.5, mw = [...m].reduce((w, c) => w + adv(c) * z + gap, 0), all = mw + dot + adv(sec[0]) * z + gap + slot, fit = Math.min(1, 172 / all);
  ctx.save(); ctx.translate(MID, y); ctx.scale(fit, fit); ctx.fillStyle = '#fff'; ctx.font = numFont(size); let x = -all / 2; ctx.textAlign = 'left';
  for (const c of m) { ctx.fillText(c, x, 0); x += adv(c) * z + gap; }
  ctx.beginPath(); for (const q of [-5, -20]) { ctx.moveTo(x + dot / 2 + 4, q); ctx.arc(x + dot / 2, q, 4, 0, 7); } ctx.fill(); x += dot;
  for (const c of sec) { ctx.fillText(c, x, 0); x += adv(c) * z + gap; }
  ctx.restore();
}

// ---------- the score ----------
const SIZE = 111.4, ROOM = 124, BASE = 358.7;
function goals(ctx, n, x, y, a) {
  if (a <= .003) return; const w = [...String(n)].reduce((s, c) => s + adv(c), 0) * SIZE / 114, s = SIZE * Math.min(1, ROOM / w);
  ctx.globalAlpha = a; ctx.font = numFont(s); ctx.textAlign = 'center'; ctx.fillText(n, x, y - (SIZE - s) * .367);
}
function flip(ctx, from, to, x, y, d) { // a small dip, then the old number leaves upwards and the new one comes from below
  const roll = q => { if (q < 5) return -.12 * soft(q / 5); const z = clamp((q - 5) / 12, 0, 1) - 1; return -.12 + 1.12 * (1 + 2.6 * z ** 3 + 1.6 * z * z); }, u = roll(d), v = u - roll(d - .5), P = 84, n = clamp(Math.ceil(Math.abs(v) * P / 3), 1, 20);
  ctx.save(); ctx.beginPath(); ctx.rect(x - 80, Y0 - 24, 160, Y1 - Y0 + 24); ctx.clip();
  for (let i = 0; i < n; i++) { const w = u - v * i / n, k = n === 1 ? 1 : 1.5 / n; goals(ctx, from, x, y - w * P, k * clamp(1.25 - 1.5 * Math.max(0, w), 0, 1)); if (w > 0) goals(ctx, to, x, y + (1 - w) * P, k * clamp(1.25 - 1.5 * (1 - w), 0, 1)); }
  ctx.restore();
}

// ---------- all of it ----------
// home, away = {color, img, q}: the club's colour, its badge and the size it is drawn at. emblem = the four layers of the league's emblem, back to front
// still = it carries on from the scoreboard before it, so it is there at once
export function drawScore(ctx, { state, f, still, home, away, emblem, at }) {
  if (f <= 0 && !still) return; const e = still ? 999 : f, S = stateAt(state, f), was = S.scoreWas, then = S.clockWas, d = was ? f - was.f : 99, c = then ? f - then.f : 99, scored = was && (was.h !== S.h || was.a !== S.a);
  ctx.textBaseline = 'alphabetic'; ctx.letterSpacing = '0px'; ctx.direction = 'ltr';
  const half = at(WIDE, e - 21), L = MID - half, R = MID + half;
  if (e > 30) { // the clock comes down from behind the bar
    const up = at(DROP, e - 30); ctx.save(); ctx.beginPath(); ctx.rect(L, Y1 - 1, R - L, 100); ctx.clip(); ctx.fillStyle = NAVY; ctx.beginPath(); ctx.roundRect(442, Y0 + 20 - up, 196, 441.1 - Y0 - 20, [0, 0, 20, 20]); ctx.fill();
    clockFace(ctx, c < 14 ? then.clock + (S.clock - then.clock) * soft(c / 14) : S.clock, 425.6 - up); ctx.restore();
  }
  if (e > 21) {
    const g = ctx.createLinearGradient(0, Y0, 0, 361); g.addColorStop(0, '#354665'); g.addColorStop(1, '#131924'); ctx.fillStyle = g; ctx.beginPath(); ctx.roundRect(L, Y0, R - L, Y1 - Y0, [CUT, CUT, 0, 0]); ctx.fill();
    if (scored && d < 22) { ctx.save(); ctx.clip(); const q = d / 22, x = MID + (S.h !== was.h ? -1 : 1) * (soft(q) * 420 - 60), s = ctx.createLinearGradient(x - 90, 0, x + 90, 0); s.addColorStop(0, 'rgba(255,255,255,0)'); s.addColorStop(.5, `rgba(255,255,255,${.5 * (1 - q)})`); s.addColorStop(1, 'rgba(255,255,255,0)'); ctx.fillStyle = s; ctx.fillRect(L, Y0, R - L, Y1 - Y0); ctx.restore(); } // light that runs to the side that scored
    const seen = at(SEEN, e - 27), y = BASE + at(REST, e - 28); ctx.fillStyle = '#fff';
    if (seen > 0) for (const [k, x] of [['h', 417], ['a', 662.8]]) if (was && was[k] !== S[k] && d < 18) flip(ctx, was[k], S[k], x, y, d); else goals(ctx, S[k], x, y, seen);
    ctx.globalAlpha = 1;
    for (const [c, x, r] of [[home, L, [CUT, 0, CUT, 0]], [away, R - TILE, [0, CUT, 0, CUT]]]) { ctx.fillStyle = c.color; ctx.beginPath(); ctx.roundRect(x, Y0, TILE, Y1 - Y0, r); ctx.fill(); const q = c.q / Math.max(c.img.width, c.img.height), w = c.img.width * q, h = c.img.height * q; ctx.drawImage(c.img, x + TILE / 2 - w / 2, (Y0 + Y1) / 2 - h / 2, w, h); }
  }
  const turn = -(at(TURN, e - 21) + (scored ? 3 * at(TURN, d * .75) * (d < 30 ? 1 : 0) : 0)) * Math.PI / 180; // the petals make a whole turn when there is a goal
  emblem.forEach((p, i) => { const s = at(POP, e - 2 * i) * (i === 3 ? .963 : i ? .994 : 1); if (s < .003) return; ctx.save(); ctx.translate(540.45, 329.7); if (i < 2) ctx.rotate(turn); ctx.scale(s, s); ctx.drawImage(p, -110, -93.5, 220, 187); ctx.restore(); });
}
