import * as C from './core.js?v=1797892025';
import { exportEdit, loadBug } from './export.js?v=1797892025';
import { track, stop, warmUp } from './tracker.js?v=1797892025';
import * as D from './drafts.js?v=1797892025';

const $ = s => document.querySelector(s);
const ls = { get: k => { try { return localStorage.getItem(k) } catch (e) { return null } }, set: (k, v) => { try { localStorage.setItem(k, v) } catch (e) {} } };
const BUILD = document.querySelector('meta[name="spl-build"]').content;
const vid = $('#vid'), out = $('#out'), octx = out.getContext('2d', { alpha: false });
let S = null; // {file, name, W, H, duration, thumbs, cuts, framing, clips, sel, undo, draft}
let fmt = C.FORMATS[ls.get('crop-fmt')] ? ls.get('crop-fmt') : '9x16', exporting = false, cancelExport = false;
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
  if (!H || ls.get('rsl-pass') === H) return warmUp();
  const g = document.createElement('div'); g.id = 'gate';
  g.innerHTML = `<form><img src="../assets/spl_logo.png" alt="SPL"><b>Crop &amp; Cut</b><input type="password" placeholder="Team password" autocomplete="current-password"><button class="btn pri" type="submit">Enter</button><p></p></form>`;
  document.body.appendChild(g); const inp = g.querySelector('input'); setTimeout(() => inp.focus(), 50);
  g.querySelector('form').onsubmit = async e => { e.preventDefault(); const v = inp.value.trim().replace(/[\u0660-\u0669]/g, d => d.charCodeAt(0) - 0x660).replace(/[\u06F0-\u06F9]/g, d => d.charCodeAt(0) - 0x6F0); if (await sha(v) === H) { ls.set('rsl-pass', H); g.remove(); warmUp(); } else { g.querySelector('p').textContent = 'Wrong password'; inp.select(); } };
})();

function toast(t) { const el = $('#toast'); el.textContent = t; el.style.display = 'block'; clearTimeout(toast.t); toast.t = setTimeout(() => el.style.display = 'none', 2800); }
let now = 'start';
function view(v) { now = v; for (const k of ['start', 'ed', 'drafts']) $('#' + k).style.display = k === v ? 'block' : 'none'; $('#draftsBtn').textContent = v === 'drafts' ? (S ? 'Back to the video' : 'Close drafts') : 'Drafts'; }
if (!('VideoEncoder' in window)) $('#warn').textContent = 'This browser cannot create videos. Open this page in Google Chrome on a computer.';

