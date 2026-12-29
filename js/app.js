import * as DB from "./store.js?v=6";
import { analyze, brief, forEngine, LANG } from "./lyrics.js?v=6";
import { Mixer, sample, best, wav, mp3, louder } from "./audio.js?v=6";
import * as AI from "./engine.js?v=6";
const VERSION = "v6";
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => "&#" + c.charCodeAt() + ";");
const mmss = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
const mem = { get(k, d) { try { return JSON.parse(localStorage["bs." + k]) ?? d; } catch { return d; } }, set(k, v) { try { localStorage["bs." + k] = JSON.stringify(v); } catch { } } };
const phone = matchMedia("(max-width:900px),(max-height:480px)"), small = () => phone.matches, nameOf = s => s.title.trim() || "未命名的歌", low = g => g === "male" ? "偏低" : "偏高";

/* ---------- 訊息：短提示放上方；需要處理的錯誤留在畫面上，直到按掉 ---------- */
const toastEl = $("#toast"); let tt; const toast = m => { const e = toastEl, d = $("#dlg"); (d.open ? d : document.body).append(e); e.textContent = m; e.classList.add("on"); clearTimeout(tt); tt = setTimeout(() => e.classList.remove("on"), Math.max(3400, m.length * 140)); }; toastEl.onclick = () => toastEl.classList.remove("on");
function alertBar(m, btn, ok) {
  const a = $("#alert"); a.hidden = false; a.className = ok ? "ok" : ""; a.innerHTML = `<p>${esc(m)}</p>${btn ? `<button class="go" id="ab">${btn[0]}</button>` : ""}<button id="ax">知道了</button>`;
  $("#ax").onclick = () => a.hidden = true; if (btn) $("#ab").onclick = () => { a.hidden = true; btn[1](); };
}
let why = ""; const report = e => { if (e instanceof AI.Stopped) { toast(why || "已取消。"); why = ""; return; } if (e instanceof AI.Quota) return alertBar(e.message, !AI.account() && ["登入", loginAsk]); if (e instanceof AI.Down) return alertBar(e.message); toast(e.message); };
const act = (el, fn) => el && (el.onclick = async ev => { if (el.disabled) return; const had = document.activeElement === el; el.disabled = true; try { await fn(ev); } catch (e) { report(e); } finally { if (el.isConnected) { el.disabled = false; gate(); if (had && document.activeElement === document.body) el.focus({ preventScroll: true }); } } });
/* 整塊重畫後把鍵盤焦點放回原來的位置 */
function keep(fn) { const a = document.activeElement, d = a?.dataset && Object.entries(a.dataset)[0], q = !a || a === document.body ? "" : a.id ? "#" + CSS.escape(a.id) : d ? `[data-${d[0].replace(/[A-Z]/g, c => "-" + c.toLowerCase())}="${CSS.escape(d[1])}"]` : ""; fn(); if (q && !a.isConnected) $(q)?.focus({ preventScroll: true }); }
const typing = () => document.activeElement?.matches("textarea,input:not([type=range],[type=checkbox])"), free = () => !typing() && !$("#dlg").open && !singing && $("#welcome").hidden && $("#spot").hidden;
const save = (blob, name) => { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name.replace(/[\\/:*?"<>|]/g, "_"); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 6e4); toast(`已下載「${a.download}」，在裝置的「下載」資料夾。`); };
function ask(html, ok, no = "取消") {
  const d = $("#dlg"); if (d.open) d.close(); d.oncancel = null; d.innerHTML = `${html}<div class="row" style="margin-top:18px"><span class="sp"></span><button value="n">${no}</button><button class="go" value="y">${ok}</button></div>`; d.returnValue = ""; d.showModal();
  return new Promise(r => { $$("button[value]", d).forEach(b => b.onclick = () => d.close(b.value)); d.onclose = () => { d.onclose = null; r(d.returnValue); }; }).then(v => v === "y" ? true : v === "n" ? false : null);
}
const cover = on => ["header", "main", "#dock", "#mnav", "#task"].forEach(q => $(q).inert = on); // 蓋住整頁的畫面開著時，背後不能操作

/* ---------- 狀態 ---------- */
let songs = [], voices = [], S, V, P, right = "style", singing = null;
const TAGS = {
  "類型": { "華語抒情": "mandopop ballad", "流行": "pop", "民謠": "acoustic folk", "搖滾": "pop rock", "R&B": "contemporary r&b", "嘻哈": "hip hop, rap", "城市流行": "city pop, 80s", "電子": "electronic dance pop", "爵士": "jazz", "Lo-fi": "lo-fi chill", "古風": "chinese traditional style, guzheng, dizi" },
  "情緒": { "溫暖": "warm", "傷感": "melancholic", "輕快": "upbeat, cheerful", "激昂": "powerful, anthemic", "慵懶": "laid-back, mellow", "夢幻": "dreamy, atmospheric" },
  "樂器": { "鋼琴": "piano", "木吉他": "acoustic guitar", "電吉他": "electric guitar", "弦樂": "strings", "合成器": "synthesizer", "鼓": "drums", "貝斯": "bass guitar" }
};
const KEYS = ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"], MIX = { full: 1, backing: .85, guide: 0, take: 1, verb: .16, air: 1.5 }, SECS = ["主歌", "導歌", "副歌", "橋段", "間奏", "尾奏"];
const DEMOS = [
  { title: "末班捷運", hint: "加班後搭末班車回家", tags: ["mandopop ballad", "warm", "piano"], seconds: 60, lyrics: "[主歌 1]\n末班車的燈還亮著\n我把疲倦摺成一張票\n窗外的城市慢慢變小\n耳機裡有人輕輕地笑\n\n[副歌]\n再晚一點也沒關係\n這條路我自己可以\n風吹過來有你的消息\n我就這樣回到家裡" },
  { title: "陽台的植物", hint: "週末早上的小日子", tags: ["acoustic folk", "upbeat, cheerful", "acoustic guitar"], seconds: 60, lyrics: "[主歌 1]\n星期六的水壺唱著歌\n陽光在磁磚上畫格子\n新的葉子還捲著舌\n好像有話想要說什麼\n\n[副歌]\n慢慢長慢慢長 不急著開花\n今天的風剛好 我也在發芽\n一杯咖啡放到涼了吧\n有些好事不用馬上抵達" },
  { title: "雨停之後", hint: "騎車經過舊街口", tags: ["city pop, 80s", "laid-back, mellow", "synthesizer"], seconds: 60, lyrics: "[主歌 1]\n雨停在你家的街口\n安全帽還滴著水珠\n便利商店換了招牌\n我差一點認不出來\n\n[副歌]\n綠燈亮了就往前騎\n後照鏡裡都是過去\n地上的光一片一片\n我從中間慢慢經過" }
];
const TEXT = ["title", "lyrics", "style", "tags", "lang", "gender", "seconds", "bpm", "key", "t"];
const only = (o, k) => Object.fromEntries(k.map(x => [x, o[x]]));
const curVoice = () => voices.find(v => v.id === mem.get("voice")) || voices[0];
const blank = () => ({ id: DB.uid(), at: Date.now(), t: 0, title: "", lyrics: "", style: "", tags: [], lang: "zh", gender: curVoice()?.gender || "female", seconds: 60, bpm: 0, key: "", versions: [], fresh: true });
const K = (n, v, s) => `${s.id}/${v.id}/${n}`;

/* 存檔：文字只覆蓋文字，版本和人聲只增刪自己動到的那一筆，兩個分頁同開也不會互相蓋掉 */
const chan = "BroadcastChannel" in self ? new BroadcastChannel("bensang") : null, tell = id => chan?.postMessage(id);
let st, dirty = false; const mixed = new Set(); const touchMix = () => { mixed.add(V.id); touch(); };
const touch = () => { S.fresh = false; S.t = Date.now(); dirty = true; mem.set("draft", { id: S.id, ...only(S, TEXT) }); $("#saved").textContent = "儲存中"; clearTimeout(st); st = setTimeout(() => flush().catch(e => toast(e.message)), 400); };
async function flush() {
  clearTimeout(st); const s = S; if (!s || s.fresh || !dirty) return; dirty = false;
  try {
    if (!s.kept) { await DB.put("songs", { ...s, kept: true }); s.kept = true; if (!songs.includes(s)) songs.unshift(s); mem.set("song", s.id); drawLib(); }
    else {
      const o = await DB.update("songs", s.id, d => { Object.assign(d, only(s, TEXT)); for (const v of d.versions) { const m = mixed.has(v.id) && s.versions.find(x => x.id === v.id); if (!m) continue; v.mix = m.mix; v.sel = m.sel; for (const t of v.takes) t.offset = m.takes.find(x => x.id === t.id)?.offset ?? t.offset; } });
      if (!o) { toast("這首歌已在另一個分頁刪除。"); return gone(s); } if (!dirty) mixed.clear();
    }
    if (S === s && !dirty) $("#saved").textContent = "已儲存"; tell(s.id);
  } catch (e) { dirty = true; if (S === s) $("#saved").textContent = "沒有存到"; throw e; }
}
const gone = async s => { if (mem.get("draft")?.id === s.id) mem.set("draft", null); if (busy?.job?.s === s) { why = "這首歌已經刪除，工作停止了。"; busy.c.abort(); } songs = songs.filter(x => x !== s); if (S === s) { dirty = false; await pick(songs[0] || blank()); } else drawLib(); };
/* 改動版本的唯一入口：資料庫和畫面上的物件一起改 */
async function change(s, fn) { const o = await DB.update("songs", s.id, fn); if (!o) { await gone(s); throw Error("這首歌已經被刪除了。"); } fn(s); tell(s.id); return o; }
const ver = (s, id) => s.versions.find(v => v.id === id), must = (s, id) => { const v = ver(s, id); if (!v) throw Error("這個版本已經刪除，先停在這裡。"); return v; };
const no = (s, v) => v.no || s.versions.indexOf(v) + 1;
if (chan) chan.onmessage = async ({ data: id }) => {
  if (id === "voices") { voices = await DB.all("voices"); drawLib(); if (!typing()) drawRight(); return; }
  const o = await DB.get("songs", id), i = songs.findIndex(s => s.id === id), s = songs[i];
  if (!o) { if (s) { if (S === s) toast("這首歌已在另一個分頁刪除。"); await gone(s); } return; }
  if (!s) { songs.unshift(o); return drawLib(); }
  const sig = () => JSON.stringify([s.versions.map(v => v.id), V && [V.takes, V.mix, V.sel]]), was = S === s && sig(); if (!(S === s && dirty)) Object.assign(s, only(o, TEXT));
  s.versions = o.versions.map(v => { const m = ver(s, v.id); return m ? Object.assign(m, { stems: v.stems, takes: v.takes.map(t => { const x = m.takes.find(x => x.id === t.id); return x ? (mixed.has(v.id) ? x : Object.assign(x, t)) : t; }) }, mixed.has(v.id) ? {} : { mix: v.mix, sel: v.sel }) : v; }); drawLib();
  if (busy?.job?.s === s && !ver(s, busy.job.id)) { why = "這個版本已在另一個分頁刪除，工作停止了。"; busy.c.abort(); }
  if (S === s && !dirty) { if ($("#ly").value !== s.lyrics) { $("#ly").value = s.lyrics; gutter(); } $("#title").value = s.title; }
  if (S === s && !singing) { if (was !== sig() || (V && !ver(s, V.id))) await pickVer(ver(s, V?.id) || s.versions.at(-1), true); if (!typing()) drawRight(); }
};

/* ---------- 長時間工作：一次一件 ---------- */
let busy = null;
async function task(name, fn) {
  if (busy) throw Error(`正在${busy.name}，完成後再試。`); $("#alert").hidden = true;
  const c = new AbortController(); busy = { name, c }; $("#task").hidden = false; gate();
  const note = (t, p) => { if (c.signal.aborted) return; $("#tnote").textContent = t; const b = $("#tbar"); b.className = p == null ? "spin" : ""; b.style.width = p == null ? "" : p * 100 + "%"; };
  note(name); $("#tstop").onclick = () => { $("#tnote").textContent = "正在取消"; c.abort(); };
  let lock; try { lock = await navigator.wakeLock?.request("screen"); } catch { }
  try { return await fn(note, c.signal); } finally { busy = null; $("#task").hidden = true; lock?.release?.(); gate(); }
}
const halt = sig => { if (sig.aborted) throw new AI.Stopped(); };
function gate() { $$("[data-busy]").forEach(b => b.disabled = !!busy); $("#export").disabled = !P; }

/* ---------- 左側：作品與聲音 ---------- */
const drawLib = () => keep(drawLib0), told = () => tell("voices");
function drawLib0() {
  const el = $("#lib");
  el.innerHTML = `<section><div class="row"><h2>歌曲</h2><span class="sp"></span><button class="ghost" id="nw">新增</button></div>
    ${songs.map(s => `<div class="item" ${s === S ? "data-on" : ""}><button data-s="${s.id}"><span>${esc(nameOf(s))}</span><small>${s.versions.length ? s.versions.length + " 個版本" : "只有歌詞"}</small></button><button class="ghost danger x" data-ds="${s.id}" aria-label="刪除${esc(nameOf(s))}">刪除</button></div>`).join("") || '<p class="dim small" style="padding:4px 8px">寫下第一句就會存在這裡。</p>'}</section>
    <section><div class="row vh"><h2>我的聲音</h2><span class="sp"></span><button class="ghost" id="nv">錄音</button><button class="ghost" id="nu">上傳</button></div>
    ${voices.map(v => `<div class="item"><button data-v="${v.id}">${esc(v.name)}<small>${low(v.gender)}，${v.sec} 秒${v.notes.length ? "，可再錄好一點" : ""}</small><canvas class="print" data-p="${v.id}"></canvas></button><button class="ghost danger x" data-dv="${v.id}" aria-label="刪除${esc(v.name)}">刪除</button></div>`).join("") || '<p class="dim small" style="padding:4px 8px">錄 20 秒清唱，或上傳手機錄音，歌就能換成你的聲音。</p>'}</section>
    <p class="dim small" style="padding:26px 8px 0">作品只存在這個瀏覽器，清除瀏覽資料會一起消失，完成的歌記得匯出。<br><br>本嗓 Studio ${VERSION}<br><a href="licenses/">使用的開源專案</a></p>`;
  $("#nw").onclick = async () => { await pick(blank()); if (small()) pane("lyrics"); $("#ly").focus(); };
  $("#nv").onclick = () => recordVoice(); $("#nu").onclick = () => uploadVoice();
  $$("[data-s]", el).forEach(b => b.onclick = async () => { const s = songs.find(s => s.id === b.dataset.s); if (s !== S) await pick(s); if (small()) pane("lyrics"); });
  $$("[data-ds]", el).forEach(b => act(b, async () => {
    const s = songs.find(x => x.id === b.dataset.ds); if (busy) throw Error("有工作正在進行，完成後再刪。");
    if (!await ask(`<h2>刪除「${esc(nameOf(s))}」？</h2><p class="dim">歌詞和所有版本都會刪掉，無法復原。</p>`, "刪除")) return;
    if (s === S) { clearTimeout(st); dirty = false; P?.stop(); } await DB.del("songs", s.id); await DB.audio.delPrefix(s.id + "/"); tell(s.id); await gone(s);
  }));
  $$("[data-v]", el).forEach(b => b.onclick = () => showVoice(voices.find(v => v.id === b.dataset.v)));
  $$("[data-dv]", el).forEach(b => act(b, async () => {
    const v = voices.find(x => x.id === b.dataset.dv); if (!await ask(`<h2>刪除「${esc(v.name)}」？</h2><p class="dim">錄音會刪掉，已經換好的歌不受影響。</p>`, "刪除")) return;
    await DB.del("voices", v.id); voices = voices.filter(x => x !== v); told(); drawLib(); drawRight();
  }));
  $$("[data-p]", el).forEach(async c => { const v = voices.find(x => x.id === c.dataset.p); try { v.buf ||= await Mixer.load(v.blob); if (c.isConnected && c.clientWidth) Mixer.print(c, v.buf); } catch { } });
}
function showVoice(v) {
  const d = $("#dlg"), u = URL.createObjectURL(v.blob); d.oncancel = null;
  d.innerHTML = `<h2>${esc(v.name)}</h2><div class="stack"><audio controls src="${u}"></audio>${v.notes.map(n => `<p class="note">${esc(n)}</p>`).join("") || '<p class="dim">錄音品質良好。</p>'}<div class="row"><span class="sp"></span><button id="c">關閉</button></div></div>`;
  $("#c").onclick = () => d.close(); d.onclose = () => { d.onclose = null; $("audio", d).pause(); URL.revokeObjectURL(u); }; P?.stop(); d.showModal();
}

/* ---------- 錄下聲音 ---------- */
const uploadVoice = () => { recordVoice(); $("#uf").click(); };
const PHONE = /iPhone|iPad/.test(navigator.userAgent) || (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1) ? "語音備忘錄錄的，要先在語音備忘錄按「⋯」→「儲存到檔案」，這裡才選得到。" : /Android/.test(navigator.userAgent) ? "手機錄音程式錄的檔案可以直接選。" : "手機錄的也可以：用 LINE、AirDrop 或雲端硬碟傳到這台電腦，再上傳。";
const TAKES = "audio/*,.m4a,.aac,.mp3,.wav,.qta" + (/iPhone|iPad|Macintosh/.test(navigator.userAgent) ? "" : ",.amr,.3gp,.3ga,.mov,video/mp4,video/quicktime,video/3gpp"); // iPhone 只列音檔，才會直接打開「檔案」而不是相簿
function recordVoice(init, ibuf) {
  const d = $("#dlg"); let rec, blob, on = false, gone = false, saved = false, gender = "", hist = [], url, buf, at = 0;
  d.innerHTML = `<h2>加入你的聲音</h2><div class="stack"><p class="dim">清唱 15 到 25 秒你熟的歌，不要放伴奏。關掉冷氣風扇，離麥克風約一個手掌，高低音都帶到一點。</p>
    <div class="rec"><canvas id="lv"></canvas><span class="time" id="rt">0:00</span></div>
    <div class="row"><button class="go rb" id="rb">開始錄音</button><button id="ub">上傳手機錄音</button><input type="file" id="uf" accept="${TAKES}" hidden></div><p class="dim small">${PHONE}</p><p class="err" id="e0" role="alert"></p>
    <div id="af" class="stack" hidden><audio id="pv" controls></audio><label class="f" id="sgm" hidden><span>錄音較長，只會用其中 25 秒：<b id="at"></b></span><input type="range" id="ar" min="0" step="1"></label><label class="f"><span>名稱</span><input id="vn" maxlength="20" value="我的聲音${voices.length ? voices.length + 1 : ""}"></label>
      <div><div class="row"><span class="dim small">音域</span><div class="seg" id="vg"><button data-g="male" aria-pressed="false">偏低（多數男聲）</button><button data-g="female" aria-pressed="false">偏高（多數女聲）</button></div></div><p class="err" id="e1" role="alert"></p></div>
      <div><label class="ck"><input type="checkbox" id="ok"><span>這是我自己的聲音，或聲音的主人已經同意我這樣用。</span></label><p class="err" id="e2" role="alert"></p></div></div>
    <div class="row" id="qx" hidden><span>這段錄音還沒儲存，要放棄嗎？</span><span class="sp"></span><button id="q1">繼續編輯</button><button class="go" id="q2">放棄</button></div>
    <div class="row" id="ft"><span class="sp"></span><button id="cl">關閉</button><button class="go" id="sv" hidden>儲存</button></div></div>`;
  d.showModal(); const pv = $("#pv"), rt = $("#rt"), rb = $("#rb"), err = (i, m) => { $("#e" + i).textContent = m; if (m) $("#e" + i).scrollIntoView({ block: "nearest" }); };
  d.onclose = () => { d.onclose = d.oncancel = null; gone = true; on = false; rec?.close(); pv.pause(); if (url) URL.revokeObjectURL(url); if (blob && !saved) alertBar("剛才的錄音還沒儲存。", ["回去儲存", () => recordVoice(blob, buf)], true); };
  const leave = () => { if (!blob && !on) return d.close(); if (on) finish(); $("#qx").hidden = false; $("#ft").hidden = true; $("#qx").scrollIntoView({ block: "nearest" }); };
  d.oncancel = e => { e.preventDefault(); leave(); }; $("#cl").onclick = leave; $("#q1").onclick = () => { $("#qx").hidden = true; $("#ft").hidden = false; }; $("#q2").onclick = () => { blob = null; d.close(); };
  const cv = $("#lv"), g = cv.getContext("2d"), have = (b, bf) => { blob = b; buf = bf; at = 0; const long = buf && buf.duration > 28; $("#sgm").hidden = !long; $(".rec", d).hidden = !!buf; if (long) { const r = $("#ar"); r.max = Math.floor(buf.duration - 10); r.value = at = Math.min(best(buf), +r.max); seg(); } if (url) URL.revokeObjectURL(url); $("#pv").src = url = URL.createObjectURL(b); $("#af").hidden = $("#sv").hidden = false; $("#af").scrollIntoView({ block: "nearest" }); };
  const seg = () => { const z = Math.min(at + 25, buf.duration); $("#at").textContent = `${mmss(at)} 到 ${mmss(z)}`; $("#ar").setAttribute("aria-valuetext", $("#at").textContent); }, cue = () => { try { pv.currentTime = at; } catch { } };
  $("#ar").oninput = e => { at = +e.target.value; seg(); err(0, ""); cue(); }; $("#ar").onchange = () => { cue(); pv.play().catch(() => { }); }; pv.onloadedmetadata = () => { if (at) cue(); }; let was = 0; pv.ontimeupdate = () => { const t = pv.currentTime, z = at + 25; if (!$("#sgm").hidden && was < z && t >= z && t < z + 1) { pv.pause(); cue(); } was = t; };
  const paint = () => { const r = devicePixelRatio || 1, w = cv.width = cv.clientWidth * r, h = cv.height = cv.clientHeight * r, n = Math.floor(w / (6 * r)); hist.slice(-n).forEach((p, i, a) => { const y = Math.max(3 * r, p * h * .9); g.fillStyle = p > .97 ? "#ffd166" : "#f07060"; g.beginPath(); g.roundRect(w - (a.length - i) * 6 * r, (h - y) / 2, 3.5 * r, y, 2 * r); g.fill(); }); };
  async function finish() { if (!on) return; on = false; $("#ub").disabled = false; rb.textContent = "重新錄音"; rb.classList.remove("on"); have((await rec.stop()).blob); }
  act(rb, async () => {
    if (on) return finish(); err(0, ""); P?.stop(); pv.pause();
    try { rec = new Mixer.Recorder(); await rec.open(); if (gone) return rec.close(); await rec.start(); if (gone) return rec.close(); } catch (e) { rec?.close(); return err(0, e.message); }
    on = true; blob = buf = null; hist = []; $("#ub").disabled = true; $(".rec", d).hidden = false; $("#af").hidden = $("#sv").hidden = true; rb.textContent = "停止"; rb.classList.add("on");
    const t = setInterval(() => { if (!on) return clearInterval(t); hist.push(rec.level()); paint(); const s = rec.sec; rt.textContent = mmss(s) + (s < 15 ? `，再唱 ${Math.ceil(15 - s)} 秒` : "，夠長了，隨時可停"); if (s > 35) finish(); }, 50);
  });
  $("#ub").onclick = () => $("#uf").click(); $("#uf").onchange = async e => {
    const f = e.target.files[0], ub = $("#ub"); e.target.value = ""; if (!f) return; err(0, ""); pv.pause(); ub.disabled = rb.disabled = true; ub.textContent = "讀取中";
    try { const r = await Mixer.open(f); if (!gone) have(r.blob, r.buf); } catch (x) { if (!gone) err(0, x.message); } finally { ub.disabled = rb.disabled = false; ub.textContent = "上傳手機錄音"; }
  };
  if (init) have(init, ibuf);
  $$("#vg button").forEach(b => b.onclick = () => { gender = b.dataset.g; err(1, ""); $$("#vg button").forEach(x => x.setAttribute("aria-pressed", x === b)); }); $("#ok").onchange = () => err(2, "");
  act($("#sv"), async () => {
    err(2, $("#ok").checked ? "" : "請先勾選這一項。"); err(1, gender ? "" : "請選一個，作曲時會用它決定歌的高低。"); if (!gender || !$("#ok").checked) return;
    let r; try { r = await sample(buf || await Mixer.load(blob), at); } catch (e) { return err(0, e.message); }
    const v = { id: DB.uid(), at: Date.now(), name: $("#vn").value.trim() || "我的聲音", gender, ...r };
    try { await DB.put("voices", v); } catch (e) { return err(0, e.message); } saved = true; voices.unshift(v); told(); mem.set("voice", v.id); if (!S.versions.length && S.gender !== gender) { S.gender = gender; if (!S.fresh) touch(); } d.close(); drawLib(); drawRight(); toast(r.notes[0] || `已儲存「${v.name}」。`);
  });
}

/* ---------- 歌詞 ---------- */
const COL = ["#f0a090", "#8cc4f0", "#93d3a5", "#c5b5f5", "#ecd47a", "#e79cc4", "#7dd0c6", "#d8b08a"];
function gutter() {
  const ta = $("#ly"), r = analyze(ta.value), c = {}, mir = $("#mir"); r.forEach(x => x.r && (c[x.r] = (c[x.r] || 0) + 1)); const o = Object.keys(c).filter(k => c[k] > 1).sort((a, b) => c[b] - c[a]);
  mir.style.width = ta.clientWidth + "px"; mir.innerHTML = ta.value.split("\n").map(l => `<div>${esc(l) || "&nbsp;"}</div>`).join(""); const h = [...mir.children].map(e => e.offsetHeight); mir.textContent = "";
  $("#gut").innerHTML = r.map((x, i) => `<div style="height:${h[i] || 34}px">${x.n ? `<span>${x.n}</span><b style="${o.includes(x.r) ? "background:" + COL[o.indexOf(x.r) % 8] : "color:var(--dim)"}">${x.r}</b>` : ""}</div>`).join("") + "<div></div><div></div>"; $("#gut").scrollTop = ta.scrollTop;
  $("#try").hidden = !!ta.value; lenHint();
}
const lineCount = () => analyze(S.lyrics).filter(x => x.n).length;
function lenHint() { const e = $("#lh"); if (!e) return; const n = lineCount(), need = Math.ceil(n / 13 * 6) * 10; e.textContent = n && need > S.seconds + 10 ? `歌詞有 ${n} 行，${mmss(S.seconds)} 可能唱不完，建議 ${mmss(Math.min(240, need))} 左右。` : ""; }
function type(text) { const ta = $("#ly"); ta.focus(); if (!document.execCommand("insertText", false, text)) { ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, "end"); ta.dispatchEvent(new Event("input")); } } // 用瀏覽器的輸入指令，Ctrl+Z 才能復原
function setupLyrics() {
  $("#secs").innerHTML = '<button id="ai">用 AI 寫歌詞</button>' + SECS.map(n => `<button class="ghost" data-t="${n}">＋${n}</button>`).join("");
  $("#try").innerHTML = `還沒想法？從一段範例開始<div class="row">${DEMOS.map((d, i) => `<button data-d="${i}">${d.title}</button>`).join("")}</div>`; $$("#try [data-d]").forEach(b => b.onclick = () => demo(b.dataset.d));
  const ta = $("#ly"); let gt; ta.oninput = () => { S.lyrics = ta.value; touch(); $("#try").hidden = !!ta.value; clearTimeout(gt); gt = setTimeout(gutter, 100); }; ta.onscroll = () => $("#gut").scrollTop = ta.scrollTop;
  new ResizeObserver(() => S && gutter()).observe(ta); ta.onfocus = () => document.body.classList.toggle("typing", small() && matchMedia("(pointer:coarse)").matches); ta.onblur = () => document.body.classList.remove("typing");
  window.visualViewport?.addEventListener("resize", () => { if (document.activeElement === ta && small() && matchMedia("(pointer:coarse)").matches) document.body.classList.toggle("typing", visualViewport.height < screen.height * .75); }); // Android 收起鍵盤時不會離開輸入框，下方分頁要自己放回來
  $$("#secs [data-t]").forEach(b => { b.onpointerdown = e => e.preventDefault(); b.onclick = () => {
    const n = b.dataset.t, v = ta.value, end = v.indexOf("\n", ta.selectionEnd), at = end < 0 ? v.length : end, pre = v.slice(0, at), k = (v.match(/^\s*\[(主歌|Verse)/gm) || []).length + 1; // 插在目前這一行後面，不切斷句子
    ta.focus(); ta.setSelectionRange(at, at); type((!pre.trim() ? "" : /\n\s*$/.test(pre) ? "\n" : "\n\n") + `[${n === "主歌" ? "主歌 " + k : n}]\n`);
  }; });
  $("#ai").onclick = () => {
    const d = $("#dlg"), b = mem.get("brief", { theme: "", mood: "" }); d.oncancel = d.onclose = null;
    d.innerHTML = `<h2>用 AI 寫歌詞</h2><div class="stack"><p class="dim">填好後會產生一段指令，貼到 Claude 等 AI 對話，再把寫好的歌詞貼回來。</p><label class="f"><span>這首歌在說什麼</span><textarea id="bt" rows="3" maxlength="800" placeholder="加班後一個人搭末班捷運回家，路上想起小時候">${esc(b.theme)}</textarea></label><p class="err" id="be" role="alert"></p><label class="f"><span>情緒</span><input id="bm" maxlength="100" placeholder="疲憊但有一點溫柔" value="${esc(b.mood)}"></label><pre class="pr" id="bp" hidden></pre><div class="row"><span class="sp"></span><button id="bx">關閉</button><button class="go" id="bc">複製指令</button></div></div>`;
    d.showModal(); $("#bx").onclick = () => d.close();
    act($("#bc"), async () => {
      const q = { theme: $("#bt").value.trim(), mood: $("#bm").value.trim() }; $("#be").textContent = q.theme ? "" : "請先寫下這首歌在說什麼。"; if (!q.theme) return; mem.set("brief", q);
      const t = brief({ ...q, style: Object.values(TAGS).flatMap(m => Object.entries(m)).filter(([, v]) => S.tags.includes(v)).map(([n]) => n).join("、"), seconds: S.seconds, lang: S.lang }); $("#bp").textContent = t; $("#bp").hidden = false;
      try { await navigator.clipboard.writeText(t); } catch { getSelection().selectAllChildren($("#bp")); throw Error("瀏覽器不讓網頁複製，已幫你選取下面的文字，請自行複製。"); } $("#bc").textContent = "已複製，去貼上吧";
    });
  };
  $("#title").oninput = e => { S.title = e.target.value; touch(); const n = $(`[data-s="${S.id}"] span`); if (n) n.textContent = nameOf(S); };
}
const demo = async i => { const { hint, ...d } = DEMOS[i]; await pick({ ...blank(), ...structuredClone(d) }); touch(); if (small()) pane("lyrics"); };

/* ---------- 右側面板 ---------- */
function setRight(r) { right = r; $$("[data-r]").forEach(b => b.setAttribute("aria-selected", b.dataset.r === r)); drawRight(); $("#panel").scrollTop = 0; }
function pane(m) { document.body.dataset.m = m; $$("#mnav button").forEach(b => b.toggleAttribute("aria-current", b.dataset.m === m)); if (["style", "voice", "mix"].includes(m)) setRight(m); if (m === "lib") drawLib(); if (m === "lyrics") gutter(); }
const show = r => small() ? pane(r) : setRight(r);
const drawRight = () => keep(drawRight0);
function drawRight0() { $("#cta").innerHTML = ""; ({ style: rStyle, voice: rVoice, mix: rMix })[right](); gate(); }
function rStyle() {
  const s = S, vo = curVoice(), next = V && !V.takes.length;
  $("#panel").innerHTML = `<div class="stack">${Object.entries(TAGS).map(([g, m], i) => `<div ${i ? "" : 'id="kinds"'}><span class="dim small">${g}</span><div class="chips">${Object.entries(m).map(([n, v]) => `<button data-tag="${esc(v)}" aria-pressed="${s.tags.includes(v)}">${n}</button>`).join("")}</div></div>`).join("")}
    <label class="f"><span>補充描述（用英文效果較好）</span><input id="sty" maxlength="300" value="${esc(s.style)}" placeholder="slow build, emotional chorus"></label>
    <div><div class="row"><span class="dim small">歌手音域</span><div class="seg" id="gd"><button data-g="male">偏低（男）</button><button data-g="female">偏高（女）</button></div></div><p class="err" id="gm" style="margin-top:6px"></p></div>
    <div><label class="f"><span>長度<b id="lo"></b></span><input type="range" id="ln" min="20" max="240" step="10" value="${s.seconds}"></label><p class="err" id="lh"></p></div>
    <details ${s.bpm || s.key || s.lang !== "zh" ? "open" : ""}><summary>速度、調性、語言</summary><div class="stack"><div class="two"><label class="f"><span>速度 BPM</span><input type="number" id="bpm" min="40" max="220" placeholder="自動" value="${s.bpm || ""}"></label><label class="f"><span>調性</span><select id="key"><option value="">自動</option>${KEYS.flatMap(k => [[k + " major", k + " 大調"], [k + " minor", k + " 小調"]]).map(([v, n]) => `<option value="${v}" ${v === s.key ? "selected" : ""}>${n}</option>`).join("")}</select></label></div><label class="f"><span>演唱語言</span><select id="lang">${Object.entries(LANG).map(([v, n]) => `<option value="${v}" ${v === s.lang ? "selected" : ""}>${n}</option>`).join("")}</select></label></div></details>
    ${vo ? `<label class="ck"><input type="checkbox" id="auto" ${mem.get("auto", true) ? "checked" : ""}><span>完成後接著換成「${esc(vo.name)}」</span></label>` : ""}
    <p class="dim small">作曲由 Hugging Face 的免費線上模型進行，歌詞和曲風會傳過去。${AI.account() ? "" : "沒登入的免費次數很少，建議先登入。"}</p></div>`;
  $("#cta").innerHTML = next ? `<button class="go" id="nx" data-busy>換成我的聲音</button><button id="gen" data-busy>再生成一個版本</button>` : `<button class="go" id="gen" data-busy>${s.versions.length ? "再生成一個版本" : "生成歌曲"}</button>`;
  $$("[data-tag]").forEach(b => b.onclick = () => { const v = b.dataset.tag, h = s.tags.includes(v); s.tags = h ? s.tags.filter(x => x !== v) : [...s.tags, v]; b.setAttribute("aria-pressed", !h); touch(); });
  const gd = () => { $$("#gd button").forEach(b => b.setAttribute("aria-pressed", b.dataset.g === s.gender)); $("#gm").textContent = vo && vo.gender !== s.gender ? `你的聲音「${vo.name}」${low(vo.gender)}，歌手選${low(vo.gender)}會更像你。` : ""; }; gd(); $$("#gd button").forEach(b => b.onclick = () => { s.gender = b.dataset.g; gd(); touch(); });
  const lo = () => { $("#lo").textContent = mmss(s.seconds); lenHint(); }; lo(); $("#ln").oninput = e => { s.seconds = +e.target.value; lo(); touch(); };
  $("#sty").oninput = e => { s.style = e.target.value; touch(); }; $("#key").onchange = e => { s.key = e.target.value; touch(); }; $("#lang").onchange = e => { s.lang = e.target.value; touch(); };
  $("#bpm").onchange = e => { const v = +e.target.value; s.bpm = v ? Math.max(40, Math.min(220, Math.round(v))) : 0; e.target.value = s.bpm || ""; touch(); };
  if ($("#auto")) $("#auto").onchange = e => mem.set("auto", e.target.checked);
  if ($("#nx")) $("#nx").onclick = () => voices.length ? show("voice") : recordVoice(); act($("#gen"), generate);
}
async function generate() {
  const s = S; if (!lineCount()) { if (small()) pane("lyrics"); $("#ly").focus(); throw Error("先寫幾句歌詞再生成。"); }
  if (!s.tags.length && !s.style.trim()) { const k = $("#kinds"); k.scrollIntoView({ block: "start", behavior: "smooth" }); k.classList.remove("flash"); void k.offsetWidth; k.classList.add("flash"); throw Error("請至少選一個類型。"); }
  if (busy) throw Error(`正在${busy.name}，完成後再試。`);
  if (!AI.account() && AI.canLogin && !sessionStorage.getItem("bs.anon")) { const a = await ask(`<h2>先登入嗎？</h2><p>作曲用的是 Hugging Face 的免費共用顯示卡。沒登入的次數很少，常常會直接失敗；免費帳號每天約有 5 分鐘運算時間，不需要信用卡。</p>`, "登入", "不登入，直接試"); if (a === null) return; if (a) { await flush(); return AI.login(); } sessionStorage.setItem("bs.anon", 1); }
  const vo = curVoice(), chain = vo && mem.get("auto", true), prompt = [...s.tags, s.style.trim(), s.gender + " vocal, clear lead vocal, solo singer", s.bpm && s.bpm + " bpm", s.key].filter(Boolean).join(", ");
  const words = s.lyrics; await flush(); navigator.storage?.persist?.()?.catch?.(() => { });
  await task("作曲", async (note, sig) => {
    const blob = await AI.compose({ prompt, lyrics: forEngine(words, s.lang === "zh" || s.lang === "yue"), seconds: s.seconds }, note, sig), buf = await Mixer.load(blob);
    const v = { id: DB.uid(), at: Date.now(), no: Math.max(0, ...s.versions.map(x => no(s, x))) + 1, lyrics: words, sec: buf.duration, gender: s.gender, stems: false, takes: [], mix: { ...MIX } };
    try { await DB.audio.put(K("full", v, s), blob); await change(s, o => o.versions.push(structuredClone(v))); }
    catch (e) { DB.audio.delPrefix(K("", v, s)).catch(() => { }); alertBar(e.message + "這首歌已經做好了，先下載下來才不會不見。", ["下載這首", () => save(blob, nameOf(s) + ".wav")]); throw new AI.Stopped(); }
    if (S === s) { if (P?.on) dockLists(); else await pickVer(ver(s, v.id)); if (!typing() || !$("#panel").contains(document.activeElement)) drawRight(); } drawLib(); halt(sig);
    if (chain) await convertTo(s, v.id, vo, 0, 30, note, sig);
  });
  if ($("#alert").hidden) toast(`「${nameOf(s)}」${chain ? "完成了" : "作曲完成"}，按播放聽聽看。`);
}
async function stems(s, vid, note, sig) {
  busy.job = { s, id: vid }; const v = must(s, vid); if (v.stems) return;
  const b = await Mixer.load(await DB.audio.get(K("full", v, s))), L = b.getChannelData(0).slice(), R = b.getChannelData(b.numberOfChannels > 1 ? 1 : 0).slice(); halt(sig);
  const [vl, vr] = await AI.separate(L, R, note, sig); await DB.audio.put(K("vocals", v, s), wav([vl, vr], 44100)); await change(s, o => { const x = ver(o, vid); if (x) x.stems = true; });
}
async function convertTo(s, vid, vo, shift, steps, note, sig) {
  await stems(s, vid, note, sig); halt(sig); const v = must(s, vid);
  const b = await Mixer.load(await DB.audio.get(K("vocals", v, s))), a = b.getChannelData(0), c = b.getChannelData(1), m = Float32Array.from(a, (x, i) => (x + c[i]) / 2);
  const x = await AI.convert(m, 44100, vo.blob, { shift, steps, key: vid + vo.id }, note, sig); await addTake(s, vid, { id: DB.uid(), at: Date.now(), kind: "ai", name: vo.name, shift }, wav([x], 44100));
}
async function addTake(s, vid, t, blob) {
  must(s, vid); const go = t.kind === "live" || (S === s && V?.id === vid && free() && !P?.on); // 正在打字或聽歌時不搶畫面
  try { await DB.audio.put(K(t.id, { id: vid }, s), blob); await change(s, o => { const v = ver(o, vid); if (v) { v.takes.push({ ...t }); if (go) v.sel = t.id; } }); must(s, vid); } catch (e) { DB.audio.delPrefix(K(t.id, { id: vid }, s)).catch(() => { }); throw e; }
  if (S !== s) return; if (go) { await pickVer(ver(s, vid)); if (t.kind === "live") singing = null; show("mix"); return; }
  dockLists(); if (!typing()) drawRight(); alertBar("你的聲音換好了。", ["聽聽看", async () => { if (S !== s) await pick(s); const v = ver(s, vid); if (!v) return; v.sel = t.id; await pickVer(v); touchMix(); show("mix"); P?.play(); }], true);
}
function rVoice() {
  const vo = curVoice(), g = V?.gender || S.gender, bad = vo && V && g !== vo.gender;
  $("#panel").innerHTML = `<div class="stack">${voices.length ? `<label class="f"><span>用哪個聲音</span><select id="vo">${voices.map(v => `<option value="${v.id}" ${v === vo ? "selected" : ""}>${esc(v.name)}（${low(v.gender)}）</option>`).join("")}</select></label>
      ${bad ? `<div class="note">這個版本的歌手${low(g)}，你的聲音${low(vo.gender)}，換了可能不太像。<div class="row" style="margin-top:8px"><button id="fx">改成${low(vo.gender)}，重新生成</button></div></div>` : ""}
      <label class="f"><span>音高</span><select id="sh"><option value="0">維持原本音高</option><option value="-12">人聲低八度</option><option value="12">人聲高八度</option></select></label><label class="ck"><input type="checkbox" id="fine"><span>細緻模式，較慢也較耗額度</span></label>
      <p class="dim small">你的錄音和這首歌的人聲會傳到 Hugging Face 上由 Seed-VC 作者架設的公開服務處理，再傳回來。</p>` : `<p>錄一段 20 秒的清唱，或上傳手機錄好的，AI 歌手就能換成你的聲音。</p>`}
    <details open><summary>不靠 AI，自己唱整首</summary><div class="stack"><p class="dim small">跟著伴奏和歌詞唱，像 KTV 一樣。請戴耳機，否則伴奏會錄進人聲裡。錄音不會上傳。</p><button id="sg" data-busy>跟著伴奏唱</button></div></details></div>`;
  $("#cta").innerHTML = voices.length ? '<button class="go" id="cv" data-busy>開始換聲</button>' : '<button class="go" id="rv">錄下我的聲音</button><button id="ru">上傳手機錄音</button>';
  if ($("#rv")) { $("#rv").onclick = () => recordVoice(); $("#ru").onclick = () => uploadVoice(); } if ($("#vo")) $("#vo").onchange = e => { mem.set("voice", e.target.value); drawRight(); };
  act($("#fx"), async () => { S.gender = vo.gender; touch(); show("style"); toast(`已改成${low(vo.gender)}，按「再生成一個版本」就會重做。`); });
  const need = () => { if (!V) { show("style"); throw Error("這首歌還沒生成，請先按「生成歌曲」。"); } };
  act($("#cv"), async () => { need(); const s = S, v = V.id, sh = +$("#sh").value, n = $("#fine").checked ? 50 : 30; await flush(); await task("換聲", (note, sig) => convertTo(s, v, vo, sh, n, note, sig)); if ($("#alert").hidden) toast(`「${nameOf(s)}」換好了，按播放聽聽看。`); });
  act($("#sg"), async () => { need(); const s = S, v = V.id; await flush(); if (must(s, v).stems) return sing(s, v); await task("準備伴奏", (note, sig) => stems(s, v, note, sig)); alertBar(`「${nameOf(s)}」的伴奏準備好了。`, ["開始唱", () => ver(s, v) ? sing(s, v).catch(report) : toast("這個版本已經刪除。")], true); });
}
async function backing(s, v) {
  const [f, a] = await Promise.all([DB.audio.get(K("full", v, s)).then(Mixer.load), DB.audio.get(K("vocals", v, s)).then(Mixer.load)]), o = Mixer.ac().createBuffer(2, f.length, 44100);
  for (let k = 0; k < 2; k++) { const x = f.getChannelData(Math.min(k, f.numberOfChannels - 1)), y = a.getChannelData(k), z = o.getChannelData(k); for (let i = 0; i < z.length; i++) z[i] = x[i] - (y[i] || 0); }
  return o;
}

/* ---------- 跟著伴奏唱：獨立畫面，唱的時候不會誤觸其他功能 ---------- */
async function sing(s, vid) {
  P?.stop(); const bk = await backing(s, ver(s, vid)), w = $("#sing"); let rec, bp, state = "ready", auto = true, asking = false, tm; const words = ver(s, vid).lyrics ?? s.lyrics;
  w.innerHTML = `<div class="hd"><b>${esc(nameOf(s))}</b><span class="sp"></span><span class="time" id="s-t">0:00 / ${mmss(bk.duration)}</span><button id="s-x">離開</button></div><div class="ly" tabindex="0">${words.split("\n").map(l => { const a = analyze(l)[0]; return a.tag ? `<i>${esc(l.replace(/[\[\]【】]/g, ""))}</i>` : `<div>${esc(l) || "&nbsp;"}</div>`; }).join("")}</div><div class="ft"><p class="dim" id="s-m">戴上耳機，按開始後會倒數三秒。</p><div class="mt"><i id="s-l"></i></div><div class="row"><button id="s-r" hidden>重唱</button><button class="go rb" id="s-b">開始</button></div></div>`;
  w.hidden = false; cover(true); singing = true; const ly = $(".ly", w), b = $("#s-b"), m = $("#s-m"); ly.onwheel = ly.ontouchmove = () => auto = false; b.focus();
  const key = e => { if (e.key === "Escape" && !$("#dlg").open) { e.preventDefault(); quit(); } }; addEventListener("keydown", key);
  const close = () => { state = "end"; clearInterval(tm); removeEventListener("keydown", key); bp?.stop(); rec?.close(); w.hidden = true; w.innerHTML = ""; cover(false); singing = null; if (S === s && !ver(s, V?.id)) pickVer(s.versions.at(-1)).then(drawRight); };
  const ready = t => { state = "ready"; b.disabled = false; b.textContent = "開始"; b.classList.remove("on"); $("#s-r").hidden = true; $("#s-l").style.width = 0; m.textContent = t; auto = true; b.focus(); };
  const finish = async () => {
    if (state !== "rec") return; state = "save"; clearInterval(tm); bp.stop(); m.textContent = "儲存中"; b.disabled = true; const t0 = rec.t0, r = await rec.stop(); if (r.x.length < r.sr * 3) return ready("不到三秒，沒有儲存。按開始再唱一次。"); const lag = bp.t0 - t0 + (Mixer.ac().outputLatency || Mixer.ac().baseLatency || 0) + rec.lat + Mixer.LOOK, off = -Math.max(-2, Math.min(2, lag));
    try { await addTake(s, vid, { id: DB.uid(), at: Date.now(), kind: "live", name: "親自唱", shift: 0, offset: off, off0: off }, wav([louder(r.x)], r.sr)); close(); toast("錄好了。要是對不上拍子，在「混音」調整「對拍」。"); }
    catch (e) { close(); alertBar(e.message + "錄音還在，先下載下來才不會不見。", ["下載錄音", () => save(r.blob, nameOf(s) + "_親自唱.wav")]); }
  };
  const quit = async () => { if (state === "ready") return close(); if (state === "rec") { asking = true; const a = await ask("<h2>放棄這段錄音？</h2><p class='dim'>這段錄音不會儲存。選「繼續唱」的話，伴奏這段時間沒有停。</p>", "放棄", "繼續唱"); asking = false; if (!a) { if (state === "rec" && bp.now >= bp.dur - .05) finish(); else b.focus(); return; } } if (state !== "save") close(); };
  $("#s-x").onclick = quit; $("#s-r").onclick = async () => { if (state !== "rec") return; state = "save"; clearInterval(tm); bp.stop(); await rec.stop(); ready("按開始後會倒數三秒。"); };
  b.onclick = async () => {
    if (state === "rec") return finish(); if (state !== "ready") return; state = "count"; b.disabled = true; $("#s-x").focus(); m.textContent = "請允許使用麥克風";
    try { rec = new Mixer.Recorder(); await rec.open(); } catch (e) { return state === "end" ? 0 : ready(e.message); } if (state === "end") return rec.close(); m.textContent = "準備";
    const c = document.createElement("div"); c.className = "cnt"; c.setAttribute("role", "status"); w.append(c); for (const n of [3, 2, 1]) { c.textContent = n; await new Promise(r => setTimeout(r, 900)); if (state === "end") return; } c.remove();
    bp = new Mixer.Player({ backing: bk, v: { backing: .9 } });
    try { await rec.start(); await bp.play(); } catch (e) { rec.close(); return ready(e.message); } if (state === "end") { bp.stop(); return rec.close(); }
    state = "rec"; b.disabled = false; b.textContent = "唱完了，儲存"; b.classList.add("on"); $("#s-r").hidden = false; b.focus(); m.textContent = "錄音中"; let quiet = 0;
    tm = setInterval(() => { const l = rec.level(); $("#s-l").style.width = Math.min(100, Math.sqrt(l) * 100) + "%"; quiet = l < .004 ? quiet + 1 : 0; m.textContent = quiet > 50 ? "沒有收到聲音，請檢查麥克風。" : "錄音中"; $("#s-t").textContent = `${mmss(bp.now)} / ${mmss(bp.dur)}`; if (auto) ly.scrollTop = (ly.scrollHeight - ly.clientHeight) * bp.now / bp.dur; if (bp.now >= bp.dur - .05 && !asking) finish(); }, 80);
  };
}

/* ---------- 混音 ---------- */
const eff = m => ({ ...MIX, ...m, ...Object.fromEntries(Object.entries(m.mute || {}).filter(e => e[1]).map(([k]) => [k, 0])) });
function rMix() {
  if (!V) { $("#panel").innerHTML = '<p class="dim">生成歌曲後，在這裡調整人聲和伴奏。</p>'; return; }
  const t = V.takes.find(x => x.id === V.sel), v = V.mix = { ...MIX, ...V.mix }, mu = v.mute ||= {}, vi = no(S, V), other = V.takes.at(-1), old = V.lyrics != null && V.lyrics !== S.lyrics;
  const line = (k, n, mx, step = .01, mn = 0) => `<div class="ch ${k}"><span>${esc(n)}</span>${["take", "backing", "guide"].includes(k) ? `<button class="m" data-mu="${k}" aria-pressed="${!!mu[k]}" aria-label="${esc(n)}靜音">靜音</button>` : "<span></span>"}<input type="range" data-k="${k}" min="${mn}" max="${mx}" step="${step}" value="${v[k]}" aria-label="${esc(n)}"><output></output></div>`;
  $("#panel").innerHTML = (t ? `<div>${line("take", t.name, 1.5)}${line("backing", "伴奏", 1.5)}${line("guide", "AI 原唱", 1.5)}${line("verb", "回音", .6)}${line("air", "明亮度", 8, .5, -6)}<div class="ch"><span>對拍</span><span></span><input type="range" id="of" min="-0.3" max="0.3" step="0.005" aria-label="對拍，往左讓人聲提早，往右讓人聲延後"><output id="oo"></output></div><div class="row"><span class="dim small">人聲</span><button id="o1">提早一點</button><button id="o2">延後一點</button></div></div>
    <p class="dim small" style="margin-top:14px">「AI 原唱」開一點點，可以當和聲墊在後面。</p><div class="row" style="margin-top:14px"><button id="rs">恢復預設</button><button class="ghost danger" id="dt">刪除這軌人聲</button></div>`
    : other ? `<p class="dim">現在的主唱是 AI 歌手。改成你的聲音，就能分開調人聲、伴奏和回音。</p><button id="my" style="margin-top:12px">改聽「${esc(takeName(other, V))}」</button>` : `<p class="dim">換成自己的聲音，或跟著伴奏唱一次，就能在這裡分開調人聲、伴奏和回音。</p>`) + (old ? `<div class="note" style="margin-top:22px">版本 ${vi} 用的是較早的歌詞。<div class="row" style="margin-top:8px"><button id="ol">換回這版歌詞</button></div></div>` : "") + `<button class="ghost danger" id="dvr" style="margin-top:26px">刪除版本 ${vi}</button>`;
  const fmt = (k, x) => k === "air" ? (x > 0 ? "+" : "") + x : Math.round(x * 100) + "%", ap = () => { if (P) { Object.assign(P.set.v, eff(v)); P.tune(); } }; ap();
  $$("[data-k]").forEach(r => { const k = r.dataset.k, f = () => { v[k] = +r.value; r.nextElementSibling.textContent = fmt(k, v[k]); }; f(); r.oninput = () => { f(); ap(); touchMix(); }; });
  $$("[data-mu]").forEach(b => b.onclick = () => { const k = b.dataset.mu; mu[k] = !mu[k]; b.setAttribute("aria-pressed", mu[k]); ap(); touchMix(); });
  if ($("#my")) $("#my").onclick = async () => { V.sel = other.id; touchMix(); await pickVer(V, true); drawRight(); };
  if ($("#ol")) $("#ol").onclick = () => { const w = V.lyrics; if (small()) pane("lyrics"); $("#ly").focus(); $("#ly").select(); type(w); if (!small()) drawRight(); toast("歌詞換回來了，按 Ctrl+Z 可以復原。"); };
  const of = $("#of"); if (of) {
    const f = () => { const d = Math.round(of.value * 1000); $("#oo").textContent = d ? (d < 0 ? "早 " : "晚 ") + Math.abs(d) : "剛好"; }, put = () => { t.offset = (t.off0 || 0) + +of.value; f(); if (P?.take === t) { P.set.offset = t.offset; P.peaks = null; P.restart(); } touchMix(); };
    of.value = (t.offset || 0) - (t.off0 || 0); f(); of.oninput = f; of.onchange = put; const by = d => { of.value = +of.value + d; put(); }; $("#o1").onclick = () => by(-.01); $("#o2").onclick = () => by(.01);
    $("#rs").onclick = () => { V.mix = { ...MIX }; of.value = 0; put(); rMix(); };
  }
  act($("#dt"), async () => { const s = S, id = V.id; if (!await ask(`<h2>刪除「${esc(takeName(t, V))}」？</h2><p class="dim">版本 ${vi} 的這軌人聲會刪掉，無法復原。</p>`, "刪除")) return; await change(s, o => { const x = ver(o, id); if (x) { x.takes = x.takes.filter(y => y.id !== t.id); x.sel = x.takes.at(-1)?.id; } }); await DB.audio.delPrefix(K(t.id, { id }, s)); await pickVer(ver(s, id), true); drawRight(); });
  act($("#dvr"), async () => { if (busy) throw Error("有工作正在進行，完成後再刪。"); const s = S, id = V.id; if (!await ask(`<h2>刪除「${esc(nameOf(s))}」的版本 ${vi}？</h2><p class="dim">這個版本的換聲和錄音也會刪掉，無法復原。</p>`, "刪除")) return; await change(s, o => { o.versions = o.versions.filter(x => x.id !== id); }); await DB.audio.delPrefix(`${s.id}/${id}/`); await pickVer(s.versions.at(-1)); drawLib(); drawRight(); });
}
const takeName = (t, v) => { const same = v.takes.filter(x => x.name === t.name && !x.shift === !t.shift && (x.shift || 0) === (t.shift || 0)), i = same.indexOf(t); return t.name + (t.shift ? (t.shift > 0 ? " 高八度" : " 低八度") : "") + (i > 0 ? ` ${i + 1}` : ""); };

/* ---------- 下方播放區 ---------- */
let ticket = 0, carry = null;
const verOpts = v => S.versions.map(x => `<option value="${x.id}" ${x === v ? "selected" : ""}>版本 ${no(S, x)}${S.versions.length > 1 ? "，共 " + S.versions.length : ""}</option>`).join(""), takeOpts = v => `<option value="">AI 歌手</option>` + v.takes.map(x => `<option value="${x.id}" ${x.id === v.sel ? "selected" : ""}>${esc(takeName(x, v))}</option>`).join("");
const dockLists = () => { if (!V || !$("#vs")) return; $("#vs").innerHTML = verOpts(V); $("#tk").innerHTML = takeOpts(V); };
async function pickVer(v, stay) {
  const me = ++ticket, was = carry = stay ? (P ? { pos: P.now, on: P.on } : carry) : null; if (v && S.id) mem.set("last." + S.id, v.id); P?.stop(); P = null; V = v; const dk = $("#dock"), s = S; gate(); if (!v) { dk.hidden = true; return; }
  const t = v.takes.find(x => x.id === v.sel) || null, set = { v: eff(v.mix || MIX), offset: t?.offset || 0 };
  dk.hidden = false; keep(() => dk.innerHTML = `<div class="top row"><select id="vs" aria-label="版本">${verOpts(v)}</select><span class="dim small">主唱</span><select id="tk" aria-label="主唱">${takeOpts(v)}</select><span class="sp"></span><span class="time" id="tm"></span></div><button class="go play load" id="pl" aria-label="載入中" disabled></button><canvas id="wave" role="slider" tabindex="0" aria-label="播放位置"></canvas>`);
  $("#vs").onchange = async e => { await pickVer(ver(s, e.target.value), true); drawRight(); };
  $("#tk").onchange = async e => { v.sel = e.target.value; touchMix(); await pickVer(v, true); drawRight(); };
  try {
    if (t) [set.backing, set.guide, set.take] = await Promise.all([backing(s, v), DB.audio.get(K("vocals", v, s)).then(Mixer.load), DB.audio.get(K(t.id, v, s)).then(Mixer.load)]); else set.full = await Mixer.load(await DB.audio.get(K("full", v, s)));
  } catch { if (me === ticket) toast("這個版本的音檔讀不出來，可能被瀏覽器清掉了。"); return; }
  if (me !== ticket) return; Mixer.warm();
  P = new Mixer.Player(set); P.take = t; carry = null; $("#pl").classList.remove("load"); if (was) { P.pos = Math.min(was.pos, P.dur - .1); if (was.on) P.play(); } gate(); $("#pl").disabled = false; act($("#pl"), async () => P && (P.on ? P.stop() : P.play()));
  const cv = $("#wave"), g = cv.getContext("2d"); let icon = null, drag = false;
  const peak = (buf, off, n) => { const a = buf.getChannelData(0), sr = buf.sampleRate, q = P.dur / n; return Float32Array.from({ length: n }, (_, i) => { let m = 0; const s0 = Math.floor((i * q - off) * sr), e = Math.min(a.length, s0 + q * sr); for (let k = Math.max(0, s0); k < e; k += 12) m = Math.max(m, Math.abs(a[k])); return m; }); };
  const me2 = P; (function tick() {
    if (P !== me2 || !cv.isConnected) return; requestAnimationFrame(tick); if (!cv.clientWidth) return; const d = devicePixelRatio || 1, W = Math.round(cv.clientWidth * d), H = Math.round(cv.clientHeight * d), n = Math.max(1, Math.floor(cv.clientWidth / 4));
    if (cv.width !== W || cv.height !== H || !P.peaks) { cv.width = W; cv.height = H; P.peaks = t ? [peak(set.take, set.offset, n), peak(set.backing, 0, n)] : [peak(set.full, 0, n)]; }
    if (P.on && P.now >= P.dur - .02 && !drag) { P.stop(); P.pos = 0; }
    if (icon !== P.on) { icon = P.on; $("#pl").innerHTML = icon ? '<svg viewBox="0 0 24 24"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>'; $("#pl").setAttribute("aria-label", icon ? "暫停" : "播放"); }
    g.clearRect(0, 0, W, H); const pos = P.now / P.dur, rows = P.peaks.length;
    P.peaks.forEach((pk, r) => { const cy = H * (r + .5) / rows, c = t ? (r ? "#6fb7a8" : "#f07060") : "#aa98ec"; pk.forEach((m, i) => { const h = Math.max(1.5 * d, m * H / rows * .92); g.globalAlpha = i / n < pos ? 1 : .38; g.fillStyle = c; g.fillRect(i * 4 * d, cy - h / 2, 2.6 * d, h); }); }); g.globalAlpha = 1; g.fillStyle = "#f3f2f5"; g.fillRect(pos * W - d / 2, 0, 1.5 * d, H);
    const x = `${mmss(P.now)} / ${mmss(P.dur)}`; if ($("#tm").textContent !== x) { $("#tm").textContent = x; cv.setAttribute("aria-valuemax", Math.round(P.dur)); cv.setAttribute("aria-valuenow", Math.round(P.now)); }
  })();
  cv.onpointerdown = e => { cv.setPointerCapture(e.pointerId); drag = true; const f = x => P?.seek(x.offsetX / cv.clientWidth * P.dur); f(e); cv.onpointermove = f; cv.onpointerup = cv.onpointercancel = () => { drag = false; cv.onpointermove = null; }; };
  cv.onkeydown = e => { const k = { ArrowLeft: -5, ArrowRight: 5 }[e.key]; if (k) { P?.seek(P.now + k); e.preventDefault(); } };
}
addEventListener("keydown", e => { if (e.code === "Space" && P && !singing && $("#welcome").hidden && !e.target.closest("input:not([type=range]),textarea,select,button,dialog,summary,a")) { e.preventDefault(); $("#pl").click(); } });
addEventListener("click", e => { if (e.detail && !$("#dlg").open) e.target.closest("#right button,#dock button,label.ck input")?.blur(); }); // 用滑鼠點過按鈕後，空白鍵仍是播放

$("#export").onclick = () => {
  const d = $("#dlg"), n = nameOf(S), s = S, v = V, p = P; if (!p) return; d.oncancel = d.onclose = null;
  d.innerHTML = `<h2>匯出「${esc(n)}」</h2><div class="stack"><p class="dim">照目前的混音輸出，音量會自動調到剛好。</p><div class="row"><button class="go" id="e3">下載 MP3</button><button id="ew">下載 WAV</button>${v.stems ? '<button id="eb">只要伴奏</button>' : ""}</div><p class="dim small">要放進 GarageBand 等軟體繼續編曲，請用 WAV，時間才會對齊。「只要伴奏」是原始音量的 WAV。分享時建議註明這首歌有用 AI 製作。</p><div class="row"><span class="sp"></span><button id="ec">關閉</button></div></div>`; d.showModal(); $("#ec").onclick = () => d.close();
  const mix = () => { if (p.take && !p.set.v.take && !p.set.v.backing && !p.set.v.guide) throw Error("所有音軌都靜音了，先打開至少一軌。"); return Mixer.render(p.set); };
  act($("#e3"), async () => { const b = await mp3(await mix(), 44100, q => $("#e3") && ($("#e3").textContent = `轉檔 ${Math.round(q * 100)}%`)); if ($("#e3")) $("#e3").textContent = "下載 MP3"; save(b, n + ".mp3"); });
  act($("#ew"), async () => save(wav(await mix(), 44100), n + ".wav"));
  act($("#eb"), async () => { const b = await backing(s, v); save(wav([b.getChannelData(0), b.getChannelData(1)], 44100), n + "_伴奏.wav"); });
};

/* ---------- 切換歌曲、帳號、開始畫面、教學 ---------- */
let turn = 0;
async function pick(s) {
  const me = ++turn; try { await flush(); } catch (e) { if (!await ask(`<h2>剛才的修改沒有存到</h2><p>${esc(e.message)}</p><p class="dim">現在切換，最後的修改會不見。</p>`, "仍要切換", "先留在這首")) return; } if (me !== turn) return; mixed.clear(); S = s; dirty = false; if (!s.fresh) mem.set("song", s.id); $("#title").value = s.title; $("#ly").value = s.lyrics; $("#ly").scrollTop = 0; $("#saved").textContent = ""; V = null; P?.stop(); P = null; gutter(); drawLib();
  const v = ver(s, mem.get("last." + s.id)) || s.versions.at(-1); V = v || null; drawRight(); await pickVer(v); if (right === "mix") drawRight();
}
function drawAcct() { const a = AI.account(), b = $("#acct"); b.textContent = a ? a.name : "登入"; b.onclick = async () => { if (!AI.account()) return loginAsk(); if (await ask(`<h2>${esc(a.name)}</h2><p class="dim">已用你的 Hugging Face 帳號計算每日免費額度。登出不會刪掉作品。</p>`, "登出")) { AI.logout(); drawAcct(); drawRight(); } }; }
async function loginAsk() {
  drawAcct(); if (await ask(`<h2>登入 Hugging Face</h2><div class="stack"><p>作曲和換聲用的是 Hugging Face 的免費共用顯示卡，每人每天有上限。免費帳號每天約 5 分鐘運算時間，不需要信用卡；沒登入的次數很少，常會直接失敗。</p><p class="dim">本嗓只會看到你的帳號名稱，看不到密碼，也不能動你的檔案。</p>${AI.canLogin ? "" : '<p class="note">這個網址不是正式網站，無法登入。</p>'}</div>`, "前往登入") && AI.canLogin) { await flush(); await AI.login(); }
}
function welcome() {
  const w = $("#welcome"); w.hidden = false; cover(true); P?.stop();
  w.innerHTML = `<div class="in"><canvas id="wv" aria-hidden="true"></canvas><h1>寫一首歌，用你自己的聲音唱</h1><p class="lead">寫下歌詞、選好曲風，AI 會作曲和伴奏。再錄 20 秒清唱，整首歌就換成你的嗓音。</p><div class="row"><button class="go" id="w1">${songs.length ? "回到我的歌" : "開始寫歌"}</button><button class="alt" id="w2">${voices.length ? "錄另一個聲音" : "先錄我的聲音"}</button></div><p class="dim" style="margin-top:40px">或從一段歌詞開始</p><div class="demos">${DEMOS.map((d, i) => `<button data-d="${i}"><b>${d.title}</b><span>${d.hint}</span></button>`).join("")}</div></div>`;
  const c = $("#wv"), g = c.getContext("2d"), still = matchMedia("(prefers-reduced-motion:reduce)").matches; (function f(t) { if (w.hidden || !c.isConnected) return; const d = devicePixelRatio || 1, W = c.width = c.clientWidth * d, H = c.height = c.clientHeight * d, n = Math.floor(W / (9 * d)); for (let i = 0; i < n; i++) { const u = i / n, a = Math.sin(u * 3.14) ** 1.5 * (.25 + .75 * Math.abs(Math.sin(i * .37 + t / 1400) * Math.cos(i * .13 - t / 2300))), h = Math.max(3 * d, a * H * .95); g.fillStyle = `rgb(${240 - 70 * u},${112 + 40 * u},${96 + 140 * u})`; g.beginPath(); g.roundRect(i * 9 * d, (H - h) / 2, 5 * d, h, 2.5 * d); g.fill(); } if (!still) requestAnimationFrame(f); })(0);
  const go = () => { w.hidden = true; cover(false); mem.set("seen", 1); };
  $("#w1").onclick = () => { go(); if (!mem.get("toured")) tour(); else $("#ly").focus(); }; $("#w2").onclick = () => { go(); recordVoice(); };
  $$("[data-d]", w).forEach(b => b.onclick = async () => { go(); await demo(b.dataset.d); if (!mem.get("toured")) tour(); });
}
function tour() {
  mem.set("toured", 1); const sm = small(), back = right;
  const steps = [["lyrics", ".ed", "一行寫一句，打字後右邊會出現字數，同色的注音代表押韻。沒想法就先點一個範例。"], ["style", "#right", "選類型、情緒和長度，再按最下面的「生成歌曲」。"], [sm ? "lib" : "", "#lib section:last-of-type", "在這裡錄下 20 秒清唱，或上傳手機錄音。之後的歌都能換成你的聲音。"], ["voice", "#right", "「換聲」把 AI 歌手換成你，也可以跟著伴奏自己唱。"], ["", "#export", "滿意後按「匯出」下載 MP3。作品只存在這個瀏覽器，記得下載備份。"]];
  let i = 0; const sp = $("#spot"), tip = $(".tip", sp); cover(true);
  const step = () => {
    const [m, q, t] = steps[i]; if (m) { if (sm) pane(m); else if (["style", "voice"].includes(m)) setRight(m); }
    const r = $(q).getBoundingClientRect(), p = 4; sp.hidden = false; for (const [k, v] of Object.entries({ x: r.left - p, y: r.top - p, w: r.width + 2 * p, h: r.height + 2 * p })) sp.style.setProperty("--" + k, v + "px");
    tip.innerHTML = `<p>${t}</p><div class="row"><span class="dim small">${i + 1} / ${steps.length}</span><span class="sp"></span><button class="ghost" id="ts">跳過</button><button class="go" id="tn">${i === steps.length - 1 ? "完成" : "下一步"}</button></div>`;
    const b = tip.getBoundingClientRect(), side = r.left > innerWidth / 2 ? r.left - b.width - 16 : r.right + 16, inside = side < 8 || side + b.width > innerWidth - 8;
    tip.style.left = Math.max(12, Math.min(innerWidth - b.width - 12, inside ? r.left + r.width / 2 - b.width / 2 : side)) + "px"; tip.style.top = Math.max(12, Math.min(innerHeight - b.height - 12, inside && r.height < 200 ? r.bottom + 14 : r.top + Math.min(r.height / 2, 200))) + "px";
    $("#ts").onclick = end; $("#tn").onclick = () => ++i < steps.length ? step() : end(); $("#tn").focus();
  }, end = () => { sp.hidden = true; cover(false); removeEventListener("keydown", key); if (sm) pane("lyrics"); else setRight(back); }, key = e => e.key === "Escape" && end(); addEventListener("keydown", key); step();
}
$("#tour").onclick = tour; $("#home").onclick = welcome;
$$("[data-r]").forEach((b, i, a) => { b.onclick = () => setRight(b.dataset.r); b.onkeydown = e => { const k = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (k) { const n = a[(i + k + a.length) % a.length]; n.focus(); setRight(n.dataset.r); } }; }); $$("#mnav button").forEach(b => b.onclick = () => pane(b.dataset.m));
addEventListener("beforeunload", e => { if (busy || singing) e.preventDefault(); }); for (const n of ["visibilitychange", "pagehide"]) addEventListener(n, () => flush().catch(() => { })); addEventListener("focus", () => S && drawAcct());

(async () => {
  try {
    const msg = await AI.finishLogin();
    if (!self.crossOriginIsolated && navigator.serviceWorker && isSecureContext) try { if (!sessionStorage.getItem("bs.sw")) { sessionStorage.setItem("bs.sw", 1); await navigator.serviceWorker.register("sw.js"); await navigator.serviceWorker.ready; if (!msg) return location.reload(); } } catch { }
    navigator.locks?.request("bensang", { mode: "exclusive", ifAvailable: true }, async l => { if (!l) return; const live = new Set(); for (const s of await DB.all("songs")) for (const v of s.versions) for (const n of ["full", "vocals", ...v.takes.map(t => t.id)]) live.add(`${s.id}/${v.id}/${n}`); for (const k of await DB.audio.keys()) if (!live.has(k)) await DB.audio.delPrefix(k); }).then(() => navigator.locks.request("bensang", { mode: "shared" }, () => new Promise(() => { }))).catch(() => { }); // 沒有其他分頁時，清掉沒人用的音檔
    [songs, voices] = await Promise.all([DB.all("songs"), DB.all("voices")]); songs.forEach(s => s.kept = true);
    const d = mem.get("draft"), o = d && songs.find(s => s.id === d.id); let restored = false; if (o && d.t > (o.t || 0)) { Object.assign(o, only(d, TEXT)); restored = true; } // 還原來不及存進資料庫的最後幾個字
    drawAcct(); setupLyrics(); $$("[data-r]").forEach(b => b.setAttribute("aria-selected", b.dataset.r === right)); pane0(); await pick(songs.find(s => s.id === mem.get("song")) || songs[0] || blank()); if (d && !o && d.t > Date.now() - 6e4 && d.lyrics) { await pick({ ...blank(), ...d, versions: [], fresh: false }); dirty = true; await flush(); } else if (restored) { dirty = true; await flush(); }
    if (!/Chrome|Chromium|Firefox/.test(navigator.userAgent)) DB.lasting().then(ok => ok || alertBar("這是無痕視窗或 App 內建的瀏覽器，關掉後作品會消失。請改用 Safari 的一般分頁，或完成後馬上匯出。"));
    if (!songs.length && !mem.get("seen")) welcome(); if (msg) toast(msg + (AI.account() ? "按「生成歌曲」就可以開始。" : ""));
  } catch (e) { console.error(e); document.body.innerHTML = `<div style="padding:15vh 24px;max-width:36em;margin:auto"><h1>本嗓打不開</h1><p style="margin-top:12px">${esc(e.message || "")} 請允許這個網站儲存資料，或改用一般（非無痕）視窗，再重新整理。</p></div>`; }
})();
function pane0() { document.body.dataset.m = "lyrics"; $$("#mnav button").forEach(b => b.toggleAttribute("aria-current", b.dataset.m === "lyrics")); }
