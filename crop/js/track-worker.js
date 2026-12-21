// Reads the video on this computer: scene cuts, timeline thumbnails, camera movement, and the ball and players in the picture.
// First pass looks for the ball about 8 times a second. Where that isn't enough (fast shots, ball hidden), a second pass checks 25 times a second.
import * as MB from './vendor/mediabunny.min.mjs';
import * as ort from './vendor/ort/ort.webgpu.bundle.min.mjs';
import { MW, MH, toGray, pyramid, estimateMotion, grassAt } from './motion.js?v=1797887211';
import { linkBall, shotsFromCuts, shotAt } from './core.js?v=1797887211';
ort.env.wasm.wasmPaths = new URL('./vendor/ort/', import.meta.url).href;
ort.env.wasm.numThreads = 1;
ort.env.logLevel = 'error';

const GRID = 0.04, EVERY = 3, SIZE = 384, BALL = 37, PERSON = 1;
let session = null;

async function loadModel(url) {
  let buf = null, cache = null;
  try { cache = await caches.open('crop-ball-finder'); const hit = await cache.match(url); if (hit) buf = await hit.arrayBuffer(); } catch (e) {}
  if (!buf) {
    const r = await fetch(url); if (!r.ok) throw new Error('The ball finder could not be downloaded (' + r.status + ')');
    const total = +r.headers.get('content-length') || 54e6, parts = []; let got = 0;
    for (const rd = r.body.getReader(); ;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; postMessage({ type: 'load', done: Math.min(1, got / total) }); }
    const blob = new Blob(parts); buf = await blob.arrayBuffer();
    try { for (const k of await cache.keys()) await cache.delete(k); await cache.put(url, new Response(blob)); } catch (e) {}
  }
  session = await ort.InferenceSession.create(new Uint8Array(buf), { executionProviders: ['webgpu'], graphOptimizationLevel: 'all' });
}

const mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225], LUT = mean.map((m, c) => Float32Array.from({ length: 256 }, (_, v) => (v / 255 - m) / std[c]));
const inC = new OffscreenCanvas(SIZE, SIZE).getContext('2d', { willReadFrequently: true });
inC.imageSmoothingQuality = 'medium';
const sig = v => 1 / (1 + Math.exp(-v));
function tiles(W, H) { // the whole picture, plus overlapping close-ups where a far ball is big enough to see
  const k = Math.min(W, H * 640 / 1080), nx = Math.max(1, Math.ceil(W / k - 0.05)), out = [[0, 0, W, H]];
  for (const y of [0, H - k]) for (let i = 0; i < nx; i++) out.push([nx > 1 ? i * (W - k) / (nx - 1) : (W - k) / 2, y, k, k]);
  return out;
}
function tiles2(W, H) { // second look: a different grid, so a blurred ball lands somewhere else in the picture the model sees
  const k = Math.min(W, H * 640 / 1080), nx = Math.max(1, Math.ceil(W / k - 0.05)) + 1, out = [];
  for (let i = 0; i < nx; i++) out.push([i * (W - k) / (nx - 1), (H - k) * 0.39, k, k]);
  return out;
}
const dedupe = (a, d) => { a.sort((p, q) => q.p - p.p); const o = []; for (const q of a) if (!o.some(z => Math.hypot(z.x - q.x, (z.y - q.y) * 0.56) < d)) o.push(q); return o; };
async function detect(sample, W, H, grid) {
  const balls = [], people = [], N = SIZE * SIZE;
  for (const [x, y, w, h] of grid) {
    sample.draw(inC, x, y, w, h, 0, 0, SIZE, SIZE);
    const d = inC.getImageData(0, 0, SIZE, SIZE).data, f = new Float32Array(3 * N);
    for (let i = 0, j = 0; j < N; i += 4, j++) { f[j] = LUT[0][d[i]]; f[N + j] = LUT[1][d[i + 1]]; f[2 * N + j] = LUT[2][d[i + 2]]; }
    const r = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', f, [1, 3, SIZE, SIZE]) });
    const box = r.dets.data, cls = r.labels.data, C = r.labels.dims[2], n = r.labels.dims[1];
    for (let i = 0; i < n; i++) for (const [c, th, out] of [[BALL, 0.08, balls], [PERSON, 0.4, people]]) {
      const p = sig(cls[i * C + c]); if (p < th) continue;
      out.push({ x: (x + box[i * 4] * w) / W, y: (y + box[i * 4 + 1] * h) / H, w: box[i * 4 + 2] * w / W, h: box[i * 4 + 3] * h / H, p });
    }
  }
  return { balls: dedupe(balls, 0.006), people: dedupe(people, 0.012) };
}