// ---------- open a video ----------
const drop = $('#drop');
drop.onclick = () => $('#file').click();
drop.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#file').click(); } };
$('#file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) open(f); };
addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
addEventListener('dragleave', e => { if (!e.relatedTarget) drop.classList.remove('over'); });
addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f && !exporting) open(f); });
$('#newBtn').onclick = () => { pause(); view('start'); };
function probe(file) { // size and length, straight from the browser
  return new Promise((res, rej) => {
    if (vid.src) URL.revokeObjectURL(vid.src); vid.src = URL.createObjectURL(file);
    const end = f => { vid.removeEventListener('loadedmetadata', ok); vid.removeEventListener('error', bad); f(); };
    const ok = () => end(() => vid.videoWidth && isFinite(vid.duration) ? res({ W: vid.videoWidth, H: vid.videoHeight, duration: vid.duration }) : bad()), bad = () => end(() => rej(new Error('This browser cannot read the video. Export it from Premiere as H.264 MP4 and try again.')));
    vid.addEventListener('loadedmetadata', ok); vid.addEventListener('error', bad);
  });
}
async function open(file, d = null) { // d: a draft to pick up again
  pause(); stop(); busy(null); S = null; $('#warn').textContent = '';
  try {
    const info = d ? (await probe(file), { W: d.W, H: d.H, duration: d.duration }) : await probe(file);
    const framing = new C.Framing(info.W, info.H, info.duration, d ? d.cuts : [], d ? d.targets : null);
    const s = S = { file, name: d ? d.video : file.name.replace(/\.[^.]+$/, ''), ...info, thumbs: [], cuts: d ? d.cuts : [], framing, clips: d ? d.clips.map(c => C.newClip(c.in, c.out)) : [C.newClip(0, info.duration)], undo: [], draft: d && { id: d.id, name: d.name } };
    if (d) { framing.keys = d.keys; framing.follow = d.follow; bugOn = d.bug; fmt = d.fmt; }
    S.sel = S.clips[0].id; pos = 0; $('#edTitle').textContent = d ? d.name : S.name; $('#zoom').value = 1; S.note = '';
    view('ed'); setFmt(fmt); renderTimeline(); seek(0);
    if (d && d.strip) { const all = await createImageBitmap(d.strip); for (let i = 0; i < d.times.length; i++) s.thumbs.push({ t: d.times[i], bmp: await createImageBitmap(all, i % 60 * 160, Math.floor(i / 60) * 90, 160, 90) }); if (S === s) renderTimeline(true); }
    if (!framing.ready) await followBall(s);
  } catch (e) { if (S && S.framing.ready) { console.error(e); return; } console.error(e); S = null; busy(null); view('start'); $('#warn').textContent = e.message || String(e); }
}
function busy(p, text = '', left = '') { $('#busy').classList.toggle('on', p != null); if (p != null) { $('#bar').style.width = Math.round(p * 100) + '%'; $('#busy>span').textContent = text; $('#busy small').textContent = left; } lockDl(); }
function lockDl() { const wait = !!S && !S.framing.ready; for (const b of ['#dl', '#dlAll']) $(b).disabled = wait || exporting; if (!exporting) $('#dl').textContent = wait ? 'Following the ball…' : `Download ${C.FORMATS[fmt].label}`; }
async function followBall(s) { // the editor is already open: cut and trim while this runs
  let drawn = 0; const t0 = Date.now(); busy(0, 'Following the ball');
  const r = await track(s.file, s.duration, {
    onThumb: h => { if (S !== s) return; s.thumbs.push(h); s.thumbs.sort((a, b) => a.t - b.t); if (Date.now() - drawn > 500) { drawn = Date.now(); renderTimeline(true); } },
    onProgress: (p, text) => { if (S !== s) return; const sec = Math.round((Date.now() - t0) / 1000 / Math.max(p, 0.01) * (1 - p)); busy(p, text, p > 0.12 ? `about ${sec} s left` : ''); },
  });
  if (S !== s) return;
  const old = s.framing, f = s.framing = new C.Framing(s.W, s.H, s.duration, r.cuts, r.targets); s.cuts = r.cuts; f.keys = old.keys; f.follow = old.follow;
  s.note = r.kind === 'none' ? 'The ball finder could not run in this browser, so the frame may miss the ball. Use the latest Chrome on a computer.' : '';
  console.info(`Followed ${s.duration.toFixed(1)} s of video in ${r.seconds.toFixed(1)} s (${r.kind})`);
  busy(null); setMode(); renderTimeline(true); draw(); toast(`Ready. The frame follows the ball (${Math.round(r.seconds)} s)`);
}

