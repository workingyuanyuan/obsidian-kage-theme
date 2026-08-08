// probe-views.mjs — graph / canvas / bases 的色彩探針（Phase 6）。
//
// ── 關卡的措辭必須先修正 ──
//
// PLAN.md §7 把 Phase 6 寫成「色相不越出 18–30°」。照字面執行**會判掉
// 本主題自己的調色盤**：米白 #eee4d5 是 36.0°、次要文字 #bba893 是
// 31.5°、泛黃信紙 #d8c8aa 是 39.1°，四個狀態色分別是 73.7° / 37.9° /
// 8.8° / 207.9°。八個全在帶外，而且全部是規格明文指定的顏色
// （紙張色見指南 §5.2 調色盤，狀態色見 §5.3）。
//
// 18–30° 的正確出處是 §6.4 第 7 條，原文限定「**背景像素**色相僅落在
// 18–30° 或 180–192°，或飽和度 < 0.08」—— 那是背景層的條款。前景色
// 另有 §5.3 一整節管。
//
// 因此本探針的判準是兩段式：
//
//   ① 顏色出自 Kage 調色盤（--kage-* 的實際 RGB 三元組）→ 合格
//   ② 不在調色盤內 → 才要求 18–30° / 180–192°，或彩度 < 12
//
// 比對 RGB 三元組時**忽略 alpha**：指南 §5.1 明文「同一橘棕色系以
// 深淺、面積與**透明度**區分狀態」，透明度變體是規格授權的用法。
// 容差 ±1/255 —— 值繞過 color-mix 之後末位常常差一階。
//
// 彩度門檻 12 與 lib/bg.mjs 同源：8-bit 捨入下 chroma < 12 的像素，
// ±1 就能讓色相跳好幾度，拿它判色相是在量捨入誤差。
//
// ── 三條路徑，因為三個 view 的渲染方式不同 ──
//
//   A. 變數稽核    —— 讀 --graph-* / --canvas-* / --bases-* 的計算值。
//                     抓「還沒被覆寫的 Obsidian 預設」，最便宜也最早期。
//   B. DOM 稽核    —— canvas 與 bases 的元件是真的 DOM，走 getComputedStyle。
//   C. 像素稽核    —— **graph 是畫在 <canvas> 上的**（Obsidian 用 pixi），
//                     節點顏色由 JS 初始化時讀走 CSS 變數再進 WebGL。
//                     DOM 上沒有節點元素，getComputedStyle 完全看不到它們。
//                     只能截圖後對有彩度的像素做色相直方圖。
//
// C 有一個必須知道的性質：**改了變數之後 graph 不會自己重畫。** 探針
// 每次都開一個新的 graph leaf，讓它在初始化時讀到當前的變數值。
// 沿用既有的 graph 分頁會量到它開啟當時的顏色。
//
// ── 負向測試 ──
//
// 「沒失敗過的檢查等於未經驗證」。--neg 把 Obsidian 的原始綠色
// (#44cf6e) 注回 --graph-node、--graph-node-tag 與 --canvas-color-1，
// 重跑 A、B、C 三條路徑，確認每一條都抓得到。抓不到就是探針壞了，
// 不是主題乾淨。
//
// C 的判準刻意用**侵蝕後**的數字：關卡判的是 solid，若拿 bad 當判準，
// 侵蝕寫錯而把真違規一起吃掉時，bad 仍然很大、測試照樣「通過」，
// 而關卡已經失效。實測注入後 bad 53778 / solid 53684，侵蝕保留 99.8%。
//
// 用法：
//   node tools/probe-views.mjs              A + B + C
//   node tools/probe-views.mjs --neg        另跑負向測試
//   node tools/probe-views.mjs --keep-shot  保留 graph 截圖到 tmp/

import { writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeCli, sleep } from './lib/obs.mjs';
import { decodePNG } from './lib/png.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const runNeg = args.includes('--neg');
const keepShot = args.includes('--keep-shot');

const { evalJSON, runScript, cdp, openViewType, keepFramesAlive } = makeCli();

// 截圖會等一個畫格，而畫面靜止時那個畫格永遠不會來 —— 完整成因與
// 試錯記錄在 lib/obs.mjs 的 keepFramesAlive()。這一支尤其容易踩到：
// 它連拍同一個靜止畫面兩次來確認那不是動畫。
const stopFrames = keepFramesAlive();
process.on('exit', stopFrames);

const CHROMA_MIN = 12;
const BANDS = [[18, 30], [180, 192]];

// ── 侵蝕後的「成面」門檻（Phase 7 修）──
//
// 原本寫的是 solid > 0 就失敗，而那條在 Phase 7 之後開始間歇性地叫。
// 查證方式是連跑：同一份主題、同一個 vault，侵蝕後的殘量在 0 與 1 之間
// 跳（實測 1 / 1 / 0 / 0 / 0 / 0）。成因不是樣式，是 graph 本身 ——
// 力導向模擬每次開啟的節點落點都不同，兩個合法色的節點偶爾會疊出一組
// 「有兩個正交鄰居」的反鋸齒像素，剛好通過侵蝕。
//
// 侵蝕的前提是「真正的違規是一塊連續的面」。1 px 不是面。負向測試注入
// 真違規時侵蝕後是 57492 px —— 門檻放到 8 仍有四個數量級的餘裕，
// 而間歇性誤報會讓整套回歸失去可信度（會開始有人重跑到過為止）。
//
// 這個值不是隨手挑的：它必須小到任何真正被塗色的元件都跨得過去
//（graph 最小的節點在 DPR 1.5 下也有數百個實體像素），
// 又大到吃得掉模擬抖動。負向測試每次都會確認前半仍然成立。
const SOLID_MIN = 8;

// ── 已登記的既有偏離 ──
//
// 判準是「顏色必須出自調色盤」。#8a7d6d 不在調色盤裡 —— 它是
// 30-components.css 直接寫死的 --text-faint 十六進位字面量，不是
// 任何 --kage-* token，而且 kage-visual-kit 的 tokens.json 裡也查無此色。
//
// 它是 Phase 4 的既有決定，不是 Phase 6 引入的：40-chrome.css 有一整段
// 在講它（對比 3.83:1、chrome 全層禁止拿它當文字色、以及「改那個變數
// 會波及正文層，而 Phase 3/4 的驗收建立在既有值上」）。
//
// 因此這裡**登記而不修改**：Phase 6 無權推翻另一個階段寫明理由的決定，
// 但也不該讓它從關卡下溜過去而不留痕跡。報表上它是 ⚠ 不是 ✓。
//
// 要清掉它有兩條路，都不屬本階段：把它換成 --kage-text-muted-on-dark
// （會讓 faint 與 muted 失去層級差），或正式把它收進 tokens 並在
// kit 的 tokens.json 立案（等於替設計語言新增一個色）。
const DEVIATIONS = [
  {
    hex: '#8a7d6d',
    why: '30-components.css 的 --text-faint 字面量；來歷與取捨見 40-chrome.css 檔尾',
    scope: 'Phase 4 既有決定，非本階段引入',
  },
];
const isDeviation = (hex) => DEVIATIONS.find(d => d.hex === String(hex).toLowerCase());