self.onmessage = async ({ data: { file, model, gpu } }) => {
  try {
    const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS });
    const vt = await input.getPrimaryVideoTrack();
    if (!vt || !await vt.canDecode()) throw new Error('This browser cannot read the video. Export it from Premiere as H.264 MP4 and try again.');
    const duration = await vt.computeDuration(), W = vt.displayWidth, H = vt.displayHeight;
    postMessage({ type: 'info', duration, W, H });
    let track = false, why = '';
    if (gpu) try { await loadModel(model); track = true; } catch (e) { console.warn(e); why = String(e && e.message || e); }
    postMessage({ type: 'ready', track, why });

    const sink = new MB.VideoSampleSink(vt);
    const g = new OffscreenCanvas(48, 27).getContext('2d', { willReadFrequently: true }), m = new OffscreenCanvas(MW, MH).getContext('2d', { willReadFrequently: true });
    const th = new OffscreenCanvas(160, 90), tc = th.getContext('2d'), every = Math.max(0.5, duration / 240);
    const cuts = [], samples = []; let prev = null, avg = 0, nextThumb = 0, nextGrid = 0, k = 0, pyr = null, last = 0;
    const look = async (s, q, grid) => { const r = await detect(s, W, H, grid); s.draw(m, 0, 0, MW, MH); const px = m.getImageData(0, 0, MW, MH).data; r.balls.forEach(b => { b.grass = grassAt(px, b.x, b.y); }); q.balls = dedupe([...q.balls, ...r.balls], 0.006); if (!q.people.length) q.people = r.people; q.det = true; };

    for await (const s of sink.samples()) {
      try {
        const t = Math.max(0, s.timestamp);
        if (t >= nextThumb) { s.draw(tc, 0, 0, 160, 90); const bmp = th.transferToImageBitmap(); postMessage({ type: 'thumb', t, bmp }, [bmp]); nextThumb = t + every; }
        s.draw(g, 0, 0, 48, 27);
        const d = g.getImageData(0, 0, 48, 27).data, cur = new Float32Array(48 * 27 * 3); let cut = false;
        for (let i = 0, j = 0; i < d.length; i += 4) { cur[j++] = d[i]; cur[j++] = d[i + 1]; cur[j++] = d[i + 2]; }
        if (prev) { // a cut is a single big jump compared with the motion just before it
          let z = 0; for (let i = 0; i < cur.length; i++) z += Math.abs(cur[i] - prev[i]); z /= cur.length * 255;
          if (z > 0.1 && z > avg * 3.5 + 0.03 && (!cuts.length || t - cuts[cuts.length - 1] > 0.3)) { cuts.push(t); cut = true; } else avg = avg * 0.85 + z * 0.15;
        }
        prev = cur;
        if (track && (cut || t >= nextGrid - 1e-3)) {
          nextGrid = t + GRID; if (cut) { k = 0; pyr = null; }
          s.draw(m, 0, 0, MW, MH); const P = pyramid(toGray(m.getImageData(0, 0, MW, MH).data));
          const q = { t, ts: s.timestamp, balls: [], people: [], det: false, cam: pyr && estimateMotion(pyr, P) }; pyr = P; samples.push(q);
          if (k++ % EVERY === 0) await look(s, q, tiles(W, H));
        }
        if (t - last > 0.2) { last = t; postMessage({ type: 'progress', done: t / duration }); }
      } finally { s.close(); }
    }
    postMessage({ type: 'progress', done: 1 });

    if (track) { // second pass, only on the moments of open play where the ball was not found with confidence
      const shots = shotsFromCuts(cuts, duration), want = new Map();
      shots.forEach((sh, i) => {
        const S = samples.filter(q => shotAt(shots, q.t) === i), ran = S.filter(q => q.det);
        if (ran.length < 3 || ran.filter(q => q.people.length >= 5).length < ran.length / 2) return; // close-up: nothing to follow
        const ball = linkBall(S), good = S.filter((q, j) => ball[j] && ball[j].p > 0.45).map(q => q.t);
        for (const q of S) { let a = Infinity, b = Infinity; for (const t of good) { if (t <= q.t) a = q.t - t; else { b = t - q.t; break; } } if (a > 0 && a + b > 0.3) want.set(q.ts, q); }
      });
      const list = [...want.values()]; let n = 0;
      for (let i = 0; i < list.length;) {
        let j = i; while (j + 1 < list.length && list[j + 1].t - list[j].t < 0.5) j++;
        for await (const s of sink.samples(list[i].ts, list[j].ts + 1e-3)) {
          try { const q = want.get(s.timestamp); if (q && !q.again) { q.again = true; await look(s, q, q.det ? tiles2(W, H) : [...tiles(W, H), ...tiles2(W, H)]); postMessage({ type: 'progress2', done: ++n / list.length }); } } finally { s.close(); }
        }
        i = j + 1;
      }
    }
    postMessage({ type: 'done', cuts, samples, track });
  } catch (e) { postMessage({ type: 'error', message: String(e && e.message || e) }); }
};
