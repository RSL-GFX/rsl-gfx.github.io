// Crop & Cut: pure logic (no DOM). Timeline clips, ball path, camera path.
export const FORMATS = {
  '9x16': { label: '9:16', name: 'Reels / Stories', w: 1080, h: 1920 },
  '4x5': { label: '4:5', name: 'Feed', w: 1080, h: 1350 },
  '1x1': { label: '1:1', name: 'Square', w: 1080, h: 1080 },
  '16x9': { label: '16:9', name: 'Wide', w: 1920, h: 1080 },
};
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---------- timeline: ordered clips {id, v, in, out}; v = which video, in and out = seconds in that video ----------
export const MIN_CLIP = 0.1;
let uid = 1;
export const newClip = (a, b, v = 0) => ({ id: uid++, v, in: a, out: b });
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
  return [...clips.slice(0, p.i), newClip(c.in, p.src, c.v), newClip(p.src, c.out, c.v), ...clips.slice(p.i + 1)];
}
export const removeClip = (clips, id) => clips.length > 1 ? clips.filter(c => c.id !== id) : clips;
export function moveClip(clips, from, to) { // to = place in the list once the clip is taken out
  if (from === to || !clips[from]) return clips;
  const o = clips.slice(), [c] = o.splice(from, 1); o.splice(to, 0, c); return o;
}
export function trimClip(clips, id, side, src, duration) {
  return clips.map(c => c.id !== id ? c : side === 'in'
    ? { ...c, in: clamp(src, 0, c.out - MIN_CLIP) } : { ...c, out: clamp(src, c.in + MIN_CLIP, duration) });
}

// Sound at a cut: the two clips always cross over for this long. A split with nothing taken out simply plays on.
export const FADE = 0.5;
export const flows = (a, b) => a.v === b.v && Math.abs(b.in - a.out) < 0.02;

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

