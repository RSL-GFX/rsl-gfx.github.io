// Reads one stretch of the video on this computer: scene cuts, timeline thumbnails, camera movement and ball-like spots,
// 25 times a second. Eight times a second it also cuts out the pieces of the picture that the ball finder looks at.
import * as MB from './vendor/mediabunny.min.mjs';
import { MW, MH, toGray, pyramid, estimateMotion, grassAt } from './motion.js?v=1798817016';
import { SW, SH, findSpots } from './spots.js?v=1798817016';
import { findGoals } from './goal.js?v=1798817016';
import { reader } from './reader.js?v=1798817016';
import { plate, findMovers } from './movers.js?v=1798817016';

const GRID = 0.04, LOOK = 3, SIZE = 384, CW = 64, CH = 36, LEAD = 0.4;
const canvas = (w, h) => { const c = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true, alpha: false }); c.imageSmoothingQuality = 'medium'; return c; };
const big = canvas(SW, SH), tile = canvas(SIZE, SIZE), tiny = canvas(CW, CH);

function shrink(d) { // SW x SH -> MW x MH
  const o = new Uint8ClampedArray(MW * MH * 4), k = SW / MW;
  for (let y = 0, q = 0; y < MH; y++) for (let x = 0; x < MW; x++, q += 4) {
    let r = 0, g = 0, b = 0;
    for (let j = 0; j < k; j++) for (let i = 0, p = ((y * k + j) * SW + x * k) * 4; i < k; i++, p += 4) { r += d[p]; g += d[p + 1]; b += d[p + 2]; }
    o[q] = r / 9; o[q + 1] = g / 9; o[q + 2] = b / 9; o[q + 3] = 255;
  }
  return o;
}
const sums = d => { const o = new Float32Array(CW * CH * 3); let j = 0; for (let i = 0; i < d.length; i += 4) { o[j++] = d[i]; o[j++] = d[i + 1]; o[j++] = d[i + 2]; } return o; };
const small = s => { s.draw(tiny, 0, 0, CW, CH); return sums(tiny.getImageData(0, 0, CW, CH).data); };
const full = c => c.H || [c.s, 0, c.tx, 0, c.s, c.ty, 0, 0, 1];
const diff = (a, b) => { let z = 0; for (let i = 0; i < a.length; i++) z += Math.abs(a[i] - b[i]); return z / a.length / 255; };
function alike(a, b) { // 1 = same picture, 0 = nothing in common
  let ma = 0, mb = 0, ab = 0, aa = 0, bb = 0; for (let i = 0; i < a.length; i++) { ma += a[i]; mb += b[i]; } ma /= a.length; mb /= a.length;
  for (let i = 0; i < a.length; i++) { const u = a[i] - ma, v = b[i] - mb; ab += u * v; aa += u * u; bb += v * v; }
  return ab / Math.sqrt(aa * bb || 1);
}
function pitch(d) { // where the grass starts, and how much of the picture it fills
  const rows = new Float32Array(MH); let all = 0;
  for (let y = 0, p = 0; y < MH; y++) { let n = 0; for (let x = 0; x < MW; x++, p += 4) if (d[p + 1] > d[p] * 1.05 && d[p + 1] > d[p + 2] * 1.2 && d[p + 1] > 40) n++; rows[y] = n / MW; all += rows[y] / MH; }
  let top = 0; for (let y = 0; y < MH - 5; y++) if (rows.subarray(y, y + 5).every(v => v > 0.35)) { top = y / MH; break; }
  return { top, all };
}
// Open play: a row of three overlapping close-ups where a far ball is big enough to see, mostly along the top of the pitch, now and then the bottom.
// The whole picture, now and then, is for the close-ups on a player.
function pieces(W, H, n, { top, all }) {
  const out = n % (all < 0.35 ? 2 : 4) ? [] : [[0, 0, W, H]]; if (all < 0.2) return out;
  const k = Math.min(W, H * 640 / 1080), nx = Math.max(1, Math.ceil(W / k - 0.05)), hi = Math.max(0, Math.min(H - k, (top - 0.05) * H)), lo = H - k, row = y => { for (let i = 0; i < nx; i++) out.push([nx > 1 ? i * (W - k) / (nx - 1) : (W - k) / 2, y, k, k]); };
  const two = lo - hi > 0.08 * H, m = n % 4;
  if (!two) row(hi); else { if (m !== 1) row(hi); if (m === 1 || m === 3) row(lo); }
  if (m === 1 && hi > 0.12 * H) row(0); // a high ball flies in front of the crowd
  return out;
}

