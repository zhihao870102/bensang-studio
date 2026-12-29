/* 全部資料只存在這個瀏覽器（IndexedDB）：voices 錄音、songs 歌曲設定、audio 音檔 */
const open = new Promise((ok, no) => {
  const r = indexedDB.open("bensang", 1);
  r.onupgradeneeded = () => { r.result.createObjectStore("voices", { keyPath: "id" }); r.result.createObjectStore("songs", { keyPath: "id" }); r.result.createObjectStore("audio"); };
  r.onsuccess = () => ok(r.result); r.onerror = () => no(Error("這個瀏覽器不讓網站存資料。若是無痕視窗，請改用一般視窗。"));
});
const full = e => e?.name === "QuotaExceededError" ? Error("瀏覽器的儲存空間滿了，請刪掉幾首歌或版本。") : Error("瀏覽器沒有把資料存起來，請再試一次。若是無痕視窗，請改用一般視窗。" + (e?.name ? `（${e.name}）` : ""));
const run = async (s, mode, fn) => { const db = await open; return new Promise((ok, no) => { const t = db.transaction(s, mode), q = fn(t.objectStore(s)); t.oncomplete = () => ok(q?.result); t.onerror = t.onabort = () => no(full(t.error)); }); };
export const uid = () => crypto.getRandomValues(new Uint32Array(2)).reduce((a, x) => a + x.toString(36), "");
/* Safari 無痕模式不准存 Blob，所以一律拆成位元組存、讀出來再組回去。舊版存的 Blob 照樣能讀 */
const pack = async b => ({ bytes: await b.arrayBuffer(), type: b.type }), unpack = x => x && !(x instanceof Blob) && x.bytes ? new Blob([x.bytes], { type: x.type }) : x; // 新版瀏覽器的 Blob 自己也有 bytes 方法，要先排除
const load = v => v?.blob ? { ...v, blob: unpack(v.blob) } : v;
export const all = s => run(s, "readonly", o => o.getAll()).then(a => a.map(load).sort((x, y) => y.at - x.at));
export const put = async (s, v) => { const w = v.blob ? { ...v, blob: await pack(v.blob) } : v; return run(s, "readwrite", o => o.put(w)); };
export const get = (s, k) => run(s, "readonly", o => o.get(k)).then(load);
/* 只有 Safari 的無痕模式和不保留資料的 App 內建瀏覽器會拒絕 Blob，用來判斷作品會不會消失 */
export const lasting = () => run("audio", "readwrite", o => { o.put(new Blob(["x"]), "~probe"); return o.delete("~probe"); }).then(() => true, () => false);
/* 在同一筆交易裡讀、改、寫，兩個分頁同時編輯才不會互相蓋掉。資料已被刪除時不會寫回，回傳 null */
export const update = async (s, k, fn) => { const db = await open; return new Promise((ok, no) => { const t = db.transaction(s, "readwrite"), o = t.objectStore(s), q = o.get(k); let r = null; q.onsuccess = () => { if (q.result) { r = q.result; fn(r); o.put(r); } }; t.oncomplete = () => ok(r); t.onerror = t.onabort = () => no(full(t.error)); }); };
export const del = (s, k) => run(s, "readwrite", o => o.delete(k));
export const audio = { keys: () => run("audio", "readonly", o => o.getAllKeys()), get: k => run("audio", "readonly", o => o.get(k)).then(unpack), put: async (k, b) => { const w = await pack(b); return run("audio", "readwrite", o => o.put(w, k)); }, delPrefix: p => run("audio", "readwrite", o => o.delete(IDBKeyRange.bound(p, p + "\uffff"))) };