// ---------- pick the real ball out of the candidates ----------
// samples: one shot, sorted by time, may be unevenly spaced. x/y/w/h are shares of the frame.
//   balls  [{x,y,p,grass}]  what the ball finder saw (det === false: it did not look at this moment)
//   spots  [{x,y}]          small bright things alone on the grass, looked for in every sample
//   people [{x,y,w,h}]      cam {s,tx,ty}|null = camera movement since the previous sample
// 1) Undo the camera movement, so things fixed in the stadium (penalty spot, ad boards) stand still: those count for little.
// 2) Best chain of candidates: a ball moves continuously, so lone false hits lose.
const mul = (a, b) => { const o = new Array(9); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[j + 3] + a[i * 3 + 2] * b[j + 6]; return o; };
const inv = m => { const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, D = a * A + b * B + c * C; return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map(v => v / D); };
const move = (H, x, y) => { const w = H[6] * x + H[7] * y + H[8]; return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w]; };
// Where the goal is in every picture of a shot: the posts were spotted in some of them, and the camera movement tells the rest.
// Several pictures have to agree on it. Gives {x0, x1, y0, y1} per sample, or null.
export function findGoal(samples) {
  const seen = [], G = []; let g = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  samples.forEach((s, k) => { if (k && s.cam) g = mul(s.cam.H || [s.cam.s, 0, s.cam.tx, 0, s.cam.s, s.cam.ty, 0, 0, 1], g); G.push(g); for (const o of s.goals || []) { const r = (o.x1 - o.x0) * 16 / 9 / o.h; if (o.h > 0.065 && r > 1.1 && r < 3.2) seen.push({ k, ...o }); } });
  let best = null, most = 0;
  for (const o of seen) {
    const back = inv(G[o.k]), votes = new Map();
    for (const p of seen) { const m = mul(G[p.k], back), e = Math.abs(move(m, o.x0, o.y)[0] - p.x0) + Math.abs(move(m, o.x1, o.y)[0] - p.x1); if (e < 0.02 + 0.012 * Math.abs(samples[p.k].t - samples[o.k].t)) votes.set(p.k, Math.max(votes.get(p.k) || 0, p.s)); }
    let v = 0; for (const q of votes.values()) v += q; if (v > most) { most = v; best = o; best.votes = votes.size; }
  }
  if (!best || best.votes < 3) return null;
  // the nearest picture in which it was spotted at the same place gives the most exact answer
  const back = inv(G[best.k]), near = seen.filter(p => { const m = mul(G[p.k], back); return Math.abs(move(m, best.x0, best.y)[0] - p.x0) + Math.abs(move(m, best.x1, best.y)[0] - p.x1) < 0.02 + 0.012 * Math.abs(samples[p.k].t - samples[best.k].t); });
  // the goal line, for finding the corner flag: where the two posts stand. Some looks lose the lower end of a post, so take the middle of them
  const feet = near.filter(p => p.ya != null && p.s > 0.5).map(p => { const m = mul(G[best.k], inv(G[p.k])), a = move(m, p.x0, p.ya), b = move(m, p.x1, p.yb); return { a, b, tilt: (b[1] - a[1]) / (b[0] - a[0]) }; }), part = (v, f) => v.sort((a, b) => a - b)[Math.floor((v.length - 1) * f)];
  const line = feet.length > 3 ? (() => { const tilt = part(feet.map(f => f.tilt), 0.5), x = (best.x0 + best.x1) / 2, y = (part(feet.map(f => f.a[1]), 0.75) + part(feet.map(f => f.b[1]), 0.75)) / 2; return [[x - 0.05, y - 0.05 * tilt], [x + 0.05, y + 0.05 * tilt]]; })() : null;
  return samples.map((s, k) => {
    let o = near[0]; for (const p of near) if (Math.abs(p.k - k) < Math.abs(o.k - k)) o = p;
    const m = mul(G[k], inv(G[o.k])), a = move(m, o.x0, o.y - o.h), b = move(m, o.x1, o.y), c = move(m, (o.x0 + o.x1) / 2, o.y);
    return b[0] > a[0] && b[0] - a[0] < 0.6 ? { x0: a[0], x1: b[0], x: c[0], y0: a[1], y1: b[1], line: line && line.map(q => move(mul(G[k], back), ...q)) } : null;
  });
}
// The channel's own graphics (logo, score) stay on the screen from one shot to the next. Nothing in the stadium does, apart from
// what a camera that did not move sees again, so elsewhere than in a corner of the screen it takes three shots to be sure.
function findLogos(shots) {
  const at = new Map(), corner = b => (b.x < 0.12 || b.x > 0.88) && (b.y < 0.13 || b.y > 0.85), key = (i, j) => i * 1000 + j, I = b => Math.round(b.x * 400), J = b => Math.round(b.y * 225);
  shots.forEach((S, h) => { for (const s of S) for (const b of [...s.balls, ...(s.spots || [])]) { const k = key(I(b), J(b)); if (!at.has(k)) at.set(k, { b, n: new Map() }); const n = at.get(k).n; n.set(h, (n.get(h) || 0) + 1); } });
  const logos = [];
  for (const { b } of at.values()) {
    const n = new Map(); for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const q = at.get(key(I(b) + i, J(b) + j)); if (q) for (const [h, c] of q.n) n.set(h, (n.get(h) || 0) + c); }
    if ([...n.values()].filter(c => c >= 2).length >= (corner(b) ? 2 : 3)) logos.push({ x: b.x, y: b.y, r: corner(b) ? 0.02 : 0.004 });
  }
  return b => logos.some(l => Math.hypot(l.x - b.x, (l.y - b.y) * 0.56) < l.r);
}
// A ball in the air or hit hard is a blur that the ball finder misses, but nothing else in the stadium moves like it: fast, and hardly changing its
// speed or direction from one picture to the next. `moves` (movers.js) are the small bright things that were somewhere else a moment before.
// Gives the best runs of them: {p: how sure, v: speed, at: [{k, x, y, w, h}]}
const ACROSS = 0.5625; // height of a picture 1 wide
export function flights(samples, o = {}) {
  const { far = 0.06, slow = 0.003, skip = 2, gap = 0.45, bend = 0.5, most = 70 } = o, cell = new Map(), id = b => Math.round(b.x * 480) * 1000 + Math.round(b.y * 270);
  if (!samples.some(s => s.moves && s.moves.length)) return [];
  samples.forEach((s, k) => { for (const c of new Set((s.moves || []).map(id))) { if (!cell.has(c)) cell.set(c, []); cell.get(c).push(k); } });
  const stays = (b, k) => { const c = id(b); let n = 0; for (const e of [0, 1, -1, 1000, -1000]) for (const j of cell.get(c + e) || []) if (Math.abs(j - k) <= 12) n++; return n >= 9; }; // the channel's own moving graphics
  let now = { k: -99, list: [] }, old = now;
  const N = samples.map((s, k) => {
    if (s.people && s.people.length) { old = now; now = { k, list: s.people }; } const crowd = [now, old].filter(g => k - g.k < 7).flatMap(g => g.list);
    return (s.moves || []).filter(b => !stays(b, k)).sort((a, b) => b.m * Math.sqrt(b.n) - a.m * Math.sqrt(a.n)).slice(0, most).map(b => ({ ...b, k, g: Math.min(1, 0.25 + b.m / 80), body: crowd.some(q => Math.abs(b.x - q.x) < q.w * 0.6 + 0.006 && Math.abs(b.y - q.y) < q.h * 0.55 + 0.006), from: [] }));
  });
  const steps = [];
  for (let k = 0; k < samples.length; k++) for (let d = 1, H = [1, 0, 0, 0, 1, 0, 0, 0, 1]; d <= 1 + skip && k + d < samples.length; d++) {
    const c = samples[k + d].cam; if (!c) break; H = mul(c.H || [c.s, 0, c.tx, 0, c.s, c.ty, 0, 0, 1], H);
    for (const a of N[k]) { const [x, y] = move(H, a.x, a.y); for (const b of N[k + d]) {
      const vx = (b.x - x) / d, vy = (b.y - y) * ACROSS / d; if (Math.abs(vx) > far || Math.abs(vy) > far) continue;
      const v = Math.hypot(vx, vy); if (v < slow || v > far || b.n > a.n * 5 || a.n > b.n * 5) continue;
      let best = a.g + b.g - gap * (d - 1), prev = null, len = 2;
      for (const e of a.from) { const q = Math.hypot(vx - e.vx, vy - e.vy) / (0.0012 + 0.05 * (v + e.v)); if (q > 2.2) continue; const w = e.w + b.g - gap * (d - 1) - bend * q * q; if (w > best) { best = w; prev = e; len = e.len + 1; } }
      const e = { a, b, vx, vy, v, w: best, prev, len }; steps.push(e); b.from.push(e);
    } }
  }
  const used = new Set(), out = [], span = v => Math.max(...v) - Math.min(...v);
  for (const e of steps.filter(e => e.len >= 6 && e.w >= 4.5).sort((p, q) => q.w - p.w)) {
    if (used.has(e.a) || used.has(e.b)) continue;
    const at = [e.b]; let way = 0; for (let q = e; q; q = q.prev) { at.unshift(q.a); way += q.v * (q.b.k - q.a.k); } if (at.filter(n => used.has(n)).length > 1) continue;
    at.forEach(n => used.add(n)); out.push({ w: e.w, v: way / (e.b.k - at[0].k), way, body: at.filter(n => n.body).length / at.length, on: span(at.map(n => n.x)) + span(at.map(n => n.y)), a: at[0].k, b: e.b.k, at });
  }
  const fast = out.filter(f => f.way > 0.07 && f.v > 0.0072 && f.on > 0.05 && f.body < 0.55);
  // one ball flies at a time: many at once are a moving advertisement, ribbons or the arms and legs of a close-up
  return fast.filter(f => fast.filter(g => g !== f && g.w > f.w * 0.4 && Math.min(f.b, g.b) - Math.max(f.a, g.a) > 3).length < 3).map(f => ({ ...f, p: clamp(0.45 + f.w * 0.025 + (f.v - 0.008) * 6 - f.body * 0.3, 0.3, 0.9) }));
}
// What the ball finder saw, together with the flights
export function withFlights(samples, runs) {
  if (!runs.length) return samples; const add = new Map(); runs.forEach(f => f.at.forEach(n => { if (!add.has(n.k)) add.set(n.k, []); add.get(n.k).push({ x: n.x, y: n.y, w: n.w, h: n.h, p: f.p, grass: 1, fly: true }); }));
  return samples.map((s, k) => { const F = add.get(k); if (!F) return s; return { ...s, balls: [...s.balls.filter(b => !F.some(f => Math.hypot(f.x - b.x, (f.y - b.y) * ACROSS) < 0.006 && b.p < f.p)), ...F.filter(f => !s.balls.some(b => b.p >= f.p && Math.hypot(f.x - b.x, (f.y - b.y) * ACROSS) < 0.006))] }; });
}
export function linkBall(samples, o = {}) {
  const { maxGap = 2.6, drift = 0.024, maxSpeed = 1.3, missCost = 0.035, minScore = 1.1, spot = 0.3, foot = 0.01, off = 0.6, weak = 0.45, edge = 0.2, goal = null, ending = false, home = 2.8, early = 0.5, hp = 0.25, ctx = 0.3, reach = 0.4, bl = 0.5 } = o;
  const inGoal = (k, x, y) => { const g = goal && goal[k]; return !!g && x > g.x0 - 0.008 && x < g.x1 + 0.008 && y > g.y0 - 0.02 && y < g.y1 + 0.01; };
  let G = [1, 0, 0, 0, 1, 0, 0, 0, 1]; // first frame of the shot -> this frame
  const world = samples.map((s, k) => { if (k && s.cam) G = mul(s.cam.H || [s.cam.s, 0, s.cam.tx, 0, s.cam.s, s.cam.ty, 0, 0, 1], G); return { G, I: inv(G) }; });
  let rowOf = -1, row = new Map(); // frame a -> frame b, kept for the frame being worked on
  const link = (a, b, own) => { if (own !== rowOf) { rowOf = own; row = new Map(); } const key = a === own ? b : -1 - a; let m = row.get(key); if (!m) row.set(key, m = mul(world[b].G, world[a].I)); return m; };
  // each sample counts for the time it covers, so a densely checked second is worth no more than a sparse one
  const spread = list => { const m = new Map(); list.forEach((s, i) => m.set(s, clamp(((list[i + 1] || s).t - (list[i - 1] || s).t) / 2 / 0.1, 0.2, 1.3))); return m; };
  const looked = spread(samples.filter(s => s.det !== false)), every = spread(samples);
  // a channel logo sits still on the screen: it keeps showing up in one place while the camera turns away
  const cell = b => Math.round(b.x * 400) * 1000 + Math.round(b.y * 225), seenAt = new Map(), known = new Map(), full = samples.filter(s => s.spots && s.spots.length || s.balls.length).length;
  samples.forEach((s, k) => { for (const b of new Set([...(s.spots || []), ...s.balls].map(cell))) { if (!seenAt.has(b)) seenAt.set(b, []); seenAt.get(b).push(k); } });
  const logo = b => {
    if (o.logos && o.logos(b)) return true;
    const c = cell(b); if (known.has(c)) return known.get(c);
    const at = []; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) at.push(...(seenAt.get(c + i * 1000 + j) || [])); at.sort((p, q) => p - q);
    const k0 = at[0]; let far = 0; if (at.length > Math.max(12, full * 0.08) && samples[at[at.length - 1]].t - samples[k0].t > 2.5) for (const k of at) { const [x, y] = move(mul(world[k].G, world[k0].I), b.x, b.y); far = Math.max(far, Math.hypot(x - b.x, (y - b.y) * 0.56)); }
    known.set(c, far > 0.08); return far > 0.08;
  };
  const flat = b => b.w * 16 > b.h * 9 * 1.9; // a painted dot is seen from the side: much wider than tall
  const N = [], per = samples.map(() => []); let ppl = {}, older = {}; // the last people seen, and those before
  const carry = (list, from, k) => from === k ? list : list.map(q => { const [x, y] = move(link(from, k, k), q.x, q.y); return { ...q, x, y }; }); // where they stand once the camera has moved on
  samples.forEach((s, k) => {
    if (s.people && s.people.length) { older = ppl; ppl = { k, list: s.people }; } const add = n => { N.push(n); per[k].push(n); };
    const lone = (s.spots || []).filter(b => !logo(b)), used = new Set(), crowd = [ppl, older].flatMap(g => g.list ? carry(g.list, g.k, k) : []), body = c => crowd.some(q => Math.abs(c.x - q.x) < q.w * 0.6 + 0.004 && Math.abs(c.y - q.y) < q.h * 0.55 + 0.004);
    for (const b of s.balls) if (!logo(b)) {
      const q = lone.find(c => Math.hypot(c.x - b.x, (c.y - b.y) * 0.56) < 0.006); if (q) used.add(q);
      add({ k, t: s.t, x: b.x, y: b.y, p: b.p, r: b.w && b.h ? b.w * 16 / (b.h * 9) : 1, g: b.grass ?? 1, seen: true, fly: !!b.fly, spot: !!q, flat: !!q && flat(q), body: body(b) });
    }
    for (const c of lone) if (!used.has(c)) add({ k, t: s.t, x: c.x, y: c.y, p: 0, g: 1, seen: false, spot: true, flat: flat(c), body: body(c) });
  });
  for (const n of N) {
    // look at this place in the stadium for 3 s before and after: does something keep showing up there, standing still?
    const tally = [[0, 0, 0], [0, 0, 0]]; // hits, chances, samples: in all samples, and in those the ball finder looked at
    let sure = n.p, sures = n.seen ? 1 : 0, wide = n.seen ? n.r : 0, comes = false; // how much it looks like a ball, and whether it appears or disappears: paint stays
    for (const dir of [-1, 1]) for (let k = n.k + dir, ox = 0, oy = 0, vx = 0, vy = 0, at = n.t, gone = 0; k >= 0 && k < samples.length; k += dir) { // o, v: slow drift of the camera estimate on this spot, and its speed
      const s = samples[k], gap = Math.abs(s.t - n.t); if (gap > 3) break; if (s.det === false && !s.spots) continue;
      const [x, y] = move(link(n.k, k, n.k), n.x, n.y); if (!(x > 0.01 && x < 0.99 && y > 0.01 && y < 0.99)) break;
      const dt = Math.abs(s.t - at), px = ox + vx * dt, py = oy + vy * dt; let hit = null, best = 0.003 + 0.006 * dt;
      for (const m of per[k]) { const dx = m.x - x, dy = (m.y - y) * 0.56, d = Math.hypot(dx - px, dy - py); if (d < best && Math.hypot(dx, dy) < 0.004 + drift * gap) { best = d; hit = [dx, dy, m]; } }
      if (hit) { const ex = hit[0] - px, ey = hit[1] - py; ox = px + ex * 0.4; oy = py + ey * 0.4; if (dt > 0) { const lim = v => clamp(v, -drift, drift), q = 0.08 / Math.max(dt, 0.04); vx = lim(vx + ex * q); vy = lim(vy + ey * q); } at = s.t; gone = 0; if (hit[2].seen) { sure += hit[2].p; wide += hit[2].r; sures++; } }
      else if (++gone >= 8 && Math.abs(s.t - at) > 1) comes = true;
      [every, looked].forEach((m, i) => { const c = m.get(s); if (c) { if (hit) tally[i][0] += c; tally[i][1] += c; tally[i][2]++; } });
    }
    n.fixed = Math.max(...tally.map(([hit, vis, len]) => vis >= 8 && len >= 5 ? hit / vis : 0));
    const s = samples[n.k], mouth = inGoal(n.k, n.x, n.y), grass = mouth ? 1 : off + (1 - off) * clamp((n.g - 0.45) / 0.35, 0, 1);
    // with the goal in the picture the play is in front of it: something far from it has to look like a ball to be believed
    const g = goal && goal[n.k], play = !g || g.x < -0.1 || g.x > 1.1 || n.p > 0.5 ? 1 : 1 - ctx * (1 - Math.exp(-(((n.x - g.x) / reach) ** 2)));
    // a ball waiting for a free kick, a corner or a penalty, or lying in the net, also stands still: but it looks like a ball, it is round, and it comes and goes
    n.sure = sures > 2 ? sure / sures : 0; n.comes = comes; const round = 1 - clamp((wide / (sures || 1) - 1.08) / 0.1, 0, 1), rest = round * (comes ? clamp((n.sure - 0.4) / 0.15, 0, 1) : clamp((n.sure - 0.5) / 0.15, 0, 1));
    const still = Math.max(rest, 1 - clamp((n.fixed - (n.flat ? 0.12 : 0.3)) / (n.flat ? 0.13 : 0.2), 0, 1));
    const mid = edge + (1 - edge) * clamp(Math.min(n.x, 1 - n.x) / 0.08, 0, 1); // the cameraman keeps the ball away from the sides
    // two balls standing still: the spare one on its cone is further out of the picture than the one for the corner
    const main = n.fixed > 0.5 ? 0.65 + 0.35 * Math.exp(-(((n.x - 0.5) / 0.25) ** 2)) : 1;
    n.gain = mid * main * still * play * ((n.seen ? n.p * (n.body && n.p < bl ? weak : 1) * grass * (n.fly ? every.get(s) : looked.get(s) || 0) : 0) + (n.spot ? (n.body ? foot : spot) * every.get(s) : 0)) - 0.1 * (1 - still) * every.get(s);
    n.best = n.gain; n.prev = -1; n.home = ending && mouth && n.seen && n.p > hp && still > 0.6;
  }
  let first = 0;
  for (let i = 0; i < N.length; i++) {
    const n = N[i];
    while (n.t - N[first].t > maxGap) first++;
    for (let j = first; j < i && N[j].k < n.k; j++) {
      const m = N[j], dt = n.t - m.t, [x, y] = move(link(m.k, n.k, n.k), m.x, m.y), d = Math.hypot(n.x - x, (n.y - y) * 0.56), v = Math.max(0, d - 0.004) / dt;
      if (v > maxSpeed) continue;
      const s = m.best + n.gain - 0.45 * (v / maxSpeed) ** 2 * Math.min(1, dt / 0.1) - d * 1.2 - missCost * Math.max(0, dt / 0.1 - 1);
      if (s > n.best) { n.best = s; n.prev = j; }
    }
  }
  // take the best chain, then the best chains that fit in the time it leaves free
  const out = new Array(samples.length).fill(null);
  // the last picture before the celebration: a ball that reaches the goal is home, and nothing after it has to be explained
  const worth = i => N[i].best + (N[i].home && N[i].prev >= 0 ? home + early * (samples[samples.length - 1].t - N[i].t) : 0);
  const order = N.map((_, i) => i).sort((a, b) => worth(b) - worth(a)), used = [];
  for (const e of order) {
    if (worth(e) < minScore) break;
    const ch = []; for (let i = e; i >= 0; i = N[i].prev) ch.push(N[i]);
    const a = ch[ch.length - 1].k, b = worth(e) > N[e].best ? samples.length : ch[0].k;
    if (used.some(u => a <= u.b && b >= u.a)) continue;
    used.push({ a, b }); ch.forEach(n => { out[n.k] = { x: n.x, y: n.y, p: Math.max(n.p, n.spot && !n.body ? 0.4 : 0), q: n.seen ? n.p : 0, sure: n.p > 0.5, fly: n.fly, still: n.fixed > 0.5 }; });
    if (b === samples.length) out.home = ch[0].k;
  }
  return out;
}

