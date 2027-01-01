// Motion graphics: the league's templates, redrawn live on every frame, so names and clubs can be edited and the movement is the original one at any frame rate.
// A graphic on the timeline: {id, tpl, at, dur, v: {field: value}, size, pos: {fmt: {part: {x, y}}}}. at and dur are timeline seconds.
// "Of the week" is an intro and one or more name tags, each a graphic of its own. The ones that were added together share `set`.
// The original is 1080 x 1920; every part is drawn in those pixels and then scaled and placed for the size of the video.
import { clamp, clipStart } from './core.js?v=1798817016';
import { M, PLATE } from './graphics-data.js?v=1798817016';
import { drawCounter, forget, IN, SETTLE } from './counter.js?v=1798817016';
import * as B from './score.js?v=1798817016';
import { FULL, LEAST } from './thousand.js?v=1798817016';

export const CLUBS = [ // the colour behind the badge, same as in the GFX studio
  ['ahl', 'Al Ahli', '#009753'], ['ett', 'Al Ettifaq', '#056049'], ['fai', 'Al Faisaly', '#812726'], ['fat', 'Al Fateh', '#0025FF'], ['fay', 'Al Fayha', '#E87400'], ['haz', 'Al Hazem', '#FDBC00'],
  ['hil', 'Al Hilal', '#002CE5'], ['itt', 'Al Ittihad', '#FFF114'], ['kha', 'Al Khaleej', '#FCC805'], ['kho', 'Al Kholood', '#8B002A'], ['nas', 'Al Nassr', '#FFE400'], ['qad', 'Al Qadsiah', '#E21B1B'],
  ['riy', 'Al Riyadh', '#FF0000'], ['sha', 'Al Shabab', '#F2F2F2'], ['taa', 'Al Taawoun', '#FBDD00'], ['abh', 'Abha', '#1B457A'], ['dir', 'Al Diriyah', '#012B2A'], ['neo', 'NEOM', '#00AAE5'],
];
const FPS = 25, INTRO = 55, CARD = 49, TAG = 119, HOLD = 60; // frames: the intro lasts INTRO, the first name tag starts at CARD, lasts TAG and can stay longer at HOLD
const isAr = t => /[\u0600-\u06FF]/.test(t || '');
const upper = t => (t || '').trim().toUpperCase();

// ---------- pictures and fonts ----------
// The pictures in gfx/ are three times the size they are shown at in the original, so they stay sharp when scaled.
const pics = new Map(), waiting = new Map();
function need(path) {
  if (pics.has(path)) return null;
  if (!waiting.has(path)) waiting.set(path, (async () => { const r = await fetch(new URL(path + '?v=3', import.meta.url)); if (!r.ok) throw new Error('A motion graphic could not be loaded. Check the connection and try again.'); pics.set(path, await createImageBitmap(await r.blob())); })().finally(() => waiting.delete(path)));
  return waiting.get(path);
}
const pic = n => pics.get(`../gfx/${n}.webp`), crest = c => c ? `../../assets/logos/${c}_c.png` : '../bugs/icon.png';
let fonts = null;
const loadFonts = () => fonts = fonts || Promise.all([document.fonts.load('90px "Lama Cond"', 'Aa'), document.fonts.load('90px "Lama Cond"', 'ا'), document.fonts.load('90px "Lama Num"', '1'), document.fonts.load('27px "Lama Exp"', 'A')]).then(forget).catch(e => { fonts = null; throw e; });
const paths = g => { // everything a graphic is made of
  if (g.tpl === 'goals') return ['../gfx/ronaldo.webp', ...(isBig(g) ? ['../gfx/ronaldo_big.webp'] : [])];
  if (g.tpl === 'score') return [...'abcd'].map(n => `../gfx/emblem_${n}.webp`).concat(crest(g.v.home), crest(g.v.away));
  const a = g.v.award;
  return ['../gfx/pattern.webp', crest(g.v.club), ...(a ? ['strip_' + a, `${a}_1`, `${a}_2`, `${a}_3`, 'emblem_a', 'emblem_b', 'emblem_c', 'emblem_d', ...(a === 'assist' ? [] : ['sponsor_' + a])].map(n => `../gfx/${n}.webp`) : [])];
};
let lettersIn = false;
export const isReady = g => lettersIn && paths(g).every(p => pics.has(p));
export const prepare = list => Promise.all([loadFonts().then(() => { lettersIn = true; }), ...list.flatMap(paths).map(need).filter(Boolean)]);

