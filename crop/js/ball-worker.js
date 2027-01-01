// The ball finder (RF-DETR Nano), running on this computer's graphics card. Looks at pieces of the picture sent by the scan workers,
// and works out the path to follow once everything has been seen.
import * as ort from './vendor/ort/ort.webgpu.bundle.min.mjs';
import { grassAt } from './motion.js?v=1798817509';
import { findTargets } from './core.js?v=1798817509';
ort.env.wasm.wasmPaths = new URL('./vendor/ort/', import.meta.url).href;
ort.env.wasm.numThreads = 1;
ort.env.logLevel = 'error';

const SIZE = 384, BALL = 37, PERSON = 1, STORE = 'crop-ball-finder';
const FILES = { half: '../models/ball-finder-f16.onnx?v=1', full: '../models/ball-finder.onnx?v=1' }; // half precision is faster, where the graphics card has it
let session = null, kind = '';

const mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225], LUT = mean.map((m, c) => Float32Array.from({ length: 256 }, (_, v) => (v / 255 - m) / std[c]));
const sig = v => 1 / (1 + Math.exp(-v)), N = SIZE * SIZE;
const dedupe = (a, d) => { a.sort((p, q) => q.p - p.p); const o = []; for (const q of a) if (!o.some(z => Math.hypot(z.x - q.x, (z.y - q.y) * 0.56) < d)) o.push(q); return o; };
async function fetchModel(name) {
  const url = new URL(FILES[name], import.meta.url).href; let cache = null;
  try { cache = await caches.open(STORE); const hit = await cache.match(url); if (hit) return new Uint8Array(await hit.arrayBuffer()); } catch (e) {}
  const r = await fetch(url); if (!r.ok) throw new Error('The ball finder could not be downloaded (' + r.status + ')');
  const total = +r.headers.get('content-length') || 54e6, parts = []; let got = 0, told = 0;
  for (const rd = r.body.getReader(); ;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; if (got - told > 5e5) { told = got; postMessage({ type: 'load', done: Math.min(1, got / total) }); } }
  const blob = new Blob(parts); try { await cache.put(url, new Response(blob)); } catch (e) {}
  return new Uint8Array(await blob.arrayBuffer());
}
// A drawn pitch with one ball at a known place. Some graphics cards compute wrong numbers without any error, so every start has to find it.
function testCard() {
  const px = new Uint8Array(SIZE * SIZE * 4), put = (x, y, c) => px.set([...c, 255], (y * SIZE + x) * 4);
  const disc = (X, Y, r, c) => { for (let y = Y - r; y <= Y + r; y++) for (let x = X - r; x <= X + r; x++) if ((x - X) ** 2 + (y - Y) ** 2 <= r * r) put(x, y, c); };
  const rect = (X, Y, w, h, c) => { for (let y = Y; y < Y + h; y++) for (let x = X; x < X + w; x++) put(x, y, c); };
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) put(x, y, Math.abs(y - 300) < 2 ? [235, 240, 235] : (x >> 5) % 2 ? [60, 130, 45] : [66, 142, 50]);
  for (const [x, y, c] of [[100, 120, [235, 235, 240]], [230, 170, [240, 210, 30]], [300, 90, [235, 235, 240]]]) { disc(x, y, 7, [90, 60, 45]); rect(x - 9, y + 7, 18, 26, c); rect(x - 8, y + 33, 7, 24, [20, 20, 25]); rect(x + 1, y + 33, 7, 24, [20, 20, 25]); }
  disc(170, 215, 5, [250, 250, 250]); disc(171, 216, 2, [60, 60, 60]); return px.buffer;
}
async function start(name, ep) {
  const s = await ort.InferenceSession.create(await fetchModel(name), { executionProviders: [ep], graphOptimizationLevel: 'all' });
  const b = (await lookAt([{ x: 0, y: 0, w: 1, h: 1, px: testCard() }], s)).balls[0]; // also prepares the graphics card, so the first real look is fast
  if (!b || Math.abs(b.p - 0.79) > 0.12 || Math.abs(b.x - 0.443) > 0.01 || Math.abs(b.y - 0.561) > 0.01) { s.release().catch(() => {}); throw new Error(`${name} on ${ep} failed the test picture: ` + (b ? [b.p, b.x, b.y].map(v => v.toFixed(3)).join(' ') : 'no ball')); }
  if (session) session.release().catch(() => {}); session = s; kind = ep === 'webgpu' ? name : 'cpu';
}
const ready = (async () => {
  let a = null; try { a = navigator.gpu && await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' }); } catch (e) {}
  if (a && a.features.has('shader-f16')) try { await start('half', 'webgpu'); return; } catch (e) { console.warn(e); }
  if (a) try { await start('full', 'webgpu'); return; } catch (e) { console.warn(e); }
  await start('full', 'wasm');
})();
ready.then(() => postMessage({ type: 'ready', kind }), e => postMessage({ type: 'failed', message: String(e && e.message || e) }));

async function lookAt(jobs, s = session) {
  const balls = [], people = [];
  for (const { x, y, w, h, px } of jobs) {
    const d = new Uint8Array(px), f = new Float32Array(3 * N);
    for (let i = 0, j = 0; j < N; i += 4, j++) { f[j] = LUT[0][d[i]]; f[N + j] = LUT[1][d[i + 1]]; f[2 * N + j] = LUT[2][d[i + 2]]; }
    const r = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', f, [1, 3, SIZE, SIZE]) });
    const box = r.dets.data, cls = r.labels.data, C = r.labels.dims[2], n = r.labels.dims[1];
    for (let i = 0; i < n; i++) for (const [c, th, out] of [[BALL, 0.08, balls], [PERSON, 0.4, people]]) {
      const p = sig(cls[i * C + c]); if (!(p >= th)) continue;
      out.push({ x: x + box[i * 4] * w, y: y + box[i * 4 + 1] * h, w: box[i * 4 + 2] * w, h: box[i * 4 + 3] * h, p });
    }
  }
  return { balls: dedupe(balls, 0.006), people: dedupe(people, 0.012) };
}
const queue = []; let busy = false, dead = false;
async function pump() {
  if (busy) return; busy = true;
  try { await ready; } catch (e) { dead = true; }
  while (queue.length) {
    const { port, run, t, jobs, small } = queue.shift(); let r = null;
    if (!dead) try {
      try { r = await lookAt(jobs); } catch (e) { // the graphics card gave up in the middle (sleep, driver restart, too little memory): go on with the processor
        if (kind === 'cpu') throw e; console.warn(e); await start('full', 'wasm'); postMessage({ type: 'ready', kind }); r = await lookAt(jobs);
      }
      const d = new Uint8ClampedArray(small); r.balls.forEach(b => { b.grass = grassAt(d, b.x, b.y); });
    } catch (e) { dead = true; r = null; postMessage({ type: 'failed', message: String(e && e.message || e) }); }
    postMessage({ type: 'seen', run, t, ok: !!r, ...(r || { balls: [], people: [] }) }); port.postMessage(1);
  }
  busy = false;
}
self.onmessage = ({ data: d }) => {
  if (d.type === 'port') d.port.onmessage = ({ data }) => { queue.push({ port: d.port, run: d.run, ...data }); pump(); };
  else if (d.type === 'drop') queue.length = 0;
  else if (d.type === 'path') postMessage({ type: 'path', run: d.run, targets: findTargets(d.duration, d.cuts, d.samples) });
};