// ── node 端的色彩工具（與探針內的同式，兩邊都要用）──
const hueOf = (r, g, b) => {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (d < 1e-9) return { h: null, chroma: 0 };
  let h;
  if (mx === r) h = 60 * (((g - b) / d) % 6);
  else if (mx === g) h = 60 * ((b - r) / d + 2);
  else h = 60 * ((r - g) / d + 4);
  if (h < 0) h += 360;
  return { h, chroma: d };
};
const inBands = (h) => h === null || BANDS.some(([a, b]) => h >= a && h <= b);



// ══════════════════════════════════════════════════════════════
// 共用：注入到 Obsidian 內的色彩判定原始碼
//
// 探針在 renderer 裡跑，拿不到 node 端的函式，只能整段字串注入。
// 兩邊的 hue 公式必須一致 —— 不一致的話 A/B 與 C 會對同一個顏色
// 給出不同的色相，而那種不一致不會報錯。
// ══════════════════════════════════════════════════════════════
const COLOR_LIB = `
  const CHROMA_MIN = ${CHROMA_MIN};
  const BANDS = ${JSON.stringify(BANDS)};

  // 交給瀏覽器解析：hsl(calc(258 - 3), …)、color-mix(in oklch, …)、
  // oklch() 這些值手寫轉換必錯，而且錯了不會報錯，只會給出看似合理的數字。
  // ── 不要自己解析色彩字串 ──
  //
  // 這裡踩過兩次，兩次都是靜默給出「看起來合理」的錯誤數字：
  //
  //   第一版 /[\\d.]+/g 硬抓數字。遇到 color-mix() 的計算值
  //     color(srgb 0.662745 0.364706 0.207843 / 0.12)
  //   把 0–1 的浮點數當成 0–255，#a95d35 讀成 #010000，還剛好比中了
  //   --kage-bg-base (#000000)，判定「合格」。
  //
  //   第二版加了 color(srgb …) 分支。遇到 Obsidian canvas 真正在用的
  //     oklch(0.509731 0.112636 31.2689 / 0.7)
  //   又掉回舊路徑，把 chroma 0.11 與 hue 31.27 當成 G 和 B，
  //   於是六個暖色節點全部被報成「色相 240°」的藍色違規。
  //
  // 正確作法是讓瀏覽器做色彩空間轉換 —— canvas 2D 的輸出恆為 sRGB
  // 位元組，不管來源是 oklch、oklab、lab、hwb 還是 color-mix。
  // probe-comp.mjs 早就是這樣做的（它在 callout 的 oklch 上踩過同一件事）。
  //
  // alpha 靠兩次繪製反推：同一個顏色分別畫在純黑與純白上，
  // 兩者的差恰好是 255×(1−a)。
  const __el = document.createElement("span");
  __el.style.position = "absolute"; __el.style.visibility = "hidden";
  document.body.appendChild(__el);
  const __cvs = document.createElement("canvas");
  __cvs.width = __cvs.height = 1;
  const __cx = __cvs.getContext("2d", { willReadFrequently: true });
  const resolve = (v) => {
    v = String(v || "").trim();
    if (!v || v === "none" || v === "transparent") return { r:0, g:0, b:0, a:0 };
    // 先讓 CSS 把 var() / calc() 解析掉 —— canvas 的 fillStyle 不認識它們。
    __el.style.color = "";
    __el.style.color = "rgb(1, 2, 3)";
    __el.style.color = v;
    const resolved = getComputedStyle(__el).color;
    if (resolved === "rgb(1, 2, 3)") return null;

    const draw = (under) => {
      __cx.globalCompositeOperation = "copy";
      __cx.fillStyle = under;
      __cx.fillRect(0, 0, 1, 1);
      __cx.globalCompositeOperation = "source-over";
      // 哨兵：fillStyle 遇到無效字串會**靜默保留前一個值**。
      __cx.fillStyle = "#010203";
      __cx.fillStyle = resolved;
      if (__cx.fillStyle === "#010203") return null;
      __cx.fillRect(0, 0, 1, 1);
      return __cx.getImageData(0, 0, 1, 1).data;
    };
    const b = draw("#000"), w = draw("#fff");
    if (!b || !w) return null;
    const a = 1 - (w[0] - b[0]) / 255;
    if (a <= 0.002) return { r:0, g:0, b:0, a:0 };
    return { r: b[0]/a, g: b[1]/a, b: b[2]/a, a: +a.toFixed(4) };
  };

  const hueOf = (c) => {
    const r = c.r/255, g = c.g/255, b = c.b/255;
    const mx = Math.max(r,g,b), mn = Math.min(r,g,b), d = mx - mn;
    if (d < 1e-9) return { h: null, chroma: 0 };
    let h;
    if (mx === r) h = 60 * (((g-b)/d) % 6);
    else if (mx === g) h = 60 * ((b-r)/d + 2);
    else h = 60 * ((r-g)/d + 4);
    if (h < 0) h += 360;
    return { h, chroma: d * 255 };
  };
  const inBands = (h) => h === null || BANDS.some(b => h >= b[0] && h <= b[1]);
  const hex = (c) => "#" + [c.r,c.g,c.b].map(v =>
    Math.round(v).toString(16).padStart(2,"0")).join("");

  // ── 調色盤：--kage-* 的實際 RGB 三元組 ──
  // 從**執行中的**主題讀，不從 src/00-tokens.css 讀 —— 探針要驗的是
  // 使用者眼前那一版，不是倉庫裡那一版（沒 --install 就會不一致）。
  const walkNames = () => {
    const names = new Set();
    const walk = (list, d) => {
      for (let j = 0; j < list.length; j++) {
        const r = list[j];
        if (r.cssRules && d < 4) walk(r.cssRules, d + 1);
        if (!r.style || !r.cssText) continue;
        const m = r.cssText.match(/--[a-zA-Z0-9-]+\\s*:/g);
        if (m) for (const s of m) names.add(s.replace(/\\s*:$/, ""));
      }
    };
    // 用索引迴圈，不用 for..of —— 這個 Electron 的 CSSRuleList /
    // StyleSheetList **不可迭代**，for..of 會靜默只收到極少數名字
    // （探勘時實測 1168 個變數只收到 1 個，而且不拋錯）。
    for (let i = 0; i < document.styleSheets.length; i++) {
      let rr; try { rr = document.styleSheets[i].cssRules; } catch (e) { continue; }
      if (rr) walk(rr, 0);
    }
    return [...names];
  };

  const cs = getComputedStyle(document.body);
  const ALL_NAMES = walkNames();
  const PALETTE = [];
  for (const n of ALL_NAMES) {
    if (!n.startsWith("--kage-")) continue;
    const c = resolve(cs.getPropertyValue(n).trim());
    if (c) PALETTE.push({ name: n, r: Math.round(c.r), g: Math.round(c.g),
                          b: Math.round(c.b), a: c.a });
  }
  // alpha 忽略：§5.1 明文允許用透明度區分狀態，故只比對 RGB 三元組。
  //
  // 但**回報**時要挑對名字：好幾個 token 共用同一組 RGB（--kage-hairline
  // 與 --kage-text-on-dark 都是 238,228,213，只差 alpha）。取第一個會讓
  // --graph-text 被標成「token hairline」，讀報表的人會以為對映錯了。
  // 故先找 alpha 也吻合的，找不到才退回同 RGB 的第一個。
  //
  // 容差必須隨 alpha 放大。半透明色的原色是從合成結果反推的
  // （b[0]/a），而 b[0] 是 8-bit 量化過的整數 —— 誤差被放大 1/a 倍。
  // Obsidian 的 canvas 卡片底是 alpha 0.07，那就是 ±14 的不確定度；
  // 固定用 ±1 會讓每一張卡片都比不中調色盤，然後被報成違規。
  //
  // 放寬到 ±1/a 不會放行真正的違規：alpha 0.07 下容差 15，而綠色
  // #44cf6e 到最接近的調色盤色（#6b7350）各通道差 39/92/30，仍然差得遠。
  const inPalette = (c) => {
    const tol = Math.max(1, Math.ceil(1 / Math.max(c.a, 0.02)));
    const rgbHit = PALETTE.filter(p =>
      Math.abs(p.r - c.r) <= tol && Math.abs(p.g - c.g) <= tol && Math.abs(p.b - c.b) <= tol);
    if (!rgbHit.length) return null;
    return rgbHit.find(p => Math.abs(p.a - c.a) < 0.005) || rgbHit[0];
  };

  /** 三態判定：palette / band / violation。 */
  const judge = (c) => {
    if (!c || c.a === 0) return null;
    const p = inPalette(c);
    if (p) return { verdict: "palette", token: p.name };
    const { h, chroma } = hueOf(c);
    if (chroma < CHROMA_MIN) return { verdict: "achromatic", h, chroma };
    if (inBands(h)) return { verdict: "band", h, chroma };
    return { verdict: "violation", h, chroma };
  };
`;