// ---------- movement ----------
// The value between two measured frames, on a smooth curve that never overshoots.
function at(a, f) {
  if (f <= 0) return a[0]; if (f >= a.length - 1) return a[a.length - 1];
  const i = Math.floor(f), x = f - i; if (x < 1e-6) return a[i];
  const d = k => k < 0 || k >= a.length - 1 ? null : a[k + 1] - a[k], d1 = d(i), d0 = d(i - 1) ?? d1, d2 = d(i + 1) ?? d1;
  const m = (p, q) => p * q <= 0 ? 0 : 2 * p * q / (p + q), m0 = m(d0, d1), m1 = m(d1, d2);
  return a[i] + x * (m0 + x * (3 * d1 - 2 * m0 - m1 + x * (m0 + m1 - 2 * d1)));
}
const LETTERS = [0, .05, .12, .28, .47, .56, .66, .72, .77, .82, .835, .85, .88, .92, .96, 1]; // share of the name that is typed in, frame by frame
const rgb = (c, k = 1) => `rgb(${c.map(v => Math.min(255, Math.round(v * k))).join(',')})`;

function card(ctx, award, f) { // the title that comes first, f = frame
  const D = M[award], E = M.emblem; if (f <= 0 || f >= 55) return;
  const w = at(D.w, f), top = at(D.top, f), h = at(D.h, f), mask = at(D.mask, f), L = 540 - w / 2;
  if (f < 51 && w > .5 && top < mask) {
    ctx.save(); ctx.beginPath(); ctx.rect(0, top - 2, 1080, mask - top + 2); ctx.clip();
    ctx.beginPath(); ctx.roundRect(L, top, w, h, w * (award === 'assist' ? .045 : .07)); ctx.clip();
    const o = award === 'assist' ? .17 : 0, q = w / 2.69, g = ctx.createLinearGradient(L - o * q, top - 1.3 * o * q, L + (2.3 - o) * q, top + 1.3 * (2.3 - o) * q);
    [1, .845, .651, .489, .357, .252, .169, .107, .06, .034, .012, 0].forEach((t, i) => g.addColorStop(i ? (.2 * i) / 2.3 : .03, rgb([19 + 44 * t, 25 + 58 * t, 36 + 83 * t])));
    ctx.fillStyle = g; ctx.fillRect(L, top, w, h);
    const s = at(D.s, f);
    D.words.forEach((b, i) => ctx.drawImage(pic(`${award}_${i + 1}`), 540 + b[0] * s, at(D['y' + (i + 1)], f) + b[1] * s, b[2] * s, b[3] * s));
    if (D.sp) { const y = at(D.sp, f), b = D.spImg, k = w / b[4]; ctx.fillStyle = '#fff'; ctx.fillRect(L, y, w, 900); ctx.drawImage(pic('sponsor_' + award), 540 + b[0] * k, y + b[1] * k, b[2] * k, b[3] * k); }
    ctx.restore();
  }
  const cy = at(D.cy, f), turn = at(E.rot, f);
  for (const n of 'abcd') { const s = at(E[n], f); if (s < .003) continue; ctx.save(); ctx.translate(540, cy); if (n !== 'd') ctx.rotate(turn); ctx.scale(s, s); ctx.drawImage(pic('emblem_' + n), -E.w / 2, -E.h / 2, E.w, E.h); ctx.restore(); }
}