// Where to look when the ball can't be seen. Close-up: the biggest person. Wide shot: the densest group of players.
const CLOSE = 0.45; // a person this tall (share of the frame height) means a close-up
export const isClose = people => !!people && people.some(p => p.h > CLOSE);
// `close`: the shot is a close-up, so stay with its player (last seen at `last`) even when they get smaller than the fans behind them.
export function crowdX(people, close = isClose(people), last = null) {
  if (!people || !people.length) return null;
  if (close) {
    // big, clearly a person, near the middle (that is where the cameraman puts them) and near where we were looking
    const near = (x, c, r) => Math.exp(-(((x - c) / r) ** 2)), size = p => (p.w * Math.min(p.h, 0.75)) ** 0.75 * (p.p ?? 1) ** 2 * (0.2 + 0.8 * near(p.x, 0.5, 0.3)) * (last == null ? 1 : 0.4 + 0.6 * near(p.x, last, 0.25));
    const top = Math.max(...people.map(size)), big = people.filter(p => size(p) > top * 0.45);
    let best = null, bs = -1; // the fullest frame: one player, or the middle of a group hug
    for (const c of big) { let s = 0, m = 0; for (const q of big) { const g = size(q) * near(q.x, c.x, 0.15); s += g; m += g * q.x; } if (s > bs) { bs = s; best = m / s; } }
    return best;
  }
  if (people.length < 2) return null;
  const xs = people.map(p => p.x); let best = null, bs = -1;
  for (const x of xs) { let s = 0, m = 0; for (const q of xs) { const g = Math.exp(-(((q - x) / 0.14) ** 2)); s += g; m += g * q; } if (s > bs) { bs = s; best = m / s; } }
  return best;
}

