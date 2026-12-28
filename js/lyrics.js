import { pinyin, toCN } from "../lib/vendor.js?v=1";
const GROUPS = { "ㄚ": "a ia ua", "ㄛㄜ": "o uo e", "ㄝ": "ie üe ve ê", "ㄧㄩ": "i ü v", "ㄭ": "-i", "ㄨ": "u", "ㄞ": "ai uai", "ㄟ": "ei ui uei", "ㄠ": "ao iao", "ㄡ": "ou iu iou", "ㄢ": "an ian uan üan van", "ㄣㄥ": "en in un uen ün vn eng ing ueng", "ㄤ": "ang iang uang", "ㄨㄥ": "ong iong", "ㄦ": "er" };
const MAP = Object.fromEntries(Object.entries(GROUPS).flatMap(([g, f]) => f.split(" ").map(x => [x, g])));
const HAN = /[\u3400-\u9fff]/, UNIT = /[\u3400-\u9fff]|[A-Za-z'’]+|[\u3040-\u30ff]|\d+/g;
/* 助詞的「著」轉換後仍是「著」，要寫成「着」引擎才會唸輕聲 */
export const forEngine = s => toCN(s).replace(/著(?![作名称述])/g, "着");
export function rhyme(line) {
  const han = line.match(/[\u3400-\u9fff]/g), last = (line.match(/[\p{L}\p{N}]/gu) || []).at(-1);
  if (!han || !HAN.test(last)) return "";
  const t = forEngine(han.join("")), o = { toneType: "none", type: "array" }, y = pinyin(t, { ...o }).at(-1), ini = pinyin(t, { ...o, pattern: "initial" }).at(-1);
  let f = pinyin(t, { ...o, pattern: "final" }).at(-1);
  if (f === "i" && /^(zh|ch|sh|r|z|c|s)$/.test(ini)) f = "-i";
  if (/^(j|q|x|y)u/.test(y) && f[0] === "u") f = "ü" + f.slice(1);
  return MAP[f] || "";
}
export const analyze = text => text.split("\n").map(l => { const s = l.trim(); if (!s) return {}; if (/^\[.*\]$/.test(s)) return { tag: 1 }; const b = s.replace(/\([^)]*\)|（[^）]*）/g, ""); return { n: (b.match(UNIT) || []).length, r: rhyme(b) }; });
export const LANG = { zh: "國語", yue: "粵語", en: "英語", ja: "日語", ko: "韓語" };
export function brief({ theme, mood, style, seconds, lang }) {
  const n = Math.max(6, Math.min(36, Math.round(seconds / 60 * 11)));
  return `請寫一首${{ zh: "台灣繁體中文", yue: "粵語（繁體字）", en: "英文", ja: "日文", ko: "韓文" }[lang]}歌詞。\n主題與故事：${theme}\n情緒：${mood || "由你判斷"}\n曲風：${style || "流行"}\n長度：約 ${seconds} 秒的歌，合計約 ${n} 行。\n\n規則：\n- 段落只用這些標記，各自獨立一行：[Verse 1] [Pre-Chorus] [Chorus] [Verse 2] [Bridge] [Outro]\n- 每行 6 到 11 個字；同一段裡互相對應的行，字數相差不超過 1\n- 副歌要有一句好記、會重複的主句；同一段的句尾押韻\n- 寫具體的畫面、動作、物件，少用「夢想」「永遠」「星空」這類空泛的詞\n- 原創，不引用或改寫任何現有歌曲的歌詞\n- 只輸出歌詞本身，不要說明`;
}