const NAME = 90, NAME_X = 271.2;
const nameFont = () => `${NAME}px "Lama Cond",sans-serif`;
let ruler = null;
function nameWidth(name) { ruler = ruler || new OffscreenCanvas(8, 8).getContext('2d'); ruler.font = nameFont(); ruler.letterSpacing = isAr(name) ? '0px' : '-1.5px'; return ruler.measureText(name).width; }
const written = new Map();
function nameArt(name, n, k) { k = Math.max(1, k * 2); // the first n letters. The template uses a slightly lighter cut of the font than ours, so a hair is taken off the edge.
  const key = `${name}|${n}|${k.toFixed(3)}`; if (written.has(key)) return written.get(key);
  const cv = new OffscreenCanvas(Math.ceil((nameWidth(name) + 40) * k), Math.ceil(150 * k)), c = cv.getContext('2d', { willReadFrequently: true }), ar = isAr(name), t = ar ? name : name.slice(0, n);
  c.scale(k, k); c.font = nameFont(); c.letterSpacing = ar ? '0px' : '-1.5px'; c.direction = ar ? 'rtl' : 'ltr'; c.textAlign = 'left'; c.fillStyle = '#fff'; c.fillText(t, 10, 110);
  if (!ar) { c.globalCompositeOperation = 'destination-out'; c.lineWidth = 1.7; c.miterLimit = 3; c.strokeText(t, 10, 110); }
  if (written.size > 80) written.clear(); written.set(key, cv); return cv;
}
const tagWidth = v => Math.max(NAME_X + nameWidth(tagName(v)) + 55.4 - 77.9, 280);
const tagName = v => upper(v.name) || 'PLAYER';
let shade = null;
function tag(ctx, award, v, f, end, k) { // the name tag, f = frame, end = frames until it is gone
  const T = M[award || 'assist'].tag, into = f < HOLD, back = TAG - end; if (f <= 0 || end <= 0) return;
  const pick = (a, b) => into && back < HOLD ? at(T[a], f) : at(T[b], Math.max(0, back - HOLD));
  const full = 77.9 + tagWidth(v), bot = award ? pick('bin', 'bout') : 1437.8 + 32, top = bot - 144;
  const size = Math.min(at(M.badge.in, f), back > 99 ? at(M.badge.out, back - 100) : 1), open = clamp(pick('win', 'wout'), 0, 1), right = 235 + (full - 235) * open;
  if (award && open > .9 && f > 30 && back < 95) { const s = pick('sin', 'sout'), p = pic('strip_' + award); ctx.save(); ctx.beginPath(); ctx.rect(0, 0, 1080, top + 40); ctx.clip(); ctx.drawImage(p, 75, s - 1.8, p.width / 3, p.height / 3); ctx.drawImage(p, 0, p.height - 3, p.width, 1, 75, s - 2.8 + p.height / 3, p.width / 3, 6); ctx.fillStyle = '#fff'; ctx.fillRect(award === 'goal' ? 78.9 : 77.2, s + 40, 60, 60); ctx.restore(); }
  if (open > .0005) {
    ctx.save(); ctx.beginPath(); ctx.roundRect(77.9, top, right - 77.9, 144, [29, 26, 26, 0]); ctx.clip();
    const move = right - full, ramp = (c, dx, dy, m) => { const g = c.createLinearGradient(dx + (400 + move) / 1.64, dy - .8 * (400 + move) / 1.64, dx + (740 + move) / 1.64, dy - .8 * (740 + move) / 1.64); for (const [u, q] of PLATE) g.addColorStop((u - 400) / 340, rgb(q, m)); return g; };
    ctx.fillStyle = ramp(ctx, 0, top, 1); ctx.fillRect(77.9, top, right - 77.9, 144);
    shade = shade || new OffscreenCanvas(400, 288); const c = shade.getContext('2d', { willReadFrequently: true }), px = 600 + (full - 866.15) / 2; // the league pattern, a little lighter than the plate
    c.setTransform(2, 0, 0, 2, 0, 0); c.globalCompositeOperation = 'copy'; c.fillStyle = ramp(c, -px, 0, 1.3); c.fillRect(0, 0, 200, 144); c.globalCompositeOperation = 'destination-in'; c.drawImage(pic('pattern'), 0, 0, 200, 144);
    ctx.drawImage(shade, px, top, 200, 144);
    const name = tagName(v), n = into && back < HOLD ? Math.ceil(name.length * at(LETTERS, f - 16 - ((award === 'save' ? 1.25 : award === 'goal' ? .25 : 0))) - 1e-6) : name.length;
    if (n > 0) { const a = nameArt(name, n, k); const z = Math.max(1, k * 2); ctx.drawImage(a, NAME_X - 10, bot - 141.5, a.width / z, a.height / z); }
    ctx.restore();
  }
  if (size > .004) {
    const club = CLUBS.find(c => c[0] === v.club), img = pics.get(crest(v.club));
    ctx.save(); ctx.translate(156.5, bot - 72); ctx.scale(size, size); ctx.beginPath(); ctx.roundRect(-78.6, -72, 157.2, 144, [28, 0, 28, 0]); ctx.fillStyle = club ? club[2] : '#3F5378'; ctx.fill();
    const q = (club ? 157 : 112) / Math.max(img.width, img.height); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(img, -img.width * q / 2 - .5, -img.height * q / 2 - .75, img.width * q, img.height * q); ctx.restore();
  }
}

