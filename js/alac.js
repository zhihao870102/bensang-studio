// iPhone 語音備忘錄選「無損」時存成 ALAC，Chrome 和 Edge 讀不了，由這裡解碼成單聲道。只在本機執行，不上傳。
const log2 = v => 31 - Math.clz32(v);
class Bits {
  constructor(b) { this.b = b; this.p = 0; }
  peek(n) { let v = 0, p = this.p, left = n; while (left > 0) { const o = p & 7, t = Math.min(8 - o, left); v = v * 2 ** t + (((this.b[p >> 3] || 0) >> (8 - o - t)) & ((1 << t) - 1)); p += t; left -= t; } return v; }
  get(n) { const v = this.peek(n); this.p += n; if (this.p > this.b.length * 8 + 64) throw Error("overrun"); return v; }
  sget(n) { const v = this.get(n); return v >= 2 ** (n - 1) ? v - 2 ** n : v; }
}
function scalar(r, k, bps) {
  let x = 0; while (x < 9 && r.get(1)) x++; if (x > 8) return r.get(bps); if (k === 1) return x;
  const e = r.peek(k); x = x * 2 ** k - x; if (e > 1) { x += e - 1; r.p += k; } else r.p += k - 1; return x;
}
function rice(r, c, n, bps, mult) {
  const out = new Int32Array(n); let h = c.mb, sign = 0;
  for (let i = 0; i < n; i++) {
    const x = scalar(r, Math.min(log2((h >> 9) + 3), c.kb), bps) + sign; sign = 0; out[i] = x % 2 ? -(x + 1) / 2 : x / 2;
    h = x > 0xffff ? 0xffff : h + x * mult - ((h * mult) >> 9);
    if (h < 128 && i + 1 < n) { const z = scalar(r, Math.min(7 - log2(h) + ((h + 16) >> 6), c.kb), 16); i += Math.min(z, n - i - 1); if (z <= 0xffff) sign = 1; h = 0; } // 連續的零，陣列本來就是零
  }
  return out;
}
function predict(e, bps, co, q) {
  const n = e.length, o = new Int32Array(n), s = 32 - bps, m = co ? co.length : 31; o[0] = e[0]; if (!m) { o.set(e); return o; }
  let i = 1; for (const w = m === 31 ? n - 1 : m; i <= w && i < n; i++) o[i] = (o[i - 1] + e[i]) << s >> s;
  for (; i < n; i++) {
    const a = i - m, d = o[a - 1]; let v = 0, r = e[i]; for (let j = 0; j < m; j++) v = (v + Math.imul(o[a + j] - d, co[j])) | 0;
    o[i] = (((v + (q ? 1 << (q - 1) : 0)) >> q) + d + r) << s >> s; const g = Math.sign(r);
    if (g) for (let j = 0; j < m && r * g > 0; j++) { let w = d - o[a + j]; const t = Math.sign(w) * g; co[j] -= t; w *= t; r -= (w >> q) * (j + 1); }
  }
  return o;
}
function frame(b, c) {
  const r = new Bits(b), all = [];
  for (; ;) {
    const tag = r.get(3); if (tag === 7) break; if (tag !== 0 && tag !== 1 && tag !== 3) throw Error("tag"); const ch = tag === 1 ? 2 : 1; r.get(16);
    const sized = r.get(1), ex = r.get(2) * 8, raw = r.get(1), n = sized ? r.get(32) : c.len, bps = c.bits - ex + ch - 1, buf = []; if (n > c.len) throw Error("size");
    if (raw) { for (let k = 0; k < ch; k++) buf.push(new Int32Array(n)); for (let i = 0; i < n; i++) for (let k = 0; k < ch; k++) buf[k][i] = r.sget(c.bits); }
    else {
      const sh = r.get(8), wt = r.get(8), p = [], low = []; for (let k = 0; k < ch; k++) { const t = { type: r.get(4), q: r.get(4), m: r.get(3) }, m = r.get(5); t.co = new Int32Array(m); for (let i = m - 1; i >= 0; i--) t.co[i] = r.sget(16); p.push(t); }
      if (ex) { for (let k = 0; k < ch; k++) low.push(new Int32Array(n)); for (let i = 0; i < n; i++) for (let k = 0; k < ch; k++) low[k][i] = r.get(ex); }
      for (const t of p) { let e = rice(r, c, n, bps, (t.m * c.pb) >> 2); if (t.type === 15) e = predict(e, bps, null, 0); buf.push(predict(e, bps, t.co, t.q)); }
      if (ch === 2 && wt) for (let i = 0; i < n; i++) { const B = buf[1][i], a = buf[0][i] - (Math.imul(B, wt) >> sh); buf[0][i] = B + a; buf[1][i] = a; }
      if (ex) buf.forEach((x, k) => { for (let i = 0; i < n; i++) x[i] = (x[i] << ex) | low[k][i]; });
    }
    all.push(...buf);
  }
  return all;
}
/* MP4 / M4A / QuickTime 容器：找出 ALAC 音軌的設定和每一包的位置 */
export function parse(u8) {
  const v = new DataView(u8.buffer, u8.byteOffset, u8.length), cc = p => String.fromCharCode(u8[p], u8[p + 1], u8[p + 2], u8[p + 3]);
  const kids = (a, z) => { const o = []; while (a + 8 <= z) { let n = v.getUint32(a), h = 8; if (n === 1) { n = Number(v.getBigUint64(a + 8)); h = 16; } else if (!n) n = z - a; if (n < h || a + n > z) break; o.push({ t: cc(a + 4), a: a + h, z: a + n }); a += n; } return o; };
  const sub = (b, ...path) => path.reduce((b, t) => b && kids(b.a, b.z).find(x => x.t === t), b), moov = kids(0, u8.length).find(b => b.t === "moov");
  for (const tr of moov ? kids(moov.a, moov.z).filter(b => b.t === "trak") : []) {
    const st = sub(tr, "mdia", "minf", "stbl"), sd = sub(st, "stsd"); if (!sd || cc(sd.a + 12) !== "alac") continue;
    let k = 0; for (let p = sd.a + 40; p < sd.z - 28; p++) if (cc(p) === "alac" && v.getUint32(p - 4) >= 36 && v.getUint32(p - 4) < 100) { k = p + 8; break; } if (!k) continue;
    const c = { len: v.getUint32(k), bits: u8[k + 5], pb: u8[k + 6], mb: u8[k + 7], kb: u8[k + 8], ch: u8[k + 9], rate: v.getUint32(k + 20) };
    const sz = sub(st, "stsz"), sc = sub(st, "stsc"), co = sub(st, "stco") || sub(st, "co64"), big = co.t === "co64", same = v.getUint32(sz.a + 4), total = v.getUint32(sz.a + 8), packs = [], runs = v.getUint32(sc.a + 4), n = v.getUint32(co.a + 4);
    for (let i = 0, r = 0, s = 0; i < n && s < total; i++) { while (r + 1 < runs && v.getUint32(sc.a + 8 + (r + 1) * 12) <= i + 1) r++; let p = big ? Number(v.getBigUint64(co.a + 8 + i * 8)) : v.getUint32(co.a + 8 + i * 4); for (let q = v.getUint32(sc.a + 12 + r * 12); q-- && s < total; s++) { const l = same || v.getUint32(sz.a + 12 + s * 4); packs.push([p, l]); p += l; } }
    return { c, packs };
  }
  return null;
}
export async function decode(u8, maxSec = 600) {
  const f = parse(u8); if (!f) return null; const { c, packs } = f; if (packs.length * c.len > (maxSec + 1) * c.rate) throw Error("long");
  const out = new Float32Array(packs.length * c.len), full = 2 ** (c.bits - 1); let n = 0, t = performance.now();
  for (const [p, l] of packs) { const all = frame(u8.subarray(p, p + l), c), m = all[0].length; for (const x of all) for (let i = 0; i < m; i++) out[n + i] += x[i] / full / all.length; n += m; if (performance.now() - t > 40) { await new Promise(r => setTimeout(r)); t = performance.now(); } }
  if (!n) throw Error("empty"); return { x: out.subarray(0, n), rate: c.rate };
}
