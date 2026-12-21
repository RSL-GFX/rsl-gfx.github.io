// Crop and Cut: pure logic (no DOM). Timeline clips, ball path, camera path.
export const FORMATS = {
  '9x16': { label: '9:16', name: 'Reels / Stories', w: 1080, h: 1920 },
  '4x5': { label: '4:5', name: 'Feed', w: 1080, h: 1350 },
  '1x1': { label: '1:1', name: 'Square', w: 1080, h: 1080 },
  '16x9': { label: '16:9', name: 'Wide', w: 1920, h: 1080 },
};
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---------- timeline: ordered clips {id, in, out} in source seconds ----------
export const MIN_CLIP = 0.1;
let uid = 1;
export const newClip = (a, b) => ({ id: uid++, in: a, out: b });
export const totalLen = clips => clips.reduce((s, c) => s + c.out - c.in, 0);
export function locate(clips, t) { // timeline seconds -> {i, src}
  let off = 0;
  for (let i = 0; i < clips.length; i++) {
    const d = clips[i].out - clips[i].in;
    if (t < off + d || i === clips.length - 1) return { i, src: clips[i].in + clamp(t - off, 0, d), off };
    off += d;
  }
  return null;
}
export const clipStart = (clips, i) => totalLen(clips.slice(0, i));
export function splitAt(clips, t) {
  const p = locate(clips, t); if (!p) return clips;
  const c = clips[p.i];
  if (p.src - c.in < MIN_CLIP || c.out - p.src < MIN_CLIP) return clips;
  return [...clips.slice(0, p.i), newClip(c.in, p.src), newClip(p.src, c.out), ...clips.slice(p.i + 1)];
}
export const removeClip = (clips, id) => clips.length > 1 ? clips.filter(c => c.id !== id) : clips;
export function trimClip(clips, id, side, src, duration) {
  return clips.map(c => c.id !== id ? c : side === 'in'
    ? { ...c, in: clamp(src, 0, c.out - MIN_CLIP) } : { ...c, out: clamp(src, c.in + MIN_CLIP, duration) });
}

// ---------- crop window ----------
// Share of the source width and height that the output frame covers.
export function windowSize(W, H, fmt) {
  const ar = FORMATS[fmt].w / FORMATS[fmt].h;
  const w = Math.min(1, H * ar / W);
  return { w, h: Math.min(1, w * W / ar / H) };
}
export function cropRect(W, H, fmt, x) {
  const s = windowSize(W, H, fmt), cx = clamp(x, s.w / 2, 1 - s.w / 2);
  return { x: (cx - s.w / 2) * W, y: (1 - s.h) / 2 * H, w: s.w * W, h: s.h * H };
}

// ---------- shots ----------
export function shotsFromCuts(cuts, duration) {
  const e = [0, ...cuts.filter(c => c > 0.05 && c < duration - 0.05), duration], out = [];
  for (let i = 0; i + 1 < e.length; i++) out.push({ a: e[i], b: e[i + 1] });
  return out;
}
export function shotAt(shots, t) {
  for (let i = shots.length - 1; i > 0; i--) if (t >= shots[i].a - 1e-4) return i;
  return 0;
}

