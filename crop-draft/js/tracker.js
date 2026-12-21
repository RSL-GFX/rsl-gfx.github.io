// Runs the workers: a few read different stretches of the video side by side, one looks for the ball. The editor stays usable meanwhile.
const V = '?v=' + new URL(import.meta.url).searchParams.get('v');
const make = f => new Worker(new URL(f + V, import.meta.url), { type: 'module' });
let ball = null, state = { load: 0, ready: false, failed: '' }, job = null, runs = 0;

export function warmUp() { // get the ball finder ready before a video is chosen
  if (ball) return; ball = make('./ball-worker.js');
  ball.onmessage = ({ data: d }) => {
    if (d.type === 'load') state.load = d.done; else if (d.type === 'ready') { state.ready = true; state.kind = d.kind; }
    else if (d.type === 'failed') { state.failed = d.message; console.warn('Ball finder:', d.message); }
    if (job) job.onBall(d);
  };
  ball.onerror = e => { state.failed = e.message || 'The ball finder failed to start'; if (job) job.fail('The ball finder failed to start. Reload the page and try again.'); };
}
export function stop() { if (job) { job.scans.forEach(w => w.terminate()); job = null; ball.postMessage({ type: 'drop' }); } }

// onThumb({t,bmp}), onProgress(0..1, text) while it works. Resolves with {cuts, targets, seconds}.
export function track(file, duration, { onThumb, onProgress }) {
  stop(); warmUp(); const run = ++runs, t0 = performance.now(), every = Math.max(0.5, duration / 240);
  const n = duration < 6 ? 1 : Math.max(1, Math.min(4, Math.floor((navigator.hardwareConcurrency || 4) / 2)));
  return new Promise((res, rej) => {
    const samples = new Map(), cuts = [], early = new Map(), at = new Array(n).fill(0); let done = 0, asked = 0, seen = 0, sent = false;
    const fail = m => { if (job === J) stop(); rej(new Error(m)); }, J = job = { scans: [], onBall, fail };
    const fill = (q, d) => { q.balls = d.balls; q.people = d.people; q.det = d.ok; };
    function tell() {
      const a = at.reduce((x, y) => x + y, 0) / duration, b = asked ? seen / asked : 0, p = a * (0.1 + 0.9 * b);
      onProgress(Math.min(0.99, p), !state.ready && !state.failed ? (state.load && state.load < 1 ? `Getting the ball finder, first time only: ${Math.round(state.load * 100)}%` : 'Starting the ball finder') : 'Following the ball');
      if (!sent && done === n && seen === asked) {
        sent = true; const list = [...samples.values()].sort((x, y) => x.t - y.t);
        ball.postMessage({ type: 'path', run, duration, cuts: cuts.sort((x, y) => x - y), samples: list });
      }
    }
    function onBall(d) {
      if (d.run && d.run !== run) return;
      if (d.type === 'seen') { seen++; early.set(d.t, d); const q = samples.get(d.t); if (q) fill(q, d); }
      if (d.type === 'path') { stop(); res({ cuts, targets: d.targets, seconds: (performance.now() - t0) / 1000, kind: state.failed ? 'none' : state.kind }); return; }
      tell();
    }
    for (let i = 0; i < n; i++) {
      const w = make('./scan-worker.js'), ch = new MessageChannel(), from = i * duration / n, to = i === n - 1 ? duration + 1 : (i + 1) * duration / n; J.scans.push(w);
      ball.postMessage({ type: 'port', run, port: ch.port1 }, [ch.port1]);
      w.onmessage = ({ data: d }) => {
        if (d.type === 'sample') { const q = d.q, e = early.get(q.t); if (q.det) asked++; if (e) fill(q, e); samples.set(q.t, q); }
        else if (d.type === 'cut') cuts.push(d.t); else if (d.type === 'thumb') onThumb(d);
        else if (d.type === 'at') { at[i] = Math.max(0, d.t - from); tell(); }
        else if (d.type === 'done') { at[i] = duration / n; done++; tell(); } else if (d.type === 'error') fail(d.message);
      };
      w.onerror = e => fail(e.message || 'The video reader failed to start');
      w.postMessage({ file, from, to, every, look: true, port: ch.port2 }, [ch.port2]);
    }
  });
}
