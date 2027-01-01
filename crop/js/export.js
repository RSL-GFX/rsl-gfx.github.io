// Renders the edit: every kept frame is cropped to the camera path and encoded on this computer.
import { FORMATS, cropRect, FADE, flows } from './core.js?v=1798813985';
import { prepare, drawGraphics } from './graphics.js?v=1798813985';
const load = () => import('./vendor/mediabunny.min.mjs');

// The RSL bug: one full-size transparent PNG per format, already in the right place.
const bugs = {};
export function loadBug(fmt) {
  if (!bugs[fmt]) bugs[fmt] = (async () => { const r = await fetch(new URL(`../bugs/${fmt}.png?v=1`, import.meta.url)); if (!r.ok) throw new Error('The bug image could not be loaded. Check the connection and try again.'); return createImageBitmap(await r.blob()); })().catch(e => { delete bugs[fmt]; throw e; });
  return bugs[fmt];
}

// Black blocks of 8 x 4 pixels have been seen in single frames of finished videos, left behind by a graphics card. So no graphics card takes part in
// reading and drawing the pictures, and while the video is written, every frame of it is read back and compared with what was drawn.
function darkBlocks(w, h, dark) { // for every block: are all four of its corners dark?
  const C = w >> 3, R = h >> 2, out = new Uint8Array(C * R);
  for (let r = 0, k = 0; r < R; r++) for (let c = 0, i = r * 4 * w; c < C; c++, k++, i += 8) if (dark(i) && dark(i + 7) && dark(i + 3 * w) && dark(i + 3 * w + 7)) out[k] = 1;
  return out;
}
const darkIn = (d, w, h) => darkBlocks(w, h, i => d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2] < 84);
function proofreader() { // packets in, `bad` = how many frames have black blocks that were not drawn
  const drawn = new Map(); let dec = null, line = Promise.resolve(), off = false; const P = { bad: 0, seen: 0, expect: (t, blocks) => drawn.set(Math.round(t * 1e4), blocks) };
  async function look(f) {
    try {
      const w = f.codedWidth, h = f.codedHeight, buf = new Uint8Array(f.allocationSize()), [y] = await f.copyTo(buf), W = f.visibleRect.width, H = f.visibleRect.height, lim = f.colorSpace && f.colorSpace.fullRange ? 5 : 20, d = new Uint8Array(W * H);
      if (!/^(I420|NV12)/.test(f.format || '') || !w || !h) { off = true; return; } for (let r = 0; r < H; r++) d.set(buf.subarray(y.offset + r * y.stride, y.offset + r * y.stride + W), r * W);
      const key = Math.round(f.timestamp / 100), had = drawn.get(key); drawn.delete(key); if (!had) return; let n = 0; darkBlocks(W, H, i => d[i] <= lim).forEach((v, k) => { if (v && !had[k]) n++; }); P.seen++; if (n > 3) P.bad++;
    } catch (e) { off = true; } finally { f.close(); }
  }
  P.packet = (packet, meta) => {
    if (off) return;
    try {
      if (!dec) { if (!meta || !meta.decoderConfig) { off = true; return; } dec = new VideoDecoder({ output: f => { line = line.then(() => look(f)); }, error: () => { off = true; } }); dec.configure({ ...meta.decoderConfig, hardwareAcceleration: 'prefer-software' }); }
      if (dec.state === 'configured') dec.decode(packet.toEncodedVideoChunk());
    } catch (e) { off = true; }
  };
  P.wait = async () => { while (!off && dec && dec.state === 'configured' && dec.decodeQueueSize > 30) await new Promise(r => setTimeout(r, 5)); };
  P.end = async () => { try { if (dec && dec.state === 'configured') await dec.flush(); } catch (e) { off = true; } await line; P.close(); };
  P.close = () => { try { if (dec && dec.state !== 'closed') dec.close(); } catch (e) {} };
  return P;
}

async function openVideo(MB, { file, name, framing }) {
  const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS });
  const vt = await input.getPrimaryVideoTrack(), at = await input.getPrimaryAudioTrack();
  if (!vt || !await vt.canDecode()) throw new Error(`This browser cannot read “${name}”. Export it from Premiere as H.264 MP4 and try again.`);
  const stats = await vt.computePacketStats(120);
  // Chrome brings its own H.264 reader. For a few other formats there is only the one of the computer
  let soft = false; try { soft = (await VideoDecoder.isConfigSupported({ ...await vt.getDecoderConfig(), hardwareAcceleration: 'prefer-software' })).supported; } catch (e) {}
  return { vt, read: soft ? { hardwareAcceleration: 'prefer-software' } : {}, at: at && await at.canDecode() ? at : null, fps: stats.averagePacketRate || 25, framing };
}