// ---------- pick the real ball out of the detections ----------
// samples: [{t, balls:[{x,y,w,p,grass}], people:[{x,y,w,h}], cam:{s,tx,ty}|null}], x/y/w as shares of the frame,
// one shot, sorted by time. cam = camera movement since the previous sample. Samples may be unevenly spaced;
// det === false marks a sample where the detector did not run.
// 1) Undo the camera movement, so things fixed in the stadium (penalty spot, ad boards) stand still: those count for little.
// 2) Best chain of detections: a ball moves continuously, so lone false hits lose.
export function linkBall(samples, o = {}) {
  const { maxGap = 1.6, maxSpeed = 1.3, missCost = 0.06, minScore = 1.1 } = o;
  let S = 1, TX = 0, TY = 0; const world = samples.map((s, k) => { // screen -> first frame of the shot
    if (k && s.cam) { S /= s.cam.s; TX -= S * s.cam.tx; TY -= S * s.cam.ty; }
    return { S, TX, TY };
  });
  const N = [], per = samples.map(() => []), ran = samples.filter(s => s.det !== false), share = new Map();
  // each sample counts for the time it covers, so a densely checked second is worth no more than a sparse one
  ran.forEach((s, i) => share.set(s, clamp(((ran[i + 1] || s).t - (ran[i - 1] || s).t) / 2 / 0.1, 0.2, 1.3)));
  samples.forEach((s, k) => s.balls.forEach(b => { const w = world[k], n = { k, t: s.t, x: b.x, y: b.y, p: b.p, X: b.x * w.S + w.TX, Y: b.y * w.S + w.TY, g: b.grass ?? 1 }; N.push(n); per[k].push(n); }));
  for (const n of N) {
    // follow this spot backwards and forwards for 3 s: does something keep showing up there, standing still in the stadium?
    let hit = 0, vis = 0;
    for (const dir of [-1, 1]) {
      let X = n.X, Y = n.Y, at = n.t;
      for (let k = n.k + dir; k >= 0 && k < samples.length; k += dir) {
        if (samples[k].det === false) continue; const t = samples[k].t; if (Math.abs(t - n.t) > 3) break;
        const w = world[k], sx = (X - w.TX) / w.S, sy = (Y - w.TY) / w.S; if (sx < 0.01 || sx > 0.99 || sy < 0.01 || sy > 0.99) break;
        const c = share.get(samples[k]), r = Math.min(0.012, 0.004 + 0.03 * Math.abs(t - at)); vis += c; let q = null, qd = r;
        for (const m of per[k]) { const d = Math.hypot(m.X - X, (m.Y - Y) * 0.56); if (d < qd) { qd = d; q = m; } }
        if (q) { hit += c; X = q.X; Y = q.Y; at = t; }
      }
    }
    n.fixed = vis >= 8 ? hit / vis : 0;
    n.gain = n.p ** 0.7 * (1 - 0.85 * clamp((n.fixed - 0.4) / 0.25, 0, 1)) * (0.3 + 0.7 * clamp((n.g - 0.3) / 0.4, 0, 1)) * share.get(samples[n.k]);
    n.best = n.gain; n.prev = -1;
  }
  let first = 0;
  for (let i = 0; i < N.length; i++) {
    const n = N[i];
    while (n.t - N[first].t > maxGap) first++;
    for (let j = first; j < i && N[j].k < n.k; j++) {
      const m = N[j], dt = n.t - m.t, d = Math.hypot(n.X - m.X, (n.Y - m.Y) * 0.56), v = Math.max(0, d - 0.004) / dt;
      if (v > maxSpeed) continue;
      const s = m.best + n.gain - 0.45 * (v / maxSpeed) ** 2 * Math.min(1, dt / 0.1) - d * 1.2 - missCost * Math.max(0, dt / 0.1 - 1);
      if (s > n.best) { n.best = s; n.prev = j; }
    }
  }
  // take the best chain, then the best chains that fit in the time it leaves free
  const out = new Array(samples.length).fill(null);
  const order = N.map((_, i) => i).sort((a, b) => N[b].best - N[a].best), used = [];
  for (const e of order) {
    if (N[e].best < minScore) break;
    const ch = []; for (let i = e; i >= 0; i = N[i].prev) ch.push(N[i]);
    const a = ch[ch.length - 1].k, b = ch[0].k;
    if (used.some(u => a <= u.b && b >= u.a)) continue;
    used.push({ a, b }); ch.forEach(n => { out[n.k] = { x: n.x, y: n.y, p: n.p }; });
  }
  return out;
}

