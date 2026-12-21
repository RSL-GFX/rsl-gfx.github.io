// Drafts: kept in this browser only (IndexedDB), the video included. Same idea as in the GFX studio.
let db = null;
function open() {
  return db ||= new Promise((res, rej) => { const r = indexedDB.open('crop-drafts', 1); r.onupgradeneeded = () => r.result.createObjectStore('d', { keyPath: 'id' }).transaction.db.createObjectStore('v', { keyPath: 'id' }); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }).catch(e => { db = null; throw e; });
}
// 'd' holds the edit, 'v' the video, so the list opens without touching the big files
async function tx(mode, fn) { const b = await open(); return new Promise((res, rej) => { const t = b.transaction(['d', 'v'], mode), q = fn(t.objectStore('d'), t.objectStore('v')); t.oncomplete = () => res(q && q.result); t.onerror = t.onabort = () => rej(t.error); }); }
export const all = () => tx('readonly', d => d.getAll()).then(a => a.sort((x, y) => y.at - x.at));
export const get = id => tx('readonly', d => d.get(id));
export const video = id => tx('readonly', (d, v) => v.get(id)).then(r => r && r.file);
export const put = (draft, file) => tx('readwrite', (d, v) => { d.put(draft); if (file) v.put({ id: draft.id, file }); });
export const remove = id => tx('readwrite', (d, v) => { d.delete(id); v.delete(id); });
export const newId = () => 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
