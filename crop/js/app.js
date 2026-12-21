import * as C from './core.js?v=1797887211';
import { exportEdit, loadBug } from './export.js?v=1797887211';

const $ = s => document.querySelector(s);
const ls = { get: k => { try { return localStorage.getItem(k) } catch (e) { return null } }, set: (k, v) => { try { localStorage.setItem(k, v) } catch (e) {} } };
const BUILD = document.querySelector('meta[name="spl-build"]').content;
const vid = $('#vid'), out = $('#out'), octx = out.getContext('2d', { alpha: false });
let S = null; // {file, name, W, H, duration, thumbs, framing, clips, sel, undo}
let fmt = C.FORMATS[ls.get('crop-fmt')] ? ls.get('crop-fmt') : '9x16', worker = null, exporting = false, cancelExport = false;
let bugOn = ls.get('crop-bug') !== '0', bugImg = null;
let pos = 0, playing = false; // playhead, in timeline seconds

// ---------- newest version (GitHub caches pages ~10 min) + password gate, same as Captions ----------
(async () => { try {
  const t = await (await fetch(location.pathname + '?v=' + Date.now(), { cache: 'no-store' })).text(), m = t.match(/name="spl-build" content="([^"]+)"/);
  if (m && m[1] !== BUILD && !S && sessionStorage.getItem('crop-reloaded') !== m[1]) { sessionStorage.setItem('crop-reloaded', m[1]); location.replace(location.pathname + '?v=' + m[1]); }
} catch (e) {} })();
async function sha(t) { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join(''); }
(function gate() {
  const H = document.querySelector('meta[name="rsl-pass"]').content;
  if (!H || ls.get('rsl-pass') === H) return;
  const g = document.createElement('div'); g.id = 'gate';
  g.innerHTML = `<form><img src="../assets/spl_logo.png" alt="SPL"><b>Crop and Cut</b><input type="password" placeholder="Team password" autocomplete="current-password"><button class="btn pri" type="submit">Enter</button><p></p></form>`;
  document.body.appendChild(g); const inp = g.querySelector('input'); setTimeout(() => inp.focus(), 50);
  g.querySelector('form').onsubmit = async e => { e.preventDefault(); const v = inp.value.trim().replace(/[\u0660-\u0669]/g, d => d.charCodeAt(0) - 0x660).replace(/[\u06F0-\u06F9]/g, d => d.charCodeAt(0) - 0x6F0); if (await sha(v) === H) { ls.set('rsl-pass', H); g.remove(); } else { g.querySelector('p').textContent = 'Wrong password'; inp.select(); } };
})();

function toast(t) { const el = $('#toast'); el.textContent = t; el.style.display = 'block'; clearTimeout(toast.t); toast.t = setTimeout(() => el.style.display = 'none', 2800); }
function view(v) { $('#start').style.display = v === 'start' ? '' : 'none'; $('#prog').style.display = v === 'prog' ? 'block' : 'none'; $('#ed').style.display = v === 'ed' ? 'block' : 'none'; }
if (!('VideoEncoder' in window)) $('#warn').textContent = 'This browser cannot create videos. Open this page in Google Chrome on a computer.';

// ---------- open a video ----------
const drop = $('#drop');
drop.onclick = () => $('#file').click();
drop.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#file').click(); } };
$('#file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) open(f); };
addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
addEventListener('dragleave', e => { if (!e.relatedTarget) drop.classList.remove('over'); });
addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f && !exporting && !worker) open(f); });
$('#newBtn').onclick = () => { pause(); view('start'); };
$('#cancel').onclick = () => { stopWorker(); view(S ? 'ed' : 'start'); };
function stopWorker() { if (worker) { worker.terminate(); worker = null; } }

