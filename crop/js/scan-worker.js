// Reads the whole video once: finds the scene cuts on every frame and makes the timeline thumbnails.
import * as MB from './vendor/mediabunny.min.mjs';

self.onmessage = async ({ data: { file } }) => {
  try {
    const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS });
    const vt = await input.getPrimaryVideoTrack();
    if (!vt || !await vt.canDecode()) throw new Error('This browser cannot read the video. Export it from Premiere as H.264 MP4 and try again.');
    const duration = await vt.computeDuration(), W = vt.displayWidth, H = vt.displayHeight;
    postMessage({ type: 'info', duration, W, H });
    const gw = 48, gh = 27, g = new OffscreenCanvas(gw, gh).getContext('2d', { willReadFrequently: true });
    const th = new OffscreenCanvas(160, 90), tc = th.getContext('2d'), every = Math.max(0.5, duration / 240);
    let prev = null, pd = 0, avg = 0, nextThumb = 0, n = 0; const cuts = [];
    for await (const s of new MB.VideoSampleSink(vt).samples()) {
      const t = s.timestamp;
      s.draw(g, 0, 0, gw, gh);
      if (t >= nextThumb) { s.draw(tc, 0, 0, 160, 90); const bmp = th.transferToImageBitmap(); postMessage({ type: 'thumb', t, bmp }, [bmp]); nextThumb = t + every; }
      s.close();
      const d = g.getImageData(0, 0, gw, gh).data, cur = new Float32Array(gw * gh * 3);
      for (let i = 0, j = 0; i < d.length; i += 4) { cur[j++] = d[i]; cur[j++] = d[i + 1]; cur[j++] = d[i + 2]; }
      if (prev) {
        const diff = frameDiff(prev, cur);
        // a cut is a single big jump compared with the motion just before it
        if (diff > 0.1 && diff > avg * 3.5 + 0.03 && (!cuts.length || t - cuts[cuts.length - 1] > 0.3)) cuts.push(t); else avg = avg * 0.85 + diff * 0.15;
      }
      prev = cur;
      if (++n % 10 === 0) postMessage({ type: 'progress', done: t / duration });
    }
    postMessage({ type: 'done', cuts });
  } catch (e) { postMessage({ type: 'error', message: String(e && e.message || e) }); }
};
function frameDiff(a, b) { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length / 255; }
