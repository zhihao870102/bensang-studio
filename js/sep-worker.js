/* 在瀏覽器裡把人聲和伴奏分開。模型：UVR-MDX-NET-Voc_FT。 */
const N = 7680, HOP = 1024, F = 3072, TRIM = N / 2;

/* 任意 2、3、4、5 因數長度的 Stockham FFT；左右聲道塞進實部和虛部，一次算完 */
const plan = (() => {
  const fac = []; let m = N; for (const p of [4, 5, 3, 2]) while (m % p === 0) { fac.push(p); m /= p; }
  const c = new Float64Array(N), s = new Float64Array(N);
  for (let i = 0; i < N; i++) { c[i] = Math.cos(2 * Math.PI * i / N); s[i] = Math.sin(2 * Math.PI * i / N); }
  return { fac, c, s };
})();
let ar = new Float64Array(N), ai = new Float64Array(N), br = new Float64Array(N), bi = new Float64Array(N);
function fft(sign) { // -1 正轉，+1 反轉；輸入輸出都在 ar、ai
  const { fac, c, s } = plan, tr = new Float64Array(5), ti = new Float64Array(5);
  let n = N, st = 1;
  for (const p of fac) {
    const m = n / p, step = N / n, u = N / p;
    for (let q = 0; q < m; q++) for (let k = 0; k < st; k++) {
      for (let j = 0; j < p; j++) { const i = k + st * (q + m * j); tr[j] = ar[i]; ti[j] = ai[i]; }
      for (let j = 0; j < p; j++) {
        let x = tr[0], y = ti[0];
        for (let l = 1; l < p; l++) { const w = (j * l % p) * u, cw = c[w], sw = sign * s[w]; x += tr[l] * cw - ti[l] * sw; y += tr[l] * sw + ti[l] * cw; }
        const w = j * q * step % N, cw = c[w], sw = sign * s[w], o = k + st * (p * q + j);
        br[o] = x * cw - y * sw; bi[o] = x * sw + y * cw;
      }
    }
    [ar, br] = [br, ar]; [ai, bi] = [bi, ai]; n = m; st *= p;
  }
}
const win = Float64Array.from({ length: N }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / N));

let ort, sess, mode, T;
async function load(o) {
  if (sess && mode === o.mode) return;
  if (sess) { await sess.release?.(); sess = null; }
  mode = o.mode; T = o.frames || (o.small ? 128 : 256);
  ort = await import(o.base + (mode === "webgpu" ? "lib/ort.webgpu.min.mjs" : "lib/ort.wasm.min.mjs"));
  ort.env.wasm.wasmPaths = o.base + "lib/";
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(8, Math.max(2, (navigator.hardwareConcurrency || 2) - 1)) : 1;
  if (!load.bytes) {
    const url = o.base + "model/voc.onnx?v=1"; let box, r; try { box = await caches.open("bensang-model"); r = await box.match(url); } catch { }
    const hit = !!r; r ||= await fetch(url); if (!r.ok) throw Error("分離模型下載失敗");
    const total = 33440000, rd = r.body.getReader(), parts = []; let n = 0;
    for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); n += value.length; if (!hit) postMessage({ note: `下載分離人聲的工具，只有第一次需要：${Math.min(99, Math.round(n / total * 100))}%` }); }
    if (!hit) try { await box.put(url, new Response(new Blob(parts))); } catch { }
    load.bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
  }
  postMessage({ note: "準備分開人聲和伴奏" });
  sess = await ort.InferenceSession.create(load.bytes, { executionProviders: [mode], graphOptimizationLevel: "all" });
}

async function separate(L, R) {
  const n = L.length, ch = HOP * (T - 1), gen = ch - 2 * TRIM, segs = Math.ceil(n / gen), len = segs * gen + 2 * TRIM;
  const pad = x => { const y = new Float32Array(len); y.set(x, TRIM); return y; };
  const xl = pad(L), xr = pad(R), ol = new Float32Array(n), or = new Float32Array(n), inp = new Float32Array(4 * F * T), sz = F * T, t0 = performance.now();
  const refl = i => i < 0 ? -i : i >= ch ? 2 * ch - 2 - i : i;
  for (let g = 0; g < segs; g++) {
    const base = g * gen;
    for (let j = 0; j < T; j++) {
      for (let i = 0; i < N; i++) { const k = base + refl(j * HOP + i - TRIM); ar[i] = (xl[k] || 0) * win[i]; ai[i] = (xr[k] || 0) * win[i]; }
      fft(-1);
      for (let f = 0; f < F; f++) { // 由一次轉換拆回左右聲道的頻譜
        const h = f ? N - f : 0, o = f * T + j, z = f < 3 ? 0 : .5;
        inp[o] = (ar[f] + ar[h]) * z; inp[sz + o] = (ai[f] - ai[h]) * z;
        inp[2 * sz + o] = (ai[f] + ai[h]) * z; inp[3 * sz + o] = (ar[h] - ar[f]) * z;
      }
    }
    const res = await sess.run({ [sess.inputNames[0]]: new ort.Tensor("float32", inp, [1, 4, F, T]) }), t = res[sess.outputNames[0]], y = t.data;
    const wl = new Float64Array(ch + N), wr = new Float64Array(ch + N), ww = new Float64Array(ch + N); let bad = false;
    for (let j = 0; j < T; j++) {
      ar.fill(0); ai.fill(0);
      for (let f = 0; f < F; f++) {
        const o = f * T + j, lr = y[o], li = y[sz + o], rr = y[2 * sz + o], ri = y[3 * sz + o];
        ar[f] = lr - ri; ai[f] = li + rr; if (f) { ar[N - f] = lr + ri; ai[N - f] = rr - li; }
      }
      fft(1);
      for (let i = 0; i < N; i++) { const o = j * HOP + i, w = win[i]; wl[o] += ar[i] / N * w; wr[o] += ai[i] / N * w; ww[o] += w * w; }
    }
    for (let i = 0; i < gen; i++) {
      const d = base + i; if (d >= n) break;
      const o = i + 2 * TRIM, w = 1.021 / Math.max(ww[o], 1e-8); ol[d] = wl[o] * w; or[d] = wr[o] * w;
      if (!Number.isFinite(ol[d]) || Math.abs(ol[d]) > 8) bad = true;
    }
    t.dispose?.();
    if (bad) throw Error("BAD_OUTPUT");
    const left = (performance.now() - t0) / (g + 1) * (segs - g - 1) / 1000;
    postMessage({ left, p: (g + 1) / segs });
  }
  return [ol, or];
}

onmessage = async ({ data }) => {
  const { L, R, base, small } = data;
  for (const m of data.modes) {
    try {
      await load({ base, mode: m, small, frames: data.T });
      const [vl, vr] = await separate(L, R);
      postMessage({ done: true, mode: m, vl, vr }, [vl.buffer, vr.buffer]); return;
    } catch (e) { console.warn("分離引擎", m, e); sess = null; if (m === data.modes.at(-1)) postMessage({ error: String(e?.message || e) }); }
  }
};
