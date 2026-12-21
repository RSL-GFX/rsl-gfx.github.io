// Renders the edit: every kept frame is cropped to the camera path and encoded on this computer.
import { FORMATS, cropRect } from './core.js?v=1797887211';
const load = () => import('./vendor/mediabunny.min.mjs');

// The SPL bug: one full-size transparent PNG per format, already in the right place.
const bugs = {};
export function loadBug(fmt) {
  if (!bugs[fmt]) bugs[fmt] = (async () => { const r = await fetch(new URL(`../bugs/${fmt}.png?v=1`, import.meta.url)); if (!r.ok) throw new Error('The bug image could not be loaded. Check the connection and try again.'); return createImageBitmap(await r.blob()); })().catch(e => { delete bugs[fmt]; throw e; });
  return bugs[fmt];
}

export async function exportEdit({ file, clips, fmt, framing, bug, onProgress, isCancelled }) {
  const MB = await load(), F = FORMATS[fmt], mark = bug ? await loadBug(fmt) : null;
  const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS });
  const vt = await input.getPrimaryVideoTrack(), at = await input.getPrimaryAudioTrack();
  if (!vt || !await vt.canDecode()) throw new Error('This browser cannot read the video. Export it from Premiere as H.264 MP4 and try again.');
  const bitrate = Math.round(12e6 * Math.sqrt(F.w * F.h / (1080 * 1920)));
  let codec = null;
  for (const c of ['avc', 'hevc', 'vp9']) if (await MB.canEncodeVideo(c, { width: F.w, height: F.h, bitrate })) { codec = c; break; }
  if (!codec) throw new Error('This browser cannot create video files. Use Google Chrome on a computer.');
  const target = new MB.BufferTarget(), output = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: 'in-memory' }), target });
  const cv = new OffscreenCanvas(F.w, F.h), ctx = cv.getContext('2d', { alpha: false });
  ctx.imageSmoothingQuality = 'high';
  const vs = new MB.CanvasSource(cv, { codec, bitrate, keyFrameInterval: 2 });
  const stats = await vt.computePacketStats(120), fps = stats.averagePacketRate || 25;
  output.addVideoTrack(vs);
  let as = null, ac = null;
  if (at && await at.canDecode()) {
    const cfg = { numberOfChannels: at.numberOfChannels, sampleRate: at.sampleRate, bitrate: 192e3 };
    for (const c of ['aac', 'opus']) if (await MB.canEncodeAudio(c, cfg)) { ac = c; break; }
    if (ac) { as = new MB.AudioBufferSource({ codec: ac, bitrate: 192e3 }); output.addAudioTrack(as); }
  }
  const total = clips.reduce((s, c) => s + c.out - c.in, 0);
  await output.start();
  const stop = () => { if (isCancelled && isCancelled()) throw Object.assign(new Error('Cancelled'), { cancelled: true }); };
  try {
    const video = async () => {
      const sink = new MB.VideoSampleSink(vt); let off = 0, last = -1;
      for (const c of clips) {
        for await (const s of sink.samples(c.in, c.out)) {
          try {
            stop();
            const src = Math.max(s.timestamp, c.in), t = off + src - c.in, W = s.displayWidth, H = s.displayHeight;
            const dur = Math.min(s.duration || 1 / fps, c.out - src);
            if (dur < 0.25 / fps || t <= last) continue; // sliver of a frame at a join
            const r = cropRect(W, H, fmt, framing.at(fmt, src));
            s.draw(ctx, r.x, r.y, r.w, r.h, 0, 0, F.w, F.h);
            if (mark) ctx.drawImage(mark, 0, 0, F.w, F.h);
            await vs.add(t, dur); last = t;
            onProgress && onProgress(Math.min(1, t / total));
          } finally { s.close(); }
        }
        off += c.out - c.in;
      }
      vs.close();
    };
    const audio = async () => {
      if (!as) return;
      const sink = new MB.AudioBufferSink(at), sr = at.sampleRate, ch = at.numberOfChannels; let off = 0, written = 0;
      const push = async (n, fill) => { if (n <= 0) return; const b = new AudioBuffer({ length: n, numberOfChannels: ch, sampleRate: sr }); fill && fill(b); await as.add(b); written += n; };
      for (const c of clips) {
        const begin = written, end = Math.round((off + c.out - c.in) * sr), len = end - begin, fade = Math.min(Math.round(sr * 0.006), len >> 1);
        for await (const { buffer, timestamp } of sink.buffers(c.in, c.out)) {
          stop();
          let from = Math.round((timestamp - c.in) * sr); // position inside the clip
          await push(Math.min(begin + from, end) - written); // hole in the source audio -> silence
          const skip = written - begin - from, n = Math.min(buffer.length - skip, end - written);
          if (skip < 0 || n <= 0) continue;
          const at0 = written - begin;
          await push(n, b => {
            for (let k = 0; k < ch; k++) {
              const d = buffer.getChannelData(k).slice(skip, skip + n);
              for (let i = 0; i < n; i++) { const p = at0 + i, g = Math.min(1, p / fade, (len - 1 - p) / fade); if (g < 1) d[i] *= Math.max(0, g); }
              b.copyToChannel(d, k);
            }
          });
        }
        await push(end - written);
        off += c.out - c.in;
      }
      as.close();
    };
    await Promise.all([video(), audio()]);
    await output.finalize();
  } catch (e) { try { await output.cancel(); } catch (_) {} throw e; }
  return new Blob([target.buffer], { type: 'video/mp4' });
}
