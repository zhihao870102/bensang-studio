/* 線上模型（Hugging Face 免費共用顯示卡）與本機分離人聲 */
import { Client, handle_file } from "../lib/vendor.js?v=1";
import { wav, chunks } from "./audio.js?v=1";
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
function plain(e, who) {
  const m = String(e?.message || e?.title || e || "");
  if (/quota/i.test(m)) {
    const w = m.match(/(?:try again in|in)\s+(\d+):(\d\d):(\d\d)/i), t = w && (+w[1] ? `約 ${+w[1]} 小時 ${+w[2]} 分後` : `約 ${Math.max(1, +w[2])} 分鐘後`);
    const n = m.match(/(\d+)s\s+requested\s+vs\.?\s+(\d+)s\s+left/i);
    return new Quota(`免費額度不夠：${n ? `這一步要預留 ${n[1]} 秒，今天只剩 ${n[2]} 秒，` : ""}${t || "24 小時內"}恢復。` + (account() ? "" : "登入免費的 Hugging Face 帳號，額度會多一倍以上。") + (n ? "" : `（${m.slice(0, 200)}）`));
  }
  if (/failed to fetch|network|could not resolve|connection|not found|paused|sleeping|building|503|502|404/i.test(m)) return Error(`${who}的線上服務現在連不上，可能在維護。請過幾分鐘再試。`);
  if (/aborted|timeout|time.?out/i.test(m)) return Error(`${who}超過線上服務的時間上限，請縮短歌曲再試。`);
  return Error(`${who}沒有成功，請再試一次。` + (m && m.length < 160 ? `（${m}）` : ""));
}
async function call(space, api, args, who, note, sig) {
  try {
    note(`連線到${who}服務`);
    const a = account(), c = await Client.connect(space, { events: ["data", "status"], ...(a ? { token: a.token } : {}) });
    const files = args.map(x => x instanceof Blob ? handle_file(x) : x), job = c.submit(api, files), t0 = Date.now(); let out = null, tick, st = "排隊中";
    const stop = () => { job.cancel().catch(() => { }); job.return?.(); }; sig.addEventListener("abort", stop);
    try {
      tick = setInterval(() => note(`${st}（${Math.round((Date.now() - t0) / 1000)} 秒）`), 500);
      for await (const ev of job) {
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
    return out;
  } catch (e) { if (e instanceof Stopped || sig.aborted) throw new Stopped(); console.warn(who, e); throw plain(e, who); }
}
export async function compose({ prompt, lyrics, seconds }, note, sig) {
  const [d] = await call(COMPOSE, "/generate", [prompt, lyrics, seconds, 8, 7, -1, "", .8], "作曲", note, sig);
  if (typeof d !== "string" || !d.startsWith("data:audio")) throw plain(d, "作曲");
  return (await fetch(d)).blob();
}
/* 只送有唱歌的段落，並切在安靜處，省額度也避免超過單次時間上限 */
export async function convert(vocal, sr, voice, { shift, steps }, note, sig) {
  const parts = chunks(vocal, sr, 45), out = new Float32Array(vocal.length);
  if (!parts.length) throw Error("這個版本聽起來沒有人聲，沒有東西可以換。");
  for (let i = 0; i < parts.length; i++) {
    const [a, b] = parts[i], tag = parts.length > 1 ? `第 ${i + 1}／${parts.length} 段，` : "";
    const r = await call(VOICE, "/predict_1", [wav([vocal.subarray(a, b)], sr), voice, steps, 1, .7, true, false, shift], "換聲", t => note(tag + t), sig);
    const f = r[1] || r[0]; if (!f?.url) throw plain("沒有收到音檔", "換聲");
    const h = account() ? { Authorization: "Bearer " + account().token } : {};
    let buf; try { const q = await fetch(f.url, { headers: h, signal: sig }); if (!q.ok) throw 0; buf = await new OfflineAudioContext(1, 1, sr).decodeAudioData(await q.arrayBuffer()); } catch { if (sig.aborted) throw new Stopped(); throw Error("換好的聲音下載失敗，請再試一次。"); }
    const x = buf.getChannelData(0), n = Math.min(x.length, b - a), fd = Math.floor(sr * .015);
    for (let k = 0; k < n; k++) out[a + k] += x[k] * Math.min(1, k / fd, (n - k) / fd);
  }
  return out;
}

/* ---------- 本機分離 ---------- */
let worker;
const mobile = /iPhone|iPad|Android/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const webkit = /AppleWebKit/.test(navigator.userAgent) && !/Chrome|Chromium|Edg/.test(navigator.userAgent);
export function separate(L, R, note, sig) {
  return new Promise(async (ok, no) => {
    let modes = ["wasm"];
    if (!mobile && !webkit && navigator.gpu && !new URLSearchParams(location.search).has("cpu")) try { if (await navigator.gpu.requestAdapter()) modes = ["webgpu", "wasm"]; } catch { }
    worker ||= new Worker(new URL("./sep-worker.js?v=1", import.meta.url), { type: "module" });
    const end = () => { worker?.terminate(); worker = null; }; // 用完就關，釋放記憶體
    const stop = () => { end(); no(new Stopped()); }; sig.addEventListener("abort", stop, { once: true });
    worker.onerror = e => { end(); no(Error("分離程式無法啟動，請更新瀏覽器。" + (e.message || ""))); };
    worker.onmessage = ({ data: d }) => {
      if (d.note) return note(d.note, d.p);
      sig.removeEventListener("abort", stop); end();
      if (d.error) return no(Error(/memory|alloc|range/i.test(d.error) ? "這台裝置的記憶體不夠分離人聲，請改用電腦。" : "分離人聲沒有成功：" + d.error.slice(0, 120)));
      self.__sepMode = d.mode; ok([d.vl, d.vr]);
    };
    worker.postMessage({ L, R, base: BASE, small: mobile, modes });
  });
}