// Open play with the goal in the picture: the players fighting for the ball are the ones in front of it, so look at them and at the goal.
function boxX(people, g, { near: r = 0.3, net = 0.2 } = {}) {
  const x = crowdX(people); if (x == null || !g || g.x < -0.08 || g.x > 1.08) return x;
  let s = 0, m = 0; for (const p of people) { const w = Math.exp(-(((p.x - g.x) / r) ** 2)) * (p.h < 0.4 ? 1 : 0); s += w; m += w * p.x; }
  return s < 1.5 ? x : (m / s) * (1 - net) + clamp(g.x, 0, 1) * net;
}

// The last wide shot before a celebration: was the ball last clearly seen flying at the goal, and hardly seen since? Then it went in,
// also when nobody can see it in the net. Returns the sample where it gets there. After a save the ball is clearly back in play.
function shotIn(samples, ball, goal, { fast = 0.22, range = 0.35, back = 2 } = {}) {
  const S = ball.map((b, k) => b && b.sure && b.q > 0.5 && goal[k] ? { k, t: samples[k].t, x: b.x, d: Math.abs(b.x - goal[k].x) } : null).filter(Boolean);
  for (let i = S.length - 1; i > 0; i--) {
    const n = S[i]; if (n.d > range || n.d < 0.03) continue;
    const m = S.slice(0, i).reverse().find(m => n.t - m.t > 0.1); if (!m || n.t - m.t > 0.8) continue;
    const v = (m.d - n.d) / (n.t - m.t); if (v < fast) continue;
    const t = n.t + Math.min(0.9, n.d / v); if (S.filter(q => q.t > n.t && q.d > 0.2).length > back) return null;
    const k = samples.findIndex(s => s.t >= t); return k < 0 ? null : k;
  }
  return null;
}