// ══════════════════════════════════════════════════════════════
// A. 變數稽核
// ══════════════════════════════════════════════════════════════
function auditVars() {
  return runScript(`
(() => {
  const out = (o) => require("fs").writeFileSync(__OUT__, JSON.stringify(o), "utf8");
  try {
    ${COLOR_LIB}
    const rows = [];
    for (const n of ALL_NAMES.sort()) {
      if (!/^--(graph|canvas|bases)/.test(n)) continue;
      const raw = cs.getPropertyValue(n).trim();
      if (!raw) continue;
      const c = resolve(raw);
      if (!c || c.a === 0) continue;
      const j = judge(c);
      if (!j) continue;
      rows.push({ name: n, raw: raw.slice(0, 52), hex: hex(c), alpha: +c.a.toFixed(3),
                  ...j, h: j.h === null || j.h === undefined ? null : +j.h.toFixed(1),
                  chroma: j.chroma === undefined ? 0 : +j.chroma.toFixed(1) });
    }
    // §5.3「禁止純白、純黑」—— 不屬色相判準（純白無色相），但既然掃到了就報。
    const white = rows.filter(r => r.hex === "#ffffff");
    out({ ok: true, paletteSize: PALETTE.length, rows, white });
  } catch (e) { out({ ok:false, reason: String(e && e.stack || e) }); }
})();`);
}



// ══════════════════════════════════════════════════════════════
// B. DOM 稽核（canvas / bases）
// ══════════════════════════════════════════════════════════════
function auditDom(label) {
  return runScript(`
(() => {
  const out = (o) => require("fs").writeFileSync(__OUT__, JSON.stringify(o), "utf8");
  try {
    ${COLOR_LIB}
    const host = document.querySelector(".workspace-leaf.mod-active .workspace-leaf-content");
    if (!host) { out({ ok:false, reason:"找不到作用中窗格" }); return; }
    const type = host.getAttribute("data-type");

    // ── 只看畫得出來的顏色 ──
    //
    // 未設定的邊框色會計算成 currentColor，也就是元素的 color。第一版
    // 因此把「一個 #8a7d6d 的 svg」報成七筆違規（color + 四個邊框 +
    // outline + stroke），全部指向同一個看不見的東西 —— 那個邊框寬度
    // 是 0，螢幕上根本沒有它。報表被灌水成七倍，而真正的違規混在裡面。
    //
    // 判準：邊框色只在該邊 width > 0 且 style 不是 none 時才算數；
    // outline 同理；fill / stroke 只在 SVG 上算數。
    const visible = (st, p) => {
      const side = p.match(/^border(Top|Right|Bottom|Left)Color$/);
      if (side) {
        const k = side[1];
        return parseFloat(st["border" + k + "Width"]) > 0 &&
               st["border" + k + "Style"] !== "none";
      }
      if (p === "outlineColor") {
        return parseFloat(st.outlineWidth) > 0 && st.outlineStyle !== "none";
      }
      return true;
    };

    const PROPS = ["color", "backgroundColor", "borderTopColor", "borderRightColor",
                   "borderBottomColor", "borderLeftColor", "outlineColor", "fill", "stroke"];
    const seen = new Map();
    const els = host.querySelectorAll("*");
    for (const el of els) {
      const st = getComputedStyle(el);
      const isSvg = el.namespaceURI === "http://www.w3.org/2000/svg";
      for (const p of PROPS) {
        if ((p === "fill" || p === "stroke") && !isSvg) continue;
        const v = st[p];
        if (!v || v === "none" || v === "transparent") continue;
        if (!visible(st, p)) continue;
        const c = resolve(v);
        const j = judge(c);
        if (!j) continue;
        // 只留違規與帶內非調色盤色 —— palette/achromatic 數量龐大且無資訊。
        if (j.verdict === "palette" || j.verdict === "achromatic") continue;
        const key = p + "|" + hex(c);
        if (seen.has(key)) { seen.get(key).count++; continue; }
        // SVG 元素的 className 是 SVGAnimatedString，toString() 會吐
        // "[object SVGAnimatedString]" —— 對報表毫無用處，得走 getAttribute。
        const cls = (el.getAttribute("class") || "").trim().slice(0, 46);
        seen.set(key, {
          prop: p, hex: hex(c), verdict: j.verdict,
          h: j.h === null || j.h === undefined ? null : +j.h.toFixed(1),
          chroma: +(j.chroma || 0).toFixed(1), count: 1,
          tag: el.tagName.toLowerCase(), cls,
          // 原始計算字串必須留著。少了它，「#0100f5 是哪來的」只能靠猜，
          // 而這個色系（色相 240°、r=1）看起來就像色彩解析出錯，不像
          // 真的有人把它寫進 CSS。留下 raw 才分得出「主題用錯色」與
          // 「探針算錯色」—— 兩者在報表上完全同形。
          raw: String(v).slice(0, 72),
        });
      }
    }
    // 六個使用者色只有在節點真的渲染出來時才驗得到。節點數 0 卻回報
    // 「沒有違規」是恆真，不是通過 —— 呼叫端必須看得到這個數字。
    const nodes = host.querySelectorAll(".canvas-node-container").length;
    const themed = host.querySelectorAll(".canvas-node.is-themed").length;
    out({ ok:true, type, elements: els.length, nodes, themed,
          findings: [...seen.values()] });
  } catch (e) { out({ ok:false, reason: String(e && e.stack || e) }); }
})();`);
}