// ---------- settings ----------
function setFmt(v) {
  fmt = v; ls.set('crop-fmt', v);
  document.querySelectorAll('#fmt button').forEach(b => { b.classList.toggle('on', b.dataset.v === v); b.setAttribute('aria-pressed', b.dataset.v === v); });
  const F = C.FORMATS[v]; out.width = F.w / 2; out.height = F.h / 2; $('#outTag').textContent = F.label; lockDl();
  document.body.classList.toggle('wide', v === '16x9'); document.body.classList.toggle('square', v === '1x1' || v === '4x5'); setMode(); setBug(bugOn);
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
  const ball = !S || S.framing.follow;
  $('#manual').checked = !ball; $('#manual').disabled = !S; $('#edNote').textContent = S && S.note || '';
  $('#modeHint').textContent = fmt === '16x9' ? 'The whole picture is used in 16:9.' : ball ? 'The frame follows the ball on its own.' : 'Drag the white frame on the original. The frame glides between the points you set.';
  $('#legend').innerHTML = (ball ? '<span><i style="background:var(--green)"></i>Ball</span><span><i style="background:var(--sky)"></i>Player close-up</span><span><i style="background:var(--orange)"></i>Ball hidden, holds the play</span>' : '') + (S && S.framing.keys.length ? '<span><i style="background:var(--gold);width:8px;height:8px;transform:rotate(45deg);border-radius:1px"></i>Your framing points</span>' : '');
}
$('#manual').onchange = e => { if (!S) return; pushUndo(); S.framing.follow = !e.target.checked; S.framing.keys = []; setMode(); renderTimeline(); draw(); };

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
  if (!S || exporting || !S.framing.ready) return; pause();
  const el = $('#srcView'), W = el.getBoundingClientRect().width, t = srcNow().src, x0 = S.framing.at(fmt, t), px = e.clientX, half = C.windowSize(S.W, S.H, fmt).w / 2;
  el.setPointerCapture(e.pointerId); let moved = false;
  el.onpointermove = m => { if (!moved && Math.abs(m.clientX - px) < 3) return; moved = true; el.classList.add('drag'); dragX = C.clamp(x0 + (m.clientX - px) / W, half, 1 - half); draw(); };
  el.onpointerup = el.onpointercancel = () => { el.onpointermove = el.onpointerup = el.onpointercancel = null; el.classList.remove('drag'); if (moved) { pushUndo(); S.framing.setKey(t, dragX); setMode(); } dragX = null; renderTimeline(); draw(); };
};
$('#delKey').onclick = () => { const k = keyNear(srcNow().src); if (!k) return; pushUndo(); S.framing.keys = S.framing.keys.filter(q => q !== k); setMode(); renderTimeline(); draw(); };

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
  if (!S || exporting || now !== 'ed' || $('#dlg').open || $('#gate') || (e.target.tagName === 'INPUT' && e.target.type !== 'range')) return;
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
      for (let q = 0; q < tr.width; q += 2) { tg.fillStyle = { ball: '#72B52B', close: '#709BCE', lost: '#F3972A', wait: '#333333' }[S.framing.seenAt(c.in + q / pps)]; tg.fillRect(q, 0, 2, 6); } box.append(tr);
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
  if (!S || exporting || !S.framing.ready) return; pause(); exporting = true; cancelExport = false;
  const lock = ['#dl', '#dlAll', '#newBtn', '#saveBtn', '#draftsBtn', '#split', '#del', '#undo', '#play', '#delKey']; lock.forEach(s => $(s).disabled = true); $('#stopDl').hidden = false;
  try {
    for (const f of list) {
      const L = C.FORMATS[f].label;
      const blob = await exportEdit({ file: S.file, clips: S.clips, fmt: f, framing: S.framing, bug: bugOn, isCancelled: () => cancelExport, onProgress: p => { $('#dl').textContent = `Rendering ${L} ${Math.round(p * 100)}%`; } });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${S.name}_${f}.mp4`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    }
    toast(list.length > 1 ? 'All sizes are in your Downloads' : 'The video is in your Downloads');
  } catch (e) { if (e.cancelled) toast('Export cancelled'); else { console.error(e); toast('Export failed: ' + (e.message || e)); } }
  finally { exporting = false; lock.forEach(s => $(s).disabled = false); lockDl(); $('#stopDl').hidden = true; setFmt(fmt); renderTimeline(); }
}
$('#dl').onclick = () => download([fmt]);
$('#dlAll').onclick = () => download(Object.keys(C.FORMATS));
$('#stopDl').onclick = () => { cancelExport = true; };
// ---------- drafts: saved in this browser, video included ----------
const esc = t => String(t).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const when = t => { const d = new Date(t); return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) + ' ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); };
const jpg = (c, q) => new Promise(r => c.toBlob(r, 'image/jpeg', q));
async function saveDraft(s, id, name) {
  const cv = document.createElement('canvas'), n = s.thumbs.length; let strip = null;
  if (n) { cv.width = Math.min(n, 60) * 160; cv.height = Math.ceil(n / 60) * 90; const g = cv.getContext('2d'); s.thumbs.forEach((h, i) => g.drawImage(h.bmp, i % 60 * 160, Math.floor(i / 60) * 90, 160, 90)); strip = await jpg(cv, 0.8); }
  const k = 420 / Math.max(out.width, out.height), tc = document.createElement('canvas'); tc.width = out.width * k; tc.height = out.height * k; tc.getContext('2d').drawImage(out, 0, 0, tc.width, tc.height);
  const isNew = !s.draft || s.draft.id !== id;
  await D.put({ id, name, video: s.name, at: Date.now(), W: s.W, H: s.H, duration: s.duration, cuts: s.cuts, targets: s.framing.ready ? s.framing.targets : null, keys: s.framing.keys, follow: s.framing.follow, clips: s.clips.map(c => ({ in: c.in, out: c.out })), fmt, bug: bugOn, strip, times: s.thumbs.map(h => h.t), thumb: tc.toDataURL('image/jpeg', 0.8) }, isNew ? s.file : null);
  s.draft = { id, name }; $('#edTitle').textContent = name;
}
$('#saveBtn').onclick = () => {
  if (!S || exporting) return; pause(); const s = S, cur = s.draft, dlg = $('#dlg');
  dlg.innerHTML = `<h2>Save draft</h2><p class="hint" style="margin:0 0 8px">Saves the video with your cuts and framing in this browser. You'll find it under Drafts at the top.</p><input class="dr-in" maxlength="80" value="${esc(cur ? cur.name : s.name)}"><div class="btns">${cur ? '<button class="btn pri" data-a="upd">Update</button><button class="btn" data-a="new">Save as new</button>' : '<button class="btn pri" data-a="new">Save</button>'}<button class="btn" data-a="x">Cancel</button></div>`;
  const inp = dlg.querySelector('input'), go = async id => {
    dlg.querySelectorAll('button').forEach(b => b.disabled = true);
    try { await saveDraft(s, id, inp.value.trim() || s.name); dlg.close(); toast('Saved to Drafts'); if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); }
    catch (e) { console.error(e); dlg.querySelectorAll('button').forEach(b => b.disabled = false); toast(/quota/i.test(String(e && e.name || e)) ? 'Not enough space in this browser. Delete some drafts and try again.' : 'Could not save the draft in this browser.'); }
  };
  dlg.onclick = e => { const a = e.target.dataset && e.target.dataset.a; if (a === 'x') dlg.close(); else if (a === 'upd') go(cur.id); else if (a === 'new') go(D.newId()); };
  inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); go(cur ? cur.id : D.newId()); } };
  dlg.showModal(); inp.select();
};
async function listDrafts() {
  let list; try { list = await D.all(); } catch (e) { $('#dr-note').textContent = 'This browser doesn’t allow saving drafts (private browsing can block it).'; $('#dr-page').innerHTML = ''; return; }
  $('#dr-note').textContent = list.length ? `${list.length} ${list.length === 1 ? 'draft' : 'drafts'} saved in this browser. Drafts stay on this computer only.` : 'No drafts yet. Open a video and use “Save draft” to keep it and come back to it later.';
  $('#dr-page').innerHTML = list.map(d => `<div class="dr" data-id="${esc(d.id)}"><img src="${d.thumb}" alt="" data-a="open"><div class="i"><b>${esc(d.name)}</b><small>${C.FORMATS[d.fmt].label} · ${C.fmtTime(C.totalLen(d.clips))}</small><small>Saved ${when(d.at)}</small></div><div class="a"><button class="btn pri" data-a="open">Open</button><button class="btn" data-a="ren">Rename</button><button class="btn" data-a="del">Delete</button></div></div>`).join('');
}
$('#draftsBtn').onclick = () => { if (now === 'drafts') { view(S ? 'ed' : 'start'); if (S) { renderTimeline(); draw(); } } else { pause(); view('drafts'); listDrafts(); } };
$('#dr-page').onclick = async e => {
  const a = e.target.dataset.a, card = e.target.closest('.dr'); if (!a || !card) return; const id = card.dataset.id;
  if (a === 'open') { const d = await D.get(id), file = d && await D.video(id); if (!file) { toast('Draft not found'); return; } await open(file, d); }
  else if (a === 'del') {
    if (!e.target.dataset.sure) { const b = e.target; b.dataset.sure = 1; b.textContent = 'Sure?'; setTimeout(() => { if (b.isConnected) { delete b.dataset.sure; b.textContent = 'Delete'; } }, 3000); return; }
    await D.remove(id); if (S && S.draft && S.draft.id === id) S.draft = null; listDrafts(); toast('Draft deleted');
  } else if (a === 'ren') {
    const b = card.querySelector('b'), inp = document.createElement('input'); inp.className = 'dr-in'; inp.style.margin = '0'; inp.value = b.textContent; b.replaceWith(inp); inp.focus(); inp.select();
    inp.onkeydown = v => { if (v.key === 'Enter') inp.blur(); };
    inp.onblur = async () => { const n = inp.value.trim(), d = await D.get(id); if (d && n && n !== d.name) { d.name = n; await D.put(d); if (S && S.draft && S.draft.id === id) { S.draft.name = n; $('#edTitle').textContent = n; } } listDrafts(); };
  }
};
addEventListener('beforeunload', e => { if (exporting) e.preventDefault(); });
setMode(); setFmt(fmt);
