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

  function build(c, set, from, when, out) {
    const nodes = [], master = c.createGain();
    master.connect(out);
    const add = (buf, gain, delay = 0) => {
      const s = c.createBufferSource(), g = c.createGain();
      s.buffer = buf; g.gain.value = gain; s.connect(g);
      const at = from - delay; // 音檔內的播放位置
      if (at < buf.duration) s.start(when + Math.max(0, -at), Math.max(0, at));
      nodes.push(s);
      return g;
    };
    const live = {};
    if (set.full) (live.full = add(set.full, set.v.full)).connect(master);
    if (set.backing) (live.backing = add(set.backing, set.v.backing)).connect(master);
    if (set.guide) (live.guide = add(set.guide, set.v.guide)).connect(master);
    if (set.take) {
      const g = live.take = add(set.take, set.v.take, set.offset || 0);
      const hp = c.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 90;
      const pk = live.air = c.createBiquadFilter(); pk.type = "peaking"; pk.frequency.value = 4200; pk.Q.value = .8; pk.gain.value = set.v.air;
      const cp = c.createDynamicsCompressor(); cp.threshold.value = -22; cp.ratio.value = 3; cp.attack.value = .008; cp.release.value = .18;
      const cv = c.createConvolver(), wet = live.verb = c.createGain(); cv.buffer = irCache[c.sampleRate] ||= impulse(c, 2.2);
      wet.gain.value = set.v.verb;
      g.connect(hp).connect(pk).connect(cp); cp.connect(master); cp.connect(cv).connect(wet).connect(master);
    }
    return { nodes, live, master };
  }

  const length = s => Math.max(...[s.full, s.backing, s.guide, s.take].filter(Boolean).map(b => b.duration));

  async function render(set) {
    const c = new OfflineAudioContext(2, Math.ceil(length(set) * 44100), 44100);
    build(c, set, 0, 0, c.destination);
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
      await ac().resume();
      if (this.pos >= this.dur - .05) this.pos = 0;
      this.t0 = ac().currentTime + .06;
      this.g = build(ac(), this.set, this.pos, this.t0, ac().destination); this.on = true;
    }
    stop() { if (!this.on) return; this.pos = this.now; this.on = false; this.g.nodes.forEach(n => { try { n.stop(); } catch { } }); this.g.master.disconnect(); }
    seek(t) { const w = this.on; this.stop(); this.pos = Math.max(0, Math.min(this.dur, t)); if (w) this.play(); }
    tune() {
      if (!this.on) return;
      const l = this.g.live, v = this.set.v, t = ac().currentTime;
      for (const k of ["full", "backing", "guide", "take", "verb", "air"]) if (l[k]) (l[k].gain).setTargetAtTime(v[k], t, .02);
    }
    restart() { if (this.on) { this.stop(); this.play(); } }
  }

  class Recorder {
    async open() {
      if (!navigator.mediaDevices) throw Error("這個網址不能使用麥克風。請改用上傳音檔。");
      try {
        // 關掉通話用的處理，否則唱歌會被當成噪音壓掉
        this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
      } catch (e) {
        throw Error(e.name === "NotFoundError" ? "找不到麥克風，請接上後再試。" : "瀏覽器沒有允許使用麥克風。請按網址列旁的圖示改成允許。");
      }
      await ac().resume();
      this.an = ac().createAnalyser(); this.an.fftSize = 2048;
      this.src = ac().createMediaStreamSource(this.stream); this.src.connect(this.an);
      this.buf = new Float32Array(2048);
    }
    start() {
      const type = ["audio/webm;codecs=opus", "audio/mp4"].find(t => MediaRecorder.isTypeSupported(t));
      this.mr = new MediaRecorder(this.stream, { mimeType: type, audioBitsPerSecond: 256000 });
      this.parts = []; this.mr.ondataavailable = e => this.parts.push(e.data);
      return new Promise(r => { this.mr.onstart = () => { this.t0 = ac().currentTime; r(); }; this.mr.start(); });
    }
    get sec() { return ac().currentTime - this.t0; }
    level() { this.an.getFloatTimeDomainData(this.buf); let p = 0; for (const x of this.buf) p = Math.max(p, Math.abs(x)); return p; }
    stop() {
      return new Promise(r => { this.mr.onstop = () => { this.close(); r(new Blob(this.parts, { type: this.mr.mimeType })); }; this.mr.stop(); });
    }
    close() { this.stream?.getTracks().forEach(t => t.stop()); this.src?.disconnect(); }
  }

  const load = async blob => { try { return await ac().decodeAudioData(await blob.arrayBuffer()); } catch { throw Error("這個音檔讀不出來，請換一個檔案。"); } };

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
  return { ac, Player, Recorder, load, render, print };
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
/* 聲音樣本：濾掉低頻、去掉開頭靜音、留前 25 秒，並量錄音品質 */
export async function sample(buf) {
  const c = new OfflineAudioContext(1, Math.ceil(buf.duration * 44100), 44100), s = c.createBufferSource(), f = c.createBiquadFilter();
  s.buffer = buf; f.type = "highpass"; f.frequency.value = 60; s.connect(f).connect(c.destination); s.start();
  let x = (await c.startRendering()).getChannelData(0); const e0 = env(x, 44100), a = Math.max(0, e0.findIndex(v => v > .006)) * 2205; x = x.slice(a, a + 25 * 44100);
  const e = env(x, 44100).sort(), loud = e[Math.floor(e.length * .9)] || 0, sung = e.filter(v => v > loud * .1).length / 20, sec = Math.round(x.length / 4410) / 10;
  if (loud < .004 || sung < 3) throw Error("幾乎沒有錄到聲音，請確認麥克風後再錄一次。");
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
  const e = env(x, sr), loud = [...e].sort((a, b) => a - b)[Math.floor(e.length * .95)] || 0, th = Math.max(.003, loud * .03), S = Math.floor(sr / 20), out = [];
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
