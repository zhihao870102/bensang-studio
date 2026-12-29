import { Mp3Encoder } from "../lib/vendor.js?v=1";
/* 錄音與混音。試聽和匯出共用同一段接線，所以聽到什麼就匯出什麼。 */
export const Mixer = (() => {
  let ctx, irCache = {};
  const ac = () => (ctx ||= new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 44100 }));

  function impulse(c, sec) {
    const n = Math.floor(c.sampleRate * sec), b = c.createBuffer(2, n, c.sampleRate);
    let seed = 7; // 固定亂數，讓試聽和匯出的殘響完全相同
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    for (let k = 0; k < 2; k++) {
      const d = b.getChannelData(k); let lp = 0;
      for (let i = 0; i < n; i++) { const t = i / n; lp += (rnd() - lp) * (.75 - .55 * t); d[i] = lp * Math.pow(1 - t, 2.6) * (i < 700 ? i / 700 : 1); }
    }
    return b;
  }

  const verb = c => irCache[c.sampleRate] ||= impulse(c, 2.2);
  const LOOK = 264 / 44100; // 人聲的壓縮器固定晚 6 毫秒，其他音軌一起延後才會對齊
  /* 先把線都接好，最後才一次啟動，裝置再慢各軌也會同時出發 */
  function build(c, set, out) {
    const nodes = [], live = {}, master = c.createGain(); master.connect(out);
    const add = (k, delay) => { const s = c.createBufferSource(), g = c.createGain(); s.buffer = set[k]; g.gain.value = set.v[k]; s.connect(g); nodes.push([s, delay]); return live[k] = g; };
    if (set.full) add("full", 0).connect(master);
    if (set.backing) add("backing", set.take ? LOOK : 0).connect(master);
    if (set.guide) add("guide", LOOK).connect(master);
    if (set.take) {
      const hp = c.createBiquadFilter(), pk = live.air = c.createBiquadFilter(), cp = c.createDynamicsCompressor(), cv = c.createConvolver(), wet = live.verb = c.createGain();
      hp.type = "highpass"; hp.frequency.value = 90; pk.type = "peaking"; pk.frequency.value = 4200; pk.Q.value = .8; pk.gain.value = set.v.air;
      cp.threshold.value = -22; cp.ratio.value = 3; cp.attack.value = .008; cp.release.value = .18; cv.buffer = verb(c); wet.gain.value = set.v.verb;
      add("take", set.offset || 0).connect(hp).connect(pk).connect(cp); cp.connect(master); cp.connect(cv).connect(wet).connect(master);
    }
    return { live, master, stop: () => { nodes.forEach(([n]) => { try { n.stop(); } catch { } }); master.disconnect(); }, start: (when, from) => nodes.forEach(([n, d]) => { const at = from - d; if (at < n.buffer.duration) n.start(when + Math.max(0, -at), Math.max(0, at)); }) };
  }

  const length = s => Math.max(...[s.full, s.backing, s.guide, s.take].filter(Boolean).map(b => b.duration));

  async function render(set) {
    const c = new OfflineAudioContext(2, Math.ceil(length(set) * 44100), 44100);
    build(c, set, c.destination).start(0, 0);
    const b = await c.startRendering();
    let pk = 0;
    for (let k = 0; k < 2; k++) for (const x of b.getChannelData(k)) { const a = Math.abs(x); if (a > pk) pk = a; }
    const g = pk > 0 ? Math.min(.89 / pk, 4) : 1, ch = [b.getChannelData(0), b.getChannelData(1)]; // 最大音量對齊 -1 dB
    for (const d of ch) for (let i = 0; i < d.length; i++) d[i] *= g;
    return ch;
  }

  class Player {
    constructor(set) { this.set = set; this.pos = 0; this.on = false; }
    get now() { return this.on ? Math.min(this.dur, this.pos + Math.max(0, ac().currentTime - this.t0)) : this.pos; }
    get dur() { return length(this.set); }
    async play() {
      const k = this.k = (this.k || 0) + 1; await ac().resume(); if (k !== this.k || this.on) return;
      if (this.pos >= this.dur - .05) this.pos = 0;
      const c = ac(), lim = c.createDynamicsCompressor(); lim.threshold.value = -3; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = .001; lim.release.value = .1; lim.connect(c.destination); // 試聽防破音
      this.g = build(c, this.set, lim); this.lim = lim; this.t0 = c.currentTime + .06; this.g.start(this.t0, this.pos); this.on = true;
    }
    stop() { this.k = (this.k || 0) + 1; if (!this.on) return; this.pos = this.now; this.on = false; this.g.stop(); this.lim.disconnect(); }
    seek(t) { const w = this.on; this.stop(); this.pos = Math.max(0, Math.min(this.dur - .08, t)); if (w) this.play(); }
    tune() {
      if (!this.on) return;
      const l = this.g.live, v = this.set.v, t = ac().currentTime;
      for (const k of ["full", "backing", "guide", "take", "verb", "air"]) if (l[k]) (l[k].gain).setTargetAtTime(v[k], t, .02);
    }
    restart() { if (this.on) { this.stop(); this.play(); } }
  }

  /* 直接錄未壓縮的聲音，並記下第一格的時間，親自唱才對得上拍子 */
  const TAP = `registerProcessor("bs-tap", class extends AudioWorkletProcessor { constructor() { super(); this.b = new Float32Array(1024); this.n = 0; } process([i]) { const x = i[0]; if (!this.n) this.t = currentFrame; if (x) this.b.set(x, this.n); else this.b.fill(0, this.n, this.n + 128); this.n += 128; if (this.n === 1024) { this.port.postMessage({ t: this.t / sampleRate, x: this.b }); this.b = new Float32Array(1024); this.n = 0; } return true; } });`;
  class Recorder {
    async open() {
      if (!navigator.mediaDevices?.getUserMedia) throw Error("這個瀏覽器不能使用麥克風，請改用上傳音檔。");
      try {
        // 關掉通話用的處理，否則唱歌會被當成噪音壓掉
        this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
      } catch (e) { throw Error(e.name === "NotFoundError" ? "找不到麥克風，請接上後再試。" : "瀏覽器沒有允許使用麥克風。請按網址列旁的圖示改成允許。"); }
      try {
        await ac().resume(); this.c = ac();
        try { this.src = this.c.createMediaStreamSource(this.stream); } catch { this.c = this.own = new AudioContext(); await this.c.resume(); this.src = this.c.createMediaStreamSource(this.stream); } // 有些瀏覽器不肯混用取樣率
        if (!this.c.bsTap) { const u = URL.createObjectURL(new Blob([TAP], { type: "text/javascript" })); await this.c.audioWorklet.addModule(u); URL.revokeObjectURL(u); this.c.bsTap = true; }
        this.node = new AudioWorkletNode(this.c, "bs-tap", { channelCount: 1, channelCountMode: "explicit" }); const mute = this.c.createGain(); mute.gain.value = 0; this.src.connect(this.node).connect(mute).connect(this.c.destination);
        this.peak = 0; this.parts = null; this.lat = this.stream.getAudioTracks()[0].getSettings().latency || 0;
        this.node.port.onmessage = ({ data: { t, x } }) => {
          let p = 0; for (const v of x) p = Math.max(p, Math.abs(v)); this.peak = Math.max(this.peak, p); if (!this.parts) return;
          if (!this.parts.length) { this.t0 = t + ac().currentTime - this.c.currentTime; this.go?.(); } this.parts.push(x);
        };
      } catch (e) { this.close(); throw Error("麥克風沒有準備好，請重新整理再試。"); }
    }
    start() { this.parts = []; return new Promise((ok, no) => { const t = setTimeout(() => no(Error("麥克風沒有送出聲音，請換一個麥克風再試。")), 4000); this.go = () => { clearTimeout(t); ok(); }; }); }
    get sec() { return (this.parts?.length || 0) * 1024 / this.c.sampleRate; }
    level() { const p = this.peak; this.peak = 0; return p; }
    async stop() { const x = new Float32Array(this.parts.length * 1024); this.parts.forEach((p, i) => x.set(p, i * 1024)); this.parts = null; const sr = this.c.sampleRate; this.close(); return { x, sr, blob: wav([x], sr) }; }
    close() { this.stream?.getTracks().forEach(t => t.stop()); this.src?.disconnect(); this.node?.disconnect(); this.own?.close(); this.own = null; }
  }

  const load = async blob => { try { return await ac().decodeAudioData(await blob.arrayBuffer()); } catch { throw Error("這個音檔讀不出來，請換一個檔案。"); } };

  /* 使用者上傳的檔案：先看長度，再用瀏覽器解碼，讀不了的 iPhone 無損格式由 alac.js 處理 */
  async function open(file) {
    const long = () => Error("這段錄音超過 10 分鐘，請先在手機剪短再上傳。"), bad = () => Error("這個檔案讀不出聲音。請換成手機內建錄音程式錄的檔案，或 MP3、M4A、WAV。");
    if (file.size > 150e6) throw Error("這個檔案太大，請先在手機剪短再上傳。");
    const u = URL.createObjectURL(file), el = new Audio(), sec = await new Promise(r => { const t = setTimeout(() => r(0), 3000); el.onloadedmetadata = () => { clearTimeout(t); r(el.duration); }; el.onerror = () => { clearTimeout(t); r(0); }; el.preload = "metadata"; el.src = u; }); el.removeAttribute("src"); URL.revokeObjectURL(u);
    if (isFinite(sec) && sec > 600) throw long();
    try { return { buf: await Promise.race([ac().decodeAudioData(await file.arrayBuffer()), new Promise((_, no) => setTimeout(() => no(Error("slow")), 45000))]), blob: file }; } catch (e) { if (e.message === "slow") throw Error("讀取太久沒有結果。請重新整理網頁再試，或先把錄音剪短。"); }
    const u8 = new Uint8Array(await file.arrayBuffer()), amr = String.fromCharCode(...u8.subarray(0, 5)) === "#!AMR"; if (amr) throw Error("這是通話音質的錄音（AMR），聲音細節太少，換聲不會像。請用手機的錄音程式重錄。");
    let r; try { const { decode } = await import("./alac.js?v=6"); r = await decode(u8); } catch (e) { throw e.message === "long" ? long() : bad(); } if (!r) throw bad();
    const b = ac().createBuffer(1, r.x.length, r.rate); b.copyToChannel(r.x, 0); return { buf: b, blob: wav([r.x], r.rate) };
  }

  /* 聲紋：高度是音量，顏色是音色明暗，每個人的錄音都長得不一樣 */
  function print(cv, buf) {
    const d = devicePixelRatio || 1, w = cv.width = cv.clientWidth * d, h = cv.height = cv.clientHeight * d, g = cv.getContext("2d"), a = buf.getChannelData(0);
    const n = Math.floor(w / (5 * d)), step = Math.floor(a.length / n), col = [];
    for (let i = 0; i < n; i++) {
      let e = 0, z = 0;
      for (let k = i * step + 4, end = (i + 1) * step; k < end; k += 4) { e += a[k] * a[k]; if (a[k] * a[k - 4] < 0) z++; }
      col.push([Math.sqrt(e / (step / 4)), z / (step / 4)]);
    }
    const mx = Math.max(...col.map(c => c[0]), 1e-4);
    col.forEach(([e, z], i) => {
      const y = Math.max(2 * d, Math.pow(e / mx, .7) * h * .94), t = Math.min(1, z * 5);
      g.fillStyle = `rgb(${240 - 70 * t},${112 + 40 * t},${96 + 140 * t})`;
      g.beginPath(); g.roundRect(i * 5 * d, (h - y) / 2, 3 * d, y, 1.5 * d); g.fill();
    });
  }
  return { ac, LOOK, warm: () => verb(ac()), Player, Recorder, load, open, render, print };
})();

