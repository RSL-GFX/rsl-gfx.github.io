import * as C from './core.js?v=1798817509';
import { exportEdit, loadBug } from './export.js?v=1798817509';
import { track, stop, warmUp } from './tracker.js?v=1798817509';
import * as G from './graphics.js?v=1798817509';
import * as D from './drafts.js?v=1798817509';

const $ = s => document.querySelector(s);
const esc = t => String(t).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const ls = { get: k => { try { return localStorage.getItem(k) } catch (e) { return null } }, set: (k, v) => { try { localStorage.setItem(k, v) } catch (e) {} } };
const BUILD = document.querySelector('meta[name="spl-build"]').content;
const out = $('#out'), octx = out.getContext('2d', { alpha: false });
let S = null; // the edit: {name, videos, clips, gfx, sel, undo, draft}. gfx: motion graphics on top (graphics.js), sel: the selected clip or graphic. videos: [{file, name, W, H, duration, thumbs, cuts, framing, el, note}], each clip points to one
let fmt = C.FORMATS[ls.get('crop-fmt')] ? ls.get('crop-fmt') : '9x16', exporting = false, cancelExport = false;
let bugOn = ls.get('crop-bug') !== '0', bugImg = null;
let pos = 0, playing = false; // playhead, in timeline seconds

// ---------- newest version (GitHub caches pages ~10 min) + password gate, same as Captions ----------
let newer = false; // a newer version of the site came out while this page was open
const lookNew = async () => { try {
  const t = await (await fetch(location.pathname + '?v=' + Date.now(), { cache: 'no-store' })).text(), m = t.match(/name="spl-build" content="([^"]+)"/);
  if (m && m[1] !== BUILD) newer = true; if (newer && !S && !taking && sessionStorage.getItem('crop-reloaded') !== m[1]) { sessionStorage.setItem('crop-reloaded', m[1]); location.replace(location.pathname + '?v=' + m[1]); }
} catch (e) {} };
lookNew(); addEventListener('visibilitychange', () => { if (!document.hidden) lookNew(); });
async function sha(t) { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join(''); }
(function gate() {
  const H = document.querySelector('meta[name="rsl-pass"]').content;
  if (!H || ls.get('rsl-pass') === H) return warmUp();
  const g = document.createElement('div'); g.id = 'gate';
  g.innerHTML = `<form><img src="../assets/spl_logo.png" alt="SPL"><b>Crop &amp; Cut</b><input type="password" placeholder="Team password" autocomplete="current-password"><button class="btn pri" type="submit">Enter</button><p></p></form>`;
  document.body.appendChild(g); const inp = g.querySelector('input'); setTimeout(() => inp.focus(), 50);
  g.querySelector('form').onsubmit = async e => { e.preventDefault(); const v = inp.value.trim().replace(/[\u0660-\u0669]/g, d => d.charCodeAt(0) - 0x660).replace(/[\u06F0-\u06F9]/g, d => d.charCodeAt(0) - 0x6F0); if (await sha(v) === H) { ls.set('rsl-pass', H); g.remove(); warmUp(); } else { g.querySelector('p').textContent = 'Wrong password'; inp.select(); } };
})();

function toast(t) { const el = $('#toast'); el.textContent = t; el.style.display = 'block'; clearTimeout(toast.t); toast.t = setTimeout(() => el.style.display = 'none', Math.max(2800, t.length * 70)); }
let now = 'start';
function view(v) { now = v; document.body.classList.toggle('editing', v === 'ed'); for (const k of ['start', 'ed', 'drafts']) $('#' + k).style.display = k === v ? 'block' : 'none'; $('#draftsBtn').textContent = v === 'drafts' ? (S ? 'Back to the video' : 'Close drafts') : 'Drafts'; }
if (!('VideoEncoder' in window)) $('#warn').textContent = 'This browser cannot create videos. Open this page in Google Chrome on a computer.';

