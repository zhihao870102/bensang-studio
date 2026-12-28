import * as DB from "./store.js?v=1";
import { analyze, brief, forEngine, LANG } from "./lyrics.js?v=1";
import { Mixer, sample, wav, mp3 } from "./audio.js?v=1";
import * as AI from "./engine.js?v=2";
const VERSION = "v2";
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => "&#" + c.charCodeAt() + ";");
const mmss = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
const mem = { get(k, d) { try { return JSON.parse(localStorage["bs." + k]) ?? d; } catch { return d; } }, set(k, v) { try { localStorage["bs." + k] = JSON.stringify(v); } catch { } } };
let tt; const toast = m => { const e = $("#toast"); e.textContent = m; e.classList.add("on"); clearTimeout(tt); tt = setTimeout(() => e.classList.remove("on"), 5200); };
const act = (el, fn) => el && (el.onclick = async ev => { if (el.disabled) return; el.disabled = true; try { await fn(ev); } catch (e) { if (!(e instanceof AI.Stopped)) toast(e.message); } finally { if (el.isConnected) { el.disabled = false; gate(); } } });
const save = b => { const a = document.createElement("a"); a.href = URL.createObjectURL(b.blob); a.download = b.name.replace(/[\\/:*?"<>|]/g, "_"); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 6e4); };
function ask(html, ok) {
  const d = $("#dlg"); d.innerHTML = `${html}<div class="row" style="margin-top:18px"><span class="sp"></span><button value="n">取消</button><button class="go" value="y">${ok}</button></div>`; d.showModal();
  return new Promise(r => { d.returnValue = ""; $$("button[value]", d).forEach(b => b.onclick = () => d.close(b.value)); d.onclose = () => { d.onclose = null; r(d.returnValue === "y"); }; });
}

/* ---------- 狀態 ---------- */
let songs = [], voices = [], S, V, P, right = "style", singing = null;
const TAGS = {
  "類型": { "華語抒情": "mandopop ballad", "流行": "pop", "民謠": "acoustic folk", "搖滾": "pop rock", "R&B": "contemporary r&b", "嘻哈": "hip hop, rap", "城市流行": "city pop, 80s", "電子": "electronic dance pop", "爵士": "jazz", "Lo-fi": "lo-fi chill", "古風": "chinese traditional style, guzheng, dizi" },
  "情緒": { "溫暖": "warm", "傷感": "melancholic", "輕快": "upbeat, cheerful", "激昂": "powerful, anthemic", "慵懶": "laid-back, mellow", "夢幻": "dreamy, atmospheric" },
  "樂器": { "鋼琴": "piano", "木吉他": "acoustic guitar", "電吉他": "electric guitar", "弦樂": "strings", "合成器": "synthesizer", "鼓": "drums", "貝斯": "bass guitar" }
};
const KEYS = ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"], MIX = { full: 1, backing: .85, guide: 0, take: 1, verb: .16, air: 1.5 };
const DEMOS = [
  { title: "末班捷運", hint: "加班後搭末班車回家", tags: ["mandopop ballad", "warm", "piano"], seconds: 60, lyrics: "[Verse 1]\n末班車的燈還亮著\n我把疲倦摺成一張票\n窗外的城市慢慢變小\n耳機裡有人輕輕地笑\n\n[Chorus]\n再晚一點也沒關係\n這條路我自己可以\n風吹過來有你的消息\n我就這樣回到家裡" },
  { title: "陽台的植物", hint: "週末早上的小日子", tags: ["acoustic folk", "upbeat, cheerful", "acoustic guitar"], seconds: 60, lyrics: "[Verse 1]\n星期六的水壺唱著歌\n陽光在磁磚上畫格子\n新的葉子還捲著舌\n好像有話想要說什麼\n\n[Chorus]\n慢慢長慢慢長 不急著開花\n今天的風剛好 我也在發芽\n一杯咖啡放到涼了吧\n有些好事不用馬上抵達" },
  { title: "雨停之後", hint: "騎車經過舊街口", tags: ["city pop, 80s", "laid-back, mellow", "synthesizer"], seconds: 60, lyrics: "[Verse 1]\n雨停在你家的街口\n安全帽還滴著水珠\n便利商店換了招牌\n我差一點認不出來\n\n[Chorus]\n綠燈亮了就往前騎\n後照鏡裡都是過去\n地上的光一片一片\n我從中間慢慢經過" }
];
const blank = () => ({ id: DB.uid(), at: Date.now(), title: "", lyrics: "", style: "", tags: [], lang: "zh", gender: voices[0]?.gender || "female", seconds: 60, bpm: 0, key: "", versions: [], fresh: true });
let st; const touch = () => { S.fresh = false; $("#saved").textContent = "儲存中"; clearTimeout(st); st = setTimeout(flush, 600); };
async function flush() { clearTimeout(st); if (!S || S.fresh) return; try { await DB.put("songs", S); $("#saved").textContent = "已儲存"; if (!songs.includes(S)) { songs.unshift(S); drawLib(); } } catch (e) { toast(e.message); } }
const K = (n, v = V, s = S) => `${s.id}/${v.id}/${n}`;

/* ---------- 長時間工作：一次一件 ---------- */
let busy = null;
async function task(name, fn) {
  if (busy) throw Error(`正在${busy.name}，完成後再試。`);
  const c = new AbortController(); busy = { name, c }; $("#task").hidden = false; gate();
  const note = (t, p) => { $("#tnote").textContent = t; const b = $("#tbar"); b.className = p == null ? "spin" : ""; b.style.width = p == null ? "" : p * 100 + "%"; };
  note(name); $("#tstop").onclick = () => { c.abort(); note("正在取消"); };
  let lock; try { lock = await navigator.wakeLock?.request("screen"); } catch { }
  try { return await fn(note, c.signal); } finally { busy = null; $("#task").hidden = true; lock?.release?.(); gate(); }
}
function gate() {
  $$("[data-busy]").forEach(b => { b.disabled = !!busy || (b.dataset.need === "voice" && !voices.length); });
  $("#export").disabled = !V;
}

/* ---------- 左側：作品與聲音 ---------- */
function drawLib() {
  const el = $("#lib");
  el.innerHTML = `<section><div class="row"><h2>歌曲</h2><span class="sp"></span><button class="ghost" id="nw">新增</button></div>
    ${songs.map(s => `<div class="item" ${s === S ? "data-on" : ""}><button data-s="${s.id}">${esc(s.title || "未命名的歌")}<small>${s.versions.length ? s.versions.length + " 個版本" : "只有歌詞"}</small></button><button class="ghost danger x" data-ds="${s.id}" aria-label="刪除${esc(s.title)}">刪除</button></div>`).join("") || '<p class="dim small" style="padding:4px 8px">寫下第一句就會存在這裡。</p>'}</section>
    <section><div class="row"><h2>我的聲音</h2><span class="sp"></span><button class="ghost" id="nv">錄音</button></div>
    ${voices.map(v => `<div class="item"><button data-v="${v.id}">${esc(v.name)}<small>${v.gender === "male" ? "偏低" : "偏高"}，${v.sec} 秒${v.notes.length ? "，可再錄好一點" : ""}</small><canvas class="print" data-p="${v.id}"></canvas></button><button class="ghost danger x" data-dv="${v.id}" aria-label="刪除${esc(v.name)}">刪除</button></div>`).join("") || '<p class="dim small" style="padding:4px 8px">錄 20 秒清唱，歌就能換成你的聲音。</p>'}</section>
    <p class="dim small" style="padding:26px 8px 0">作品只存在這個瀏覽器，清除瀏覽資料會一起消失，完成的歌記得匯出。<br><br>本嗓 Studio ${VERSION}<br><a href="licenses/">使用的開源專案</a></p>`;
  $("#nw").onclick = async () => { await pick(blank()); if (innerWidth <= 900) pane("lyrics"); $("#ly").focus(); };
  $("#nv").onclick = () => recordVoice();
  $$("[data-s]", el).forEach(b => b.onclick = async () => { await pick(songs.find(s => s.id === b.dataset.s)); if (innerWidth <= 900) pane("lyrics"); });
  $$("[data-ds]", el).forEach(b => act(b, async () => {
    const s = songs.find(x => x.id === b.dataset.ds); if (busy) throw Error("有工作正在進行，完成後再刪。");
    if (!await ask(`<h2>刪除「${esc(s.title || "未命名的歌")}」？</h2><p class="dim">歌詞和所有版本都會刪掉，無法復原。</p>`, "刪除")) return;
    if (s === S) { clearTimeout(st); S = null; } await DB.del("songs", s.id); await DB.audio.delPrefix(s.id + "/"); songs = songs.filter(x => x !== s); if (!S) await pick(songs[0] || blank()); else drawLib();
  }));
  $$("[data-v]", el).forEach(b => b.onclick = () => showVoice(voices.find(v => v.id === b.dataset.v)));
  $$("[data-dv]", el).forEach(b => act(b, async () => {
    const v = voices.find(x => x.id === b.dataset.dv); if (!await ask(`<h2>刪除「${esc(v.name)}」？</h2><p class="dim">錄音會刪掉，已經換好的歌不受影響。</p>`, "刪除")) return;
    await DB.del("voices", v.id); voices = voices.filter(x => x !== v); drawLib(); drawRight();
  }));
  $$("[data-p]", el).forEach(async c => { const v = voices.find(x => x.id === c.dataset.p); try { v.buf ||= await Mixer.load(v.blob); if (c.isConnected && c.clientWidth) Mixer.print(c, v.buf); } catch { } });
}
function showVoice(v) {
  const d = $("#dlg"), u = URL.createObjectURL(v.blob);
  d.innerHTML = `<h2>${esc(v.name)}</h2><div class="stack"><audio controls src="${u}"></audio>${v.notes.map(n => `<p class="note">${esc(n)}</p>`).join("") || '<p class="dim">錄音品質良好。</p>'}<div class="row"><span class="sp"></span><button id="c">關閉</button></div></div>`;
  $("#c").onclick = () => d.close(); d.onclose = () => { d.onclose = null; URL.revokeObjectURL(u); }; d.showModal();
}

/* ---------- 錄下聲音 ---------- */
function recordVoice() {
  const d = $("#dlg"); let rec, blob, on = false, gender = "", hist = [], url;
  d.innerHTML = `<h2>錄下你的聲音</h2><div class="stack"><p class="dim">清唱 15 到 25 秒你熟的歌，不要放伴奏。關掉冷氣風扇，離麥克風約一個手掌，高低音都帶到一點。</p>
    <div class="rec"><canvas id="lv"></canvas><span class="time" id="rt">0:00</span></div>
    <div class="row"><button class="go rb" id="rb">開始錄音</button><button id="ub">上傳音檔</button><input type="file" id="uf" accept="audio/*,video/mp4" hidden></div>
    <div id="af" class="stack" hidden><audio id="pv" controls></audio><label class="f"><span>名稱</span><input id="vn" maxlength="20" value="我的聲音${voices.length ? voices.length + 1 : ""}"></label>
      <div class="row"><span class="dim small">音域</span><div class="seg" id="vg"><button data-g="male" aria-pressed="false">偏低（多數男聲）</button><button data-g="female" aria-pressed="false">偏高（多數女聲）</button></div></div>
      <label class="ck"><input type="checkbox" id="ok"><span>這是我自己的聲音，或聲音的主人已經同意我這樣用。</span></label></div>
    <div class="row"><span class="sp"></span><button id="cl">關閉</button><button class="go" id="sv" hidden>儲存</button></div></div>`;
  d.showModal(); d.onclose = () => { d.onclose = null; if (on) { on = false; rec.stop(); } if (url) URL.revokeObjectURL(url); };
  const cv = $("#lv"), g = cv.getContext("2d"), have = b => { blob = b; if (url) URL.revokeObjectURL(url); $("#pv").src = url = URL.createObjectURL(b); $("#af").hidden = $("#sv").hidden = false; };
  const paint = () => { const r = devicePixelRatio || 1, w = cv.width = cv.clientWidth * r, h = cv.height = cv.clientHeight * r, n = Math.floor(w / (6 * r)); hist.slice(-n).forEach((p, i, a) => { const y = Math.max(3 * r, p * h * .9); g.fillStyle = p > .97 ? "#ffd166" : "#f07060"; g.beginPath(); g.roundRect(w - (a.length - i) * 6 * r, (h - y) / 2, 3.5 * r, y, 2 * r); g.fill(); }); };
  const finish = async () => { on = false; $("#rb").textContent = "重新錄音"; $("#rb").classList.remove("on"); have(await rec.stop()); };
  act($("#rb"), async () => {
    if (on) return finish(); P?.stop(); rec = new Mixer.Recorder(); await rec.open(); await rec.start(); on = true; hist = []; $("#af").hidden = $("#sv").hidden = true; $("#rb").textContent = "停止"; $("#rb").classList.add("on");
    const t = setInterval(() => { if (!on) return clearInterval(t); hist.push(rec.level()); paint(); $("#rt").textContent = mmss(rec.sec); if (rec.sec > 35) finish(); }, 50);
  });
  $("#ub").onclick = () => $("#uf").click(); $("#uf").onchange = e => e.target.files[0] && have(e.target.files[0]);
  $$("#vg button").forEach(b => b.onclick = () => { gender = b.dataset.g; $$("#vg button").forEach(x => x.setAttribute("aria-pressed", x === b)); });
  $("#cl").onclick = () => d.close();
  act($("#sv"), async () => {
    if (!gender) throw Error("請選擇音域，作曲時會用它決定歌的高低。"); if (!$("#ok").checked) throw Error("請先勾選同意事項。");
    const r = await sample(await Mixer.load(blob)), v = { id: DB.uid(), at: Date.now(), name: $("#vn").value.trim() || "我的聲音", gender, ...r };
    await DB.put("voices", v); voices.unshift(v); mem.set("voice", v.id); if (S.fresh || !S.versions.length) S.gender = gender; d.close(); drawLib(); drawRight(); toast(r.notes[0] || `已儲存「${v.name}」。`);
  });
}

/* ---------- 歌詞 ---------- */
const COL = ["#f0a090", "#8cc4f0", "#93d3a5", "#c5b5f5", "#ecd47a", "#e79cc4", "#7dd0c6", "#d8b08a"];
function gutter() {
  const r = analyze($("#ly").value), c = {}; r.forEach(x => x.r && (c[x.r] = (c[x.r] || 0) + 1)); const o = Object.keys(c).filter(k => c[k] > 1).sort((a, b) => c[b] - c[a]);
  $("#gut").innerHTML = r.map(x => x.n ? `<div><span>${x.n}</span><b style="${o.includes(x.r) ? "background:" + COL[o.indexOf(x.r) % 8] : "color:var(--dim)"}">${x.r}</b></div>` : "<div></div>").join("") + "<div></div><div></div>"; $("#gut").scrollTop = $("#ly").scrollTop;
}
function setupLyrics() {
  $("#secs").innerHTML = [["主歌", "Verse"], ["導歌", "Pre-Chorus"], ["副歌", "Chorus"], ["橋段", "Bridge"], ["間奏", "Instrumental"], ["尾奏", "Outro"]].map(([n, t]) => `<button class="ghost" data-t="${t}">＋${n}</button>`).join("") + '<span class="sp"></span><button id="ai">幫我寫</button>';
  const ta = $("#ly"); let gt; ta.oninput = () => { S.lyrics = ta.value; touch(); clearTimeout(gt); gt = setTimeout(gutter, 120); }; ta.onscroll = () => $("#gut").scrollTop = ta.scrollTop;
  $$("#secs [data-t]").forEach(b => b.onclick = () => {
    const t = b.dataset.t, head = `[${t === "Verse" ? "Verse " + ((ta.value.match(/\[Verse/g) || []).length + 1) : t}]\n`, at = ta.selectionEnd, pre = ta.value.slice(0, at);
    ta.setRangeText((!pre.trim() || pre.endsWith("\n\n") ? "" : pre.endsWith("\n") ? "\n" : "\n\n") + head, at, at, "end"); ta.focus(); ta.oninput();
  });
  $("#ai").onclick = () => {
    const d = $("#dlg"), b = mem.get("brief", { theme: "", mood: "" });
    d.innerHTML = `<h2>幫我寫歌詞</h2><div class="stack"><p class="dim">填好後會產生一段指令，貼到 Claude 等 AI 對話，再把寫好的歌詞貼回來。</p><label class="f"><span>這首歌在說什麼</span><textarea id="bt" rows="3" maxlength="800" placeholder="加班後一個人搭末班捷運回家，路上想起小時候">${esc(b.theme)}</textarea></label><label class="f"><span>情緒</span><input id="bm" maxlength="100" placeholder="疲憊但有一點溫柔" value="${esc(b.mood)}"></label><pre class="pr" id="bp" hidden></pre><div class="row"><span class="sp"></span><button id="bx">關閉</button><button class="go" id="bc">複製指令</button></div></div>`;
    d.showModal(); $("#bx").onclick = () => d.close();
    act($("#bc"), async () => {
      const q = { theme: $("#bt").value.trim(), mood: $("#bm").value.trim() }; if (!q.theme) throw Error("請先寫下這首歌在說什麼。"); mem.set("brief", q);
      const t = brief({ ...q, style: Object.values(TAGS).flatMap(m => Object.entries(m)).filter(([, v]) => S.tags.includes(v)).map(([n]) => n).join("、"), seconds: S.seconds, lang: S.lang }); $("#bp").textContent = t; $("#bp").hidden = false;
      try { await navigator.clipboard.writeText(t); } catch { getSelection().selectAllChildren($("#bp")); throw Error("瀏覽器不讓網頁複製，已幫你選取，請按 Ctrl+C。"); } toast("已複製，貼到 AI 對話就會寫好歌詞。");
    });
  };
  $("#title").oninput = e => { S.title = e.target.value; touch(); };
}

/* ---------- 右側面板 ---------- */
function setRight(r) { right = r; $$("[data-r]").forEach(b => b.setAttribute("aria-selected", b.dataset.r === r)); drawRight(); }
function pane(m) { document.body.dataset.m = m; $$("#mnav button").forEach(b => b.toggleAttribute("aria-current", b.dataset.m === m)); if (["style", "voice", "mix"].includes(m)) setRight(m); if (m === "lib") drawLib(); }
function drawRight() { ({ style: rStyle, voice: rVoice, mix: rMix })[right](); gate(); }
function rStyle() {
  const s = S;
  $("#panel").innerHTML = `<div class="stack">${Object.entries(TAGS).map(([g, m]) => `<div><span class="dim small">${g}</span><div class="chips">${Object.entries(m).map(([n, v]) => `<button data-tag="${esc(v)}" aria-pressed="${s.tags.includes(v)}">${n}</button>`).join("")}</div></div>`).join("")}
    <label class="f"><span>補充描述（用英文效果較好）</span><input id="sty" maxlength="300" value="${esc(s.style)}" placeholder="slow build, emotional chorus"></label>
    <div class="row"><span class="dim small">歌手音域</span><div class="seg" id="gd"><button data-g="male">偏低</button><button data-g="female">偏高</button></div></div>
    <label class="f"><span>長度<b id="lo"></b></span><input type="range" id="ln" min="20" max="240" step="10" value="${s.seconds}"></label>
    <details ${s.bpm || s.key || s.lang !== "zh" ? "open" : ""}><summary>速度、調性、語言</summary><div class="stack"><div class="two"><label class="f"><span>速度 BPM</span><input type="number" id="bpm" min="40" max="220" placeholder="自動" value="${s.bpm || ""}"></label><label class="f"><span>調性</span><select id="key"><option value="">自動</option>${KEYS.flatMap(k => [[k + " major", k + " 大調"], [k + " minor", k + " 小調"]]).map(([v, n]) => `<option value="${v}" ${v === s.key ? "selected" : ""}>${n}</option>`).join("")}</select></label></div><label class="f"><span>演唱語言</span><select id="lang">${Object.entries(LANG).map(([v, n]) => `<option value="${v}" ${v === s.lang ? "selected" : ""}>${n}</option>`).join("")}</select></label></div></details>
    ${voices.length ? `<label class="ck"><input type="checkbox" id="auto" ${mem.get("auto", true) ? "checked" : ""}><span>完成後接著換成我的聲音</span></label>` : ""}
    <button class="go" id="gen" data-busy style="width:100%">${s.versions.length ? "再生成一個版本" : "生成歌曲"}</button>
    <p class="dim small">作曲由 Hugging Face 的免費線上模型進行，歌詞和曲風會傳過去。${AI.account() ? "" : "沒登入時，一天的額度大約只夠做一次。"}</p></div>`;
  $$("[data-tag]").forEach(b => b.onclick = () => { const v = b.dataset.tag, h = s.tags.includes(v); s.tags = h ? s.tags.filter(x => x !== v) : [...s.tags, v]; b.setAttribute("aria-pressed", !h); touch(); });
  const gd = () => $$("#gd button").forEach(b => b.setAttribute("aria-pressed", b.dataset.g === s.gender)); gd(); $$("#gd button").forEach(b => b.onclick = () => { s.gender = b.dataset.g; gd(); touch(); });
  const lo = () => $("#lo").textContent = mmss(s.seconds); lo(); $("#ln").oninput = e => { s.seconds = +e.target.value; lo(); touch(); };
  $("#sty").oninput = e => { s.style = e.target.value; touch(); }; $("#key").onchange = e => { s.key = e.target.value; touch(); }; $("#lang").onchange = e => { s.lang = e.target.value; touch(); };
  $("#bpm").onchange = e => { const v = +e.target.value; s.bpm = v ? Math.max(40, Math.min(220, Math.round(v))) : 0; e.target.value = s.bpm || ""; touch(); };
  if ($("#auto")) $("#auto").onchange = e => mem.set("auto", e.target.checked);
  act($("#gen"), generate);
}
async function generate() {
  const s = S; if (!s.lyrics.trim()) throw Error("先寫幾句歌詞再生成。"); if (!s.tags.length && !s.style.trim()) throw Error("請至少選一個類型。");
  const prompt = [...s.tags, s.style.trim(), s.gender + " vocal, clear lead vocal, solo singer", s.bpm && s.bpm + " bpm", s.key].filter(Boolean).join(", "), chain = voices.length && mem.get("auto", true);
  await flush(); navigator.storage?.persist?.();
  await task("作曲", async (note, sig) => {
    const blob = await AI.compose({ prompt, lyrics: s.lang === "zh" || s.lang === "yue" ? forEngine(s.lyrics.trim()) : s.lyrics.trim(), seconds: s.seconds }, note, sig), buf = await Mixer.load(blob);
    const v = { id: DB.uid(), at: Date.now(), sec: buf.duration, stems: false, takes: [], mix: { ...MIX } };
    await DB.audio.put(K("full", v, s), blob); s.versions.push(v); await DB.put("songs", s); if (S === s) { await pickVer(v); drawLib(); drawRight(); }
    if (chain) { const vo = voices.find(x => x.id === mem.get("voice")) || voices[0]; await convertTo(s, v, vo, 0, 30, note, sig); }
  });
  toast(chain ? "完成了，按播放聽聽看。" : "作曲完成，按播放聽聽看。");
}
async function stems(s, v, note, sig) {
  if (v.stems) return;
  const b = await Mixer.load(await DB.audio.get(K("full", v, s))), L = b.getChannelData(0).slice(), R = b.getChannelData(b.numberOfChannels > 1 ? 1 : 0).slice();
  const [vl, vr] = await AI.separate(L, R, note, sig); await DB.audio.put(K("vocals", v, s), wav([vl, vr], 44100)); v.stems = true; await DB.put("songs", s);
}
async function convertTo(s, v, vo, shift, steps, note, sig) {
  await stems(s, v, note, sig);
  const b = await Mixer.load(await DB.audio.get(K("vocals", v, s))), a = b.getChannelData(0), c = b.getChannelData(1), m = Float32Array.from(a, (x, i) => (x + c[i]) / 2);
  const x = await AI.convert(m, 44100, vo.blob, { shift, steps }, note, sig), t = { id: DB.uid(), at: Date.now(), kind: "ai", name: vo.name, shift };
  await DB.audio.put(K(t.id, v, s), wav([x], 44100)); v.takes.push(t); v.sel = t.id; await DB.put("songs", s); if (S === s) { await pickVer(v); setRight("mix"); }
}
function rVoice() {
  $("#panel").innerHTML = `<div class="stack"><h2>換成我的聲音</h2>${voices.length ? `<label class="f"><span>用哪個聲音</span><select id="vo">${voices.map(v => `<option value="${v.id}" ${v.id === mem.get("voice") ? "selected" : ""}>${esc(v.name)}</option>`).join("")}</select></label>
      <label class="f"><span>音高</span><select id="sh"><option value="0">維持原本音高</option><option value="-12">人聲低八度</option><option value="12">人聲高八度</option></select></label><label class="ck"><input type="checkbox" id="fine"><span>細緻模式，較慢也較耗額度</span></label>
      <button class="go" id="cv" data-busy style="width:100%">開始換聲</button><p class="dim small">你的錄音和這首歌的人聲會傳到 Hugging Face 上由 Seed-VC 作者架設的公開服務處理，再傳回來。</p><p class="dim small">歌的音域離你平常唱的太遠就會不像，可以先試八度，或改「歌手音域」重新生成。</p>` : `<p class="dim">先錄一段 20 秒的清唱。</p><button class="go" id="rv">錄下我的聲音</button>`}
    <details open><summary>跟著伴奏親自唱</summary><div class="stack"><p class="dim small">請戴耳機，否則伴奏會錄進人聲裡。錄音不會上傳。</p><div class="row"><button class="rb" id="sg" data-busy>從頭開始唱</button><span class="time" id="sgt"></span></div></div></details></div>`;
  if ($("#rv")) $("#rv").onclick = recordVoice; if ($("#vo")) $("#vo").onchange = e => mem.set("voice", e.target.value);
  act($("#cv"), async () => { if (!V) throw Error("這首歌還沒生成，請先到「曲風」生成。"); const s = S, v = V, vo = voices.find(x => x.id === $("#vo").value), sh = +$("#sh").value, n = $("#fine").checked ? 50 : 30; await task("換聲", (note, sig) => convertTo(s, v, vo, sh, n, note, sig)); toast("換好了，按播放聽聽看。"); });
  act($("#sg"), async () => {
    if (singing) return endSing(true); if (!V) throw Error("這首歌還沒生成，請先到「曲風」生成。"); if (!V.stems) await task("取出伴奏", (note, sig) => stems(S, V, note, sig));
    P?.stop(); const bk = await backing(V), rec = new Mixer.Recorder(); await rec.open(); await rec.start(); const bp = new Mixer.Player({ backing: bk, v: { backing: .9 } }); await bp.play();
    singing = { rec, bp, s: S, v: V, lag: Math.min(9, bp.t0 - rec.t0 + (Mixer.ac().outputLatency || Mixer.ac().baseLatency || 0)) }; if ($("#sg")) { $("#sg").textContent = "唱完了"; $("#sg").classList.add("on"); }
    const t = setInterval(() => { if (!singing) return clearInterval(t); if ($("#sgt")) $("#sgt").textContent = `${mmss(bp.now)} / ${mmss(bp.dur)}`; if (bp.now >= bp.dur - .05) { clearInterval(t); endSing(true).catch(e => toast(e.message)); } }, 200);
  });
}
async function endSing(keep) {
  const { rec, bp, lag, s, v } = singing; singing = null; bp.stop(); const b = await rec.stop(); if (!keep) return;
  const t = { id: DB.uid(), at: Date.now(), kind: "live", name: "親自唱", shift: 0, offset: -lag, off0: -lag }; await DB.audio.put(K(t.id, v, s), b); v.takes.push(t); v.sel = t.id; await DB.put("songs", s); if (S === s) await pickVer(v); setRight("mix"); toast("錄好了。對不上拍子時，調整「對拍」。");
}
async function backing(v) {
  const [f, a] = await Promise.all([DB.audio.get(K("full", v)).then(Mixer.load), DB.audio.get(K("vocals", v)).then(Mixer.load)]), o = Mixer.ac().createBuffer(2, f.length, 44100);
  for (let k = 0; k < 2; k++) { const x = f.getChannelData(Math.min(k, f.numberOfChannels - 1)), y = a.getChannelData(k), z = o.getChannelData(k); for (let i = 0; i < z.length; i++) z[i] = x[i] - (y[i] || 0); }
  return o;
}
function rMix() {
  if (!V) return $("#panel").innerHTML = '<p class="dim">生成歌曲後，在這裡調整人聲和伴奏。</p>';
  const t = P?.take, v = V.mix, line = (k, n, mx, step = .01, mn = 0) => `<div class="ch ${k}"><span>${esc(n)}</span>${["take", "backing", "guide"].includes(k) ? `<button class="m" data-mu="${k}" aria-pressed="false" aria-label="${esc(n)}靜音">靜音</button>` : "<span></span>"}<input type="range" data-k="${k}" min="${mn}" max="${mx}" step="${step}" value="${v[k]}" aria-label="${esc(n)}"><output></output></div>`;
  $("#panel").innerHTML = t ? `<div>${line("take", t.name, 1.5)}${line("backing", "伴奏", 1.5)}${line("guide", "AI 原唱", 1.5)}${line("verb", "殘響", .6)}${line("air", "亮度", 8, .5, -6)}<div class="ch"><span>對拍</span><span></span><input type="range" id="of" min="${(t.off0 || 0) - .3}" max="${(t.off0 || 0) + .3}" step="0.005" value="${t.offset || 0}" aria-label="對拍"><output id="oo"></output></div></div>
    <p class="dim small" style="margin-top:10px">「AI 原唱」開一點點，可以當和聲墊在後面。</p><div class="row" style="margin-top:14px"><button id="rs">恢復預設</button><button class="ghost danger" id="dt">刪除這軌人聲</button></div>`
    : `<div>${line("full", "整首歌", 1.5)}</div><p class="dim small" style="margin-top:10px">換成自己的聲音後，就能分開調人聲、伴奏和殘響。</p>`;
  $("#panel").insertAdjacentHTML("beforeend", '<button class="ghost danger" id="dvr" style="margin-top:26px">刪除這個版本</button>'); act($("#dvr"), () => dropVer());
  const mute = {}, fmt = (k, x) => k === "air" ? (x > 0 ? "+" : "") + x + " dB" : Math.round(x * 100) + "%", ap = k => { P.set.v[k] = mute[k] ? 0 : v[k]; P.tune(); };
  Object.keys(MIX).forEach(k => P && (P.set.v[k] = v[k]));
  $$("[data-k]").forEach(r => { const k = r.dataset.k, f = () => { v[k] = +r.value; r.nextElementSibling.textContent = fmt(k, v[k]); ap(k); }; f(); r.oninput = () => { f(); touch(); }; });
  $$("[data-mu]").forEach(b => b.onclick = () => { const k = b.dataset.mu; mute[k] = !mute[k]; b.setAttribute("aria-pressed", mute[k]); ap(k); });
  const of = $("#of"); if (of) { const f = () => $("#oo").textContent = Math.round((of.value - (t.off0 || 0)) * 1000) + " ms"; f(); of.oninput = f; of.onchange = () => { t.offset = P.set.offset = +of.value; P.peaks = null; P.restart(); touch(); }; }
  if ($("#rs")) $("#rs").onclick = () => { Object.assign(v, MIX); touch(); rMix(); };
  act($("#dt"), async () => { if (!await ask("<h2>刪除這軌人聲？</h2><p class='dim'>無法復原。</p>", "刪除")) return; V.takes = V.takes.filter(x => x !== t); V.sel = V.takes.at(-1)?.id; await DB.audio.delPrefix(K(t.id)); await DB.put("songs", S); await pickVer(V); drawRight(); });
}

/* ---------- 下方播放區 ---------- */
let ticket = 0, dropVer;
async function pickVer(v) {
  const me = ++ticket; P?.stop(); P = null; V = v; const dk = $("#dock"); gate(); if (!v) { dk.hidden = true; return; }
  const t = v.takes.find(x => x.id === v.sel) || null, set = { v: { ...v.mix }, offset: t?.offset || 0 };
  dk.hidden = false; dk.innerHTML = `<div class="top row"><div class="seg">${S.versions.map((x, i) => `<button data-ver="${x.id}" aria-pressed="${x === v}">版本 ${i + 1}</button>`).join("")}</div><label class="row"><span class="dim small">主唱</span><select id="tk" style="width:auto"><option value="">AI 歌手</option>${v.takes.map(x => `<option value="${x.id}" ${x === t ? "selected" : ""}>${esc(x.name)}${x.shift ? (x.shift > 0 ? "（高八度）" : "（低八度）") : ""}　${new Date(x.at).toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit" })}</option>`).join("")}</select></label><span class="sp"></span><span class="time" id="tm"></span></div><button class="go play" id="pl" aria-label="播放" disabled></button><canvas id="wave" role="slider" tabindex="0" aria-label="播放位置"></canvas>`;
  $$("[data-ver]").forEach(b => b.onclick = async () => { await pickVer(S.versions.find(x => x.id === b.dataset.ver)); drawRight(); });
  $("#tk").onchange = async e => { v.sel = e.target.value; touch(); await pickVer(v); drawRight(); };
  dropVer = async () => { if (busy) throw Error("有工作正在進行，完成後再刪。"); if (!await ask("<h2>刪除這個版本？</h2><p class='dim'>這個版本的換聲和錄音也會刪掉，無法復原。</p>", "刪除")) return; const s = S; s.versions = s.versions.filter(x => x !== v); await DB.audio.delPrefix(`${s.id}/${v.id}/`); await DB.put("songs", s); await pickVer(s.versions.at(-1)); drawLib(); drawRight(); };
  try {
    if (t) { [set.backing, set.guide, set.take] = await Promise.all([backing(v), DB.audio.get(K("vocals", v)).then(Mixer.load), DB.audio.get(K(t.id, v)).then(Mixer.load)]); } else set.full = await Mixer.load(await DB.audio.get(K("full", v)));
  } catch (e) { if (me === ticket) toast("這個版本的音檔讀不出來，可能被瀏覽器清掉了。"); return; }
  if (me !== ticket) return;
  P = new Mixer.Player(set); P.take = t; $("#pl").disabled = false; act($("#pl"), async () => P.on ? P.stop() : P.play());
  const cv = $("#wave"), g = cv.getContext("2d"); let icon = null;
  const peak = (buf, off, n) => { const a = buf.getChannelData(0), sr = buf.sampleRate, q = P.dur / n; return Float32Array.from({ length: n }, (_, i) => { let m = 0; const s0 = Math.floor((i * q - off) * sr), e = Math.min(a.length, s0 + q * sr); for (let k = Math.max(0, s0); k < e; k += 12) m = Math.max(m, Math.abs(a[k])); return m; }); };
  const me2 = P; (function tick() {
    if (P !== me2 || !cv.isConnected) return; const d = devicePixelRatio || 1, W = cv.clientWidth * d, H = cv.clientHeight * d, n = Math.max(1, Math.floor(cv.clientWidth / 4));
    if (cv.width !== W || cv.height !== H || !P.peaks) { cv.width = W; cv.height = H; P.peaks = t ? [peak(set.take, set.offset, n), peak(set.backing, 0, n)] : [peak(set.full, 0, n)]; }
    if (P.on && P.now >= P.dur - .02) { P.stop(); P.pos = 0; }
    if (icon !== P.on) { icon = P.on; $("#pl").innerHTML = icon ? '<svg viewBox="0 0 24 24"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>'; $("#pl").setAttribute("aria-label", icon ? "暫停" : "播放"); }
    g.clearRect(0, 0, W, H); const pos = P.now / P.dur, rows = P.peaks.length;
    P.peaks.forEach((pk, r) => { const cy = H * (r + .5) / rows, c = t ? (r ? "#6fb7a8" : "#f07060") : "#aa98ec"; pk.forEach((m, i) => { const h = Math.max(1.5 * d, m * H / rows * .92); g.globalAlpha = i / n < pos ? 1 : .38; g.fillStyle = c; g.fillRect(i * 4 * d, cy - h / 2, 2.6 * d, h); }); }); g.globalAlpha = 1; g.fillStyle = "#f3f2f5"; g.fillRect(pos * W - d / 2, 0, 1.5 * d, H);
    const s = `${mmss(P.now)} / ${mmss(P.dur)}`; if ($("#tm").textContent !== s) { $("#tm").textContent = s; cv.setAttribute("aria-valuemax", Math.round(P.dur)); cv.setAttribute("aria-valuenow", Math.round(P.now)); } requestAnimationFrame(tick);
  })();
  cv.onpointerdown = e => { cv.setPointerCapture(e.pointerId); const f = x => P.seek(x.offsetX / cv.clientWidth * P.dur); f(e); cv.onpointermove = f; cv.onpointerup = cv.onpointercancel = () => cv.onpointermove = null; };
  cv.onkeydown = e => { const k = { ArrowLeft: -5, ArrowRight: 5 }[e.key]; if (k) { P.seek(P.now + k); e.preventDefault(); } };
}
addEventListener("keydown", e => { if (e.code === "Space" && P && !e.target.closest("input,textarea,select,button,dialog,summary")) { e.preventDefault(); $("#pl").click(); } });

$("#export").onclick = () => {
  const d = $("#dlg"), n = S.title.trim() || "未命名的歌";
  d.innerHTML = `<h2>匯出「${esc(n)}」</h2><div class="stack"><p class="dim">會照目前的混音輸出。</p><div class="row"><button class="go" id="e3">下載 MP3</button><button id="ew">下載 WAV</button>${V.stems ? '<button id="eb">只要伴奏 WAV</button>' : ""}</div><p class="dim small">分享時建議註明這首歌有用 AI 製作。</p><div class="row"><span class="sp"></span><button id="ec">關閉</button></div></div>`; d.showModal(); $("#ec").onclick = () => d.close();
  act($("#e3"), async () => { const ch = await Mixer.render(P.set), b = await mp3(ch, 44100, p => $("#e3") && ($("#e3").textContent = `轉檔 ${Math.round(p * 100)}%`)); save({ blob: b, name: n + ".mp3" }); if ($("#e3")) $("#e3").textContent = "下載 MP3"; });
  act($("#ew"), async () => save({ blob: wav(await Mixer.render(P.set), 44100), name: n + ".wav" }));
  act($("#eb"), async () => { const b = await backing(V); save({ blob: wav([b.getChannelData(0), b.getChannelData(1)], 44100), name: n + "_伴奏.wav" }); });
};

/* ---------- 切換歌曲、帳號、歡迎、教學 ---------- */
async function pick(s) {
  if (singing) await endSing(false); await flush(); S = s; if (!s.fresh) mem.set("song", s.id); $("#title").value = s.title; $("#ly").value = s.lyrics; $("#ly").scrollTop = 0; $("#saved").textContent = ""; gutter(); drawLib(); await pickVer(s.versions.at(-1)); drawRight();
}
function drawAcct() {
  const a = AI.account(), b = $("#acct"); b.textContent = a ? a.name : "登入";
  b.onclick = async () => {
    if (a) { if (await ask(`<h2>${esc(a.name)}</h2><p class="dim">已用你的 Hugging Face 帳號計算每日免費額度。登出不會刪掉作品。</p>`, "登出")) { AI.logout(); drawAcct(); drawRight(); } return; }
    if (await ask(`<h2>登入拿更多免費額度</h2><div class="stack"><p>作曲和換聲用的是 Hugging Face 的免費共用顯示卡，每人每天有上限。沒登入一天約 2 分鐘運算時間，免費帳號約 5 分鐘，不需要信用卡。</p><p class="dim">本嗓只會看到你的帳號名稱，看不到密碼，也不能動你的檔案。</p>${AI.canLogin ? "" : '<p class="note">這個網址不是正式網站，無法登入。</p>'}</div>`, "前往登入") && AI.canLogin) { await flush(); await AI.login(); }
  };
}
function welcome() {
  const w = $("#welcome"); w.hidden = false;
  w.innerHTML = `<div class="in"><canvas id="wv" aria-hidden="true"></canvas><h1>寫一首歌，用你自己的聲音唱</h1><p class="lead">寫下歌詞、選好曲風，AI 會作曲和伴奏。再錄 20 秒清唱，整首歌就換成你的嗓音。</p><div class="row"><button class="go" id="w1">開始寫歌</button><button class="alt" id="w2">先錄我的聲音</button></div><p class="dim" style="margin-top:40px">或從一段歌詞開始</p><div class="demos">${DEMOS.map((d, i) => `<button data-d="${i}"><b>${d.title}</b><span>${d.hint}</span></button>`).join("")}</div></div>`;
  const c = $("#wv"), g = c.getContext("2d"), still = matchMedia("(prefers-reduced-motion:reduce)").matches; (function f(t) { if (w.hidden) return; const d = devicePixelRatio || 1, W = c.width = c.clientWidth * d, H = c.height = c.clientHeight * d, n = Math.floor(W / (9 * d)); for (let i = 0; i < n; i++) { const u = i / n, a = Math.sin(u * 3.14) ** 1.5 * (.25 + .75 * Math.abs(Math.sin(i * .37 + t / 1400) * Math.cos(i * .13 - t / 2300))), h = Math.max(3 * d, a * H * .95); g.fillStyle = `rgb(${240 - 70 * u},${112 + 40 * u},${96 + 140 * u})`; g.beginPath(); g.roundRect(i * 9 * d, (H - h) / 2, 5 * d, h, 2.5 * d); g.fill(); } if (!still) requestAnimationFrame(f); })(0);
  const go = () => { w.hidden = true; mem.set("seen", 1); };
  $("#w1").onclick = () => { go(); $("#ly").focus(); if (!mem.get("toured")) tour(); }; $("#w2").onclick = () => { go(); recordVoice(); };
  $$("[data-d]", w).forEach(b => b.onclick = async () => { const { hint, ...d } = DEMOS[b.dataset.d]; go(); await pick({ ...blank(), ...structuredClone(d) }); touch(); if (!mem.get("toured")) tour(); });
}
function tour() {
  mem.set("toured", 1); const small = innerWidth <= 900;
  const steps = [["lyrics", ".ed", "一行寫一句。右邊的數字是字數，同色的韻腳代表押韻。"], ["style", small ? "#panel" : "#right", "選類型、情緒和長度，最下面按「生成歌曲」，大約等一兩分鐘。"], [small ? "lib" : "", "#lib section:last-of-type", "在這裡錄下 20 秒清唱。之後的歌都能換成你的聲音。"], ["voice", small ? "#panel" : "#right", "「換聲」把 AI 歌手換成你，也可以跟著伴奏親自唱。"], ["", "#export", "滿意後按「匯出」下載 MP3。作品只存在這個瀏覽器，記得下載備份。"]];
  let i = 0; const sp = $("#spot"), tip = $(".tip", sp);
  const show = () => {
    const [m, q, t] = steps[i]; if (m) { if (small) pane(m); else if (["style", "voice"].includes(m)) setRight(m); }
    const r = $(q).getBoundingClientRect(), p = 4; sp.hidden = false; for (const [k, v] of Object.entries({ x: r.left - p, y: r.top - p, w: r.width + 2 * p, h: r.height + 2 * p })) sp.style.setProperty("--" + k, v + "px");
    tip.innerHTML = `<p>${t}</p><div class="row"><span class="dim small">${i + 1} / ${steps.length}</span><span class="sp"></span><button class="ghost" id="ts">跳過</button><button class="go" id="tn">${i === steps.length - 1 ? "完成" : "下一步"}</button></div>`;
    const b = tip.getBoundingClientRect(), side = r.left > innerWidth / 2 ? r.left - b.width - 16 : r.right + 16, inside = side < 8 || side + b.width > innerWidth - 8;
    tip.style.left = Math.max(12, Math.min(innerWidth - b.width - 12, inside ? r.left + r.width / 2 - b.width / 2 : side)) + "px"; tip.style.top = Math.max(12, Math.min(innerHeight - b.height - 12, inside && r.height < 200 ? r.bottom + 14 : r.top + Math.min(r.height / 2, 200))) + "px";
    $("#ts").onclick = end; $("#tn").onclick = () => ++i < steps.length ? show() : end(); $("#tn").focus();
  }, end = () => { sp.hidden = true; if (small) pane("lyrics"); else setRight("style"); }; show();
}
$("#tour").onclick = tour;
$$("[data-r]").forEach(b => b.onclick = () => setRight(b.dataset.r)); $$("#mnav button").forEach(b => b.onclick = () => pane(b.dataset.m));
addEventListener("beforeunload", e => { if (busy) e.preventDefault(); }); addEventListener("visibilitychange", () => document.hidden && flush());

(async () => {
  const msg = await AI.finishLogin();
  if (!self.crossOriginIsolated && navigator.serviceWorker && isSecureContext && !sessionStorage.getItem("bs.sw")) try { sessionStorage.setItem("bs.sw", 1); await navigator.serviceWorker.register("sw.js"); await navigator.serviceWorker.ready; if (!msg) return location.reload(); } catch { }
  drawAcct(); setupLyrics();
  try { [songs, voices] = await Promise.all([DB.all("songs"), DB.all("voices")]); } catch (e) { toast(e.message); }
  $$("[data-r]").forEach(b => b.setAttribute("aria-selected", b.dataset.r === right)); pane("lyrics"); await pick(songs.find(s => s.id === mem.get("song")) || songs[0] || blank());
  if (!songs.length && !mem.get("seen")) welcome(); if (msg) toast(msg);
})();