const STEPS = [['load', 'Loading the ball finder'], ['scan', 'Finding the ball and the camera cuts'], ['fine', 'Checking the fast moments again']];
$('#steps').innerHTML = STEPS.map(([k, t]) => `<div class="step" data-s="${k}"><i></i><span>${t}</span><small></small></div>`).join('');
function step(k, st, info = '') { const el = document.querySelector(`.step[data-s="${k}"]`); el.className = 'step ' + st; el.querySelector('small').textContent = info; }
const bar = p => $('#bar').style.width = Math.round(C.clamp(p, 0, 1) * 100) + '%';

function run(url, msg, on) {
  return new Promise((res, rej) => {
    worker = new Worker(new URL(url + '?v=' + BUILD, import.meta.url), { type: 'module' });
    worker.onmessage = ({ data: d }) => { if (d.type === 'done') { stopWorker(); res(d); } else if (d.type === 'error') { stopWorker(); rej(new Error(d.message)); } else on(d); };
    worker.onerror = e => { stopWorker(); rej(new Error(e.message || 'The video reader failed to start')); };
    worker.postMessage(msg);
  });
}
async function hasGPU() { try { return !!(navigator.gpu && await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' })); } catch (e) { return false; } }
function eta(t0, p) { if (p < 0.05 || Date.now() - t0 < 2000) return ''; const s = Math.round((Date.now() - t0) / p * (1 - p) / 1000); return s > 0 ? ` · ~${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} left` : ''; }
async function open(file) {
  pause(); stopWorker(); $('#warn').textContent = '';
  view('prog'); $('#progTitle').textContent = file.name; STEPS.forEach(([k]) => step(k, '')); bar(0);
  try {
    let info = null, why = '', t0 = 0; const thumbs = [], pct = p => Math.round(p * 100) + '%';
    step('load', 'on');
    const { cuts, samples } = await run('./track-worker.js', { file, model: new URL('../models/ball-finder.onnx?v=1', import.meta.url).href, gpu: await hasGPU() }, d => {
      if (d.type === 'info') info = d; else if (d.type === 'thumb') thumbs.push(d);
      else if (d.type === 'load') { bar(d.done); step('load', 'on', d.done < 1 ? pct(d.done) + ', first time only' : 'starting'); }
      else if (d.type === 'ready') { why = d.track ? '' : 'nogpu'; step('load', d.track ? 'done' : 'err', d.track ? '' : 'not available here'); step('scan', 'on'); bar(0); t0 = Date.now(); }
      else if (d.type === 'progress') { bar(d.done); step('scan', d.done < 1 ? 'on' : 'done', d.done < 1 ? pct(d.done) + eta(t0, d.done) : ''); if (d.done === 1 && !why) { step('fine', 'on'); bar(0); t0 = Date.now(); } }
      else if (d.type === 'progress2') { bar(d.done); step('fine', 'on', pct(d.done) + eta(t0, d.done)); }
    });
    step('fine', 'done');
    const framing = new C.Framing(info.W, info.H, info.duration, cuts, samples);
    framing.follow = framing.hasBall;
    S = { file, name: file.name.replace(/\.[^.]+$/, ''), W: info.W, H: info.H, duration: info.duration, thumbs, framing, clips: [C.newClip(0, info.duration)], undo: [] };
    S.sel = S.clips[0].id; pos = 0;
    if (vid.src) URL.revokeObjectURL(vid.src);
    vid.src = URL.createObjectURL(file);
    $('#edTitle').textContent = S.name; $('#zoom').value = 1;
    S.note = framing.hasBall ? '' : why ? 'Ball tracking needs the graphics card. Open this page in Chrome on a computer. You can still frame by hand.' : 'The ball was not found in this video, so frame it by hand.';
    view('ed'); setMode(); setFmt(fmt); renderTimeline(); seek(0);
  } catch (e) { console.error(e); view('start'); $('#warn').textContent = e.message || String(e); }
}

// ---------- settings ----------
function setFmt(v) {
  fmt = v; ls.set('crop-fmt', v);
  document.querySelectorAll('#fmt button').forEach(b => { b.classList.toggle('on', b.dataset.v === v); b.setAttribute('aria-pressed', b.dataset.v === v); });
  const F = C.FORMATS[v]; out.width = F.w / 2; out.height = F.h / 2; $('#outTag').textContent = F.label; if (!exporting) $('#dl').textContent = `Download ${F.label}`;
  document.body.classList.toggle('wide', v === '16x9'); setMode(); setBug(bugOn);
}
function setBug(on) {
  bugOn = on; ls.set('crop-bug', on ? '1' : '0'); bugImg = null;
  document.querySelectorAll('#bug button').forEach(b => { const s = (b.dataset.v === 'on') === on; b.classList.toggle('on', s); b.setAttribute('aria-pressed', s); });
  const f = fmt; if (on) loadBug(f).then(i => { if (bugOn && fmt === f) { bugImg = i; draw(); } }).catch(e => toast(e.message));
  draw();
}
document.querySelectorAll('#bug button').forEach(b => b.onclick = () => setBug(b.dataset.v === 'on'));
document.querySelectorAll('#fmt button').forEach(b => b.onclick = () => setFmt(b.dataset.v));
function setMode() {
  const f = S && S.framing, ball = !!(f && f.follow);
  document.querySelectorAll('#mode button').forEach(b => { const on = b.dataset.v === (ball ? 'ball' : 'manual'); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); b.disabled = b.dataset.v === 'ball' && !!f && !f.hasBall; });
  $('#edNote').textContent = S && S.note || '';
  $('#modeHint').textContent = fmt === '16x9' ? 'The whole picture is used in 16:9, so there is nothing to frame.' : ball ? 'The frame follows the ball. If it drifts, drag the white frame on the original at that moment.' : 'Drag the white frame on the original. Each drag adds a framing point, and the frame glides between points.';
  $('#legend').innerHTML = (ball ? '<span><i style="background:var(--green)"></i>Ball found</span><span><i style="background:var(--sky)"></i>Close-up, follows the player</span><span><i style="background:var(--orange)"></i>Ball not clear, check the framing</span>' : '') + '<span><i style="background:var(--gold);width:8px;height:8px;transform:rotate(45deg);border-radius:1px"></i>Your framing points</span>';
}
document.querySelectorAll('#mode button').forEach(b => b.onclick = () => { if (!S) return; const f = b.dataset.v === 'ball'; if (f === S.framing.follow) return; pushUndo(); S.framing.follow = f; S.framing.keys = []; setMode(); renderTimeline(); draw(); });

// ---------- playback over the edited timeline ----------
const srcNow = () => C.locate(S.clips, pos);
function seek(t) { if (!S) return; pos = C.clamp(t, 0, C.totalLen(S.clips)); const p = srcNow(); vid.currentTime = Math.min(p.src, S.duration - 0.001); draw(); }
function pause() { playing = false; vid.pause(); $('#play').textContent = 'Play'; }
let curI = 0;
async function play() {
  if (!S || exporting) return;
  if (pos >= C.totalLen(S.clips) - 0.05) seek(0);
  const p = srcNow(); curI = p.i; if (Math.abs(vid.currentTime - p.src) > 0.04) vid.currentTime = p.src;
  playing = true; $('#play').textContent = 'Pause';
  try { await vid.play(); requestAnimationFrame(tick); } catch (e) { pause(); }
}
function tick() {
  if (!playing) return;
  const c = S.clips[curI];
  if (!c) { pause(); return; }
  if (!vid.seeking) {
    if (vid.currentTime >= c.out - 0.012 || vid.ended) {
      const n = S.clips[curI + 1];
      if (!n) { pos = C.totalLen(S.clips); pause(); draw(); return; }
      curI++; pos = C.clipStart(S.clips, curI);
      if (Math.abs(n.in - c.out) > 0.02) vid.currentTime = n.in; // jump over the removed part
      if (vid.paused) vid.play().catch(pause);
    } else pos = C.clipStart(S.clips, curI) + C.clamp(vid.currentTime - c.in, 0, c.out - c.in);
    draw(); follow();
  }
  requestAnimationFrame(tick);
}
$('#play').onclick = () => playing ? pause() : play();
vid.addEventListener('seeked', () => draw()); vid.addEventListener('loadeddata', () => draw());
vid.addEventListener('error', () => { if (S) toast('This browser cannot preview the video. Try an H.264 MP4.'); });

let dragX = null;
function draw() {
  if (!S) return;
  const p = srcNow(), t = playing ? vid.currentTime : p.src, x = dragX ?? S.framing.at(fmt, t), r = C.cropRect(S.W, S.H, fmt, x), w = $('#win').style;
  w.left = r.x / S.W * 100 + '%'; w.top = r.y / S.H * 100 + '%'; w.width = r.w / S.W * 100 + '%'; w.height = r.h / S.H * 100 + '%';
  const near = keyNear(t); $('#win').classList.toggle('key', !!near); $('#delKey').hidden = !near;
  if (vid.readyState >= 2 && !vid.seeking) { const k = vid.videoWidth / S.W; octx.drawImage(vid, r.x * k, r.y * k, r.w * k, r.h * k, 0, 0, out.width, out.height); if (bugImg) octx.drawImage(bugImg, 0, 0, out.width, out.height); }
  $('#clock').innerHTML = `${C.fmtTime(pos)} <span>/ ${C.fmtTime(C.totalLen(S.clips))}</span>`;
  $('#ph').style.left = pos * pps + 'px';
}
const keyNear = t => S.framing.keys.find(k => Math.abs(k.t - t) < 0.08);

// ---------- reframing by hand ----------
$('#srcView').onpointerdown = e => {
  if (!S || exporting) return; pause();
  const el = $('#srcView'), W = el.getBoundingClientRect().width, t = srcNow().src, x0 = S.framing.at(fmt, t), px = e.clientX, half = C.windowSize(S.W, S.H, fmt).w / 2;
  el.setPointerCapture(e.pointerId); let moved = false;
  el.onpointermove = m => { if (!moved && Math.abs(m.clientX - px) < 3) return; moved = true; el.classList.add('drag'); dragX = C.clamp(x0 + (m.clientX - px) / W, half, 1 - half); draw(); };
  el.onpointerup = el.onpointercancel = () => { el.onpointermove = el.onpointerup = el.onpointercancel = null; el.classList.remove('drag'); if (moved) { pushUndo(); S.framing.setKey(t, dragX); } dragX = null; renderTimeline(); draw(); };
};
$('#delKey').onclick = () => { const k = keyNear(srcNow().src); if (!k) return; pushUndo(); S.framing.keys = S.framing.keys.filter(q => q !== k); renderTimeline(); draw(); };

// ---------- editing ----------
const snap = () => ({ clips: S.clips, sel: S.sel, keys: S.framing.keys.slice(), follow: S.framing.follow });
function pushUndo(s = snap()) { S.undo.push(s); if (S.undo.length > 100) S.undo.shift(); }
function edit(clips, sel) { if (clips === S.clips) return false; pushUndo(); S.clips = clips; S.sel = sel ?? (clips.some(c => c.id === S.sel) ? S.sel : clips[0].id); renderTimeline(); return true; }
function undo() { const u = S && S.undo.pop(); if (!u) return; pause(); S.clips = u.clips; S.sel = u.sel; S.framing.keys = u.keys; S.framing.follow = u.follow; setMode(); renderTimeline(); seek(pos); }
function split() { if (!S) return; pause(); const i = srcNow().i, n = C.splitAt(S.clips, pos); if (!edit(n, n[i + 1] && n[i + 1].id)) toast('Move the playhead inside a clip to split it'); draw(); }
function del() { if (!S) return; pause(); if (S.clips.length < 2) { toast('Split the video first, then delete the part you don’t want'); return; } const i = S.clips.findIndex(c => c.id === S.sel), at = C.clipStart(S.clips, i), n = C.removeClip(S.clips, S.sel); edit(n, n[Math.min(i, n.length - 1)].id); seek(at); }
function trimHere(side) { if (!S) return; pause(); const p = srcNow(), c = S.clips[p.i]; edit(C.trimClip(S.clips, c.id, side, p.src, S.duration), c.id); seek(side === 'in' ? p.off : C.clipStart(S.clips, p.i + 1) - 0.02); }
$('#split').onclick = split; $('#del').onclick = del; $('#undo').onclick = undo;
addEventListener('keydown', e => {
  if (!S || exporting || $('#ed').style.display !== 'block' || $('#gate') || (e.target.tagName === 'INPUT' && e.target.type !== 'range')) return;
  const k = e.key.toLowerCase();
  if ((e.metaKey || e.ctrlKey) && k === 'z') undo(); else if (e.metaKey || e.ctrlKey || e.altKey) return;
  else if (e.code === 'Space') playing ? pause() : play();
  else if (e.code === 'KeyS') split(); else if (k === 'delete' || k === 'backspace') del();
  else if (e.code === 'KeyI') trimHere('in'); else if (e.code === 'KeyO') trimHere('out');
  else if (k === 'arrowleft' || k === 'arrowright') { pause(); seek(pos + (k === 'arrowleft' ? -1 : 1) * (e.shiftKey ? 1 : 0.04)); follow(); }
  else return;
  e.preventDefault(); if (document.activeElement && document.activeElement.tagName === 'BUTTON') document.activeElement.blur();
});

// ---------- timeline ----------
let pps = 50;
function scale() { const w = $('#tl').clientWidth - 28; pps = Math.max(2, w / Math.max(1, C.totalLen(S.clips))) * +$('#zoom').value; }
function renderTimeline(keepScale) {
  if (!S) return; if (!keepScale) scale();
  const box = $('#tlIn'), total = C.totalLen(S.clips); box.style.width = total * pps + 'px';
  const every = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300].find(s => s * pps >= 64) || 600;
  $('#ruler').innerHTML = Array.from({ length: Math.floor(total / every) + 1 }, (_, i) => `<i style="left:${i * every * pps}px">${every < 1 ? (i * every).toFixed(1) : C.fmtTime(i * every).slice(0, -2)}</i>`).join('');
  box.querySelectorAll('.clip,.track,.keyd').forEach(e => e.remove());
  let off = 0;
  S.clips.forEach((c, i) => {
    const w = (c.out - c.in) * pps, x = off * pps, el = document.createElement('div');
    el.className = 'clip' + (c.id === S.sel ? ' sel' : ''); el.style.left = x + 1 + 'px'; el.style.width = Math.max(4, w - 2) + 'px';
    const cv = document.createElement('canvas'); cv.width = Math.min(16000, Math.max(1, Math.round(w))); cv.height = 58; const g = cv.getContext('2d');
    for (let q = 0; q < cv.width; q += 103) { const t = c.in + (q + 51) / pps; let b = S.thumbs[0]; for (const h of S.thumbs) { if (h.t <= t) b = h; else break; } if (b) g.drawImage(b.bmp, q, 0, 103, 58); }
    el.append(cv);
    for (const side of ['l', 'r']) { const h = document.createElement('div'); h.className = 'h ' + side; h.onpointerdown = e => startTrim(e, c, side === 'l' ? 'in' : 'out', i); el.append(h); }
    el.onpointerdown = e => { if (exporting) return; S.sel = c.id; box.querySelectorAll('.clip').forEach(z => z.classList.toggle('sel', z === el)); scrub(e); };
    box.append(el);
    if (S.framing.follow) {
      const tr = document.createElement('canvas'); tr.className = 'track'; tr.style.left = x + 1 + 'px'; tr.width = cv.width; tr.height = 6; const tg = tr.getContext('2d');
      for (let q = 0; q < tr.width; q += 2) { tg.fillStyle = { ball: '#72B52B', close: '#709BCE', lost: '#F3972A' }[S.framing.seenAt(c.in + q / pps)]; tg.fillRect(q, 0, 2, 6); } box.append(tr);
    }
    for (const k of S.framing.keys) if (k.t >= c.in && k.t < c.out) { const b = document.createElement('button'); b.className = 'keyd'; b.title = 'Framing point'; b.style.left = (off + k.t - c.in) * pps + 'px'; const T = off + k.t - c.in; b.onclick = () => { pause(); seek(T + 1e-4); }; box.append(b); }
    off += c.out - c.in;
  });
  $('#undo').disabled = !S.undo.length; $('#del').disabled = S.clips.length < 2;
  $('#ph').style.left = pos * pps + 'px';
}
function dragLoop(e, move, up) {
  e.preventDefault(); const id = e.pointerId;
  const m = v => v.pointerId === id && move(v), u = v => { if (v.pointerId !== id) return; removeEventListener('pointermove', m); removeEventListener('pointerup', u); removeEventListener('pointercancel', u); up && up(); };
  addEventListener('pointermove', m); addEventListener('pointerup', u); addEventListener('pointercancel', u);
}
function scrub(e) { pause(); const go = v => seek((v.clientX - $('#tlIn').getBoundingClientRect().left) / pps); go(e); dragLoop(e, go); }
$('#ruler').onpointerdown = e => { if (S && !exporting) scrub(e); };
function startTrim(e, c, side, i) {
  if (exporting) return; e.stopPropagation(); pause();
  const before = snap(), x0 = e.clientX, v0 = c[side]; S.sel = c.id; let moved = false;
  dragLoop(e, v => {
    if (!moved && Math.abs(v.clientX - x0) < 2) return; moved = true;
    S.clips = C.trimClip(before.clips, c.id, side, v0 + (v.clientX - x0) / pps, S.duration); renderTimeline(true);
    const st = C.clipStart(S.clips, i), n = S.clips[i]; seek(side === 'in' ? st : st + n.out - n.in - 0.02);
  }, () => { if (moved) pushUndo(before); renderTimeline(); draw(); });
}
function follow() { const b = $('#tl'), x = pos * pps + 14; if (x < b.scrollLeft + 10 || x > b.scrollLeft + b.clientWidth - 30) b.scrollLeft = x - b.clientWidth * 0.2; }
$('#zoom').oninput = () => { renderTimeline(); const b = $('#tl'); b.scrollLeft = pos * pps - b.clientWidth / 2; };
addEventListener('resize', () => { if (S) { renderTimeline(); draw(); } });

// ---------- download ----------
async function download(list) {
  if (!S || exporting) return; pause(); exporting = true; cancelExport = false;
  const lock = ['#dl', '#dlAll', '#newBtn', '#split', '#del', '#undo', '#play', '#delKey']; lock.forEach(s => $(s).disabled = true); $('#stopDl').hidden = false;
  try {
    for (const f of list) {
      const L = C.FORMATS[f].label;
      const blob = await exportEdit({ file: S.file, clips: S.clips, fmt: f, framing: S.framing, bug: bugOn, isCancelled: () => cancelExport, onProgress: p => { $('#dl').textContent = `Rendering ${L} ${Math.round(p * 100)}%`; } });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${S.name}_${f}.mp4`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    }
    toast(list.length > 1 ? 'All 4 videos are in your Downloads' : 'The video is in your Downloads');
  } catch (e) { if (e.cancelled) toast('Export cancelled'); else { console.error(e); toast('Export failed: ' + (e.message || e)); } }
  finally { exporting = false; lock.forEach(s => $(s).disabled = false); $('#stopDl').hidden = true; setFmt(fmt); renderTimeline(); }
}
$('#dl').onclick = () => download([fmt]);
$('#dlAll').onclick = () => download(Object.keys(C.FORMATS));
$('#stopDl').onclick = () => { cancelExport = true; };
addEventListener('beforeunload', e => { if (exporting) e.preventDefault(); });
setMode(); setFmt(fmt);