self.onmessage = async ({ data: { file, from, to, every, look, port } }) => {
  let waiting = 0, wake = null; if (port) port.onmessage = () => { waiting--; if (wake) { wake(); wake = null; } };
  try {
    const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS }), vt = await input.getPrimaryVideoTrack();
    if (!vt || !await vt.canDecode()) throw new Error('This browser cannot read the video. Export it from Premiere as H.264 MP4 and try again.');
    const W = vt.displayWidth, H = vt.displayHeight, th = new OffscreenCanvas(160, 90), tc = th.getContext('2d', { willReadFrequently: true });
    let cell = -1, prev = null, pyr = null, avg = 0, calm = null, lastCut = -1, k = 0, n = 0, thumb = Math.ceil(from / every - 1e-6) * every, sent = 0, between = [];
    let late = null, two = null, one = null; // a picture is compared with the one after it too, so its results wait for one picture
    const send = next => { if (late) { if (two && one && next && late.q.cam && next.cam && one.k === two.k + 1) late.q.moves = findMovers(two.plate, one.plate, next.plate, full(late.q.cam), full(next.cam)); postMessage({ type: 'sample', q: late.q }); late = null; } };
    for await (const s of new MB.VideoSampleSink(vt, await reader(vt)).samples(Math.max(0, from - LEAD), to)) {
      const t = Math.max(0, s.timestamp), c = Math.floor(t / GRID + 0.02);
      if (c === cell) { between.push(s); continue; } // 50 or 60 frames a second: the frames in between only matter around a cut
      cell = c;
      try {
        s.draw(big, 0, 0, SW, SH); const D = big.getImageData(0, 0, SW, SH).data, d = shrink(D);
        const P = pyramid(toGray(d)); let cam = pyr && estimateMotion(pyr, P);
        const cur = small(s); let cut = -1;
        // A cut is a single big jump compared with the motion just before it, or a picture that suddenly has nothing in common with the last.
        // From one grassy view to another the colours barely change: there, no camera movement can turn one picture into the other.
        if (prev) {
          const z = diff(cur, prev), same = alike(cur, prev);
          const jump = z > 0.1 && (z > avg * 3.5 + 0.03 || (calm - same > 0.3 && same < 0.3)), swap = !cam && z > 0.05 && z > avg * 1.4 + 0.01 && calm > 0.6 && same < Math.min(0.75, calm - 0.15);
          if ((jump || swap) && t - lastCut > 0.3) {
            cut = t; let a = prev, m = -1; for (const f of [...between, s]) { const b = f === s ? cur : small(f), q = diff(a, b); if (q > m) { m = q; cut = Math.max(0, f.timestamp); } a = b; }
            lastCut = cut; calm = null; if (cut >= from && cut < to) postMessage({ type: 'cut', t: cut });
          } else { avg = avg * 0.72 + z * 0.28; calm = calm == null ? same : calm * 0.72 + same * 0.28; }
        }
        prev = cur; pyr = P; if (cut >= 0) { k = 0; n = 0; cam = null; }
        const grass = pitch(d), here = grass.all >= 0.2 ? { plate: plate(D), cam, k: c } : null; send(here && one && here.k === one.k + 1 ? here : null); two = one; one = here;
        if (t < from) continue;
        if (t >= thumb) { s.draw(tc, 0, 0, 160, 90); const bmp = th.transferToImageBitmap(); postMessage({ type: 'thumb', t, bmp }, [bmp]); while (thumb <= t) thumb += every; }
        const q = { t, balls: [], people: [], spots: [], cam, det: false };
        if (grass.all >= 0.2) { q.spots = findSpots(D); if (Math.round(t / GRID) % 5 === 0) q.goals = findGoals(D); }
        if (look && k++ % LOOK === 0) {
          const list = pieces(W, H, n++, grass);
          if (list.length) {
            q.det = true; q.full = list[0][2] === W; const jobs = list.map(([x, y, w, h]) => { s.draw(tile, x, y, w, h, 0, 0, SIZE, SIZE); return { x: x / W, y: y / H, w: w / W, h: h / H, px: tile.getImageData(0, 0, SIZE, SIZE).data.buffer }; });
            while (waiting > 8) await new Promise(r => { wake = r; }); // don't run too far ahead of the ball finder
            waiting++; port.postMessage({ t, jobs, small: d.buffer }, [...jobs.map(j => j.px), d.buffer]);
          }
        }
        late = { q };
        if (t - sent > 0.4) { sent = t; postMessage({ type: 'at', t }); }
      } finally { s.close(); between.forEach(b => b.close()); between = []; }
    }
    send(null); between.forEach(b => b.close());
    postMessage({ type: 'done' });
  } catch (e) { postMessage({ type: 'error', message: String(e && e.message || e) }); }
};
