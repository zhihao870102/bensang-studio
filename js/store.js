/* 全部資料只存在這個瀏覽器（IndexedDB）：voices 錄音、songs 歌曲設定、audio 音檔 */
const open = new Promise((ok, no) => {
  const r = indexedDB.open("bensang", 1);
  r.onupgradeneeded = () => { r.result.createObjectStore("voices", { keyPath: "id" }); r.result.createObjectStore("songs", { keyPath: "id" }); r.result.createObjectStore("audio"); };
  r.onsuccess = () => ok(r.result); r.onerror = () => no(Error("這個瀏覽器不讓網站存資料。若是無痕視窗，請改用一般視窗。"));
});
const run = async (s, mode, fn) => { const db = await open; return new Promise((ok, no) => { const t = db.transaction(s, mode), q = fn(t.objectStore(s)); t.oncomplete = () => ok(q?.result); t.onerror = t.onabort = () => no(t.error?.name === "QuotaExceededError" ? Error("瀏覽器的儲存空間滿了，請刪掉幾首歌或版本。") : t.error || Error("儲存失敗")); }); };
export const uid = () => crypto.getRandomValues(new Uint32Array(2)).reduce((a, x) => a + x.toString(36), "");
export const all = s => run(s, "readonly", o => o.getAll()).then(a => a.sort((x, y) => y.at - x.at));
export const put = (s, v) => run(s, "readwrite", o => o.put(v));
export const del = (s, k) => run(s, "readwrite", o => o.delete(k));
export const audio = { get: k => run("audio", "readonly", o => o.get(k)), put: (k, b) => run("audio", "readwrite", o => o.put(b, k)), delPrefix: p => run("audio", "readwrite", o => o.delete(IDBKeyRange.bound(p, p + "\uffff"))) };