// ---------- open a video ----------
const drop = $('#drop');
drop.onclick = () => $('#file').click();
drop.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#file').click(); } };
const isVideo = f => /^video\//.test(f.type) || /\.(mp4|mov|m4v|mkv|webm)$/i.test(f.name) || (!f.type && !/\.\w+$/.test(f.name));
$('#file').onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) take(f); };
let line = Promise.resolve(), taking = 0; // files dropped quickly after each other are taken in one by one, so none replaces another
function take(f) { taking++; if (!S) toast(f.length > 1 ? `Opening ${f.length} videos` : 'Opening the video'); line = line.then(() => S ? add(f) : open(f)).catch(console.error).finally(() => taking--); return line; }
addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('over'); });
addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('over'); });
addEventListener('drop', e => { e.preventDefault(); document.body.classList.remove('over'); const f = [...e.dataTransfer.files].filter(isVideo); if ($('#gate')) return; if (exporting) { toast('Wait for the download to finish'); return; } if (!f.length) { toast(e.dataTransfer.files.length ? 'That is not a video. Use an MP4 or MOV file.' : 'No file arrived. Drag it from Finder or a folder on this computer.'); return; } take(f); });
$('#addTile').onclick = () => { pause(); $('#file').click(); };
$('#newBtn').onclick = () => { pause(); close(); view('start'); };
function close() { stop(); if (S) for (const v of S.videos) { v.el.pause(); URL.revokeObjectURL(v.el.src); v.el.removeAttribute('src'); v.el.load(); v.el.remove(); } S = null; busy(null); }
function load(file, saved = null) { // every video gets its own player, so the next one is ready when the playhead reaches it
  return new Promise((res, rej) => {
    const el = document.createElement('video'); el.playsInline = true; el.preload = 'auto'; el.src = URL.createObjectURL(file);
    const name = saved ? saved.name : file.name.replace(/\.[^.]+$/, ''), bad = () => { URL.revokeObjectURL(el.src); rej(new Error(`This browser cannot read “${name}”. Export it from Premiere as H.264 MP4 and try again.`)); };
    el.onerror = bad;
    el.onloadedmetadata = () => {
      if (!el.videoWidth || !isFinite(el.duration)) return bad();
      const v = { file, name, W: el.videoWidth, H: el.videoHeight, duration: el.duration, thumbs: [], cuts: [], note: '', el, ...(saved && { W: saved.W, H: saved.H, duration: saved.duration, cuts: saved.cuts }) };
      v.framing = new C.Framing(v.W, v.H, v.duration, v.cuts, saved ? saved.targets : null); if (saved) v.framing.keys = saved.keys;
      el.onerror = () => { if (S && S.videos.includes(v)) toast('This browser cannot preview the video. Try an H.264 MP4.'); };
      el.onseeked = el.onloadeddata = () => { if (S && cur().v === v) draw(); };
      $('#srcView').prepend(el); res(v);
    };
  });
}
async function thumbs(v, saved) { const all = await createImageBitmap(saved.strip); for (let i = 0; i < saved.times.length; i++) v.thumbs.push({ t: saved.times[i], bmp: await createImageBitmap(all, i % 60 * 160, Math.floor(i / 60) * 90, 160, 90) }); if (S && S.videos.includes(v)) renderTimeline(true); }
async function loadAll(files) { // in the order they were picked; one bad file doesn't stop the others
  const ok = [], bad = []; for (const f of files) try { ok.push(await load(f)); } catch (e) { bad.push(e.message); } return { ok, bad };
}
async function open(files, d = null) { // d: a draft to pick up again
  pause(); close(); $('#warn').textContent = '';
  try {
    let videos, bad = [];
    if (d) { videos = []; for (let i = 0; i < files.length; i++) videos.push(await load(files[i], d.videos[i])); } else ({ ok: videos, bad } = await loadAll(files));
    if (!videos.length) throw new Error(bad[0]);
    S = { name: d ? d.name : videos.length > 1 ? 'Highlights' : videos[0].name, videos, clips: d ? d.clips.map(c => C.newClip(c.in, c.out, c.v || 0)) : videos.map((v, i) => C.newClip(0, v.duration, i)), gfx: (d && d.gfx || []).flatMap(G.apart), undo: [], draft: d && { id: d.id, name: d.name, files: videos.map(v => v.file) } };
    if (d) { bugOn = d.bug; fmt = d.fmt; }
    S.sel = S.clips[0].id; pos = 0; setName(S, S.name); $('#zoom').value = 1;
    view('ed'); setFmt(fmt); renderTimeline(); seek(0); showGraphic(); needGraphics(); if (bad.length) toast(bad[0]);
    if (d) videos.forEach((v, i) => d.videos[i].strip && thumbs(v, d.videos[i]).catch(console.error));
    followAll();
  } catch (e) { console.error(e); close(); view('start'); $('#warn').textContent = e.message || String(e); }
}
async function add(files) { // more videos, at the end of the timeline
  if (!S || exporting) return; const s = S; pause(); if (now !== 'ed') view('ed'); toast(files.length > 1 ? `Adding ${files.length} videos` : 'Adding the video');
  const { ok, bad } = await loadAll(files); if (S !== s) { ok.forEach(v => { URL.revokeObjectURL(v.el.src); v.el.remove(); }); return; }
  if (bad.length) toast(bad[0]); if (!ok.length) return;
  pushUndo(); const at = C.totalLen(S.clips), n = S.videos.length; S.videos.push(...ok); S.clips = [...S.clips, ...ok.map((v, i) => C.newClip(0, v.duration, n + i))]; S.sel = S.clips[S.clips.length - ok.length].id;
  setMode(); renderTimeline(); seek(at + 1e-4); follow(); lockDl(); followAll();
}
function busy(p, text = '', left = '') { $('#busy').classList.toggle('on', p != null); if (p != null) { $('#veil b').textContent = Math.round(p * 100) + '%'; $('#bar').style.width = Math.round(p * 100) + '%'; $('#busy>span').textContent = text; $('#busy small').textContent = left; } lockDl(); }
const waiting = () => !!S && S.clips.some(c => !S.videos[c.v].framing.ready);
function lockDl() { const wait = waiting(); for (const b of ['#dl', '#dlAll']) $(b).disabled = wait || exporting; if (!exporting) $('#dl').textContent = wait ? 'Following the ball…' : `Download ${C.FORMATS[fmt].label}`; }
let following = null;
async function followAll() { // one video after the other. The editor is already open: cut, trim and arrange while this runs
  const s = S; if (following === s) return; following = s; const t0 = Date.now(), secs = []; let kind = '';
  const todo = () => s.videos.filter(v => !v.framing.ready), used = v => s.clips.some(c => s.videos[c.v] === v);
  try {
    for (let v; S === s && (v = todo().find(used) || todo()[0]);) { const r = await followBall(s, v, t0); if (S !== s) return; secs.push(r.seconds); kind = r.kind; }
    if (S === s && secs.length) toast(`Ready in ${Math.round((Date.now() - t0) / 1000)} s${kind === 'cpu' ? ', without the graphics card' : ''}`);
  } catch (e) { if (S === s) { console.error(e); toast(e.message || String(e)); } }
  finally { if (following === s) following = null; if (S === s) busy(null); }
}
async function followBall(s, v, t0) {
  let drawn = 0, r; const rest = s.videos.filter(q => !q.framing.ready).reduce((a, q) => a + q.duration, 0), before = followBall.done = s.videos.every(q => q === v || !q.framing.ready) ? 0 : (followBall.done || 0);
  const label = () => s.videos.length > 1 ? `Following the ball, video ${s.videos.indexOf(v) + 1} of ${s.videos.length}` : 'Following the ball'; busy(0, label());
  try {
    r = await track(v.file, v.duration, {
      onThumb: h => { if (S !== s) return; v.thumbs.push(h); v.thumbs.sort((a, b) => a.t - b.t); if (Date.now() - drawn > 500) { drawn = Date.now(); renderTimeline(true); } },
      onProgress: (p, text) => { if (S !== s) return; const now = Date.now(), had = before + p * v.duration, sec = Math.round((now - t0) / 1000 / Math.max(had, 0.1) * (rest - p * v.duration)); busy(p, text === 'Following the ball' ? label() : text, had > 3 ? `about ${sec} s left` : ''); },
    });
  } catch (e) { if (S !== s) throw e; console.error(e); r = { cuts: [], targets: [{ x: [0.5, 0.5], seen: ['lost', 'lost'], ball: [] }], seconds: 0, kind: 'none', error: e.message }; }
  if (S !== s) return r;
  followBall.done = before + v.duration;
  const old = v.framing, f = v.framing = new C.Framing(v.W, v.H, v.duration, r.cuts, r.targets); v.cuts = r.cuts; f.keys = old.keys;
  v.note = r.error || (r.kind === 'none' ? 'The ball finder could not run in this browser, so the frame may miss the ball. Use the latest Chrome on a computer.' : r.kind === 'cpu' ? 'The graphics card could not be used here, so finding the ball is slow. The result is the same. Chrome on a Mac is the fastest.' : '');
  console.info(`Followed ${v.duration.toFixed(1)} s of video in ${r.seconds.toFixed(1)} s (${r.kind})`);
  setMode(); renderTimeline(true); draw(); return r;
}

