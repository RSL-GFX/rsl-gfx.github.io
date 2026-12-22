// Renders the edit: every kept frame is cropped to the camera path and encoded on this computer.
import { FORMATS, cropRect } from './core.js?v=1797897614';
const load = () => import('../../crop/js/vendor/mediabunny.min.mjs');

// The SPL bug: one full-size transparent PNG per format, already in the right place.
const bugs = {};
export function loadBug(fmt) {
  if (!bugs[fmt]) bugs[fmt] = (async () => { const r = await fetch(new URL(`../../crop/bugs/${fmt}.png?v=1`, import.meta.url)); if (!r.ok) throw new Error('The bug image could not be loaded. Check the connection and try again.'); return createImageBitmap(await r.blob()); })().catch(e => { delete bugs[fmt]; throw e; });
  return bugs[fmt];
}

async function openVideo(MB, { file, name, framing }) {
  const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS });
  const vt = await input.getPrimaryVideoTrack(), at = await input.getPrimaryAudioTrack();
  if (!vt || !await vt.canDecode()) throw new Error(`This browser cannot read “${name}”. Export it from Premiere as H.264 MP4 and try again.`);
  const stats = await vt.computePacketStats(120);
  return { vt, at: at && await at.canDecode() ? at : null, fps: stats.averagePacketRate || 25, framing };
}

// videos: [{file, name, framing}], clips: [{v, in, out}] in timeline order
export async function exportEdit({ videos, clips, fmt, bug, onProgress, isCancelled }) {
  const MB = await load(), F = FORMATS[fmt], mark = bug ? await loadBug(fmt) : null;
  const V = []; for (const c of clips) if (!V[c.v]) V[c.v] = await openVideo(MB, videos[c.v]);
  const all = V.filter(Boolean), fps = Math.max(...all.map(v => v.fps)), mixed = all.some(v => Math.abs(v.fps - fps) > 0.5);
  const bitrate = Math.round(12e6 * Math.sqrt(F.w * F.h / (1080 * 1920)));
  let codec = null;
  for (const c of ['avc', 'hevc', 'vp9']) if (await MB.canEncodeVideo(c, { width: F.w, height: F.h, bitrate })) { codec = c; break; }
  if (!codec) throw new Error('This browser cannot create video files. Use Google Chrome on a computer.');
  const target = new MB.BufferTarget(), output = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: 'in-memory' }), target });
  const cv = new OffscreenCanvas(F.w, F.h), ctx = cv.getContext('2d', { alpha: false });
  ctx.imageSmoothingQuality = 'high';
  const vs = new MB.CanvasSource(cv, { codec, bitrate, keyFrameInterval: 2 });
  output.addVideoTrack(vs);
  // Sound: one track. Videos recorded with another sample rate or channel count are converted to match.
  const sounds = all.map(v => v.at).filter(Boolean), alike = sounds.every(a => a.sampleRate === sounds[0].sampleRate && a.numberOfChannels === sounds[0].numberOfChannels);
  const sr = alike && sounds[0] ? sounds[0].sampleRate : 48000, ch = alike && sounds[0] ? sounds[0].numberOfChannels : 2;
  let as = null;
  if (sounds.length) for (const c of ['aac', 'opus']) if (await MB.canEncodeAudio(c, { numberOfChannels: ch, sampleRate: sr, bitrate: 192e3 })) { as = new MB.AudioBufferSource({ codec: c, bitrate: 192e3 }); output.addAudioTrack(as); break; }
  const total = clips.reduce((s, c) => s + c.out - c.in, 0);
  await output.start();
  const stop = () => { if (isCancelled && isCancelled()) throw Object.assign(new Error('Cancelled'), { cancelled: true }); };
  try {
    const video = async () => {
      let off = 0, last = -1, n = 0;
      for (const c of clips) {
        const { vt, framing, fps: own } = V[c.v];
        for await (const s of new MB.VideoSampleSink(vt).samples(c.in, c.out)) {
          try {
            stop();
            const src = Math.max(s.timestamp, c.in), t = off + src - c.in, W = s.displayWidth, H = s.displayHeight;
            const dur = Math.min(s.duration || 1 / own, c.out - src);
            if (mixed ? n / fps >= t + dur - 1e-6 : dur < 0.25 / own || t <= last) continue; // sliver of a frame at a join
            const r = cropRect(W, H, fmt, framing.at(fmt, src));
            s.draw(ctx, r.x, r.y, r.w, r.h, 0, 0, F.w, F.h);
            if (mark) ctx.drawImage(mark, 0, 0, F.w, F.h);
            if (mixed) for (; n / fps < t + dur - 1e-6; n++) await vs.add(n / fps, 1 / fps); // videos with different frame rates: one steady rate
            else await vs.add(t, dur);
            last = t; onProgress && onProgress(Math.min(1, t / total));
          } finally { s.close(); }
        }
        off += c.out - c.in;
      }
      vs.close();
    };
    async function* pieces(at, c) { // the sound of one clip: {buffer, from}, from = samples after the start of the clip
      const sink = new MB.AudioBufferSink(at);
      if (at.sampleRate === sr && at.numberOfChannels === ch) { for await (const { buffer, timestamp } of sink.buffers(c.in, c.out)) yield { buffer, from: Math.round((timestamp - c.in) * sr) }; return; }
      for (let a = c.in; a < c.out - 1e-6; a += 20) { // converted 20 s at a time, with a little extra on both sides so the joins stay clean
        const b = Math.min(a + 20, c.out), pad = 0.05, len = Math.round((b - c.in) * sr) - Math.round((a - c.in) * sr), P = Math.round(pad * sr), ctx = new OfflineAudioContext(ch, len + 2 * P, sr);
        for await (const { buffer, timestamp } of sink.buffers(Math.max(0, a - pad), b + pad)) { stop(); const n = ctx.createBufferSource(), at = timestamp - a + pad; n.buffer = buffer; n.connect(ctx.destination); n.start(Math.max(0, at), Math.max(0, -at)); }
        const full = await ctx.startRendering(), cut = new AudioBuffer({ length: len, numberOfChannels: ch, sampleRate: sr });
        for (let k = 0; k < ch; k++) cut.copyToChannel(full.getChannelData(k).subarray(P, P + len), k);
        yield { buffer: cut, from: Math.round((a - c.in) * sr) };
      }
    }
    const audio = async () => {
      if (!as) return;
      let off = 0, written = 0;
      const push = async (n, fill) => { while (n > 0) { const m = fill ? n : Math.min(n, sr), b = new AudioBuffer({ length: m, numberOfChannels: ch, sampleRate: sr }); fill && fill(b); await as.add(b); written += m; n -= m; } };
      for (const c of clips) {
        const begin = written, end = Math.round((off + c.out - c.in) * sr), len = end - begin, fade = Math.min(Math.round(sr * 0.006), len >> 1), { at } = V[c.v];
        if (at) for await (const { buffer, from } of pieces(at, c)) {
          stop();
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