// Where to look when the ball can't be seen. Close-up: the biggest person. Wide shot: the densest group of players.
const CLOSE = 0.45; // a person this tall (share of the frame height) means a close-up
export const isClose = people => !!people && people.some(p => p.h > CLOSE);
export function crowdX(people) {
  if (!people || !people.length) return null;
  if (isClose(people)) {
    const area = p => p.w * p.h, top = Math.max(...people.map(area)); let s = 0, m = 0;
    for (const p of people) if (area(p) > top * 0.6) { s += area(p); m += area(p) * p.x; }
    return m / s;
  }
  if (people.length < 2) return null;
  const xs = people.map(p => p.x); let best = null, bs = -1;
  for (const x of xs) { let s = 0, m = 0; for (const q of xs) { const g = Math.exp(-(((q - x) / 0.14) ** 2)); s += g; m += g * q; } if (s > bs) { bs = s; best = m / s; } }
  return best;
}

// ---------- camera ----------
const STEP = 0.04; // camera path resolution
function gauss(a, sigma) {
  const r = Math.ceil(sigma * 3); if (r < 1) return a.slice();
  const k = []; let sum = 0; for (let i = -r; i <= r; i++) { const v = Math.exp(-i * i / (2 * sigma * sigma)); k.push(v); sum += v; }
  return a.map((_, i) => { let s = 0; for (let j = -r; j <= r; j++) s += a[clamp(i + j, 0, a.length - 1)] * k[j + r]; return s / sum; });
}
// Ball positions of a shot -> target x on a fine grid. `seen` says what the frame follows: 'ball', 'close' (a player) or 'lost'.
export function targetPath(shot, samples, ball) {
  const n = Math.max(2, Math.ceil((shot.b - shot.a) / STEP) + 1), x = new Array(n), seen = new Array(n).fill('lost');
  const pts = []; ball.forEach((b, i) => { if (b) pts.push({ t: samples[i].t, x: b.x }); });
  const sure = ball.map((b, i) => b && b.p > 0.3 ? samples[i].t : null).filter(t => t != null);
  const ran = samples.filter(s => s.people && s.people.length), close = ran.length > 0 && ran.filter(s => isClose(s.people)).length > ran.length / 2;
  if (close) pts.length = 0; // no ball to follow in a close-up
  const crowd = samples.map(s => ({ t: s.t, x: crowdX(s.people) })).filter(c => c.x != null);
  const lerpAt = (P, t) => {
    if (!P.length) return null;
    if (t <= P[0].t) return P[0].x; if (t >= P[P.length - 1].t) return P[P.length - 1].x;
    let lo = 0, hi = P.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (P[m].t <= t) lo = m; else hi = m; }
    return P[lo].x + (P[hi].x - P[lo].x) * (t - P[lo].t) / (P[hi].t - P[lo].t);
  };
  let j = 0, q = 0;
  for (let i = 0; i < n; i++) {
    const t = shot.a + i * STEP;
    while (j < pts.length && pts[j].t < t) j++;
    const before = j > 0 ? t - pts[j - 1].t : Infinity, after = j < pts.length ? pts[j].t - t : Infinity;
    const near = Math.min(before, after), gap = before + after;
    const b = lerpAt(pts, t), c = lerpAt(crowd, t);
    while (q + 1 < sure.length && Math.abs(sure[q + 1] - t) <= Math.abs(sure[q] - t)) q++;
    seen[i] = close ? 'close' : sure.length && Math.abs(sure[q] - t) < 0.4 ? 'ball' : 'lost';
    if (b == null) x[i] = c == null ? 0.5 : c;
    else { // long gap: drift from the last known ball position towards the players
      const w = c == null || gap < 1.6 ? 0 : clamp((near - 0.6) / 1.2, 0, 0.8);
      x[i] = b * (1 - w) + (c == null ? 0 : c * w);
    }
  }
  return { x, seen };
}
// Camera operator: ignores small moves inside a dead zone, pans smoothly, never lets the ball reach the frame edge.
export function cameraPath(target, win, smooth = 1) {
  if (win >= 1) return target.map(() => 0.5);
  const lo = win / 2, hi = 1 - win / 2, dead = win * 0.14, keep = win * 0.36;
  const raw = gauss(target, 0.12 / STEP), cam = new Array(raw.length);
  // two-sided dead zone keeps the pan centred in time (no lag behind the ball)
  const pass = a => { const o = [a[0]]; for (let i = 1; i < a.length; i++) { const p = o[i - 1]; o[i] = a[i] > p + dead ? a[i] - dead : a[i] < p - dead ? a[i] + dead : p; } return o; };
  const f = pass(raw), b = pass(raw.slice().reverse()).reverse();
  for (let i = 0; i < raw.length; i++) cam[i] = (f[i] + b[i]) / 2;
  let c = gauss(cam, 0.45 * smooth / STEP);
  for (let k = 0; k < 2; k++) c = gauss(c.map((v, i) => clamp(v, raw[i] - keep, raw[i] + keep)), 0.12 / STEP);
  return c.map(v => clamp(v, lo, hi));
}