// ---------- settings ----------
function setFmt(v) {
  fmt = v; ls.set('crop-fmt', v);
  document.querySelectorAll('#fmt button').forEach(b => { b.classList.toggle('on', b.dataset.v === v); b.setAttribute('aria-pressed', b.dataset.v === v); });
  const F = C.FORMATS[v]; out.width = F.w; out.height = F.h; octx.imageSmoothingQuality = 'high'; $('#outTag').textContent = F.label; lockDl();
  document.body.classList.toggle('wide', v === '16x9'); document.body.classList.toggle('square', v === '1x1' || v === '4x5'); setMode(); setBug(bugOn);
}
function setBug(on) {
  bugOn = on; ls.set('crop-bug', on ? '1' : '0'); bugImg = null;
  $('#bug').setAttribute('aria-checked', on);
  const f = fmt; if (on) loadBug(f).then(i => { if (bugOn && fmt === f) { bugImg = i; draw(); } }).catch(e => toast(e.message));
  draw();
}
// The title is the name of the edit and of the downloads: click it and type.
function setName(s, name) { s.name = name; if (s === S) $('#edTitle').value = name; }
$('#edTitle').oninput = e => { if (S && e.target.value.trim()) S.name = e.target.value.trim(); };
$('#edTitle').onfocus = e => { e.target.dataset.was = S ? S.name : ''; e.target.select(); };
let renaming = null;
$('#edTitle').onblur = e => {
  if (!S) return; setName(S, e.target.value.trim() || e.target.dataset.was);
  const k = S.draft, name = S.name; if (!k || k.name === name) return; // its draft goes by the same name
  k.name = name; renaming = D.get(k.id).then(d => { if (d) { d.name = name; return D.put(d); } }).catch(console.error);
};
$('#edTitle').onkeydown = e => { if (e.key === 'Escape') e.target.value = S.name = e.target.dataset.was; if ((e.key === 'Enter' && !e.isComposing) || e.key === 'Escape') e.target.blur(); };
$('#bug').onclick = () => setBug(!bugOn);
document.querySelectorAll('#fmt button').forEach(b => b.onclick = () => setFmt(b.dataset.v));
function setMode() {
  $('#edNote').textContent = S && (S.videos.find(v => v.note) || {}).note || '';
  $('#modeHint').textContent = fmt === '16x9' ? 'The whole picture is used in 16:9.' : 'The frame follows the ball on its own. To change a moment, drag the frame on the original.';
  $('#legend').innerHTML = '<span><i style="background:var(--green)"></i>Ball</span><span><i style="background:var(--sky)"></i>Player close-up</span><span><i style="background:var(--orange)"></i>Ball hidden, holds the play</span>' + (S && S.videos.some(v => v.framing.keys.length) ? '<span><i style="background:var(--gold);width:8px;height:8px;transform:rotate(45deg);border-radius:1px"></i>Your framing points</span>' : '');
}
// ---------- playback over the edited timeline ----------
const srcNow = () => C.locate(S.clips, pos);
const cur = () => { const p = srcNow(); return { ...p, v: S.videos[S.clips[p.i].v] }; }; // the clip under the playhead, and its video
const cue = (v, t) => { t = Math.min(t, v.duration - 0.001); if (Math.abs(v.el.currentTime - t) > 0.004) v.el.currentTime = t; };
function show(v) { for (const q of S.videos) { q.el.classList.toggle('on', q === v); if (q !== v && !q.el.paused && !(tail && tail.v === q)) q.el.pause(); } }
function seek(t) { if (!S) return; pos = C.clamp(t, 0, C.totalLen(S.clips)); const { v, src } = cur(); show(v); cue(v, src); draw(); }
function pause() { playing = false; tail = null; if (S) for (const v of S.videos) { v.el.pause(); v.el.volume = 1; } $('#play').textContent = 'Play'; }
let curI = 0, tail = null; // tail: the video before the cut, still heard while its sound goes down
function ahead() { const n = S.clips[curI + 1]; if (n && n.v !== S.clips[curI].v && !(tail && tail.v === S.videos[n.v])) cue(S.videos[n.v], n.in); } // the next video waits at its first frame
function sound(c, v) { // the same crossover you get in the download, as close as two players can do it
  const t = v.el.currentTime, a = S.clips[curI - 1], b = S.clips[curI + 1], up = (x, d) => Math.sin(C.clamp(x / d, 0, 1) * Math.PI / 2);
  let g = a && !C.flows(a, c) ? up(t - c.in, a.v === c.v ? C.FADE / 4 : C.FADE) : 1; if (b && b.v === c.v && !C.flows(c, b)) g *= up(c.out - t, C.FADE / 4);
  else if (b && b.v !== c.v && c.out > v.duration - C.FADE) g *= up(c.out - t, C.FADE / 2); // nothing left to play after the cut: go down before it
  v.el.volume = g;
  if (tail) { const p = (performance.now() - tail.t0) / 1000 / C.FADE; if (p >= 1 || tail.v.el.ended) { tail.v.el.pause(); tail.v.el.volume = 1; tail = null; ahead(); } else tail.v.el.volume = Math.cos(p * Math.PI / 2); }
}
async function play() {
  if (!S || exporting) return;
  if (pos >= C.totalLen(S.clips) - 0.05) seek(0);
  const p = cur(); curI = p.i; show(p.v); if (Math.abs(p.v.el.currentTime - p.src) > 0.04) p.v.el.currentTime = p.src;
  playing = true; $('#play').textContent = 'Pause'; ahead();
  try { await p.v.el.play(); requestAnimationFrame(tick); } catch (e) { pause(); }
}
function tick() {
  if (!playing) return;
  const c = S.clips[curI], v = c && S.videos[c.v];
  if (!c) { pause(); return; }
  if (!v.el.seeking) {
    if (v.el.currentTime >= c.out - 0.012 || v.el.ended) {
      const n = S.clips[curI + 1];
      if (!n) { pos = C.totalLen(S.clips); pause(); draw(); return; }
      curI++; pos = C.clipStart(S.clips, curI) + 1e-4; const w = S.videos[n.v];
      if (w !== v) { if (tail) { tail.v.el.pause(); tail.v.el.volume = 1; } w.el.volume = 0; tail = tail && tail.v === w ? null : { v, t0: performance.now() }; show(w); cue(w, n.in); ahead(); } else if (Math.abs(n.in - c.out) > 0.02) w.el.currentTime = n.in; // jump over the removed part
      if (w.el.paused) w.el.play().catch(() => { if (playing) pause(); });
    } else pos = C.clipStart(S.clips, curI) + C.clamp(v.el.currentTime - c.in, 0, c.out - c.in - 1e-4);
    sound(S.clips[curI], S.videos[S.clips[curI].v]); draw(); follow();
  }
  requestAnimationFrame(tick);
}
$('#play').onclick = () => playing ? pause() : play();

let dragX = null;
function draw() {
  if (!S) return;
  const { v, src } = cur(), t = playing ? v.el.currentTime : src, x = dragX ?? v.framing.at(fmt, t), r = C.cropRect(v.W, v.H, fmt, x), w = $('#win').style;
  document.body.classList.toggle('finding', !v.framing.ready);
  w.left = r.x / v.W * 100 + '%'; w.top = r.y / v.H * 100 + '%'; w.width = r.w / v.W * 100 + '%'; w.height = r.h / v.H * 100 + '%';
  const b = v.framing.ballAt(t), dot = $('#ballDot').style; dot.display = b ? 'block' : 'none'; if (b) { dot.left = b.x * 100 + '%'; dot.top = b.y * 100 + '%'; }
  const near = keyNear(v, t); $('#win').classList.toggle('key', !!near); $('#delKey').hidden = !near;
  if (v.el.readyState >= 2 && !v.el.seeking) { const k = v.el.videoWidth / v.W; octx.drawImage(v.el, r.x * k, r.y * k, r.w * k, r.h * k, 0, 0, out.width, out.height); G.drawGraphics(octx, S.gfx, fmt, out.width, out.height, pos); if (bugImg) octx.drawImage(bugImg, 0, 0, out.width, out.height); }
  frameGraphic();
  $('#clock').innerHTML = `${C.fmtTime(pos)} <span>/ ${C.fmtTime(C.totalLen(S.clips))}</span>`;
  $('#ph').style.left = pos * pps + 'px';
}
const keyNear = (v, t) => v.framing.keys.find(k => Math.abs(k.t - t) < 0.08);

// ---------- reframing by hand ----------
$('#srcView').onpointerdown = e => {
  if (!S || exporting || !cur().v.framing.ready) return; pause();
  const el = $('#srcView'), W = el.getBoundingClientRect().width, { v, src: t } = cur(), x0 = v.framing.at(fmt, t), px = e.clientX, half = C.windowSize(v.W, v.H, fmt).w / 2;
  el.setPointerCapture(e.pointerId); let moved = false;
  el.onpointermove = m => { if (!moved && Math.abs(m.clientX - px) < 3) return; moved = true; el.classList.add('drag'); dragX = C.clamp(x0 + (m.clientX - px) / W, half, 1 - half); draw(); };
  el.onpointerup = el.onpointercancel = () => { el.onpointermove = el.onpointerup = el.onpointercancel = null; el.classList.remove('drag'); if (moved) { pushUndo(); v.framing.setKey(t, dragX); setMode(); } dragX = null; renderTimeline(); draw(); };
};
$('#delKey').onclick = () => { const { v, src } = cur(), k = keyNear(v, src); if (!k) return; pushUndo(); v.framing.keys = v.framing.keys.filter(q => q !== k); setMode(); renderTimeline(); draw(); };