// ---------- templates ----------
const PLACE = { // where each part goes: the card by its middle, the tag by its lower left corner, both as a share of the frame. k = scale
  '9x16': { k: 1, score: [.5, 268 / 1920], goals: [541 / 1080, 1495 / 1920], card: [.5, 1010.48 / 1920], tag: [77.9 / 1080, 1469.8 / 1920] }, '4x5': { k: .9, score: [.5, 194 / 1350], goals: [.5, .95], card: [.5, .5], tag: [.0556, .95] }, '1x1': { k: .8, scoreK: .9, score: [.5, 156 / 1080], goals: [.5, .944], card: [.5, .5], tag: [.0556, .944] }, '16x9': { k: .8, goals: [372 / 1920, 1052 / 1080], card: [.5, .5], tag: [52 / 1920, 1052 / 1080] } /* the club badge and the counter cover the RSL logo that is in the corner of the clips: x 62 to 145, y 961 to 1038. The scoreboard stands right below the one of the broadcast, which ends at y 148 of 1080, as in the original 9:16 */,
};
const AWARD_FIELD = { k: 'award', label: 'Award', type: 'pick', pick: [['goal', 'Goal'], ['assist', 'Assist'], ['save', 'Save']], def: 'goal' };
const NAME_FIELD = { k: 'name', label: 'Player', type: 'text', def: '', hint: 'Player name' }, CLUB_FIELD = { k: 'club', label: 'Club', type: 'club', def: '' };
export const TEMPLATES = {
  week: { label: 'Of the week', about: 'An intro and a name tag' }, // on the timeline it becomes the next two
  intro: { label: 'Intro', about: 'The title of the award', fields: [AWARD_FIELD], dur: INTRO / FPS, min: INTRO / FPS, still: 1.5, fixed: true },
  tag: { label: 'Name tag', about: 'The award, the badge and the name', fields: [AWARD_FIELD, NAME_FIELD, CLUB_FIELD], dur: TAG / FPS, min: (TAG - 24) / FPS, still: 2.14 },
  goals: { label: 'Career goals', about: 'The Ronaldo counter', fields: [{ k: 'start', label: 'Goals before this one', type: 'number', def: '991' }], dur: 7, min: (2 * IN + SETTLE + 6) / FPS, still: 1.6, hits: [3] },
  score: { label: 'Scoreboard', about: 'Clubs, score and minute', fields: [{ k: 'home', label: 'Home club', type: 'club', def: '', half: 1 }, { k: 'away', label: 'Away club', type: 'club', def: '', half: 1 }, { k: 'h', def: '0', hide: true }, { k: 'a', def: '0', hide: true }, { k: 'clock', label: 'Minute at the goal', type: 'text', def: '', hint: '77:25' }], dur: 8, min: 0.4, still: 2.2, marks: true },
  // not offered on the page for now: m27 is sending another design. Kept so drafts that have one still open.
  name: { label: 'Name tag', about: 'Badge and name only', fields: [NAME_FIELD, CLUB_FIELD], dur: 4, min: 2.6, still: 1.5 },
};
export const fits = (tpl, fmt) => tpl !== 'score' || fmt !== '16x9'; // the scoreboard is for the cropped sizes only: a 16:9 clip has the broadcast's own
export const minDur = g => TEMPLATES[g.tpl].min + (g.hits && isBig(g) ? (LEAST - SETTLE) / FPS : 0);
// The counter: g.hits are the moments a goal goes in, in seconds from the start of the graphic. They are kept as they were set; what is used stays clear of the way in and out.
export const goalsBefore = g => clamp(Math.round(+g.v.start) || 0, 0, 9998);
export const isBig = g => goalsBefore(g) < 1000 && goalsBefore(g) + g.hits.length >= 1000; // goal 1000 is in it, which has its own full-screen moment
export const hitRange = (g, n) => [IN / FPS, g.dur - (IN + (n === 1000 ? LEAST : SETTLE)) / FPS];
export const hitsOf = g => (g.hits || []).map((t, i) => ({ i, t })).sort((p, q) => p.t - q.t).map((h, k) => { const n = goalsBefore(g) + k + 1, [a, b] = hitRange(g, n); return { ...h, n, t: clamp(h.t, a, Math.max(a, b)) }; });
// The graphic gets longer where it has to, so that every change has the time it needs.
export function fit(g, total) {
  const end = Math.max(...g.hits.map(t => t).sort((p, q) => p - q).map((t, k) => t + (IN + (goalsBefore(g) + k + 1 === 1000 ? FULL : SETTLE)) / FPS));
  return { ...g, dur: Math.max(g.dur, minDur(g), Math.min(end, total - g.at)) };
}
// The goal goes in at second t of the timeline.
export function setHit(g, i, t, total) {
  const at = clamp(Math.min(g.at, t - IN / FPS), 0, g.at), hits = g.hits.map(h => h + g.at - at); hits[i] = t - at;
  return fit({ ...g, at, dur: endOf(g) - at, hits }, total);
}
// A scoreboard can be cut, and there can be several. g.on = there is one before it in the video (`inOrder`): only the first one comes in with a movement, the others are there at once. g.tick = the part of a second its clock starts at.
// The scoreboard: g.marks are its changes, in seconds from the start of the graphic. A goal is {t, h, a}, the new score. A new minute is {t, clock}. They never touch each other and have a track each on the timeline.
const whole = x => clamp(Math.round(+x) || 0, 0, 99);
export const isTime = m => !('h' in m);
const first = g => g.on ? 0 : B.IN / FPS; // the earliest moment for a change
export const marksOf = g => { const a = first(g), b = Math.max(a, g.dur - 1 / FPS); return (g.marks || []).map((m, i) => ({ ...m, i })).sort((p, q) => p.t - q.t).map(m => ({ ...m, t: clamp(m.t, a, b) })); };
// The minute belongs to the goal: g.v.clock is what the clock shows when the score changes, and it counts up to it. As long as nothing is typed it runs from zero.
export const goalOf = g => { const all = marksOf(g), m = all.find(m => !isTime(m) && isGoal(g, m)) || all.find(m => !isTime(m)); return m && !all.some(q => isTime(q) && q.t < m.t && B.seconds(q.clock) !== null) ? m : null; };
const clockFrom = (g, exact) => ({ v: { ...g.v, clock: B.clockText(exact) }, tick: exact - Math.floor(exact) });
const timed = g => B.seconds(g.v.clock) !== null && goalOf(g);
const zero = g => goalOf(g) ? goalOf(g).t * FPS : g.on ? 0 : B.FIRST; // the frame g.v.clock belongs to
// The goal came, went or is another one: the clock keeps running as it did. Only a minute that was typed (g.own) before there was a goal is meant for that goal.
export const startsAt = (g, sec) => ({ ...g, ...clockFrom(g, sec + zero(g) / FPS) }); // a clock that says sec as the scoreboard comes
const moved = (was, g) => was.own || !timed(was) ? g : { ...g, ...clockFrom(g, B.exactAt(board(was), (g.at - was.at) * FPS + zero(g))) }; // the goal is moved: a minute that was not typed keeps running as it did
export function resync(was, g) { if (!timed(was)) return g; const a = goalOf(was), b = goalOf(g); return (!a && !b) || (a && b && Math.abs(was.at + a.t - g.at - b.t) < 1e-3) || (!a && was.own) ? g : { ...g, ...clockFrom(g, B.exactAt(board(was), zero(g))) }; }
const board = g => { const all = marksOf(g).map(m => ({ ...m, f: m.t * FPS })); return { h: whole(g.v.h), a: whole(g.v.a), clock: (B.seconds(g.v.clock) ?? 0) + (g.tick || 0), ...(g.on ? { start: 0 } : {}), sync: timed(g) ? goalOf(g).t * FPS : null, goals: all.filter(m => !isTime(m)).map(m => ({ f: m.f, h: whole(m.h), a: whole(m.a) })), times: all.filter(isTime).map(m => ({ f: m.f, clock: B.seconds(m.clock) })).filter(m => m.clock !== null) }; };
export const boardAt = (g, t) => { const s = B.stateAt(board(g), (t - g.at) * FPS); return { h: String(s.h), a: String(s.a), clock: B.clockText(s.clock) }; };
export const secondsAt = g => B.exactAt(board(g), g.dur * FPS); // what the clock says as it leaves
export const markName = m => { if (!isTime(m)) return `${whole(m.h)}-${whole(m.a)}`; const s = B.seconds(m.clock); return s === null ? '?' : `${Math.floor(s / 60)}'`; };
// Drafts made before a template was split up: a scoreboard change that held both the score and the minute, and an intro with its name tag in one.
const synced = g => { // at first the minute was the one at the start, then only the one of a goal that changed the score. And the first scoreboard could start with any score (`held`)
  if (g.synced === 2) return g; const n = { ...g, synced: 2, ...(!g.synced && (whole(g.v.h) || whole(g.v.a)) ? { held: true } : {}) }, m = goalOf(n);
  return m && !(g.synced && isGoal(g, m)) && B.seconds(g.v.clock) !== null ? { ...n, ...clockFrom(n, B.exactAt({ ...board(n), sync: null }, zero(n))) } : n;
};
export const apart = g => g.marks ? [synced(withGoal({ ...g, marks: g.marks.flatMap(m => 'h' in m && 'clock' in m ? [{ t: m.t, h: m.h, a: m.a }, ...(B.seconds(m.clock) === null ? [] : [{ t: m.t, clock: m.clock }])] : [m]) }))] : g.tpl === 'week' ? [{ ...g, tpl: 'intro', set: g.id, dur: INTRO / FPS }, { ...g, id: g.id + 'n', tpl: 'tag', set: g.id, at: g.at + CARD / FPS, dur: Math.max((TAG - 24) / FPS, g.dur - CARD / FPS) }] : [g];
export function setMark(g, i, m, total) { // m.t is a second of the timeline
  const at = clamp(Math.min(g.at, m.t - first(g)), 0, g.at), marks = g.marks.map(q => ({ ...q, t: q.t + g.at - at })); marks[i] = { ...marks[i], ...m, t: m.t - at };
  return moved(g, { ...g, at, marks, dur: Math.max(endOf(g) - at, Math.min(marks[i].t + B.SETTLE / FPS, total - at)) });
}
// A change dragged by d seconds. Past the end the scoreboard gets longer with it.
export function moveMark(g, i, d, total) {
  const from = marksOf(g).find(m => m.i === i).t, a = first(g), t = clamp(from + d, a, Math.max(a, total - g.at - 1 / FPS));
  return moved(g, { ...g, marks: g.marks.map((m, j) => j === i ? { ...m, t } : m), dur: Math.max(g.dur, Math.min(t + B.SETTLE / FPS, total - g.at)) });
}
// Every scoreboard has a goal waiting on it, to be dragged to its moment. Until it is given another score it changes nothing.
export const withGoal = g => g.marks.some(m => !isTime(m)) ? g : { ...g, marks: [...g.marks, { t: Math.max(first(g), Math.min(first(g) + 1.2, g.dur / 2)), h: g.v.h, a: g.v.a }] };
export const isGoal = (g, m) => { const s = [{ h: g.v.h, a: g.v.a }, ...marksOf(g).filter(q => !isTime(q))], k = s.findIndex(q => q.i === m.i); return whole(s[k].h) !== whole(s[k - 1].h) || whole(s[k].a) !== whole(s[k - 1].a); };
// Another score at the start: the goals on it count on from there
const startAs = (g, h, a) => { const by = (v, d) => String(whole(whole(v) + d)), dh = whole(h) - whole(g.v.h), da = whole(a) - whole(g.v.a); return { ...g, v: { ...g.v, h: String(whole(h)), a: String(whole(a)) }, marks: g.marks.map(m => isTime(m) ? m : { ...m, h: by(m.h, dh), a: by(m.a, da) }) }; };
const boards = (list, g) => list.filter(q => q.marks && q.id !== g.id).sort((p, q) => p.at - q.at);
export const before = (list, g) => boards(list, g).filter(q => q.at < g.at).pop(); // the scoreboard before this one
export const spaceOf = (list, g, total) => { const next = boards(list, g).find(q => q.at > g.at), prev = before(list, g); return [Math.min(g.at, prev ? endOf(prev) : 0), Math.max(endOf(g), next ? next.at : total)]; }; // from where to where it can go: two never lie on top of each other
// The scoreboards of a video in order: only the first one comes in with a movement, and each starts with the score the one before ended with, or 0-0 when it is another match
export function inOrder(list) {
  const now = new Map(); let prev = null;
  for (const g of list.filter(g => g.marks).sort((p, q) => p.at - q.at)) {
    let n = !!g.on === !!prev ? g : { ...g, on: !g.on };
    if (!n.held || prev) { const s = prev && prev.v.home === n.v.home && prev.v.away === n.v.away ? boardAt(prev, endOf(prev)) : { h: '0', a: '0' }; if (whole(s.h) !== whole(n.v.h) || whole(s.a) !== whole(n.v.a)) n = startAs(n, s.h, s.a); }
    now.set(g.id, n); prev = n;
  }
  return list.map(g => now.get(g.id) || g);
}
// Cut at second t: the second part goes on with the score and the clock of that moment. They stay in the same place on the video (`set`).
export function cutBoard(list, g, t) {
  if (!g.marks || t < g.at + 0.2 || t > endOf(g) - 0.2) return null;
  const k = t - g.at, was = board(g), s = B.stateAt(was, k * FPS), set = g.set || g.id, all = marksOf(g), plain = ({ i, ...m }) => m;
  const a = withGoal({ ...g, set, dur: k, marks: all.filter(m => m.t < k).map(plain) }), b = withGoal({ ...g, id: newId(), set, at: t, dur: endOf(g) - t, on: true, own: false, v: { ...g.v, h: String(s.h), a: String(s.a) }, marks: all.filter(m => m.t >= k).map(m => ({ ...plain(m), t: m.t - k })) });
  return { list: list.flatMap(q => q.id === g.id ? [{ ...a, ...clockFrom(a, B.exactAt(was, zero(a))) }, { ...b, ...clockFrom(b, B.exactAt(was, k * FPS + zero(b))) }] : [q]), id: b.id };
}
// The start of a graphic moved to second at: the moments in it stay on their picture.
export const startAt = (g, at) => ({ at, dur: endOf(g) - at, ...(g.hits ? { hits: g.hits.map(h => h + g.at - at) } : {}), ...(g.marks ? { marks: g.marks.map(m => ({ ...m, t: m.t + g.at - at })) } : {}) });
const short = c => c ? c.toUpperCase() : '?';
export const titleOf = g => g.tpl === 'score' ? `${short(g.v.home)} ${(s => `${s.h}-${s.a}`)(boardAt(g, endOf(g)))} ${short(g.v.away)}` : g.tpl === 'goals' ? 'Ronaldo goals' : g.tpl === 'intro' ? { goal: 'Goal', assist: 'Assist', save: 'Save' }[g.v.award] + ' of the week' : 'Name' + (g.v.name.trim() ? ` · ${g.v.name.trim()}` : '');
const newId = () => 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
export function newGraphic(tpl, t, total, v = {}) {
  const T = TEMPLATES[tpl];
  return { id: newId(), tpl, at: clamp(t, 0, Math.max(0, total - T.dur)), dur: T.dur, v: { ...Object.fromEntries(T.fields.map(f => [f.k, f.def])), ...Object.fromEntries(Object.entries(v).filter(([k]) => T.fields.some(f => f.k === k))) }, size: 1, pos: {}, ...(T.hits ? { hits: [...T.hits] } : {}), ...(T.marks ? { marks: [], synced: 2 } : {}) };
}
// What a template puts on the timeline: one graphic, or the intro with the first name tag, which comes in as the intro goes
export function newGraphics(tpl, t, total, v) {
  if (tpl !== 'week') return [newGraphic(tpl, t, total, v)];
  const at = clamp(t, 0, Math.max(0, total - (CARD + TAG) / FPS)), a = newGraphic('intro', at, total, v), b = newGraphic('tag', at + CARD / FPS, total, v);
  return [{ ...a, set: a.id }, { ...b, set: a.id }];
}
// One more name for the same award, at second t, or after the name that is there already
export function nextName(list, g, t, total) {
  const all = list.filter(q => q.tpl === 'tag' && q.set === g.set).sort((p, q) => p.at - q.at); for (const q of all) if (t > q.at - 1 && t < endOf(q)) t = endOf(q);
  return { ...newGraphic('tag', t, total, { award: g.v.award }), set: g.set, size: all.length ? all[0].size : g.size, pos: all.length ? all[0].pos : g.pos };
}
// "Goal by Merih Demiral (1)" -> the award and the player, so there is less to type
export function guess(clipName) {
  const m = /^\s*(goal|assist|save)\w*\s+by\s+(.+?)\s*(?:\(\d+\))?\s*$/i.exec(clipName || ''); if (!m) return {};
  const w = m[2].split(/\s+/), i = w.findIndex((x, n) => n && /^(al|el|ben|van|de|da|bin)$/i.test(x)); return { award: m[1].toLowerCase(), name: (i > 0 ? w.slice(i) : w.slice(-1)).join(' ') };
}
export const endOf = g => g.at + g.dur;
export const onAt = (g, t) => t >= g.at && t < endOf(g);