export function wav(ch, sr) {
  const c = ch.length, n = ch[0].length, v = new DataView(new ArrayBuffer(44 + n * c * 2)), s = (o, t) => [...t].forEach((x, i) => v.setUint8(o + i, x.charCodeAt(0)));
  s(0, "RIFF"); v.setUint32(4, 36 + n * c * 2, true); s(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, c, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * c * 2, true); v.setUint16(32, c * 2, true); v.setUint16(34, 16, true); s(36, "data"); v.setUint32(40, n * c * 2, true);
  const o = new Int16Array(v.buffer, 44); for (let i = 0; i < n; i++) for (let k = 0; k < c; k++) o[i * c + k] = Math.max(-1, Math.min(1, ch[k][i])) * 32767;
  return new Blob([v], { type: "audio/wav" });
}
export async function mp3(ch, sr, note) {
  const e = new Mp3Encoder(2, sr, 256), n = ch[0].length, B = 1152, out = [], q = a => Int16Array.from(a, x => Math.max(-1, Math.min(1, x)) * 32767);
  for (let i = 0, k = 0; i < n; i += B, k++) {
    const p = e.encodeBuffer(q(ch[0].subarray(i, i + B)), q(ch[1].subarray(i, i + B))); if (p.length) out.push(new Uint8Array(p));
    if (k % 300 === 0) { note?.(i / n); await new Promise(r => setTimeout(r)); }
  }
  const p = e.flush(); if (p.length) out.push(new Uint8Array(p));
  return new Blob(out, { type: "audio/mpeg" });
}
const env = (x, sr) => { const s = Math.floor(sr / 20), e = new Float32Array(Math.ceil(x.length / s)); for (let i = 0; i < e.length; i++) { let a = 0, n = 0; for (let k = i * s; k < Math.min(x.length, (i + 1) * s); k += 4) { a += x[k] * x[k]; n++; } e[i] = Math.sqrt(a / Math.max(1, n)); } return e; };
const db = v => Math.round(200 * Math.log10(Math.max(v, 1e-5))) / 10;
/* 較長的錄音：找出唱得最滿的 25 秒，一樣滿就取最前面的 */
export function best(buf, len = 25) {
  const e = env(buf.getChannelData(0), buf.sampleRate), th = (Float32Array.from(e).sort()[Math.floor(e.length * .9)] || 0) * .1, w = len * 20; let sum = 0, top = -1, at = 0;
  for (let i = 0; i < e.length; i++) { sum += e[i] > th; if (i >= w) sum -= e[i - w] > th; if (i >= w - 1 && sum > top + 10) { top = sum; at = (i - w + 1) / 20; } }
  return Math.floor(at);
}
/* 聲音樣本：從 at 秒開始，濾掉低頻、去掉開頭靜音、留 25 秒，並量錄音品質 */
export async function sample(buf, at = 0) {
  const c = new OfflineAudioContext(1, Math.ceil(Math.min(buf.duration - at, 60) * 44100), 44100), s = c.createBufferSource(), f = c.createBiquadFilter();
  s.buffer = buf; f.type = "highpass"; f.frequency.value = 60; s.connect(f).connect(c.destination); s.start(0, at);
  let x = (await c.startRendering()).getChannelData(0); const e0 = env(x, 44100), a = Math.max(0, e0.findIndex(v => v > .006)) * 2205; x = x.slice(a, a + 25 * 44100);
  const e = env(x, 44100).sort(), loud = e[Math.floor(e.length * .9)] || 0, sung = e.filter(v => v > loud * .1).length / 20, sec = Math.round(x.length / 4410) / 10;
  if (loud < .004) throw Error("這段幾乎沒有聲音，請換一段或重錄。"); if (sung < 3) throw Error("唱的時間太短，至少要 3 秒，建議 15 到 25 秒。");
  let clip = 0, pk = 0; for (const v of x) { const m = Math.abs(v); if (m > .995) clip++; if (m > pk) pk = m; }
  const notes = [];
  if (sung < 8) notes.push("實際唱的時間不到 8 秒，相似度會打折，建議唱滿 15 到 25 秒。");
  if (clip / x.length > .0005) notes.push("有爆音，請離麥克風遠一點再錄。");
  if (db(loud) < -34) notes.push("聲音偏小，請靠近麥克風。");
  if (db(loud) - db(e[Math.floor(e.length * .05)]) < 20) notes.push("背景聲偏大，或中間沒有停頓。關掉冷氣風扇再錄會更像。");
  if (pk < .5) for (let i = 0; i < x.length; i++) x[i] *= Math.min(8, .7 / pk);
  return { blob: wav([x], 44100), sec, notes };
}
/* 找出有唱歌的段落，每段不超過 max 秒，切在最安靜的地方 */
export function chunks(x, sr, max) {
  const e = env(x, sr), loud = [...e].sort((a, b) => a - b)[Math.max(0, e.length - 1 - Math.min(10, Math.floor(e.length * .01)))] || 0, th = Math.max(.003, loud * .03), S = Math.floor(sr / 20), out = [];
  if (loud < .006) return out;
  for (let i = 0; i < e.length;) {
    let j = Math.min(e.length, i + max * 20);
    if (j < e.length) { let q = j, b = Infinity; for (let k = i + Math.floor(max * 12); k < j; k++) { const v = (e[k - 1] || 0) + e[k] + (e[k + 1] || 0); if (v <= b) { b = v; q = k; } } j = q; }
    let a = i, z = j; while (a < z && e[a] < th) a++; while (z > a && e[z - 1] < th) z--;
    if (z - a > 6) out.push([Math.max(i, a - 6) * S, Math.min(x.length, Math.min(j, z + 6) * S)]);
    i = j;
  }
  return out;
}

/* 親自唱的錄音補到夠大聲 */
export const louder = x => { let p = 0; for (const v of x) p = Math.max(p, Math.abs(v)); const g = p > .001 ? Math.min(12, .8 / p) : 1; return g > 1 ? x.map(v => v * g) : x; };