// ---------- editing ----------
const snap = () => ({ clips: S.clips, gfx: S.gfx, sel: S.sel, keys: S.videos.map(v => v.framing.keys.slice()) });
function pushUndo(s = snap()) { S.undo.push(s); if (S.undo.length > 100) S.undo.shift(); }
function edit(clips, sel) { if (clips === S.clips) return false; pushUndo(); S.gfx = G.carryAlong(S.gfx, S.clips, clips); S.clips = clips; S.sel = sel ?? (clips.some(c => c.id === S.sel) || picked() ? S.sel : clips[0].id); renderTimeline(); showGraphic(); lockDl(); return true; }
function undo() { const u = S && S.undo.pop(); if (!u) return; pause(); S.clips = u.clips; S.gfx = u.gfx; S.sel = u.sel; u.keys.forEach((k, i) => { S.videos[i].framing.keys = k; }); setMode(); renderTimeline(); showGraphic(); needGraphics(); seek(pos); lockDl(); }
function split() { if (!S) return; pause(); const g = picked(); if (g && g.marks && cutBoard(g)) return; const i = srcNow().i, n = C.splitAt(S.clips, pos); if (!edit(n, n[i + 1] && n[i + 1].id)) toast('Move the playhead inside a clip to split it'); draw(); }
function del() { if (!S) return; pause(); if (picked()) { pushUndo(); S.gfx = S.gfx.filter(g => g.id !== S.sel); S.sel = S.clips[srcNow().i].id; renderTimeline(); showGraphic(); draw(); return; } if (S.clips.length < 2) { toast('This is the only clip. Split it first, then delete the part you don’t want'); return; } const i = S.clips.findIndex(c => c.id === S.sel), at = C.clipStart(S.clips, i), n = C.removeClip(S.clips, S.sel); edit(n, n[Math.min(i, n.length - 1)].id); seek(at); }
function trimHere(side) { if (!S) return; pause(); const p = srcNow(), c = S.clips[p.i]; edit(C.trimClip(S.clips, c.id, side, p.src, S.videos[c.v].duration), c.id); seek(side === 'in' ? p.off : C.clipStart(S.clips, p.i + 1) - 0.02); }
function shift(d) { const i = S ? S.clips.findIndex(c => c.id === S.sel) : -1, to = i + d; if (i < 0 || to < 0 || to >= S.clips.length) return; pause(); edit(C.moveClip(S.clips, i, to), S.sel); seek(C.clipStart(S.clips, to) + 1e-4); follow(); }
$('#left').onclick = () => shift(-1); $('#right').onclick = () => shift(1);
$('#split').onclick = split; $('#del').onclick = del; $('#undo').onclick = undo;
addEventListener('keydown', e => {
  if (!S || exporting || now !== 'ed' || $('#gate') || (e.target.tagName === 'SELECT' || e.target.tagName === 'INPUT' && e.target.type !== 'range')) return;
  const k = e.key.toLowerCase();
  if ((e.metaKey || e.ctrlKey) && k === 'z') undo(); else if (e.metaKey || e.ctrlKey || e.altKey) return;
  else if (e.code === 'Space') playing ? pause() : play();
  else if (e.key === '[' || e.key === ']') shift(e.key === '[' ? -1 : 1);
  else if (e.code === 'KeyS') split(); else if (k === 'delete' || k === 'backspace') del();
  else if (e.code === 'KeyI') trimHere('in'); else if (e.code === 'KeyO') trimHere('out');
  else if (k === 'arrowleft' || k === 'arrowright') { pause(); seek(pos + (k === 'arrowleft' ? -1 : 1) * (e.shiftKey ? 1 : 0.04)); follow(); }
  else return;
  e.preventDefault(); if (document.activeElement && document.activeElement.tagName === 'BUTTON') document.activeElement.blur();
});

// ---------- timeline ----------
let pps = 50;
function scale() { const w = $('#tl').clientWidth - 28 - 90; pps = Math.max(2, w / Math.max(1, C.totalLen(S.clips))) * +$('#zoom').value; }
function renderTimeline(keepScale) { if (S) S.gfx = G.inOrder(S.gfx);
  if (!S) return; if (!keepScale) scale();
  const box = $('#tlIn'), total = C.totalLen(S.clips); box.style.width = total * pps + 'px';
  const every = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300].find(s => s * pps >= 64) || 600;
  $('#ruler').innerHTML = Array.from({ length: Math.floor(total / every) + 1 }, (_, i) => `<i style="left:${i * every * pps}px">${every < 1 ? (i * every).toFixed(1) : C.fmtTime(i * every).slice(0, -2)}</i>`).join('');
  box.querySelectorAll('.clip,.track,.keyd,.gfx').forEach(e => e.remove());
  let off = 0;
  S.clips.forEach((c, i) => {
    const V = S.videos[c.v], F = V.framing, w = (c.out - c.in) * pps, x = off * pps, el = document.createElement('div');
    el.className = 'clip' + (c.id === S.sel ? ' sel' : ''); el.style.left = x + 1 + 'px'; el.style.width = Math.max(4, w - 2) + 'px';
    const cv = document.createElement('canvas'); cv.width = Math.min(16000, Math.max(1, Math.round(w))); cv.height = 58; const g = cv.getContext('2d');
    for (let q = 0; q < cv.width; q += 103) { const t = c.in + (q + 51) / pps; let b = V.thumbs[0]; for (const h of V.thumbs) { if (h.t <= t) b = h; else break; } if (b) g.drawImage(b.bmp, q, 0, 103, 58); }
    el.append(cv);
    if (S.videos.length > 1) { const n = document.createElement('span'); n.textContent = V.name; n.title = V.name; el.append(n); }
    for (const side of ['l', 'r']) { const h = document.createElement('div'); h.className = 'h ' + side; h.onpointerdown = e => startTrim(e, c, side === 'l' ? 'in' : 'out', i); el.append(h); }
    el.onpointerdown = e => { if (exporting) return; S.sel = c.id; box.querySelectorAll('.clip,.gfx').forEach(z => z.classList.toggle('sel', z === el)); buttons(); showGraphic(); frameGraphic(); S.clips.length > 1 ? carry(e, c, i, el) : scrub(e); };
    box.append(el);
    {
      const tr = document.createElement('canvas'); tr.className = 'track'; tr.style.left = x + 1 + 'px'; tr.width = cv.width; tr.height = 6; const tg = tr.getContext('2d');
      for (let q = 0; q < tr.width; q += 2) { tg.fillStyle = { ball: '#72B52B', close: '#709BCE', lost: '#F3972A', wait: '#333333' }[F.seenAt(c.in + q / pps)]; tg.fillRect(q, 0, 2, 6); } box.append(tr);
    }
    for (const k of F.keys) if (k.t >= c.in && k.t < c.out) { const b = document.createElement('button'); b.className = 'keyd'; b.title = 'Framing point'; b.style.left = (off + k.t - c.in) * pps + 'px'; const T = off + k.t - c.in; b.onclick = () => { pause(); seek(T + 1e-4); }; box.append(b); }
    off += c.out - c.in;
  });
  const R = G.rows(S.gfx); { const up = R.n ? R.n * 28 + 2 : 0; box.style.height = 118 + up + 'px'; box.style.setProperty('--g', up + 'px'); } // graphics lie above the clips
  for (const g of S.gfx) box.append(graphicBar(g, R.row.get(g.id)));
  buttons();
  $('#ph').style.left = pos * pps + 'px';
}
function buttons() { const i = S.clips.findIndex(c => c.id === S.sel); $('#undo').disabled = !S.undo.length; $('#del').disabled = S.clips.length < 2 && !picked(); $('#left').hidden = $('#right').hidden = S.clips.length < 2; $('#left').disabled = i <= 0; $('#right').disabled = i < 0 || i === S.clips.length - 1; }
function carry(e, c, i, el) { // a click moves the playhead there, a drag moves the clip to another place in the order
  pause(); const x0 = e.clientX, box = $('#tlIn'), mark = document.createElement('div'); mark.id = 'mark'; let to = i, on = false;
  const at = v => (v.clientX - box.getBoundingClientRect().left) / pps;
  dragLoop(e, v => {
    if (!on && Math.abs(v.clientX - x0) < 6) return; if (!on) { on = true; el.classList.add('carry'); box.append(mark); }
    el.style.transform = `translateX(${v.clientX - x0}px)`; const T = at(v); let off = 0, g = 0; for (const q of S.clips) { const d = q.out - q.in; if (T > off + d / 2) g++; off += d; }
    mark.style.left = C.clipStart(S.clips, g) * pps + 'px'; to = g > i ? g - 1 : g; const b = $('#tl'), R = b.getBoundingClientRect(); if (v.clientX > R.right - 30) b.scrollLeft += 12; else if (v.clientX < R.left + 30) b.scrollLeft -= 12;
  }, () => { mark.remove(); if (!on) { seek(at(e)); return; } if (!edit(C.moveClip(S.clips, i, to), c.id)) renderTimeline(); seek(C.clipStart(S.clips, S.clips.findIndex(q => q.id === c.id)) + 1e-4); });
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
    S.clips = C.trimClip(before.clips, c.id, side, v0 + (v.clientX - x0) / pps, S.videos[c.v].duration); S.gfx = G.carryAlong(before.gfx, before.clips, S.clips); renderTimeline(true);
    const st = C.clipStart(S.clips, i), n = S.clips[i]; seek(side === 'in' ? st : st + n.out - n.in - 0.02);
  }, () => { if (moved) pushUndo(before); renderTimeline(); draw(); });
}
function follow() { const b = $('#tl'), x = pos * pps + 14; if (x < b.scrollLeft + 10 || x > b.scrollLeft + b.clientWidth - 30) b.scrollLeft = x - b.clientWidth * 0.2; }
$('#zoom').oninput = () => { renderTimeline(); const b = $('#tl'); b.scrollLeft = pos * pps - b.clientWidth / 2; };
addEventListener('resize', () => { if (S) { renderTimeline(); draw(); } });