const inks = new Map();
function badgeSize(img) { // the badges fill their pictures differently: none gets taller or wider than 71 on the scoreboard
  if (inks.has(img)) return inks.get(img); const n = 90, c = new OffscreenCanvas(n, n).getContext('2d', { willReadFrequently: true }); c.drawImage(img, 0, 0, n, n); const d = c.getImageData(0, 0, n, n).data; let x0 = n, x1 = 0, y0 = n, y1 = 0;
  for (let i = 0; i < n * n; i++) if (d[i * 4 + 3] > 127) { const x = i % n, y = i / n | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x + 1); y0 = Math.min(y0, y); y1 = Math.max(y1, y + 1); }
  const q = Math.min(104, 71 * n / Math.max(1, x1 - x0, y1 - y0)); inks.set(img, q); return q;
}

// The parts of a graphic that are on screen at second t, with their place in a W x H frame.
function parts(g, fmt, t, W, H) {
  const P = PLACE[fmt], k = (g.tpl === 'score' && P.scoreK || P.k) * g.size * Math.min(W, H) / 1080, f = (t - g.at) * FPS, own = g.pos[fmt] || {}, out = [];
  const edge = P.tag[0] * W; // the margin: nothing goes past it, and a long name makes the whole box smaller instead
  const put = (part, w, h, ax, ay, ox, oy, draw) => {
    const low = Math.min(edge, H * (1 - (part === 'card' ? P.tag : P[part])[1])), high = part === 'score' ? Math.min(edge, H * P.score[1]) : edge, q = own[part] || { x: P[part][0], y: P[part][1] }, s = Math.min(k, (W - 2 * edge) / w, (H - 2 * edge) / h);
    out.push({ part, x: clamp(q.x * W - ax * w * s, edge, W - edge - w * s), y: clamp(q.y * H - ay * h * s, high, H - low - h * s), top: high, bottom: H - low - h * s, w: w * s, h: h * s, k: s, ax, ay, ox, oy, draw });
  };
  if (g.tpl === 'goals') { put('goals', 800, 198, .5, 1, 141, 1297, (c, z, b) => drawCounter(c, { n: goalsBefore(g), hits: hitsOf(g).map(h => h.t * FPS), f, end: g.dur * FPS - f, k: z, face: pic('ronaldo'), big: pic('ronaldo_big'), at, frame: { x: 141 - b.x / z, y: 1297 - b.y / z, w: W / z, h: H / z } })); return out; }
  if (g.tpl === 'score') {
    if (!fits(g.tpl, fmt)) return out;
    const side = c => { const club = CLUBS.find(q => q[0] === c), img = pics.get(crest(c)); return { color: club ? club[2] : '#3F5378', img, q: club ? badgeSize(img) : 62 }; };
    put('score', B.BOX.w, B.BOX.h, .5, 0, B.BOX.x, B.BOX.y, c => B.drawScore(c, { state: board(g), f, still: g.on, home: side(g.v.home), away: side(g.v.away), emblem: [...'abcd'].map(n => pic('emblem_' + n)), at })); return out;
  }
  if (g.tpl === 'intro') { put('card', 534, 824, .5, .52, 273, 582, c => card(c, g.v.award, f)); return out; }
  const award = g.v.award || null; put('tag', tagWidth(g.v), award ? 192 : 144, 0, 1, 77.9, award ? 1277.8 : 1325.8, (c, z) => tag(c, award, g.v, f, g.dur * FPS - f, z));
  return out;
}
export const boxes = parts;
export const share = (b, x, y, W, H) => ({ x: (x + b.ax * b.w) / W, y: (y + b.ay * b.h) / H }); // a place on screen, as it is kept in pos
// How high a graphic stands in this size: 0 = as low as it goes, 1 = as high. null: it does not show in this size
const boxOf = (g, fmt, W, H) => parts(g, fmt, g.at + TEMPLATES[g.tpl].still, W, H).pop();
export const heightOf = (g, fmt, W, H) => { const b = boxOf(g, fmt, W, H); return b ? b.bottom > b.top ? clamp((b.bottom - b.y) / (b.bottom - b.top), 0, 1) : 0 : null; };
export const atHeight = (g, fmt, v, W, H) => { const b = boxOf(g, fmt, W, H); return b ? { ...g.pos, [fmt]: { ...g.pos[fmt], [b.part]: share(b, b.x, b.bottom - v * (b.bottom - b.top), W, H) } } : g.pos; };
export function drawGraphics(ctx, list, fmt, W, H, t) {
  for (const g of list) if (onAt(g, t) && isReady(g)) for (const b of parts(g, fmt, t, W, H)) { ctx.save(); ctx.imageSmoothingQuality = 'high'; ctx.translate(b.x, b.y); ctx.scale(b.k, b.k); ctx.translate(-b.ox, -b.oy); b.draw(ctx, b.k, b); ctx.restore(); }
}