// ══════════════════════════════════════════════════════════════
// C. 像素稽核（graph）
// ══════════════════════════════════════════════════════════════

/** 允許的色相區間 = 兩條規格帶 ∪ 每個調色盤色的色相 ±3°，合併後回傳。
 *
 *  為什麼調色盤色要納入：graph 節點會被塗成 --kage-paper-letter（39.1°）
 *  與 --kage-text-muted-on-dark（31.5°），兩者都在 18–30° 之外但都是
 *  規格授權的色（判準 ①）。只用 18–30° 判像素會判掉自己的正確實作。
 *
 *  ±3° 是給反鋸齒的餘裕：節點邊緣是節點色與背景色的混合，而 RGB 線性
 *  混合不保持色相 —— 兩個相鄰的合法色之間會出現中間色相。合併區間讓
 *  連續的暖色跨度變成單一區間，中間色相自然落在裡面。
 */
function allowedHueIntervals(paletteHues) {
  const iv = BANDS.map(b => [...b]);
  for (const h of paletteHues) if (h !== null) iv.push([h - 3, h + 3]);
  iv.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const cur of iv) {
    const last = merged[merged.length - 1];
    if (last && cur[0] <= last[1]) last[1] = Math.max(last[1], cur[1]);
    else merged.push([...cur]);
  }
  return merged;
}

// 截圖前必須先開 keepFramesAlive()，見 lib/obs.mjs。
function capture() {
  const out = cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  const m = out.match(/"data"\s*:\s*"([A-Za-z0-9+/=\\\s]+)"/);
  if (!m) throw new Error(`captureScreenshot 沒有回傳 data：${out.slice(0, 200)}`);
  return Buffer.from(m[1].replace(/\s/g, ''), 'base64');
}

/** 取作用中窗格的矩形與調色盤色相，供像素稽核用。 */
function graphGeom() {
  return runScript(`
(() => {
  const out = (o) => require("fs").writeFileSync(__OUT__, JSON.stringify(o), "utf8");
  try {
    ${COLOR_LIB}
    const host = document.querySelector(".workspace-leaf.mod-active .workspace-leaf-content");
    if (!host) { out({ ok:false, reason:"找不到作用中窗格" }); return; }
    // 量 .view-content 而非整個 leaf —— leaf 含分頁列與 view-header，
    // 那些是 chrome 的顏色，不屬 graph 的畫布。
    const vc = host.querySelector(".view-content") || host;
    const r = vc.getBoundingClientRect();
    const cv = vc.querySelector("canvas");
    // graph 的設定面板。它是 DOM，顏色由判準 A/B 逐個變數查過了；
    // 像素判準存在的唯一理由是「節點畫在 canvas 上，DOM 看不到」。
    // 面板展開時把它排除，理由見 auditGraphPixels()。
    const gc = vc.querySelector(".graph-controls");
    const gr = gc ? gc.getBoundingClientRect() : null;
    const hues = PALETTE.map(p => { const q = hueOf(p); return q.h === null ? null : +q.h.toFixed(2); });
    out({ ok:true, type: host.getAttribute("data-type"),
          rect: [r.x, r.y, r.width, r.height],
          controls: gr && gr.width > 2 && gr.height > 2
            ? [gr.x, gr.y, gr.width, gr.height] : null,
          hasCanvas: !!cv, vw: innerWidth, dpr: devicePixelRatio,
          paletteHues: hues,
          nodeCount: (window.app && app.metadataCache && app.vault)
            ? app.vault.getMarkdownFiles().length : null });
  } catch (e) { out({ ok:false, reason: String(e && e.stack || e) }); }
})();`);
}