// Everything the editor needs for one video: per-shot targets, plus cached camera paths per format.
export class Framing {
  constructor(W, H, duration, cuts, samples) {
    this.W = W; this.H = H; this.duration = duration; this.shots = shotsFromCuts(cuts, duration);
    this.keys = []; this.follow = true; this.cache = {};
    this.targets = this.shots.map(s => {
      const S = samples.filter(q => q.t >= s.a - 1e-3 && q.t < s.b - 1e-3);
      return targetPath(s, S, linkBall(S));
    });
    this.hasBall = this.targets.some(t => t.seen.includes('ball'));
  }
  cam(fmt) {
    if (!this.cache[fmt]) { const w = windowSize(this.W, this.H, fmt).w; this.cache[fmt] = this.targets.map(t => cameraPath(t.x, w)); }
    return this.cache[fmt];
  }
  auto(fmt, t) {
    if (!this.follow) return 0.5;
    const s = shotAt(this.shots, t), p = this.cam(fmt)[s], f = clamp((t - this.shots[s].a) / STEP, 0, p.length - 1), i = Math.floor(f);
    return i + 1 < p.length ? p[i] + (p[i + 1] - p[i]) * (f - i) : p[i];
  }
  // Manual fixes: each key pins the frame at one moment. Following: a nudge that eases away over 1.5 s.
  // Not following: the frame glides between keys and holds before the first and after the last. Never crosses a scene cut.
  at(fmt, t) {
    const half = windowSize(this.W, this.H, fmt).w / 2, base = this.auto(fmt, t), sh = this.shots[shotAt(this.shots, t)];
    const K = this.keys.filter(k => k.t >= sh.a - 1e-4 && k.t < sh.b - 1e-4);
    let x = base;
    if (K.length) {
      const EASE = 1.5, d = k => this.follow ? k.x - this.auto(fmt, k.t) : k.x, z = v => { v = clamp(v, 0, 1); return v * v * (3 - 2 * v); };
      let p = null, n = null; for (const k of K) { if (k.t <= t) p = k; else { n = k; break; } }
      const hold = this.follow;
      let v;
      if (p && n) {
        const g = n.t - p.t, u = z((t - p.t) / g);
        v = !hold || g < EASE * 2 ? d(p) + (d(n) - d(p)) * u : d(p) * (1 - z((t - p.t) / EASE)) + d(n) * (1 - z((n.t - t) / EASE));
      } else { const k = p || n; v = hold ? d(k) * (1 - z(Math.abs(t - k.t) / EASE)) : d(k); }
      x = hold ? base + v : v;
    }
    return clamp(x, half, 1 - half);
  }
  setKey(t, x) { this.keys = this.keys.filter(k => Math.abs(k.t - t) > 0.15); this.keys.push({ t, x }); this.keys.sort((a, b) => a.t - b.t); }
  seenAt(t) { const s = shotAt(this.shots, t), a = this.targets[s].seen; return a[clamp(Math.round((t - this.shots[s].a) / STEP), 0, a.length - 1)]; }
}

export const fmtTime = s => { s = Math.max(0, s); const m = Math.floor(s / 60); return m + ':' + (s % 60).toFixed(1).padStart(4, '0'); };