// ---------- camera ----------
const STEP = 0.04; // camera path resolution
function gauss(a, sigma) {
  const r = Math.ceil(sigma * 3); if (r < 1) return a.slice();
  const k = []; let sum = 0; for (let i = -r; i <= r; i++) { const v = Math.exp(-i * i / (2 * sigma * sigma)); k.push(v); sum += v; }
  return a.map((_, i) => { let s = 0; for (let j = -r; j <= r; j++) s += a[clamp(i + j, 0, a.length - 1)] * k[j + r]; return s / sum; });
}
// Ball positions of a shot -> target x on a fine grid. `seen` says what the frame follows: 'ball', 'close' (a player) or 'lost'.
// Is this shot mostly a player seen from close by? A big player only fits in the whole picture, so those looks count when there are any.
function lookClose(samples) {
  const some = samples.filter(s => s.people && s.people.length), whole = some.filter(s => s.full), ran = whole.length ? whole : some;
  return { ran, close: ran.length > 0 && ran.filter(s => isClose(s.people)).length > ran.length / 2 };
}
// A corner or a wide free kick with a ball too small to be sure of: the picture rests with the players on one side and the
// taker far out on the other, then swings towards the players as the ball is hit. Returns where the taker is, and when it is hit.
const groupX = samples => { const at = samples.map(s => crowdX(s.people)).filter(x => x != null).sort((a, b) => a - b); return at.length ? at[at.length >> 1] : null; };
function setPiece(shot, samples, ball, goal) {
  const V = [0]; let kick = -1; // V: how far the picture has swung so far, to the right is positive
  for (let k = 1; k < samples.length; k++) { const c = samples[k].cam; V.push(V[k - 1] + (c ? 0.5 - move(c.H || [c.s, 0, c.tx, 0, c.s, c.ty, 0, 0, 1], 0.5, 0.5)[0] : 0)); }
  for (let k = 0, i = 0; k < V.length && kick < 0; k++) {
    if (Math.abs(V[k]) > 0.05) return null; // it was already moving
    while (i < V.length - 1 && samples[i].t < samples[k].t + 0.8) i++;
    if (Math.abs(V[i] - V[k]) > 0.07) { kick = k; while (kick < i && Math.abs(V[kick] - V[k]) < 0.01) kick++; }
  }
  if (kick < 0 || samples[kick].t - shot.a < 0.3) return null;
  const rest = samples.slice(0, kick), way = Math.sign(V[Math.min(V.length - 1, kick + 12)] - V[kick]);
  // open play: straight from a close-up of a player who is about to cross, the picture swings to the goal at once
  const g = goal && samples[kick].t - shot.a < 1.5 && goal[kick], crowd = groupX(rest), side = x => x == null ? -1 : (x - 0.5) * way;
  const group = g && g.x > -0.2 && g.x < 1.2 && side(g.x) > side(crowd) ? g.x : crowd; // where the ball is going: the players, or the goal
  if (group == null || (group - 0.5) * way < 0.1) return null;
  if (ball.slice(0, kick).filter(b => b && b.sure && (group - b.x) * way < 0.28).length > 1) return null; // the ball is clear to see, and somewhere else
  const looks = rest.filter(s => s.det !== false), far = looks.flatMap(s => s.balls.filter(b => b.p > 0.12 && b.y > 0.3 && (group - b.x) * way > 0.28 && Math.min(b.x, 1 - b.x) > 0.03));
  let best = 0, x = null; for (const c of far) { let m = 0, v = 0; for (const b of far) { const g = b.p * Math.exp(-(((b.x - c.x) / 0.07) ** 2)); m += g; v += g * b.x; } if (m > best) { best = m; x = v / m; } }
  return best / looks.length > 0.06 ? { x, t: samples[kick].t, group: crowd } : null;
}
// A free kick whose ball can't be seen, because a player stands in front of it: the wall gives it away. While the picture rests, players stand
// shoulder to shoulder and nobody walks. The ball is on the far side of them, seen from the goal, where the taker starts his run.
// Returns where that is, when it is hit, and when the ball has reached the goal (`until`).
const WALL = 3; // or two, when nobody else is near them: a free kick from the wing
function wallX(people, side, two = false) { // the wall the ball has to pass: a row of players as tall as each other, closer together than they are wide
  const P = people.filter(p => p.h > 0.05 && p.h < CLOSE).sort((a, b) => (a.x - b.x) * side), foot = p => p.y + p.h / 2; let best = null;
  for (const a of P) {
    const row = [a]; for (const b of P) { const c = row[row.length - 1], h = (b.h + c.h) / 2; if ((b.x - c.x) * side > 0 && Math.abs(b.x - c.x) < 0.37 * h + 0.003 && Math.abs(foot(b) - foot(c)) < 0.2 * h && Math.abs(b.h / c.h - 1) < 0.25) row.push(b); }
    const lone = () => P.every(p => row.includes(p) || row.some(q => Math.abs(p.x - q.x) < 0.01) || row.every(q => Math.abs(p.x - q.x) > 0.08) || Math.abs(foot(p) - foot(a)) > 0.8 * a.h);
    if (two ? row.length !== 2 || !lone() : row.length < WALL) continue;
    const r = { x: row[row.length - 1].x, h: a.h, foot: foot(a) }; if (!best || (r.x - best.x) * side > 0) best = r; // of several rows, the one nearest to the ball
  }
  return best;
}
// The camera waits for the kick and swings after the ball as soon as it is hit. Returns the kick (`kick`, `t`), the looks before it (`rest`)
// and which way the picture went, or null if it was moving from the start.
function waits(shot, samples, ball, { calm = 0.28, slow = 0.05, fast = 0.1 } = {}) {
  const V = [0], Z = [0]; // how far the picture has swung to the right so far, and how much it has zoomed in
  for (let k = 1; k < samples.length; k++) {
    const c = samples[k].cam, H = c && (c.H || [c.s, 0, c.tx, 0, c.s, c.ty, 0, 0, 1]), dx = H ? 0.5 - move(H, 0.5, 0.5)[0] : 0;
    V.push(V[k - 1] + dx); Z.push(Z[k - 1] + (H ? Math.log(Math.abs(H[0] * H[4] - H[1] * H[3])) / 2 : 0));
  }
  const at = t => { let i = samples.findIndex(s => s.t >= t - 1e-3); return i < 0 ? samples.length - 1 : i; }, speed = (a, b) => { const i = at(a), j = at(b), dt = samples[j].t - samples[i].t; return dt > 0.1 ? (Math.abs(V[j] - V[i]) + Math.abs(Z[j] - Z[i]) / 2) / dt : 0; };
  let t = shot.a; const end = samples[samples.length - 1].t; if (speed(t, t + calm) > slow || end - t < calm) return null;
  while (t < end - 0.3 && speed(t, t + 0.4) < fast) t += 0.04;
  if (t - shot.a < calm) return null;
  const kick = at(t), rest = samples.slice(0, kick + 1).filter(s => s.people.length >= 6), swing = V[at(t + 0.8)] - V[kick];
  let from = null, last = null, roll = 0; // how far a clearly seen ball rolls: open play. A jump from one ball to another is not rolling
  ball.slice(0, kick + 1).forEach((b, i) => { if (!b || !b.sure) return; if (!last || samples[i].t - last.t > 0.4 || Math.abs(b.x - last.x) > 0.05) from = b.x; last = { x: b.x, t: samples[i].t }; roll = Math.max(roll, Math.abs(b.x - from)); });
  if (rest.length < 3 || roll > 0.06) return null;
  return { t, kick, rest, swing, end, at, over: t >= end - 0.3 };
}
// one look misses a man now and then, so the two looks before it count too: the picture is at rest
const pool = (rest, i) => { const P = [...rest[i].people]; for (const s of rest.slice(Math.max(0, i - 2), i)) for (const p of s.people) if (!P.some(q => Math.abs(q.x - p.x) < 0.1 * p.h && Math.abs(q.y - p.y) < 0.3 * p.h)) P.push(p); return P; };
// The ball comes first: is it clear to see before the kick? One lying beside the goal is a spare
const inSight = (samples, ball, kick, g) => ball.slice(0, kick + 1).filter(b => b && b.sure && !(g && b.x > g.x0 - 0.08 && b.x < g.x1 + 0.08)).length > Math.max(1, samples.slice(0, kick + 1).filter(s => s.det !== false).length * 0.4);
// The kick is taken at `x`, the ball flies towards `to` and is there after `flight` seconds, unless it is clearly seen on its way before
function flies(samples, ball, w, x, to, mid, flight, pace = 0.7) {
  const clear = ball.findIndex((b, i) => i > w.kick && b && b.q > 0.4 && Math.abs(b.x - x) < pace * (samples[i].t - w.t) + 0.05), land = w.t + flight, seenAt = clear < 0 ? Infinity : samples[clear].t;
  return { x: clamp(x, 0.02, 0.98), t: w.over ? w.end : w.t, group: mid, until: Math.min(land, seenAt, w.end), to: !w.over && land < seenAt && to != null ? clamp(to, 0, 1) : null };
}
export function freeKick(shot, samples, ball, goal, { flight = 1, ...o } = {}) {
  const c = waits(shot, samples, ball, o); if (!c) return null;
  const { rest, kick, swing } = c, g = goal && goal[kick], mids = rest.map(s => groupX([s])).filter(x => x != null).sort((a, b) => a - b), mid = mids[mids.length >> 1]; if (mid == null || inSight(samples, ball, kick, g)) return null;
  // from the goal towards the ball. Without the goal: against the swing of the camera, and before the kick away from where most players are
  const kicked = Math.abs(swing) >= 0.03 ? [-Math.sign(swing)] : null, any = kicked || [1, -1], sides = g ? [Math.sign(mid - g.x) || 1] : any;
  let best = null;
  // first a wall of two out on the wing, with nobody but the takers beyond it, then the real wall
  for (const [side, two] of [...any.map(s => [s, true]), ...sides.map(s => [s, false])]) {
    if (best && !two) break;
    const walls = rest.map((s, i) => wallX(pool(rest, i), side, two)).filter(Boolean), same = x => walls.map(q => q.x).filter(v => Math.abs(v - x) < 0.015).sort((a, b) => a - b);
    const row = walls.map(q => same(q.x)).filter(v => v.length >= rest.length * 0.45).sort((a, b) => (b[b.length >> 1] - a[a.length >> 1]) * side)[0]; if (!row) continue; // it stands still: seen at one place again and again
    const w = row[row.length >> 1];
    const W = walls.reduce((a, b) => Math.abs(b.x - w) < Math.abs(a.x - w) ? b : a);
    if (g && Math.abs(w - g.x) < 0.15) continue; // not on the goal line as at a corner
    // everybody beyond the wall, on the grass: the spare officials further back look smaller
    const out = s => s.people.filter(p => (p.x - w) * side > 0.06 && p.h > W.h * 0.6 && p.y + p.h / 2 > W.foot - 0.04), late = { ...rest[rest.length - 1], people: pool(rest, rest.length - 1) }, men = out(late); if (!men.length) continue;
    if (two ? men.length > 2 || (w - mid) * side < 0.2 : men.length > late.people.length / 3) continue; // few stand beyond a wall
    const first = rest.find(s => late.t - s.t < 1) || rest[0], runs = p => { let q = p; for (let i = rest.length - 2; i >= 0 && rest[i].t >= first.t; i--) { const near = out(rest[i]).reduce((a, b) => !a || Math.hypot(b.x - q.x, b.y - q.y) < Math.hypot(a.x - q.x, a.y - q.y) ? b : a, null); if (near && Math.abs(near.x - q.x) < 0.03) q = near; } return (q.x - p.x) * side; };
    let taker = null, most = 0.012; for (const p of men) { const r = runs(p); if (r > most) { most = r; taker = p; } }
    let x = taker && taker.x; if (x == null) { let bs = -1; for (const c of men) { let s = 0, m = 0; for (const q of men) { const v = Math.exp(-(((q.x - c.x) / 0.1) ** 2)); s += v; m += v * q.x; } if (s > bs) { bs = s; x = m / s; } } }
    if (ball.slice(0, kick + 1).filter(b => b && b.sure && (b.x - w) * side > 0.04).length > 1) return null; // seen well enough in the right place already: nothing to add
    const G = goal && goal[c.at(c.t + flight)], r = { ...flies(samples, ball, c, x, G ? G.x : x - side * 0.5, mid, flight), men: men.length };
    if (!best || r.men < best.men) best = r;
  }
  return best;
}
// A corner whose ball can't be seen: the flag is where the goal line ends. While the players wait in front of the goal, the man
// standing on that line far away from them takes it.
export function corner(shot, samples, ball, goal, { flight = 1.2, far = 0.25, near = 0.6, ...o } = {}) {
  const c = goal && waits(shot, samples, ball, o); if (!c) return null;
  const { rest, kick } = c, mids = rest.map(s => groupX([s])).filter(x => x != null).sort((a, b) => a - b), mid = mids[mids.length >> 1], g = goal[kick];
  if (!g || !g.line || mid == null || Math.abs(mid - g.x) > 0.26) return null; // everybody waits in front of the goal
  const votes = []; rest.forEach(s => { const q = goal[samples.indexOf(s)]; if (!q || !q.line) return; const [a, b] = q.line, tilt = (b[1] - a[1]) / (b[0] - a[0]);
    for (const p of s.people) { const d = Math.abs(p.x - q.x), off = p.y + p.h / 2 - (a[1] + tilt * (p.x - a[0])); if (d > far && Math.abs(p.x - mid) > far && p.y + p.h / 2 < 0.97) votes.push({ x: p.x, v: Math.exp(-((off / (near * p.h + 0.02)) ** 2)) }); } });
  let x = null, most = 0; for (const a of votes) { let m = 0, v = 0; for (const b of votes) { const e = b.v * Math.exp(-(((b.x - a.x) / 0.04) ** 2)); m += e; v += e * b.x; } if (m > most) { most = m; x = v / m; } }
  if (x == null || most < rest.length * 0.35) return null;
  if (inSight(samples, ball, kick, g)) return null;
  return flies(samples, ball, c, x, mid, mid, flight);
}
// `before`: the next shot is open play, so a ball lying still here is waiting for a free kick or a corner. After a goal it is just a spare ball.
export function targetPath(shot, samples, ball, before = false, taker = null, goal = null, o = {}) {
  const n = Math.max(2, Math.ceil((shot.b - shot.a) / STEP) + 1), x = new Array(n), seen = new Array(n).fill('lost');
  const pts = []; ball.forEach((b, i) => { if (b) pts.push({ t: samples[i].t, x: b.x }); });
  const sure = ball.map((b, i) => b && b.p > 0.3 ? samples[i].t : null).filter(t => t != null);
  const { ran, close } = lookClose(samples), sharp = ball.filter(b => b && b.sure), looks = samples.filter(s => s.det !== false).length;
  // A close-up shows the player, unless the ball is clearly in it and in play: then the ball, leaning towards the player
  const withBall = close && sharp.length > looks * 0.4 && (before || sharp.filter(b => b.still).length < sharp.length / 2);
  if (close && !withBall) pts.length = 0;
  if (taker) { const from = taker.until ?? taker.t + 0.5; while (pts.length && pts[0].t < from) pts.shift(); if (taker.to != null) pts.unshift({ t: from, x: taker.to }); for (let t = taker.t; t > shot.a - 0.2; t -= 0.2) pts.unshift({ t, x: taker.x }); }
  let last = null;
  const crowd = (close ? ran : samples).map((s, k) => { const x = close ? crowdX(s.people, true, last) : boxX(s.people, goal && goal[k], o.box); if (x != null) last = x; return { t: s.t, x }; }).filter(c => c.x != null);
  // With the goal in the picture and no clear sight of the ball for a while, what looks a bit like a ball is mostly a boot:
  // the players in front of the goal and the goal itself say more. Not in the last moments before the ball goes in: that is the shot.
  if (goal) {
    const { wait = 1, lead = 0.8, fair = 0.27, some = 0.25, same = 0.12 } = o, L = samples.map((s, i) => s.det === false ? null : { t: s.t, q: ball[i] ? ball[i].q : 0 }).filter(Boolean), C = ball.map((b, i) => b && b.q > some ? { t: samples[i].t, x: b.x, q: b.q } : null).filter(Boolean),
      soon = t => { const b = C.find(c => c.t >= t && c.q > 0.4); return !!b && b.t - t < 1.5 && ball.every((p, i) => !p || samples[i].t < t || samples[i].t > b.t || Math.abs(p.x - b.x) < same); }, // about to be seen, and every hint until then says the same place
      held = t => { let a = null, b = null; for (const c of C) if (c.t <= t) a = c; else { b = c; break; } return !!a && !!b && b.t - a.t < 3 && Math.abs(a.x - b.x) < same; }, // clearly seen before and after, in about the same place: it was there in between too
     
      mean = t => { let s = 0, n = 0; for (const q of L) if (Math.abs(q.t - t) < 0.7) { s += q.q; n++; } return n ? s / n : 0; }, // seen again and again, even if never perfectly clear: that is the ball
      S = ball.map((b, i) => b && b.q > 0.5 ? samples[i].t : null).filter(t => t != null), blind = (k, t) => { const g = goal[k]; return !!g && g.x > -0.05 && g.x < 1.05 && !(ball.home != null && t > samples[ball.home].t - lead) && !(taker && t < (taker.until ?? taker.t + 0.5)) && !S.some(q => Math.abs(q - t) < wait) && mean(t) < fair && !held(t) && !soon(t); };
    const keep = pts.filter(p => !blind(samples.findIndex(s => s.t >= p.t - 1e-3), p.t)); let ppl = null;
    samples.forEach((s, k) => { if (s.people.length) ppl = s.people; if (ppl && k % 4 === 0 && blind(k, s.t)) { const x = boxX(ppl, goal[k], o.box); if (x != null) keep.push({ t: s.t, x }); } });
    pts.length = 0; pts.push(...keep.sort((p, q) => p.t - q.t));
  }
  const lerpAt = (P, t) => {
    if (!P.length) return null;
    if (t <= P[0].t) return P[0].x; if (t >= P[P.length - 1].t) return P[P.length - 1].x;
    let lo = 0, hi = P.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (P[m].t <= t) lo = m; else hi = m; }
    return P[lo].x + (P[hi].x - P[lo].x) * (t - P[lo].t) / (P[hi].t - P[lo].t);
  };
  if (ball.home != null && goal) {
    const { early = 0.6, lean = 0.05, net = 0.75 } = o.goalIn || {}, at = samples[ball.home].t, xAt = t => { const k = samples.findIndex(s => s.t >= t - 1e-3); return k < 0 || !goal[k] ? null : goal[k].x; };
    // the shot itself: the ball and the goal together in the frame, as far as they fit
    const grid = []; for (let t = at - early; t < at; t += 0.08) { const b = lerpAt(pts, t), g = xAt(t); if (b != null && g != null && t >= shot.a) grid.push({ t, x: b + (Math.abs(g - b) < 0.4 ? clamp(g - b, -lean, lean) * clamp((t - at + early) / 0.3, 0, 1) : 0) }); }
    const rest = pts.filter(p => p.t < at - early); pts.length = 0; pts.push(...rest, ...grid);
    const end = ball[ball.home] && goal[ball.home] ? ball[ball.home].x - goal[ball.home].x : 0, side = Math.abs(end) < 0.17 ? Math.sign(end) * Math.max(0, Math.abs(end) - 0.03) : 0; // which corner of the net it lies in
    for (let k = ball.home; k < samples.length; k += 5) { const c = lerpAt(crowd, samples[k].t), g = goal[k]; if (g) { const x = clamp(g.x + side * clamp(2 - (samples[k].t - at) / 0.9, 0, 1), 0, 1); pts.push({ t: samples[k].t, x: side && samples[k].t < at + 1.2 ? x : x + clamp(((c ?? x) - x) * (1 - net), -0.1, 0.1) }); } }
  }
  if (withBall) for (const p of pts) { const c = lerpAt(crowd, p.t); if (c != null) p.x += clamp(c - p.x, -0.07, 0.07); }
  let j = 0, q = 0;
  for (let i = 0; i < n; i++) {
    const t = shot.a + i * STEP;
    while (j < pts.length && pts[j].t < t) j++;
    const before = j > 0 ? t - pts[j - 1].t : Infinity, after = j < pts.length ? pts[j].t - t : Infinity;
    const near = Math.min(before, after), gap = before + after;
    const b = lerpAt(pts, t), c = lerpAt(crowd, t);
    while (q + 1 < sure.length && Math.abs(sure[q + 1] - t) <= Math.abs(sure[q] - t)) q++;
    seen[i] = close && !withBall ? 'close' : sure.length && Math.abs(sure[q] - t) < 0.4 ? 'ball' : 'lost';
    if (b == null) x[i] = c == null ? 0.5 : c;
    else { // long gap: drift from the last known ball position towards the players
      const w = c == null || gap < 1.6 ? 0 : clamp((near - 0.6) / 1.2, 0, 0.8);
      x[i] = b * (1 - w) + (c == null ? 0 : c * w);
    }
  }
  return { x, seen, ball: close && !withBall ? [] : ball.map((b, i) => b && [samples[i].t, b.x, b.y]).filter(Boolean) };
}
// Camera operator: ignores small moves inside a dead zone, pans smoothly, never lets the ball reach the frame edge.
export function cameraPath(target, win, smooth = 1) {
  if (win >= 1) return target.map(() => 0.5);
  const lo = win / 2, hi = 1 - win / 2, dead = win * 0.09, keep = win * 0.18;
  const raw = gauss(target, 0.12 / STEP), cam = new Array(raw.length);
  // two-sided dead zone keeps the pan centred in time (no lag behind the ball)
  const pass = a => { const o = [a[0]]; for (let i = 1; i < a.length; i++) { const p = o[i - 1]; o[i] = a[i] > p + dead ? a[i] - dead : a[i] < p - dead ? a[i] + dead : p; } return o; };
  const f = pass(raw), b = pass(raw.slice().reverse()).reverse();
  for (let i = 0; i < raw.length; i++) cam[i] = (f[i] + b[i]) / 2;
  let c = gauss(cam, 0.45 * smooth / STEP);
  for (let k = 0; k < 2; k++) c = gauss(c.map((v, i) => clamp(v, raw[i] - keep, raw[i] + keep)), 0.12 / STEP);
  return c.map(v => clamp(v, lo, hi));
}