function auditGraphPixels(tag) {
  const g = graphGeom();
  if (!g.ok) throw new Error(g.reason);
  if (g.type !== 'graph') throw new Error(`作用中窗格是 ${g.type}，不是 graph`);
  if (!g.hasCanvas) throw new Error('graph 的 view-content 裡沒有 <canvas> —— 圖還沒渲染');

  const shot = capture();
  const img = decodePNG(shot);
  const s = img.width / g.vw;                       // 截圖是實體像素，rect 是 CSS px
  const [rx, ry, rw, rh] = g.rect;
  const x0 = Math.max(0, Math.round(rx * s)), y0 = Math.max(0, Math.round(ry * s));
  const w = Math.min(Math.round(rw * s), img.width - x0);
  const h = Math.min(Math.round(rh * s), img.height - y0);

  if (keepShot) {
    const p = join(ROOT, 'tmp'); mkdirSync(p, { recursive: true });
    writeFileSync(join(p, `graph-${tag}.png`), shot);
  }

  const intervals = allowedHueIntervals(g.paletteHues);
  const ok = (hue) => intervals.some(([a, b]) => hue >= a && hue <= b);

  // ── 為什麼要把 .graph-controls 挖掉 ──
  //
  // 這條判準的存在理由只有一個：graph 的節點與連線畫在 <canvas> 上，
  // DOM 查不到顏色，只能量像素。設定面板不是那種東西 —— 它是普通 DOM，
  // 每一個顏色變數都已經被判準 A（graph 變數）與 B（未覆寫的 Obsidian
  // 變數）逐個查過。拿像素判準再掃它一次，量到的不是顏色而是**文字的
  // 次像素反鋸齒**。
  //
  // 實測（面板展開、1920×1080 @ DPR 1.5）：越界 3859 px、侵蝕後 2477 px
  // 成面，外接框 121×593 恰好等於面板的內容區。最常見的越界像素是
  //     160,36,31（h2）與 40,36,132（h243）
  //     128,36,31（h3）與 40,36,96（h244）
  // ——R 與 B 互換而 G 完全相同，那是 LCD 次像素反鋸齒的指紋，不是誰把
  // 東西塗成了紫色。面板裡的小字夠密，一像素寬的色邊在四鄰域侵蝕下
  // 仍有兩個鄰居，所以侵蝕擋不住它。
  //
  // Phase 6 當初量到「侵蝕後 0 px」是因為那時面板是收合的。也就是說
  // 這條判準的結果取決於一個它沒有控制、也沒有回報的介面狀態 ——
  // 那比失敗本身更值得修：一條會隨環境翻面的判準，綠燈也不能信。
  //
  // 排除的是矩形區域而非「所有文字」：面板以外若有人真的塗了一塊綠色，
  // 照樣抓得到。面板本身的顏色仍由 A/B 兩條負責。
  const cut = g.controls ? [
    Math.round(g.controls[0] * s) - x0, Math.round(g.controls[1] * s) - y0,
    Math.round(g.controls[2] * s), Math.round(g.controls[3] * s),
  ] : null;
  const inCut = (x, y) => cut &&
    x >= cut[0] && x < cut[0] + cut[2] && y >= cut[1] && y < cut[1] + cut[3];

  let total = 0, chromatic = 0, bad = 0;
  const badHist = new Map();                        // 每 5° 一格
  // 違規像素的位置點陣圖，供後面做侵蝕。
  const badMask = new Uint8Array(w * h);
  // 違規像素的外接框。只給百分比的話，「哪個元件在違規」還是得靠猜；
  // 有了框就能直接對到畫面上的位置（實測第一次跑出來的紫色全部擠在
  // view-content 右上角一小塊 —— 那是 graph 的控制面板，不是節點）。
  let bx0 = Infinity, by0 = Infinity, bx1 = -1, by1 = -1;
  const ch = img.channels;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (inCut(x, y)) continue;
      const i = ((y0 + y) * img.width + (x0 + x)) * ch;
      const r = img.data[i], gg = img.data[i + 1], b = img.data[i + 2];
      total++;
      const { h: hue, chroma } = hueOf(r, gg, b);
      if (chroma < CHROMA_MIN) continue;
      chromatic++;
      if (ok(hue)) continue;
      bad++;
      badMask[y * w + x] = 1;
      const k = Math.floor(hue / 5) * 5;
      badHist.set(k, (badHist.get(k) || 0) + 1);
      if (x < bx0) bx0 = x; if (x > bx1) bx1 = x;
      if (y < by0) by0 = y; if (y > by1) by1 = y;
    }
  }

  // ── 侵蝕：把反鋸齒雜訊與真正的違規分開 ──
  //
  // 兩個都合法的顏色相鄰時，邊界上的反鋸齒像素是它們在 **sRGB 線性
  // 內插**下的中間值，而線性內插不保持色相 —— 於是邊界會冒出幾顆
  // 落在容許區間之外的像素。文字的次像素反鋸齒更明顯，它本來就會
  // 產生紅／藍色邊。
  //
  // 這類雜訊的特徵是**孤立或一像素寬**；真正「有人把某個東西塗成綠色」
  // 一定是連續的面。所以只採計四鄰域裡至少有兩個鄰居也違規的像素
  // ——即違規區域的內部點。一像素寬的邊緣線全部會被侵蝕掉，
  // 而一塊實心色域的內部完好無損。
  //
  // 負向測試會驗證這條侵蝕沒有把真的違規一起吃掉。
  let solid = 0;
  let sx0 = Infinity, sy0 = Infinity, sx1 = -1, sy1 = -1;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      if (!badMask[y * w + x]) continue;
      const n = badMask[(y - 1) * w + x] + badMask[(y + 1) * w + x] +
                badMask[y * w + x - 1] + badMask[y * w + x + 1];
      if (n < 2) continue;
      solid++;
      if (x < sx0) sx0 = x; if (x > sx1) sx1 = x;
      if (y < sy0) sy0 = y; if (y > sy1) sy1 = y;
    }
  }
  // 回報成 view-content 內的 CSS px，與 DOM 的座標系一致才好對元件。
  const box = bad
    ? [Math.round(bx0 / s), Math.round(by0 / s),
       Math.round((bx1 - bx0 + 1) / s), Math.round((by1 - by0 + 1) / s)]
    : null;
  const solidBox = solid
    ? [Math.round(sx0 / s), Math.round(sy0 / s),
       Math.round((sx1 - sx0 + 1) / s), Math.round((sy1 - sy0 + 1) / s)]
    : null;
  return {
    rect: [Math.round(rx), Math.round(ry), Math.round(rw), Math.round(rh)],
    shot: `${img.width}×${img.height}`, scale: +s.toFixed(3),
    total, chromatic, bad, box, solid, solidBox,
    controls: g.controls
      ? [Math.round(g.controls[0] - rx), Math.round(g.controls[1] - ry),
         Math.round(g.controls[2]), Math.round(g.controls[3])]
      : null,
    badPct: chromatic ? +(bad / chromatic * 100).toFixed(2) : 0,
    intervals: intervals.map(([a, b]) => `${a.toFixed(0)}–${b.toFixed(0)}`),
    hist: [...badHist.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8),
    nodeCount: g.nodeCount,
  };
}



// ══════════════════════════════════════════════════════════════
// 執行
// ══════════════════════════════════════════════════════════════
const pad = (v, n) => String(v).padEnd(n);
const padS = (v, n) => String(v).padStart(n);
let failed = false;

/** 開一個 view、跑 fn、關掉。lesson：探針弄髒的共用狀態自己收拾。 */
function withView(type, fn) {
  const v = openViewType(type);
  try {
    if (!v.matched) {
      console.log(`  ⚠ 要求 ${type}，實際開出 ${v.type} —— 這格沒驗到`);
      return null;
    }
    return fn();
  } finally { v.close(); }
}