// ---------- motion graphics ----------
let boxesNow = [];
const picked = () => S ? S.gfx.find(g => g.id === S.sel) : null;
function needGraphics() { const s = S; if (!s.gfx.length) return; G.prepare(s.gfx).then(() => { if (S === s) draw(); }).catch(e => toast(e.message)); }
function change(g, to) { const n = { ...g, ...to }; S.gfx = S.gfx.map(q => q.id === g.id ? n : q); return n; }
const known = () => { try { return JSON.parse(ls.get('crop-players')) || {}; } catch (e) { return {}; } }; // the club each player was given last time
function addGraphic(tpl) {
  if (!S || exporting) return; if (!G.fits(tpl, fmt)) { toast('The scoreboard is for 9:16, 4:5 and 1:1'); return; } pause(); const total = C.totalLen(S.clips), v = G.guess(cur().v.name); v.club = v.name && known()[v.name.toLowerCase()] || ''; if (ls.get('crop-goals')) v.start = ls.get('crop-goals'); if (tpl === 'score') try { { const { home, away } = JSON.parse(ls.get('crop-score')); Object.assign(v, { home, away }); } } catch (e) {} // the same match goes on
  const under = tpl === 'score' && S.gfx.find(g => g.marks && G.onAt(g, pos)); if (under) { S.sel = under.id; if (cutBoard(under)) return; } // on top of a scoreboard: the new one takes over from there
  const all = G.newGraphics(tpl, pos > total - 0.1 ? 0 : pos, total, v), g = all[all.length - 1];
  if (tpl === 'score') { if (pos < total - 1) { g.at = pos; g.dur = Math.min(g.dur, total - pos); } const was = G.before(S.gfx, g); if (was) { const s = G.boardAt(was, G.endOf(was)); Object.assign(g, { size: was.size, pos: was.pos, v: { ...g.v, home: was.v.home, away: was.v.away, ...s } }); } g.on = !!was; g.dur = Math.min(g.dur, G.spaceOf(S.gfx, { ...g, dur: 0 }, total)[1] - g.at); Object.assign(g, G.withGoal(g)); if (was) Object.assign(g, G.startsAt(g, G.secondsAt(was))); } // the same match goes on
  pushUndo(); S.gfx = [...S.gfx, ...all]; S.sel = g.id; renderTimeline(); showGraphic(); needGraphics(); seek(Math.min(g.at + G.TEMPLATES[g.tpl].still, total - 0.05)); follow();
}
function cutBoard(g) { // cut the scoreboard at the playhead, for example one part for each goal
  const n = G.cutBoard(S.gfx, g, pos); if (!n) return false; pushUndo(); S.gfx = n.list; S.sel = n.id; renderTimeline(); showGraphic(); needGraphics(); draw(); return true;
}
function addName(g) { // one more name tag for the same award
  pause(); const total = C.totalLen(S.clips), n = G.nextName(S.gfx, g, pos, total); pushUndo(); S.gfx = [...S.gfx, n]; S.sel = n.id; renderTimeline(); showGraphic(); needGraphics(); seek(Math.min(n.at + G.TEMPLATES.tag.still, total - 0.05)); follow(); $('#g-name').focus();
}
const OFFERED = ['week', 'goals', 'score']; // one tile per template: what kind it is (goal, assist, save) is picked below, after adding it
$('#tpls').innerHTML = OFFERED.map(k => `<button type="button" data-t="${k}" title="Add ${G.TEMPLATES[k].label.toLowerCase()}"><canvas width="240" height="300"></canvas>${G.TEMPLATES[k].label}</button>`).join('');
$('#tpls').onclick = e => { const b = e.target.closest('button'); if (b) addGraphic(b.dataset.t); };
{ // what they look like
  const show = OFFERED.map(k => ({ ...G.newGraphic(k === 'week' ? 'intro' : k, 0, 99, k === 'score' ? { home: 'abh', away: 'ahl', h: '1', a: '2', clock: '31:45' } : {}), size: 1.35, pos: k === 'goals' ? { '4x5': { goals: { x: .5, y: .62 } } } : k === 'score' ? { '4x5': { score: { x: .5, y: .4 } } } : {} }));
  G.prepare(show).then(() => show.forEach((g, i) => G.drawGraphics($(`#tpls [data-t=${OFFERED[i]}] canvas`).getContext('2d'), [g], '4x5', 240, 300, g.tpl === 'score' ? 4 : 1.5))).catch(() => {});
}
function showGraphic() { // the fields of the selected graphic
  const g = picked(), box = $('#gEdit'); box.hidden = !g; $('#gHint').hidden = !!g; if (!g) { box.innerHTML = ''; return; }
  const T = G.TEMPLATES[g.tpl];
  const pair = (f, h) => f.half ? `<div class="half">${h}</div>` : h;
  box.innerHTML = (g.tpl === 'score' ? '<p class="hint inwide">The scoreboard does not show in 16:9, only in 9:16, 4:5 and 1:1.</p>' : '') + T.fields.filter(f => !f.hide).map(f => (g.marks && f.k === 'clock' ? '<div id="g-goals"></div>' : '') + pair(f, `<label class="f" for="g-${f.k}">${f.label}</label>` + (f.type === 'pick' ? `<div class="seg" id="g-${f.k}">${f.pick.map(([v, l]) => `<button type="button" data-k="${f.k}" data-v="${v}" class="${g.v[f.k] === v ? 'on' : ''}" aria-pressed="${g.v[f.k] === v}">${l}</button>`).join('')}</div>`
    : f.type === 'club' ? `<select id="g-${f.k}" data-k="${f.k}"><option value="">Choose the club</option>${G.CLUBS.map(c => `<option value="${c[0]}"${c[0] === g.v[f.k] ? ' selected' : ''}>${c[1]}</option>`).join('')}</select>`
    : f.type === 'number' ? `<input type="text" inputmode="numeric" id="g-${f.k}" data-k="${f.k}" maxlength="${f.max || 4}" autocomplete="off" value="${esc(g.v[f.k])}">`
    : `<input type="text" id="g-${f.k}" data-k="${f.k}" maxlength="40" autocomplete="off" spellcheck="false" placeholder="${f.hint}" value="${esc(g.v[f.k])}">`))).join('')
    + (g.hits ? '<div class="f">The number changes at</div><div id="g-hits"></div><button class="btn sm" type="button" id="g-more">Add another goal</button>' : '')
    + (g.marks ? '<p class="hint">Drag the yellow marker on the timeline to the moment the ball goes in. The score changes there, and the clock shows your minute at that exact moment. For the next goal, move the playhead and press Scoreboard above again.</p>' + (g.marks.some(G.isTime) ? '<div class="f">Minute changes</div><div id="g-times"></div>' : '<div id="g-times"></div>') + '<button class="btn sm" type="button" id="g-cut" style="margin-top:14px">Cut at playhead</button><p class="hint">Cuts this scoreboard in two, like the scissors.</p>' : '')
    + (g.set && !g.marks ? '<button class="btn sm" type="button" id="g-name-add" style="margin-top:14px">+ Add another name</button><p class="hint">The intro and every name have their own bar on the timeline. Drag each one to its moment.</p>' : '')
    + `<label class="f" for="g-size">Scale</label><input type="range" id="g-size" min="0.5" max="1.6" step="0.02" value="${g.size}"><div id="g-up"><label class="f" for="g-pos">Position</label><div class="updown"><span>Down</span><input type="range" id="g-pos" min="0" max="1" step="0.005" aria-label="Position, down to up"><span>Up</span></div></div><p class="hint">You can also drag it on the preview. Each video size keeps its own place.</p><div class="row"><button class="btn sm" type="button" id="g-reset">Reset place</button><button class="btn sm" type="button" id="g-del">Delete</button></div>`;
  showHits(); showMarks(); showHeight();
}
function showHeight() { // the position slider follows the graphic, also when it is dragged or the video size changes
  const g = picked(), e = $('#g-pos'); if (!g || !e) return; const v = G.heightOf(g, fmt, out.width, out.height); $('#g-up').hidden = v == null; if (v != null) e.value = v;
}
function setHeight(v) { // up and down only, for the video size on screen
  const g = picked(); if (!g || exporting) return; pause(); if (typing !== g.id + 'pos' + fmt) { pushUndo(); typing = g.id + 'pos' + fmt; }
  const { pos: at } = change(g, { pos: G.atHeight(g, fmt, v, out.width, out.height) }); if (g.marks && g.set) S.gfx = S.gfx.map(q => q.marks && q.set === g.set ? { ...q, pos: at } : q);
  if (!boxesNow.some(b => b.g === g.id)) seek(Math.min(g.at + G.TEMPLATES[g.tpl].still, C.totalLen(S.clips) - 0.05)); else draw();
}
function showHits() { // the goals of the counter: each one can be put where the playhead is
  const g = picked(), box = $('#g-hits'); if (!g || !box) return; const all = G.hitsOf(g);
  box.innerHTML = all.map(h => `<div class="goal"><b>${h.n}</b><span>at ${(g.at + h.t).toFixed(1)} s</span><button class="btn sm" type="button" data-hit="${h.i}" title="The ball goes in at the playhead">Set to playhead</button>${all.length > 1 ? `<button class="btn sm" type="button" data-nohit="${h.i}" aria-label="Remove the change to ${h.n}">×</button>` : ''}</div>`).join('') + '<p class="hint">Stop the video when the ball goes in and press Set to playhead, or drag the yellow number on the timeline.</p>';
}
function showMarks() { // the moments the scoreboard changes
  const g = picked(); if (!g || !g.marks) return; const all = G.marksOf(g), field = (m, k, l, n) => `<label>${l}<input type="text" data-m="${m.i}" data-mk="${k}" maxlength="${n}" autocomplete="off"${k === 'clock' ? ' placeholder="45:00"' : ' inputmode="numeric"'} value="${esc(m[k])}"></label>`;
  const goals = all.filter(m => !G.isTime(m)), one = goals.length < 2;
  const line = m => !G.isTime(m) && one ? `<div class="f">Score</div><div class="two">${field(m, 'h', 'Home', 2) + field(m, 'a', 'Away', 2)}</div><div class="goal" style="margin-top:10px"><span>Changes at ${(g.at + m.t).toFixed(1)} s</span><button class="btn sm" type="button" data-mark="${m.i}" title="Move it to the playhead">Set to playhead</button></div>` : `<div class="mark"><div class="goal"><b style="white-space:nowrap">At ${(g.at + m.t).toFixed(1)} s</b><span></span><button class="btn sm" type="button" data-mark="${m.i}" title="Move it to the playhead">Set to playhead</button><button class="btn sm" type="button" data-nomark="${m.i}" aria-label="Remove this change">×</button></div><div class="two">${G.isTime(m) ? field(m, 'clock', 'Minute', 6) : field(m, 'h', 'Home', 2) + field(m, 'a', 'Away', 2)}</div></div>`;
  $('#g-goals').innerHTML = goals.map(line).join(''); showMinute(); $('#g-times').innerHTML = all.filter(G.isTime).map(line).join('');
}
function showMinute() { // the clock may have moved on with the goal
  const g = picked(), e = $('#g-clock'); if (!g || !g.marks || !e) return; if (document.activeElement !== e) e.value = g.v.clock;
}
const keepScore = g => ls.set('crop-score', JSON.stringify({ home: g.v.home, away: g.v.away })); // the clubs of the next scoreboard
function setMarkField(i, k, v) {
  const g = picked(); if (!g || exporting) return; pause(); if (typing !== g.id + k + i) { pushUndo(); typing = g.id + k + i; }
  const n = change(g, G.resync(g, { ...g, ...{ marks: g.marks.map((m, j) => j === i ? { ...m, [k]: k === 'clock' ? v : v.replace(/\D/g, '') } : m) } })), t = g.at + G.marksOf(n).find(m => m.i === i).t; keepScore(n); showMinute(); renderTimeline(true); if (pos < t + .8 || pos > t + 3) seek(Math.min(t + 1, C.totalLen(S.clips) - .05)); else draw();
}
let typing = null; // one undo step for everything typed into a field in one go
function setField(k, v) {
  const g = picked(); if (!g || exporting) return; pause(); if (typing !== g.id + k) { pushUndo(); typing = g.id + k; }
  const n = change(g, k === 'size' ? { size: v } : { v: { ...g.v, [k]: v } });
  if (g.marks && g.set && ['home', 'away', 'size'].includes(k)) S.gfx = S.gfx.map(q => q.marks && q.set === g.set ? k === 'size' ? { ...q, size: v } : { ...q, v: { ...q.v, [k]: v } } : q); // the parts of one scoreboard look the same
  if (g.marks && k === 'clock') change(n, { tick: 0, own: true });
  if (k === 'award' && g.set) S.gfx = S.gfx.map(q => q.set === g.set ? { ...q, v: { ...q.v, award: v } } : q); // the intro and its names go together
  if ((k === 'club' || k === 'name') && n.v.club && n.v.name.trim() && k === 'club') ls.set('crop-players', JSON.stringify({ ...known(), [n.v.name.trim().toLowerCase()]: n.v.club }));
  if (k === 'name' && !n.v.club) { const c = known()[v.trim().toLowerCase()]; if (c) { change(n, { v: { ...n.v, club: c } }); $('#g-club').value = c; } }
  if (k === 'start') { const d = String(v).replace(/\D/g, ''); change(n, G.fit({ ...g, v: { ...g.v, start: d } }, C.totalLen(S.clips))); if (d !== v) $('#g-start').value = d; ls.set('crop-goals', d); showHits(); }
  if (g.marks && k !== 'size') { keepScore(picked()); showMarks(); }
  renderTimeline(true); needGraphics(); if (G.fits(g.tpl, fmt) && !boxesNow.some(b => b.g === g.id && b.part !== 'card') && k !== 'size' && k !== 'award') seek(Math.min(n.at + G.TEMPLATES[n.tpl].still, C.totalLen(S.clips) - 0.05)); else draw();
}
$('#gEdit').oninput = e => { if (e.target.dataset.mk) setMarkField(+e.target.dataset.m, e.target.dataset.mk, e.target.value); else if (e.target.dataset.k) setField(e.target.dataset.k, e.target.value); else if (e.target.id === 'g-size') setField('size', +e.target.value); else if (e.target.id === 'g-pos') setHeight(+e.target.value); };
$('#gEdit').addEventListener('change', () => { typing = null; });
$('#gEdit').onclick = e => {
  const b = e.target.closest('button'), g = picked(); if (!b || !g || exporting) return;
  if (b.dataset.hit || b.dataset.nohit || b.id === 'g-more') {
    pushUndo(); const total = C.totalLen(S.clips), last = Math.max(...g.hits);
    if (b.dataset.nohit) change(g, { hits: g.hits.filter((h, i) => i !== +b.dataset.nohit) });
    else if (b.dataset.hit) change(g, G.setHit(g, +b.dataset.hit, pos, total));
    else change(g, G.setHit({ ...g, hits: [...g.hits, 0] }, g.hits.length, Math.min(g.at + last + 2, total), total));
    renderTimeline(true); showHits(); draw(); return;
  }
  if (b.dataset.mark || b.dataset.nomark) {
    pushUndo(); const total = C.totalLen(S.clips);
    if (b.dataset.nomark) change(g, G.resync(g, { ...g, marks: g.marks.filter((m, i) => i !== +b.dataset.nomark) }));
    else change(g, G.setMark(g, +b.dataset.mark, { t: pos }, room(g)[1]));
    keepScore(picked()); renderTimeline(true); showMarks(); draw(); return;
  }
  if (b.id === 'g-cut') { if (!cutBoard(g)) toast('Move the playhead onto the scoreboard to cut it'); } else if (b.id === 'g-name-add') addName(g); else if (b.id === 'g-del') del(); else if (b.id === 'g-reset') { pushUndo(); const p = { ...g.pos }; delete p[fmt]; change(g, { pos: p, size: 1 }); if (g.marks && g.set) S.gfx = S.gfx.map(q => q.marks && q.set === g.set ? { ...q, pos: p, size: 1 } : q); renderTimeline(true); showGraphic(); draw(); }
  else { typing = null; setField(b.dataset.k, b.dataset.v); typing = null; showGraphic(); }
};
const room = g => g.marks ? G.spaceOf(S.gfx, g, C.totalLen(S.clips)) : [0, C.totalLen(S.clips)]; // scoreboards do not run over each other
function graphicBar(g, row) { // on the timeline: drag to move it in time, drag an end to make it longer or shorter
  const el = document.createElement('div'), total = C.totalLen(S.clips), lone = G.titleOf(g); el.className = `gfx ${g.tpl}` + (g.id === S.sel ? ' sel' : ''); if (g.marks) el.innerHTML = `<div>Score · ${esc(lone)}</div><div>Minute${g.v.clock ? ` · ${esc(g.v.clock)}` : ''}</div>`; else el.textContent = lone; el.title = lone;
  el.style.cssText = `top:${27 + row * 28}px;left:${g.at * pps + 1}px;width:${Math.max(20, (Math.min(G.endOf(g), total) - g.at) * pps - 2)}px`;
  const drag = (e, move, scrub) => {
    if (exporting) return; e.stopPropagation(); pause(); const before = snap(), x0 = e.clientX; let on = false; S.sel = g.id;
    dragLoop(e, v => { if (!on && Math.abs(v.clientX - x0) < 3) return; on = true; change(g, move((v.clientX - x0) / pps)); renderTimeline(true); if (scrub) { showHits(); showMarks(); seek(pos); } else draw(); },
      () => { if (on) pushUndo(before); renderTimeline(true); showGraphic(); if (!on) seek((x0 - $('#tlIn').getBoundingClientRect().left) / pps); else draw(); });
  };
  const [lo, hi] = room(g);
  el.onpointerdown = e => drag(e, d => ({ at: C.clamp(g.at + d, lo, Math.max(lo, hi - (hi < total ? g.dur : Math.min(g.dur, G.minDur(g))))) }));
  if (!G.TEMPLATES[g.tpl].fixed) for (const side of ['l', 'r']) { const h = document.createElement('div'); h.className = 'h ' + side; h.onpointerdown = e => drag(e, d => { const min = G.minDur(g), end = G.endOf(g); if (side === 'r') return { dur: C.clamp(g.dur + d, min, Math.max(min, hi - g.at)) }; const at = C.clamp(g.at + d, lo, end - min); return G.startAt(g, at); }); el.append(h); }
  if (g.hits) for (const q of G.hitsOf(g)) { // the moment the number changes: drag it, the video follows
    const m = document.createElement('div'); m.className = 'hit'; m.textContent = q.n; m.title = 'The ball goes in here'; m.style.left = q.t * pps - 3 + 'px';
    m.onpointerdown = e => { drag(e, d => { const [a, b] = G.hitRange(g, q.n), hits = [...g.hits]; hits[q.i] = C.clamp(q.t + d, a, Math.max(a, b)); pos = g.at + hits[q.i]; return { hits }; }, () => pos); }; el.append(m);
  }
  if (g.marks) for (const q of G.marksOf(g)) {
    const time = G.isTime(q), m = document.createElement('div'); m.className = 'hit ' + (time ? 'time' : 'score'); m.textContent = time || G.isGoal(g, q) ? G.markName(q) : 'Goal'; m.title = time ? 'The minute changes here. Drag it' : 'The score changes here. Drag it to the moment the ball goes in'; m.style.left = q.t * pps - 3 + 'px';
    m.onpointerdown = e => { drag(e, d => { let to = q.t + d; if (time) for (const i of S.clips.keys()) { const cut = C.clipStart(S.clips, i) - g.at; if (Math.abs(cut - to) * pps < 8) to = cut + 1e-4; } const n = G.moveMark(g, q.i, to - q.t, room(g)[1]); pos = g.at + n.marks[q.i].t; return n; }, () => pos); }; el.append(m); // a minute snaps to the cuts
  }
  return el;
}
function frameGraphic() { // the gold frame around the selected graphic
  showHeight();
  boxesNow = S ? S.gfx.filter(g => G.onAt(g, pos) && G.isReady(g)).flatMap(g => G.boxes(g, fmt, pos, out.width, out.height).map(b => ({ ...b, g: g.id }))) : [];
  const b = !playing && !exporting && boxesNow.filter(b => b.g === S.sel).pop(), s = $('#gBox').style; s.display = b ? 'block' : 'none';
  if (b) { s.left = (b.x / out.width) * 100 + '%'; s.top = (b.y / out.height) * 100 + '%'; s.width = (b.w / out.width) * 100 + '%'; s.height = (b.h / out.height) * 100 + '%'; }
}
const under = e => { const R = out.getBoundingClientRect(), x = (e.clientX - R.left) / R.width * out.width, y = (e.clientY - R.top) / R.height * out.height; return { x, y, b: boxesNow.filter(b => x >= b.x - 6 && x <= b.x + b.w + 6 && y >= b.y - 6 && y <= b.y + b.h + 6).pop() }; };
$('#outView').onpointermove = e => { if (S) $('#outView').classList.toggle('grab', !!under(e).b); };
$('#outView').onpointerdown = e => { // drag a graphic to its place
  if (!S || exporting) return; const { x, y, b } = under(e); if (!b) return; pause(); const before = snap(), g = S.gfx.find(q => q.id === b.g), W = out.width, H = out.height; let on = false;
  S.sel = g.id; renderTimeline(true); showGraphic(); draw(); $('#outView').classList.add('drag');
  dragLoop(e, v => {
    const n = under(v); if (!on && Math.hypot(n.x - x, n.y - y) < 3) return; on = true; let X = b.x + n.x - x, Y = b.y + n.y - y;
    if (Math.abs(X + b.w / 2 - W / 2) < W * 0.012) X = (W - b.w) / 2; // the middle holds on a little
    change(g, { pos: { ...g.pos, [fmt]: { ...g.pos[fmt], [b.part]: G.share(b, X, Y, W, H) } } }); if (g.marks && g.set) { const { pos: at } = S.gfx.find(q => q.id === g.id); S.gfx = S.gfx.map(q => q.marks && q.set === g.set ? { ...q, pos: at } : q); } draw();
  }, () => { $('#outView').classList.remove('drag'); if (on) pushUndo(before); buttons(); draw(); });
};