// What to follow in every shot, from everything the workers saw.
export function findTargets(duration, cuts, samples, o = {}) {
  const list = shotsFromCuts(cuts, duration).map(s => { const S = samples.filter(q => q.t >= s.a - 1e-3 && q.t < s.b - 1e-3); return { s, S: lookClose(S).close ? S : withFlights(S, flights(S, o.flights)) }; }), logos = findLogos(list.map(q => q.S));
  const near = list.map(({ S }) => lookClose(S).close);
  // A goal is followed by a celebration: a few seconds of close-ups. A single short close-up is just a player on the ball.
  const { party = 2.5 } = o, ends = i => { let t = 0, k = i + 1; while (k < list.length && near[k]) { t += list[k].s.b - list[k].s.a; k++; } return k === list.length || t > party; };
  const shots = list.map(({ s, S }, i) => {
    const close = near[i], goal = close ? null : findGoal(S), ending = ends(i), ball = linkBall(S, { logos, goal, ending, ...o });
    if (goal && ending) { const k = shotIn(S, ball, goal, o.shotIn); if (k != null && (ball.home == null || k < ball.home)) {
      // seen on its way right into the net: follow it to the end
      let e = k; for (let i = k; i < S.length && S[i].t < S[e].t + 0.13; i++) if (ball[i] && ball[i].fly) e = i;
      ball.home = e; for (let i = e + (e > k ? 1 : 0); i < ball.length; i++) ball[i] = null;
    } }
    return { s, S, ball, close, goal, taker: close ? null : setPiece(s, S, ball, near[i - 1] ? goal : null) || corner(s, S, ball, goal, o.corner) || freeKick(s, S, ball, goal, o.wall), play: !close && ball.filter(Boolean).length > 10 };
  });
  // Before the kick there is often a close-up, and before that the same wide picture, waiting: the taker is in the same place
  shots.forEach((k, i) => {
    if (!k.taker) return; let j = i - 1; while (j >= 0 && shots[j].close) j--;
    const w = shots[j]; if (!w || j === i - 1 || w.taker || w.ball.filter(b => b && b.sure).length > 1) return;
    const g = groupX(w.S); if (g != null && k.taker.group != null && Math.abs(g - k.taker.group) < 0.08) w.taker = { x: k.taker.x, t: w.s.b };
  });
  return shots.map(({ s, S, ball, taker, goal }, i) => targetPath(s, S, ball, !!shots[i + 1] && shots[i + 1].play, taker, goal, o));
}