// videos: [{file, name, framing}], clips: [{v, in, out}] in timeline order
export async function exportEdit(o) {
  const a = await render(o, false); if (!a.bad) return a.blob;
  console.warn(`Crop & Cut: ${a.bad} frames came out of the graphics card with black blocks. Writing the video again without it.`);
  return (await render(o, true)).blob;
}
async function render({ videos, clips, gfx = [], fmt, bug, onProgress, isCancelled }, plain) { // plain: the graphics card does not write the video either
  const MB = await load(), F = FORMATS[fmt], mark = bug ? await loadBug(fmt) : null; if (gfx.length) await prepare(gfx);
  const V = []; for (const c of clips) if (!V[c.v]) V[c.v] = await openVideo(MB, videos[c.v]);
  const all = V.filter(Boolean), fps = Math.max(...all.map(v => v.fps)), mixed = all.some(v => Math.abs(v.fps - fps) > 0.5);
  const bitrate = Math.round(18e6 * Math.sqrt(F.w * F.h / (1080 * 1920)));
  let codec = null;
  for (const c of ['avc', 'hevc', 'vp9']) if (await MB.canEncodeVideo(c, { width: F.w, height: F.h, bitrate })) { codec = c; break; }
  if (!codec) throw new Error('This browser cannot create video files. Use Google Chrome on a computer.');
  const target = new MB.BufferTarget(), output = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: 'in-memory' }), target });
  const canvas = o => { const c = new OffscreenCanvas(F.w, F.h).getContext('2d', { alpha: false, ...o }); c.imageSmoothingQuality = 'high'; return c; };
  const ctx = canvas({ willReadFrequently: true }), check = proofreader(); // such a canvas lives in the computer's own memory
  const vs = new MB.VideoSampleSource({ codec, bitrate, keyFrameInterval: 2, ...(plain ? { hardwareAcceleration: 'prefer-software' } : {}), onEncodedPacket: (q, meta) => { if (!plain) check.packet(q, meta); } });
  output.addVideoTrack(vs);
  // Sound: one track. Videos recorded with another sample rate or channel count are converted to match.
  const sounds = all.map(v => v.at).filter(Boolean), alike = sounds.every(a => a.sampleRate === sounds[0].sampleRate && a.numberOfChannels === sounds[0].numberOfChannels);
  const sr = alike && sounds[0] ? sounds[0].sampleRate : 48000, ch = alike && sounds[0] ? sounds[0].numberOfChannels : 2;
  let as = null;
  if (sounds.length) for (const c of ['aac', 'opus']) if (await MB.canEncodeAudio(c, { numberOfChannels: ch, sampleRate: sr, bitrate: 192e3 })) { as = new MB.AudioBufferSource({ codec: c, bitrate: 192e3 }); output.addAudioTrack(as); break; }
  const total = clips.reduce((s, c) => s + c.out - c.in, 0);
  output.setMetadataTags({ comment: `Crop & Cut ${new URL(import.meta.url).searchParams.get('v') || ''}${plain ? ' plain' : ''}` }); // tells which version of the site made a file
  await output.start();
  const stop = () => { if (isCancelled && isCancelled()) throw Object.assign(new Error('Cancelled'), { cancelled: true }); };
  try {
    const video = async () => {
      let off = 0, last = -1, n = 0;
      for (const c of clips) {
        const { vt, framing, fps: own } = V[c.v];
        for await (const s of new MB.VideoSampleSink(vt, V[c.v].read).samples(c.in, c.out)) {
          try {
            stop();
            const src = Math.max(s.timestamp, c.in), t = off + src - c.in, W = s.displayWidth, H = s.displayHeight;
            const dur = Math.min(s.duration || 1 / own, c.out - src);
            if (mixed ? n / fps >= t + dur - 1e-6 : dur < 0.25 / own || t <= last) continue; // sliver of a frame at a join
            const r = cropRect(W, H, fmt, framing.at(fmt, src));
            const paint = (c, at) => { s.draw(c, r.x, r.y, r.w, r.h, 0, 0, F.w, F.h); if (gfx.length) drawGraphics(c, gfx, fmt, F.w, F.h, at); if (mark) c.drawImage(mark, 0, 0, F.w, F.h); return c.getImageData(0, 0, F.w, F.h).data; };
            const add = async (at, len) => { // the encoder gets the finished pixels, never the canvas itself
              const px = paint(ctx, at), q = new MB.VideoSample(px, { format: 'RGBX', codedWidth: F.w, codedHeight: F.h, timestamp: at, duration: len });
              if (!plain) { check.expect(at, darkIn(px, F.w, F.h)); await check.wait(); } try { await vs.add(q); } finally { q.close(); }
            };
            if (mixed) for (; n / fps < t + dur - 1e-6; n++) await add(n / fps, 1 / fps); // videos with different frame rates: one steady rate
            else await add(t, dur);
            last = t; onProgress && onProgress(Math.min(1, t / total));
          } finally { s.close(); }
        }
        off += c.out - c.in;
      }
      vs.close();
    };
    async function* pieces(at, c) { // the sound of one clip: {buffer, from}, from = samples after the start of the clip
      const sink = new MB.AudioBufferSink(at);
      if (at.sampleRate === sr && at.numberOfChannels === ch) { for await (const { buffer, timestamp } of sink.buffers(c.in, c.out)) yield { buffer, from: Math.round(timestamp * sr) - Math.round(c.in * sr) }; return; }
      for (let a = c.in; a < c.out - 1e-6; a += 20) { // converted 20 s at a time, with a little extra on both sides so the joins stay clean
        const b = Math.min(a + 20, c.out), pad = 0.05, len = Math.round((b - c.in) * sr) - Math.round((a - c.in) * sr), P = Math.round(pad * sr), ctx = new OfflineAudioContext(ch, len + 2 * P, sr);
        for await (const { buffer, timestamp } of sink.buffers(Math.max(0, a - pad), b + pad)) { stop(); const n = ctx.createBufferSource(), at = timestamp - a + pad; n.buffer = buffer; n.connect(ctx.destination); n.start(Math.max(0, at), Math.max(0, -at)); }
        const full = await ctx.startRendering(), cut = new AudioBuffer({ length: len, numberOfChannels: ch, sampleRate: sr });
        for (let k = 0; k < ch; k++) cut.copyToChannel(full.getChannelData(k).subarray(P, P + len), k);
        yield { buffer: cut, from: Math.round((a - c.in) * sr) };
      }
    }
    // `n` samples of sound from second `a` on. Where the video has no more sound, the last bit is played backwards: nobody hears that under a fade.
    async function grab(at, a, n) {
      const d = Array.from({ length: ch }, () => new Float32Array(n)); if (!at) return d;
      let lo = n, hi = 0; const base = Math.round(a * sr), first = Math.max(0, -base);
      for await (const { buffer, from } of pieces(at, { in: (base + first) / sr, out: (base + n) / sr })) {
        const s = Math.max(0, from + first), skip = s - from - first, m = Math.min(buffer.length - skip, n - s); if (m <= 0) continue;
        for (let k = 0; k < ch; k++) d[k].set(buffer.getChannelData(k).subarray(skip, skip + m), s);
        lo = Math.min(lo, s); hi = Math.max(hi, s + m);
      }
      const have = hi - lo; if (have < sr * 0.02) return d;
      for (const q of d) { for (let i = lo - 1; i >= 0; i--) q[i] = q[Math.min(hi - 1, 2 * lo - 1 - i)]; for (let i = hi; i < n; i++) q[i] = q[Math.max(lo, 2 * hi - 1 - i)]; }
      return d;
    }
    const audio = async () => {
      if (!as) return;
      const S = clips.map(c => Math.round((c.out - c.in) * sr)), edge = Math.round(sr * 0.006);
      // half of the crossover at the cut after clip i, in samples; 0 = no crossover there
      const half = clips.map((c, i) => i + 1 < clips.length && !flows(c, clips[i + 1]) ? Math.min(Math.round(FADE * sr / 2), S[i] >> 1, S[i + 1] >> 1) : 0);
      let start = 0, written = 0;
      const push = async (n, fill) => { while (n > 0) { const m = fill ? n : Math.min(n, sr), b = new AudioBuffer({ length: m, numberOfChannels: ch, sampleRate: sr }); fill && fill(b); await as.add(b); written += m; n -= m; } };
      for (let q = 0; q < clips.length; q++) {
        const c = clips[q], len = S[q], { at } = V[c.v], h0 = q ? half[q - 1] : 0, h1 = half[q], end = start + len - h1;
        // the middle of the clip, on its own
        if (at) for await (const { buffer, from } of pieces(at, { in: c.in + h0 / sr, out: c.out - h1 / sr })) {
          stop();
          const at1 = start + h0 + from; await push(Math.min(at1, end) - written); // hole in the source audio -> silence
          const skip = written - at1, n = Math.min(buffer.length - skip, end - written);
          if (skip < 0 || n <= 0) continue;
          const p0 = written - start;
          await push(n, b => {
            for (let k = 0; k < ch; k++) {
              const d = buffer.getChannelData(k).slice(skip, skip + n);
              if (!q) for (let i = 0; i < n && p0 + i < edge; i++) d[i] *= (p0 + i) / edge;
              if (q === clips.length - 1) for (let i = Math.max(0, len - edge - p0); i < n; i++) d[i] *= Math.max(0, (len - 1 - p0 - i) / edge);
              b.copyToChannel(d, k);
            }
          });
        }
        await push(end - written);
        if (h1) { // the cut: this clip goes down while the next one comes up, equally loud all the way
          const n = 2 * h1, nx = clips[q + 1], A = await grab(at, c.out - h1 / sr, n), B = await grab(V[nx.v].at, nx.in - h1 / sr, n);
          await push(n, b => { for (let k = 0; k < ch; k++) { const d = A[k], e = B[k]; for (let i = 0; i < n; i++) { const g = (i + 0.5) / n * Math.PI / 2; d[i] = Math.max(-1, Math.min(1, d[i] * Math.cos(g) + e[i] * Math.sin(g))); } b.copyToChannel(d, k); } });
        }
        start += len;
      }
      as.close();
    };
    await Promise.all([video(), audio()]);
    await output.finalize(); await check.end();
  } catch (e) { check.close(); try { await output.cancel(); } catch (_) {} throw e; }
  return { blob: new Blob([target.buffer], { type: 'video/mp4' }), bad: check.bad, seen: check.seen };
}