// The clips changed: every graphic stays on the picture it was put on. If that part was cut away, it moves to what is left of the clip, or goes with it.
export function carryAlong(list, before, after) {
  return list.map(g => {
    let off = 0, c = before[before.length - 1];
    for (const q of before) { if (g.at < off + q.out - q.in - 1e-6) { c = q; break; } off += q.out - q.in; }
    const src = c.in + g.at - clipStart(before, before.indexOf(c)); let i = after.findIndex(q => q.v === c.v && src >= q.in - 1e-6 && src < q.out - 1e-6), to;
    if (i >= 0) to = clipStart(after, i) + src - after[i].in;
    else { i = after.findIndex(q => q.id === c.id); if (i < 0) return null; to = clipStart(after, i) + (src < after[i].in ? 0 : Math.max(0, after[i].out - after[i].in - g.dur)); }
    return Math.abs(to - g.at) < 1e-6 ? g : { ...g, at: to };
  }).filter(Boolean);
}
export const lanes = g => g.marks ? 2 : 1;
export function rows(list) { // graphics that overlap in time get their own row on the timeline, the scoreboard two. The names of an award lie below its intro
  const ends = [], row = new Map();
  for (const g of [...list].sort((a, b) => a.at - b.at)) { const free = r => !(ends[r] > g.at + 1e-6); let r = g.tpl === 'tag' && list.some(q => q.tpl === 'intro' && q.set === g.set) ? (row.get((list.find(q => q.tpl === 'intro' && q.set === g.set)).id) ?? 0) + 1 : 0; while (!free(r) || (lanes(g) > 1 && !free(r + 1))) r++; for (let k = 0; k < lanes(g); k++) ends[r + k] = endOf(g); row.set(g.id, r); }
  return { row, n: Math.max(0, ...[...row].map(([id, r]) => r + lanes(list.find(g => g.id === id)))) };
}