// Everything the editor needs for one video: per-shot targets, plus cached camera paths per format.
export class Framing {
  constructor(W, H, duration, cuts, targets) { // targets: from findTargets, or null while the video is still being read
    this.W = W; this.H = H; this.duration = duration; this.shots = shotsFromCuts(cuts, duration);
    this.keys = []; this.follow = true; this.cache = {};
    this.ready = !!targets; this.targets = targets || this.shots.map(() => ({ x: [0.5, 0.5], seen: ['wait', 'wait'] }));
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
  ballAt(t) { // where the ball is on the original, or null when it is hidden
    const B = this.targets[shotAt(this.shots, t)].ball || []; let i = 0; while (i < B.length && B[i][0] < t) i++;
    const a = B[i - 1], b = B[i]; if (!a || !b) { const n = a || b; return n && Math.abs(n[0] - t) < 0.1 ? { x: n[1], y: n[2] } : null; }
    if (b[0] - a[0] > 0.5) return null; const f = (t - a[0]) / (b[0] - a[0]); return { x: a[1] + (b[1] - a[1]) * f, y: a[2] + (b[2] - a[2]) * f };
  }
  seenAt(t) { const s = shotAt(this.shots, t), a = this.targets[s].seen; return a[clamp(Math.round((t - this.shots[s].a) / STEP), 0, a.length - 1)]; }
}

export const fmtTime = s => { s = Math.max(0, s); const m = Math.floor(s / 60); return m + ':' + (s % 60).toFixed(1).padStart(4, '0'); };