// ---------- download ----------
async function download(list) {
  if (!S || exporting || waiting()) return; pause(); exporting = true; cancelExport = false;
  const lock = ['#dl', '#dlAll', '#newBtn', '#addTile', '#left', '#right', '#saveBtn', '#draftsBtn', '#split', '#del', '#undo', '#play', '#delKey']; lock.forEach(s => $(s).disabled = true); $('#stopDl').hidden = false;
  try {
    lookNew(); for (const f of list) {
      const L = C.FORMATS[f].label;
      const blob = await exportEdit({ videos: S.videos, clips: S.clips, gfx: S.gfx, fmt: f, bug: bugOn, isCancelled: () => cancelExport, onProgress: p => { $('#dl').textContent = `Rendering ${L} ${Math.round(p * 100)}%`; } });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${S.name.replace(/[\\/:*?"<>|]+/g, '-')}_${f}.mp4`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    }
    toast((list.length > 1 ? 'All sizes are in your Downloads' : 'The video is in your Downloads') + (newer ? '. This page is an old version: save a draft and refresh it' : ''));
  } catch (e) { if (e.cancelled) toast('Export cancelled'); else { console.error(e); toast('Export failed: ' + (e.message || e)); } }
  finally { exporting = false; lock.forEach(s => $(s).disabled = false); lockDl(); $('#stopDl').hidden = true; setFmt(fmt); renderTimeline(); }
}
$('#dl').onclick = () => download([fmt]);
$('#dlAll').onclick = () => download(Object.keys(C.FORMATS));
$('#stopDl').onclick = () => { cancelExport = true; };
// ---------- drafts: saved in this browser, video included ----------
const when = t => { const d = new Date(t); return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) + ' ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); };
const jpg = (c, q) => new Promise(r => c.toBlob(r, 'image/jpeg', q));
async function strip(v) { const n = v.thumbs.length; if (!n) return null; const cv = document.createElement('canvas'); cv.width = Math.min(n, 60) * 160; cv.height = Math.ceil(n / 60) * 90; const g = cv.getContext('2d'); v.thumbs.forEach((h, i) => g.drawImage(h.bmp, i % 60 * 160, Math.floor(i / 60) * 90, 160, 90)); return jpg(cv, 0.8); }
async function saveDraft(s, id, name) {
  const used = s.videos.filter((v, i) => s.clips.some(c => c.v === i)), videos = [], files = used.map(v => v.file); // videos no longer on the timeline are left out
  for (const v of used) videos.push({ name: v.name, W: v.W, H: v.H, duration: v.duration, cuts: v.cuts, targets: v.framing.ready ? v.framing.targets : null, keys: v.framing.keys, strip: await strip(v), times: v.thumbs.map(h => h.t) });
  const k = 420 / Math.max(out.width, out.height), tc = document.createElement('canvas'); tc.width = out.width * k; tc.height = out.height * k; tc.getContext('2d').drawImage(out, 0, 0, tc.width, tc.height);
  const kept = s.draft && s.draft.id === id && s.draft.files.length === files.length && files.every((f, i) => f === s.draft.files[i]);
  await D.put({ id, name, at: Date.now(), videos, clips: s.clips.map(c => ({ v: used.indexOf(s.videos[c.v]), in: c.in, out: c.out })), gfx: s.gfx, fmt, bug: bugOn, thumb: tc.toDataURL('image/jpeg', 0.8) }, kept ? null : files);
  s.draft = { id, name, files };
}
// One click: a new edit becomes a draft with the same name, a saved one is updated.
$('#saveBtn').onclick = async () => {
  if (!S || exporting) return; pause(); const s = S, btn = $('#saveBtn'); btn.disabled = true; btn.textContent = 'Saving';
  try { await renaming; await saveDraft(s, s.draft ? s.draft.id : D.newId(), s.name); toast(`Saved “${s.draft.name}” to Drafts`); if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); }
  catch (e) { console.error(e); toast(/quota/i.test(String(e && e.name || e)) ? 'Not enough space in this browser. Delete some drafts and try again.' : 'Could not save the draft in this browser.'); }
  btn.disabled = false; btn.textContent = 'Save draft';
};
async function listDrafts() {
  let list; try { list = await D.all(); } catch (e) { $('#dr-note').textContent = 'This browser doesn’t allow saving drafts (private browsing can block it).'; $('#dr-page').innerHTML = ''; return; }
  $('#dr-note').textContent = list.length ? `${list.length} ${list.length === 1 ? 'draft' : 'drafts'} saved in this browser. Drafts stay on this computer only.` : 'No drafts yet. Open a video and use “Save draft” to keep it and come back to it later.';
  $('#dr-page').innerHTML = list.map(d => `<div class="dr" data-id="${esc(d.id)}"><img src="${d.thumb}" alt="" data-a="open"><div class="i"><b>${esc(d.name)}</b><small>${C.FORMATS[d.fmt].label} · ${C.fmtTime(C.totalLen(d.clips))}${d.clips.length > 1 ? ` · ${d.clips.length} clips` : ''}</small><small>Saved ${when(d.at)}</small></div><div class="a"><button class="btn pri" data-a="open">Open</button><button class="btn" data-a="ren">Rename</button><button class="btn" data-a="del">Delete</button></div></div>`).join('');
}
$('#draftsBtn').onclick = () => { if (now === 'drafts') { view(S ? 'ed' : 'start'); if (S) { renderTimeline(); draw(); } } else { pause(); view('drafts'); listDrafts(); } };
$('#dr-page').onclick = async e => {
  const a = e.target.dataset.a, card = e.target.closest('.dr'); if (!a || !card) return; const id = card.dataset.id;
  if (a === 'open') { const d = await D.get(id), files = d && await D.files(id); if (!files) { toast('Draft not found'); return; } await open(files, d); }
  else if (a === 'del') {
    if (!e.target.dataset.sure) { const b = e.target; b.dataset.sure = 1; b.textContent = 'Sure?'; setTimeout(() => { if (b.isConnected) { delete b.dataset.sure; b.textContent = 'Delete'; } }, 3000); return; }
    await D.remove(id); if (S && S.draft && S.draft.id === id) S.draft = null; listDrafts(); toast('Draft deleted');
  } else if (a === 'ren') {
    const b = card.querySelector('b'), inp = document.createElement('input'); inp.className = 'dr-in'; inp.style.margin = '0'; inp.value = b.textContent; b.replaceWith(inp); inp.focus(); inp.select();
    inp.onkeydown = v => { if (v.key === 'Enter') inp.blur(); };
    inp.onblur = async () => { const n = inp.value.trim(), d = await D.get(id); if (d && n && n !== d.name) { d.name = n; await D.put(d); if (S && S.draft && S.draft.id === id) { S.draft.name = n; setName(S, n); } } listDrafts(); };
  }
};
addEventListener('beforeunload', e => { if (exporting) e.preventDefault(); });
setMode(); setFmt(fmt);
