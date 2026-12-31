/* 線上模型（Hugging Face 免費共用顯示卡）與本機分離人聲 */
import { Client, handle_file } from "../lib/vendor.js?v=1";
import { wav, chunks } from "./audio.js?v=8";
const COMPOSE = "victor/ace-step-jam", VOICE = "Plachta/Seed-VC";
const SITE = "https://zhihao870102.github.io/bensang-studio/", BASE = new URL("../", import.meta.url).href;

/* ---------- 登入 Hugging Face：只要求看得到帳號名稱，用來計算每個人自己的免費額度 ---------- */
const KEY = "bs.hf", b64 = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const account = () => { try { const a = JSON.parse(localStorage[KEY]); return a.exp > Date.now() + 60000 ? a : null; } catch { return null; } };
export const logout = () => { try { localStorage.removeItem(KEY); } catch { } };
export const canLogin = location.href.startsWith(SITE);
export async function login() {
  const ver = b64(crypto.getRandomValues(new Uint8Array(32))), state = b64(crypto.getRandomValues(new Uint8Array(16)));
  sessionStorage.setItem("bs.pkce", JSON.stringify({ ver, state }));
  const ch = b64(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ver)));
  location.href = "https://huggingface.co/oauth/authorize?" + new URLSearchParams({ client_id: SITE + ".well-known/oauth-cimd", redirect_uri: SITE, response_type: "code", scope: "openid profile", state, code_challenge: ch, code_challenge_method: "S256" });
}
export async function finishLogin() {
  const q = new URLSearchParams(location.search); if (!q.has("code") && !q.has("error")) return "";
  history.replaceState(0, "", location.pathname);
  let p; try { p = JSON.parse(sessionStorage.getItem("bs.pkce")); sessionStorage.removeItem("bs.pkce"); } catch { }
  if (q.has("error")) return "沒有完成登入。";
  if (!p || p.state !== q.get("state")) return "登入逾時，請再試一次。";
  try {
    const r = await fetch("https://huggingface.co/oauth/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: SITE + ".well-known/oauth-cimd", grant_type: "authorization_code", code: q.get("code"), redirect_uri: SITE, code_verifier: p.ver }) });
    if (!r.ok) throw 0; const t = await r.json();
    const u = await fetch("https://huggingface.co/oauth/userinfo", { headers: { Authorization: "Bearer " + t.access_token } }).then(x => x.json());
    localStorage.setItem(KEY, JSON.stringify({ token: t.access_token, name: u.preferred_username || u.name || "已登入", exp: Date.now() + (t.expires_in || 3600) * 1000 }));
    return "已登入，每天的免費額度變多了。";
  } catch { return "Hugging Face 沒有回應，登入沒有完成，請再試一次。"; }
}

/* ---------- 呼叫線上模型 ---------- */
export class Quota extends Error { }
export class Stopped extends Error { }
export class Down extends Error { }
const halt = sig => { if (sig.aborted) throw new Stopped(); };
/* 讓不理會取消的等待也能取消，並加上時間上限 */
const race = (p, sig, sec) => { let t, f; return Promise.race([p, new Promise((_, no) => { f = () => no(new Stopped()); sig.addEventListener("abort", f); t = setTimeout(() => no(Error("time out: no response")), sec * 1000); })]).finally(() => { clearTimeout(t); sig.removeEventListener("abort", f); }); };
const took = (k, v) => { try { const o = JSON.parse(localStorage["bs.took"] || "{}"); if (v) { o[k] = v; localStorage["bs.took"] = JSON.stringify(o); } return o[k]; } catch { } };
function plain(e, who) {
  const m = String(e?.message || e?.title || e || "");
  if (/quota/i.test(m)) {
    const w = m.match(/(?:try again in|in)\s+(\d+):(\d\d):(\d\d)/i), t = w && (+w[1] ? `約 ${+w[1]} 小時 ${+w[2]} 分後` : `約 ${Math.max(1, +w[2])} 分鐘後`);
    const n = m.match(/(\d+)s\s+requested\s+vs\.?\s+(\d+)s\s+left/i), me = account();
    return new Quota((me ? "你今天的免費額度用完了" : "沒登入的免費次數用完了") + (n ? `（這一步要 ${n[1]} 秒，只剩 ${n[2]} 秒）` : "") + `，${t || "24 小時內"}恢復。` + (me ? "作品都還在，到時再按一次就好。" : "登入免費的 Hugging Face 帳號，現在就能繼續。"));
  }
  if (/no gpu (?:is |was )?(?:currently )?available|currently busy|too many requests|queue is full/i.test(m)) return new Down(`${who}用的免費顯示卡現在都有人在用，沒有排到。請過幾分鐘再按一次，歌詞和作品都還在。`);
  if (!navigator.onLine) return new Down(`這台裝置現在沒有網路，${who}需要連線。接上網路後再按一次。`);
  if (/failed to fetch|network|could not resolve|connection|not found|could not be loaded|paused|sleeping|building|503|502|404/i.test(m)) return new Down(`${who}的線上服務現在連不上，可能在維護。請過幾分鐘再試。`);
  if (/aborted|timeout|time.?out/i.test(m)) return new Down(/no response/.test(m) ? `${who}的線上服務一直沒有回應，請過幾分鐘再試。` : `${who}超過線上服務的時間上限，請縮短歌曲再試。`);
  return new Down(`${who}沒有成功，請再試一次。`);
}
async function call(space, api, args, who, note, sig) {
  halt(sig);
  try {
    note(`連線到${who}服務`);
    const a = account(), c = await race(Client.connect(space, { events: ["data", "status"], ...(a ? { token: a.token } : {}) }), sig, 45);
    const files = args.map(x => x instanceof Blob ? handle_file(x) : x), job = c.submit(api, files), t0 = Date.now(), last = took(who); let out = null, tick, st = "排隊中";
    const stop = () => { job.cancel().catch(() => { }); job.return?.(); }; sig.addEventListener("abort", stop);
    try {
      tick = setInterval(() => note(`${st}（已 ${Math.round((Date.now() - t0) / 1000)} 秒${last ? `，上次共 ${last} 秒` : ""}）`), 500);
      const it = job[Symbol.asyncIterator]();
      for (;;) {
        const { done, value: ev } = await race(it.next(), sig, 300); if (done) break;
        if (sig.aborted) throw new Stopped();
        if (ev.type === "data") out = ev.data;
        else if (ev.type === "status") {
          if (ev.stage === "error") throw Error(ev.message || "error");
          if (ev.stage === "pending" && ev.position > 0) st = `排隊中，前面還有 ${ev.position} 件`; else if (ev.stage === "generating" || ev.stage === "pending") st = who + "中";
          if (ev.stage === "complete" && out) break;
        }
      }
    } finally { clearInterval(tick); sig.removeEventListener("abort", stop); try { c.close(); } catch { } }
    if (sig.aborted) throw new Stopped();
    if (!out) throw Error("沒有收到結果");
    took(who, Math.round((Date.now() - t0) / 1000)); return out;
  } catch (e) { if (e instanceof Stopped || sig.aborted) throw new Stopped(); console.warn(who, e); throw plain(e, who); }
}
export async function compose({ prompt, lyrics, seconds }, note, sig) {
  const [d] = await call(COMPOSE, "/generate", [prompt, lyrics, seconds, 8, 7, -1, "", .8], "作曲", note, sig);
  if (typeof d !== "string" || !d.startsWith("data:audio")) throw plain(d, "作曲");
  return (await fetch(d)).blob();
}
/* 只送有唱歌的段落，並切在安靜處，省額度也避免超過單次時間上限 */
const doneParts = new Map(); // 換好的段落先留著，後面失敗時不用重做
export async function convert(vocal, sr, voice, { shift, steps, key }, note, sig) {
  const parts = chunks(vocal, sr, 45), out = new Float32Array(vocal.length);
  if (!parts.length) throw Error("這個版本聽起來沒有人聲，沒有東西可以換。");
  for (let i = 0; i < parts.length; i++) {
    const [a, b] = parts[i], tag = parts.length > 1 ? `第 ${i + 1}／${parts.length} 段，` : "";
    const id = `${key}/${shift}/${steps}/${i}`; let x = doneParts.get(id);
    for (let go = 0; !x; go++) try { x = await part(vocal.subarray(a, b), sr, voice, steps, shift, t => note(tag + t), sig); } catch (e) { if (go || e instanceof Quota || e instanceof Stopped) throw e; note(tag + "重試一次"); }
    doneParts.set(id, x);
    const n = Math.min(x.length, b - a), fd = Math.floor(sr * .015);
    for (let k = 0; k < n; k++) out[a + k] += x[k] * Math.min(1, k / fd, (n - k) / fd);
  }
  parts.forEach((_, i) => doneParts.delete(`${key}/${shift}/${steps}/${i}`));
  return out;
}
async function part(src, sr, voice, steps, shift, note, sig) {
  const r = await call(VOICE, "/predict_1", [wav([src], sr), voice, steps, 1, .7, true, false, shift], "換聲", note, sig);
  const f = r[1] || r[0]; if (!f?.url) throw new Down("換聲服務沒有交回音檔，請再試一次。");
  const h = account() ? { Authorization: "Bearer " + account().token } : {};
  let x; try { const q = await fetch(f.url, { headers: h, signal: sig }); if (!q.ok) throw 0; x = (await new OfflineAudioContext(1, 1, sr).decodeAudioData(await q.arrayBuffer())).getChannelData(0); } catch { halt(sig); throw new Down("換好的聲音下載失敗，請再試一次。"); }
  const rms = y => { let e = 0; for (let i = 0; i < y.length; i += 8) e += y[i] * y[i]; return Math.sqrt(e / (y.length / 8)); };
  if (x.length < src.length * .93 || rms(x) < rms(src) * .03) throw new Down("換聲服務交回的聲音不完整，請再試一次。");
  return x;
}

/* ---------- 本機分離 ---------- */
let worker;
const mobile = /iPhone|iPad|Android/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const webkit = /AppleWebKit/.test(navigator.userAgent) && !/Chrome|Chromium|Edg/.test(navigator.userAgent);
export function separate(L, R, note, sig) {
  halt(sig);
  return new Promise(async (ok, no) => {
    let end0 = 0, prog, tm; const say = () => { const l = Math.max(1, Math.round((end0 - Date.now()) / 1000)); note(`在這台裝置上分開人聲和伴奏，剩約 ${l < 60 ? l + " 秒" : Math.ceil(l / 60) + " 分鐘"}`, prog); };
    let modes = ["wasm"];
    if (!mobile && !webkit && navigator.gpu && !new URLSearchParams(location.search).has("cpu")) try { if (await navigator.gpu.requestAdapter()) modes = ["webgpu", "wasm"]; } catch { }
    if (sig.aborted) return no(new Stopped());
    worker ||= new Worker(new URL("./sep-worker.js?v=8", import.meta.url), { type: "module" });
    const end = () => { clearInterval(tm); worker?.terminate(); worker = null; }; // 用完就關，釋放記憶體
    const stop = () => { end(); no(new Stopped()); }; sig.addEventListener("abort", stop, { once: true });
    worker.onerror = e => { end(); no(Error("分離程式無法啟動，請更新瀏覽器。" + (e.message || ""))); };
    worker.onmessage = ({ data: d }) => {
      if (d.left != null) { end0 = Date.now() + d.left * 1000; prog = d.p; tm ||= setInterval(say, 1000); return say(); }
      if (d.note) return note(d.note, d.p);
      sig.removeEventListener("abort", stop); end();
      if (d.error) return no(Error(/memory|alloc|range/i.test(d.error) ? "這台裝置的記憶體不夠分離人聲，請改用電腦。" : "分離人聲沒有成功：" + d.error.slice(0, 120)));
      self.__sepMode = d.mode; ok([d.vl, d.vr]);
    };
    worker.postMessage({ L, R, base: BASE, small: mobile, modes });
  });
}