// ── canvas 與 bases 不能用 openViewType 開 ──
//
// 它們是**檔案型 view**：setViewState({type:"canvas"}) 對一個空 leaf
// 不會拋錯，只是靜默留在 empty（實測兩者都回 data-type="empty"）。
// obs.mjs 的 openViewType 有 matched 檢查所以不會誤報通過，但那也代表
// 這兩格永遠驗不到 —— 必須開真的檔案。
//
// canvas：vault 裡一個 .canvas 都沒有，臨時建一個。六個節點刻意各用
// 一個 color 值（"1"–"6"），否則 --canvas-color-1..6 根本不會出現在
// DOM 上，這條檢查就成了恆真。
// bases：優先用 vault 既有的 .base（格式跟著 Obsidian 版本走，自己
// 造一個容易寫出當前版本不吃的語法）；沒有才臨時建。
const CANVAS_JSON = JSON.stringify({
  nodes: [1, 2, 3, 4, 5, 6].map((n, i) => ({
    id: `n${n}`, type: 'text', text: `# 節點 ${n}\n色彩 ${n}`,
    x: (i % 3) * 300, y: Math.floor(i / 3) * 200,
    width: 260, height: 140, color: String(n),
  })).concat([{ id: 'n0', type: 'text', text: '無色節點', x: 900, y: 0,
                width: 260, height: 140 }]),
  edges: [
    { id: 'e1', fromNode: 'n1', fromSide: 'right', toNode: 'n2', toSide: 'left' },
    { id: 'e2', fromNode: 'n2', fromSide: 'right', toNode: 'n3', toSide: 'left', color: '4' },
  ],
}, null, 1);

const TMP_CANVAS = 'kage-probe-views.canvas';
const TMP_BASE = 'kage-probe-views.base';
const BASE_YAML = 'views:\n  - type: table\n    name: 表格\n';

/** 開一個檔案型 view。回傳 { matched, type, close() }。 */
function withFileView(kind, fn) {
  const ext = kind === 'canvas' ? 'canvas' : 'base';
  const tmpPath = kind === 'canvas' ? TMP_CANVAS : TMP_BASE;
  const content = kind === 'canvas' ? CANVAS_JSON : BASE_YAML;
  // canvas 一律用自建檔（要控制六個顏色都出場）；base 優先用既有的。
  const preferExisting = kind === 'bases';

  // 走 runScript 而非 evalJSON：canvas 的 JSON 本體讓 payload 到 2182 bytes，
  // 超過 obs.mjs 的 IPC 安全上限。那條上限不是保守估計 —— 超過會讓
  // Obsidian 主行程 JSON.parse 半個 chunk 而**整個應用程式崩潰**。
  const r = runScript(`
(() => {
  const out = (o) => require("fs").writeFileSync(__OUT__, JSON.stringify(o), "utf8");
  try {
    const ext = ${JSON.stringify(ext)};
    const p = ${JSON.stringify(tmpPath)};
    const body = ${JSON.stringify(content)};
    const prefer = ${preferExisting};
    const found = prefer
      ? app.vault.getFiles().find(f => f.extension === ext && !f.path.startsWith("kage-probe"))
      : null;
    (async () => {
      let f = found;
      if (!f) {
        const old = app.vault.getAbstractFileByPath(p);
        if (old) await app.vault.delete(old);
        f = await app.vault.create(p, body);
        window.__kageTmpFile = p;
      }
      const l = app.workspace.getLeaf("tab");
      window.__kageFileLeaf = l;
      await l.openFile(f);
      app.workspace.setActiveLeaf(l, { focus: true });
    })();
    out({ ok: true, existing: found ? found.path : null });
  } catch (e) { out({ ok: false, reason: String(e && e.stack || e) }); }
})();`);
  if (!r.ok) { console.log(`  ⚠ ${kind} 開檔失敗：${r.reason}`); return null; }
  // 開檔是 async 而 eval 不等 promise —— canvas/bases 的首次渲染比
  // markdown 慢得多（bases 要跑查詢），給足時間再量。
  sleep(4000);

  // canvas 只渲染視野內的節點。節點座標是檔案裡寫死的，而開啟時的視野
  // 由 Obsidian 決定 —— 實測同一個檔兩次開啟，一次掃到 208 個元素、
  // 一次只有 89 個（節點全部落在視野外）。89 個那次**不會報錯**，
  // 六個顏色的檢查直接變成恆真。
  if (kind === 'canvas') {
    evalJSON('(()=>{try{const l=window.__kageFileLeaf;' +
      'const c=l&&l.view&&l.view.canvas;if(c&&c.zoomToFit)c.zoomToFit();' +
      'return JSON.stringify({z:!!(c&&c.zoomToFit)})}' +
      'catch(e){return JSON.stringify({z:false,e:String(e.message)})}})()');
    sleep(1800);
  }

  const got = evalJSON(
    '(()=>{const a=document.querySelector(".workspace-leaf.mod-active .workspace-leaf-content");' +
    'return JSON.stringify({type:a&&a.getAttribute("data-type")});})()'
  ).type;

  try {
    if (got !== kind) {
      console.log(`  ⚠ 要求 ${kind}，實際開出 ${got}（來源 ${r.existing || tmpPath}）—— 這格沒驗到`);
      return null;
    }
    console.log(`  ${kind}：來源 ${r.existing || tmpPath + '（臨時建立）'}`);
    return fn();
  } finally {
    // 收拾自己弄出來的東西。三個要點，都是實測踩出來的：
    //
    // ① detach() 要單獨 try —— 第一版寫成 `if(l)l.detach(); …刪檔…`，
    //    leaf 已經不在時 detach 會拋，於是**後面的刪檔整段不執行**，
    //    臨時 .canvas 就留在使用者的 vault 裡。
    // ② 刪檔依「是不是我們建的」判斷，不依 window 上的旗標 —— 探針
    //    中途崩潰時旗標會連同該次執行一起消失，檔案卻留著。
    // ③ **關閉與刪除必須分成兩次呼叫，中間要等。** canvas 檢視在
    //    detach 時會把畫布存回檔案。同一次呼叫裡「detach 然後刪檔」，
    //    刪除確實執行、也回報成功，但那個待寫入的存檔隨後又把檔案
    //    寫了回來 —— 於是 vault 裡永遠留著一個 kage-probe-views.canvas，
    //    而 app.vault.delete() 從頭到尾沒有報過任何錯。
    const created = !r.existing;
    try {
      runScript(`
(() => {
  const out = (o) => require("fs").writeFileSync(__OUT__, JSON.stringify(o), "utf8");
  const l = window.__kageFileLeaf; delete window.__kageFileLeaf;
  try { if (l) l.detach(); } catch (e) { /* 已經不在了，不影響刪檔 */ }
  delete window.__kageTmpFile;
  out({ ok: 1 });
})();`);
      sleep(1200);                    // 等 detach 觸發的存檔落地

      if (created) {
        const del = runScript(`
(() => {
  const out = (o) => require("fs").writeFileSync(__OUT__, JSON.stringify(o), "utf8");
  const p = ${JSON.stringify(tmpPath)};
  (async () => {
    const f = app.vault.getAbstractFileByPath(p);
    if (f) { try { await app.vault.delete(f); } catch (e) {} }
  })();
  out({ ok: 1 });
})();`);
        sleep(900);
        // 刪完要回頭確認。delete() 成功回傳不代表檔案不見了（見上）。
        const still = runScript(`
(() => {
  const out = (o) => require("fs").writeFileSync(__OUT__, JSON.stringify(o), "utf8");
  out({ left: !!app.vault.getAbstractFileByPath(${JSON.stringify(tmpPath)}) });
})();`);
        if (still.left) console.error(`⚠ ${tmpPath} 仍留在 vault 裡，請手動刪除`);
      }
    } catch (e) { console.error(`⚠ ${kind} 臨時檔未清除：${e.message}`); }
  }
}

