/* 全部資料只存在這個瀏覽器（IndexedDB）：voices 錄音、songs 歌曲設定、audio 音檔 */
const open = new Promise((ok, no) => {
  const r = indexedDB.open("bensang", 1);
  r.onupgradeneeded = () => { r.result.createObjectStore("voices", { keyPath: "id" }); r.result.createObjectStore("songs", { keyPath: "id" }); r.result.createObjectStore("audio"); };
  r.onsuccess = () => ok(r.result); r.onerror = () => no(Error("這個瀏覽器不讓網站存資料。若是無痕視窗，請改用一般視窗。"));
});
const full = e => e?.name === "QuotaExceededError" ? Error("瀏覽器的儲存空間滿了，請刪掉幾首歌或版本。") : e || Error("儲存失敗");
const run = async (s, mode, fn) => { const db = await open; return new Promise((ok, no) => { const t = db.transaction(s, mode), q = fn(t.objectStore(s)); t.oncomplete = () => ok(q?.result); t.onerror = t.onabort = () => no(full(t.error)); }); };
export const uid = () => crypto.getRandomValues(new Uint32Array(2)).reduce((a, x) => a + x.toString(36), "");
export const all = s => run(s, "readonly", o => o.getAll()).then(a => a.sort((x, y) => y.at - x.at));
export const put = (s, v) => run(s, "readwrite", o => o.put(v));
export const get = (s, k) => run(s, "readonly", o => o.get(k));
/* 在同一筆交易裡讀、改、寫，兩個分頁同時編輯才不會互相蓋掉。資料已被刪除時不會寫回，回傳 null */
export const update = async (s, k, fn) => { const db = await open; return new Promise((ok, no) => { const t = db.transaction(s, "readwrite"), o = t.objectStore(s), q = o.get(k); let r = null; q.onsuccess = () => { if (q.result) { r = q.result; fn(r); o.put(r); } }; t.oncomplete = () => ok(r); t.onerror = t.onabort = () => no(full(t.error)); }); };
export const del = (s, k) => run(s, "readwrite", o => o.delete(k));
export const audio = { keys: () => run("audio", "readonly", o => o.getAllKeys()), get: k => run("audio", "readonly", o => o.get(k)), put: (k, b) => run("audio", "readwrite", o => o.put(b, k)), delPrefix: p => run("audio", "readwrite", o => o.delete(IDBKeyRange.bound(p, p + "\uffff"))) };