/** 把作用中窗格還給 markdown。不還原的話，下一個探針（probe-type）
 *  會量到欄寬 0px，而那看起來像排印壞了。 */
function restoreActiveLeaf() {
  try {
    evalJSON(
      "JSON.stringify((()=>{const r=document.querySelector('.mod-root');" +
      "const ls=app.workspace.getLeavesOfType('markdown').filter(l=>r&&r.contains(l.containerEl));" +
      "if(ls.length)app.workspace.setActiveLeaf(ls[0],{focus:true});" +
      "return{restored:ls.length>0};})())");
  } catch (e) { console.error(`⚠ 作用中窗格未還原：${e.message}`); }
}


// ══════════════════════════════════════════════════════════════
// 前置：把頁面拉回 visible
//
// Windows 的 Chromium 有原生視窗遮蔽偵測（Native Window Occlusion
// Tracking）。Obsidian 的視窗被別的視窗蓋住時，document.visibilityState
// 會變成 "hidden"，**requestAnimationFrame 隨之停擺**。
//
// 對本探針的殺傷力：canvas 的節點是虛擬化的 —— Obsidian 先建好
// nodeEl，再由 rAF 驅動的那一輪把它掛進 DOM。rAF 不跑，節點就永遠
// 停在 hasEl:true / inDoc:false，DOM 上一個 .canvas-node-container
// 都沒有。此時六個使用者色的檢查會「通過」，因為根本沒東西可違規。
// 實測就是這樣：同一份 canvas 檔，視窗露出時掃到 208 個元素、
// 被蓋住時只有 89 個，而且不報錯。
//
// 用 Win32 SetForegroundWindow 搶前景不可靠（背景行程沒有前景權限，
// 而且會動到使用者的桌面）。CDP 的 Page.setWebLifecycleState 直接把
// 頁面的生命週期狀態設成 active，不需要真的把視窗叫到前面。
try {
  cdp('Page.setWebLifecycleState', { state: 'active' });
  cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
  sleep(600);
} catch (e) {
  console.error(`⚠ 無法把頁面設為 active：${e.message.split('\n')[0]}`);
}
const vis = evalJSON('JSON.stringify({hidden:document.hidden,vis:document.visibilityState})');
if (vis.hidden) {
  console.error(`✗ 頁面仍是 ${vis.vis} —— rAF 停擺，canvas 節點不會掛進 DOM。`);
  console.error('  這種狀態下的「沒有違規」是恆真，不是通過。請讓 Obsidian 視窗露出後重跑。');
  process.exit(1);
}


console.log('═══ A. 變數稽核 ═══');
const A = auditVars();
if (!A.ok) { console.error(`✗ ${A.reason}`); process.exit(1); }

const aViol = A.rows.filter(r => r.verdict === 'violation');
console.log(`調色盤 ${A.paletteSize} 色 · 解析出顏色的 view 變數 ${A.rows.length} 個\n`);
console.log('變數                                     色值      判定       色相   彩度');
for (const r of A.rows) {
  const mark = r.verdict === 'violation' ? '✗' : '✓';
  const what = r.verdict === 'palette' ? `token ${r.token.replace('--kage-', '')}`
    : r.verdict === 'achromatic' ? '無彩度'
      : r.verdict === 'band' ? '帶內' : '**越界**';
  console.log(`${mark} ${pad(r.name, 39)}${pad(r.hex, 10)}${pad(what, 24)}` +
    `${padS(r.h === null ? '—' : r.h, 6)}${padS(r.chroma, 7)}`);
}
if (aViol.length) failed = true;
console.log(`\n變數層違規：${aViol.length} 個`);
if (A.white.length) {
  console.log(`⚠ 另有純白（§5.3「禁止純白、純黑」，不屬色相判準）：` +
    A.white.map(w => w.name).join(', '));
}


console.log('\n═══ B. DOM 稽核（canvas / bases）═══');
for (const type of ['canvas', 'bases']) {
  const R = withFileView(type, () => auditDom(type));
  if (!R) continue;
  if (!R.ok) { console.log(`  ${type}：✗ ${R.reason}`); failed = true; continue; }
  const v = R.findings.filter(f => f.verdict === 'violation' && !isDeviation(f.hex));
  const dev = R.findings.filter(f => f.verdict === 'violation' && isDeviation(f.hex));
  console.log(`\n  ${type}（掃 ${R.elements} 個元素）：違規 ${v.length} 種` +
    `${dev.length ? `，已登記偏離 ${dev.length} 種` : ''}`);
  if (type === 'canvas') {
    console.log(`  節點 ${R.nodes} 個（其中上色 ${R.themed} 個）` +
      `${R.themed >= 6 ? '' : ' ← 少於 6，六個使用者色沒驗全'}`);
    if (R.themed < 6) {
      console.log('  ✗ 上色節點少於 6 個 —— 這格是恆真，不是通過');
      failed = true;
    }
  }
  for (const f of R.findings) {
    const d = isDeviation(f.hex);
    const mark = f.verdict !== 'violation' ? '·' : d ? '⚠' : '✗';
    console.log(`  ${mark} ${pad(f.prop, 18)}${pad(f.hex, 10)}` +
      `色相 ${padS(f.h ?? '—', 6)}°  ×${padS(f.count, 4)}  <${f.tag}> .${f.cls || '(無)'}`);
    console.log(`      原始值 ${f.raw}`);
    if (d) console.log(`      已登記：${d.why}（${d.scope}）`);
  }
  if (!R.findings.length) console.log('    ✓ 沒有調色盤以外的有彩色');
  if (v.length) failed = true;
}
restoreActiveLeaf();


console.log('\n═══ C. 像素稽核（graph）═══');
console.log('graph 的節點畫在 <canvas> 上，DOM 看不到 —— 只能量像素。');
const C = withView('graph', () => { sleep(2200); return auditGraphPixels('pass'); });
if (C) {
  console.log(`\n  view-content ${C.rect[2]}×${C.rect[3]} @ (${C.rect[0]},${C.rect[1]})` +
    ` · 截圖 ${C.shot} · 縮放 ×${C.scale}`);
  console.log(`  vault 內 markdown 檔 ${C.nodeCount} 個（節點來源）`);
  console.log(`  允許色相區間：${C.intervals.join('  ')}`);
  // 面板狀態一定要印。它會改變量測範圍，而使用者可以隨手開關它 ——
  // 不印的話，同一份主題在兩台機器上會給出不同的數字而沒人知道為什麼。
  console.log(C.controls
    ? `  設定面板：展開（view-content 內 x ${C.controls[0]} y ${C.controls[1]} · ` +
      `${C.controls[2]}×${C.controls[3]}），已排除 —— 它是 DOM，顏色由 A/B 兩條負責`
    : '  設定面板：收合，無須排除');
  console.log(`  像素 ${C.total} · 有彩度（chroma ≥ ${CHROMA_MIN}）${C.chromatic}` +
    ` · 越界 ${C.bad}（${C.badPct}%）· 侵蝕後 ${C.solid}`);
  if (C.bad) {
    console.log(`  越界像素外接框（view-content 內的 CSS px）：` +
      `x ${C.box[0]} y ${C.box[1]} · ${C.box[2]}×${C.box[3]}`);
    console.log('  越界色相分布（每 5° 一格，取前 8）：');
    for (const [k, n] of C.hist) console.log(`    ${padS(k, 4)}–${padS(k + 5, 3)}°  ${n} px`);
  }
  if (C.solid > SOLID_MIN) {
    console.log(`  ✗ 侵蝕後仍有 ${C.solid} px 成面 —— 這是實心色域，不是反鋸齒`);
    console.log(`     位置 x ${C.solidBox[0]} y ${C.solidBox[1]} · ${C.solidBox[2]}×${C.solidBox[3]}`);
    failed = true;
  } else if (C.solid) {
    console.log(`  ✓ 侵蝕後剩 ${C.solid} px（門檻 ${SOLID_MIN}）—— 未達「一塊面」的規模`);
  } else if (C.bad) {
    console.log(`  ✓ 侵蝕後歸零 —— ${C.bad} px 全是孤立或一像素寬的邊緣，`);
    console.log('     屬兩個合法色之間 sRGB 線性內插的產物（內插不保持色相），非樣式違規');
  } else {
    console.log('  ✓ 沒有越界像素');
  }
  if (C.chromatic === 0) {
    console.log('  ⚠ 一個有彩度的像素都沒有 —— 圖可能沒渲染出節點，這格不算通過');
    failed = true;
  }
}
restoreActiveLeaf();



// ══════════════════════════════════════════════════════════════
// 負向測試
// ══════════════════════════════════════════════════════════════
if (runNeg) {
  console.log('\n═══ 負向測試：把 Obsidian 原本的綠色注回去 ═══');
  console.log('沒失敗過的檢查等於未經驗證。A、B、C 三條路徑都必須抓到。\n');

  const VARS = ['--graph-node-tag', '--graph-node', '--canvas-color-1'];
  const inject = (on) => evalJSON(
    '(()=>{const s=document.body.style;' +
    VARS.map(v => on ? `s.setProperty(${JSON.stringify(v)},"#44cf6e");`
                     : `s.removeProperty(${JSON.stringify(v)});`).join('') +
    'return JSON.stringify({v:getComputedStyle(document.body).getPropertyValue("--graph-node").trim()});})()'
  );

  const applied = inject(true);
  console.log(`注入後 --graph-node = ${applied.v}`);
  try {
    const A2 = auditVars();
    const a2 = A2.rows.filter(r => r.verdict === 'violation');
    const caughtA = a2.some(r => r.hex === '#44cf6e');
    console.log(`  A 變數稽核：${caughtA ? '✓ 抓到' : '✗ 沒抓到'}` +
      `（違規 ${a2.length} 個：${a2.map(r => r.name.replace('--', '')).join(', ') || '無'}）`);
    if (!caughtA) failed = true;

    // B：--canvas-color-1 會經過 color-mix(in oklch, …) 才到 border-color，
    // 所以這一格同時驗了 DOM 路徑**與** oklch 的色彩解析 —— 那正是
    // 先前把六個暖色節點誤報成藍色的那條路。
    const B2 = withFileView('canvas', () => auditDom('canvas'));
    if (B2 && B2.ok) {
      const hit = B2.findings.filter(f => f.verdict === 'violation' && !isDeviation(f.hex));
      const caughtB = hit.length > 0;
      console.log(`  B DOM 稽核：${caughtB ? '✓ 抓到' : '✗ 沒抓到'}` +
        `（違規 ${hit.length} 種${hit.length ? '，例如 ' + hit[0].hex + ' 色相 ' + hit[0].h + '°' : ''}）`);
      if (!caughtB) failed = true;
    }

    // C：graph 只在初始化時讀變數 —— 必須開新的 leaf 才會用到注入值。
    //
    // 這裡驗的是 **solid**（侵蝕後）而不是 bad。關卡判的是 solid，
    // 拿 bad 當負向測試的判準等於沒測到侵蝕那一步 —— 若侵蝕寫錯而把
    // 真正的違規一起吃掉，bad 仍然會很大，測試照樣「通過」，
    // 而關卡已經失效了。
    const C2 = withView('graph', () => { sleep(2200); return auditGraphPixels('neg'); });
    if (C2) {
      // 與關卡同一個門檻 —— 負向測試若用比關卡寬的判準，就驗不到關卡本身。
      const caughtC = C2.solid > SOLID_MIN;
      console.log(`  C 像素稽核：${caughtC ? '✓ 抓到' : '✗ 沒抓到'}` +
        `（越界 ${C2.bad} px / ${C2.badPct}%，侵蝕後仍有 ${C2.solid} px` +
        `${C2.hist.length ? '，主要落在 ' + C2.hist[0][0] + '–' + (C2.hist[0][0] + 5) + '°' : ''}）`);
      if (!caughtC) failed = true;
      if (C2.bad > 0 && C2.solid <= SOLID_MIN) {
        console.log('     ✗ 侵蝕把真正的實心違規也吃掉了 —— 關卡形同虛設，必須調整鄰域門檻');
      }
    }
  } finally {
    const cleared = inject(false);
    console.log(`\n清除後 --graph-node = ${cleared.v}`);
    restoreActiveLeaf();
  }
}


console.log('\n────────────────────────────────────────────────────────');
console.log('判準：① 出自 Kage 調色盤 → 合格；② 否則須落在 18–30° / 180–192°，');
console.log('      或彩度 < 12。18–30° 的出處是指南 §6.4 第 7 條，原文限定');
console.log('      「背景像素」；前景色由 §5.3 管，紙張色與四個狀態色都在帶外。');
if (failed) {
  console.log('\n✗ Phase 6 未通過。');
  process.exitCode = 1;
} else {
  console.log('\n✓ Phase 6 通過：三條路徑都沒有調色盤以外的越界色。');
}
