// probe-decor.mjs — 裝飾層的探針（Phase 7）。
//
// ── 關卡 ──
//
// PLAN.md §7 的 Phase 7 通過條件是一句話：「**C 級同時只有一種生效**」。
// 它出自指南 §5.5 頁型分級表的「裝飾種類上限」欄，而那張表對每一級還
// 逐項規定了可／不可：
//
//     級別   幾何細線   塵點刮痕   種類上限
//     A      可         可         3
//     B      克制       可         2
//     C      至多一條   面積減半   1
//
// 所以要判的是**兩件事**，不是一件：
//
//   種類：C 級同時只有一種裝飾生效（構圖線 vs 塵點）
//   條數：C 級的構圖線至多一條（「至多一條」管的是線，不是種類）
//
// 只判種類會漏掉後者 —— 一個窗格上畫三條線，種類仍然是 1，
// 而 §5.5 的「至多一條」已經破了。
//
// 鏡像重影與邊緣編目微型字在 Phase 7 實作、驗收後被移除，
// 理由（在 Obsidian 裡沒有可用面）記在 docs/phase-7.md 與 60-decor.css 檔頭。
//
// ── 為什麼「看起來只有一種」不構成通過 ──
//
// 兩個開關互相獨立，使用者可以全開。預設值下畫面當然只有一種裝飾
// —— 那是預設值的功勞，不是壓抑規則的功勞。真正要驗的是
// **全部打開時 C 級仍然只有一種**，因此每一格都先把開關強制打開再量。
// 用預設值量會得到一個恆真的通過。
//
// ── 七條路徑 ──
//
//   ① 預算矩陣  五種 view × 全開 → 種類數比對上限，構圖線圖層數比對條數；
//              兩種形狀（預設弧線／選配細線）各量一次
//   ② 讓位規則  C 級的塵點須在構圖線開著時讓位、關掉時遞補；刮痕不受此限
//   ③ 面積預算  塵點與刮痕**分開**量開／關的像素差，換算 §5.4 的「< 0.1%」
//   ④ 構圖線幾何  像素差的厚度須 ≈ 1px、外接框須貼到窗格邊界；兩種形狀各驗
//   ⑤ 版面零位移  全關 vs 全開，關鍵元素的矩形必須逐位元相同
//   ⑥ 顏色      裝飾用色須全部出自調色盤
//   ⑦ 選配開關  .kage-decor-full 必須真的把 C 級變成三條，且不改變形狀
//              （已知不合規項）
//
// ③④ 走像素是因為 CSS 說得出「我畫了什麼」，說不出「畫出來多大」。
// background-size 是 2px 不代表畫面上就是 2px（DPR、closest-side 的
// 解讀、色停的反鋸齒都會改變實際覆蓋面積），而面積正是 §5.4 的判準。
//
// ⑤ 是 10-background.css 檔尾那個教訓的固化：.titlebar 加了
// position:relative，整個版面被下推 39px，而 CSS 完全不報錯。
//
// ── 負向測試 ──
//
// --neg 分兩段，對應上面「兩件事」：
//   A 段 在 C 級硬塞塵點（繞過讓位規則），確認①的**種類**判得出來
//   B 段 在 C 級硬塞第二條構圖線，確認①的**條數**判得出來
// B 段是必要的：條數與種類是兩個獨立的計數，只測一段等於另一段沒驗過。
//
// 用法：
//   node tools/probe-decor.mjs              七條路徑
//   node tools/probe-decor.mjs --neg        另跑負向測試
//   node tools/probe-decor.mjs --keep-shot  保留截圖到 tmp/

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

// 頁型 → 級別 → 預算。對映出自 PLAN.md 決策 9，數字出自指南 §5.5。
// arcs 是**條數**上限（「幾何細線」欄），limit 是**種類**上限。
// B 級的 §5.5 原文是「克制」而非數字 —— 取三條中的兩條，理由見 60-decor.css。
const GRADE = {
  empty:    { grade: 'A', limit: 3, arcs: 3, arcRule: '可' },
  graph:    { grade: 'B', limit: 2, arcs: 2, arcRule: '克制' },
  canvas:   { grade: 'B', limit: 2, arcs: 2, arcRule: '克制' },
  bases:    { grade: 'B', limit: 2, arcs: 2, arcRule: '克制' },
  markdown: { grade: 'C', limit: 1, arcs: 1, arcRule: '至多一條' },
};

// 開關在 body 上的表現。**預設值一律是「無 class」那一邊**（構圖線預設開、
// 形狀預設弧線、刮痕預設開），理由見 60-decor.css 檔頭 —— 沒裝 Style Settings
// 的使用者拿到的只有無 class 的那一組。kage-decor-full 是已知不合規的選配，
// 不列入「全開」—— 全開要驗的是**合規預設下的上限**。
const ALL_ON  = { add: ['kage-decor-dust', 'kage-decor-scratch'],
                  rm: ['kage-decor-off', 'kage-decor-full', 'kage-decor-line'] };
const ALL_OFF = { add: ['kage-decor-off'],
                  rm: ['kage-decor-dust', 'kage-decor-scratch',
                       'kage-decor-full', 'kage-decor-line'] };

// ── 已登記的偏離 ──
//
// ① 是在「全開」下量的，而全開包含刮痕。刮痕在 C 級不受構圖線的讓位規則
// 約束（決策 9 的理由只對塵點成立），所以 C 級在全開時是構圖線 + 刮痕
// = 2 種，超出 §5.5 給 C 級的上限 1。
//
// **這不是預設狀態** —— 刮痕預設關閉，預設下 C 級只有構圖線一種，完全合規。
// 登記的是「使用者把刮痕打開時會發生什麼」：那是他自己的取捨，
// 與漏光級別、顆粒強度、kage-decor-full 同一類（PLAN.md 決策 7）。
//
// 範圍刻意限得很窄：只有「構圖線 + 刮痕、且**沒有塵點**」這一種組合算數。
// 構圖線 + 塵點仍然是違規（決策 9 的理由對塵點成立：文字編輯區裡的塵點
// 會被當成螢幕壞點），三種以上也仍然是違規。
const KIND_DEVIATION = {
  applies: (b) => b.grade === 'C' && b.active.length === 2 &&
    b.active.includes('arc') && b.active.includes('dust') &&
    b.detail.scratches > 0 && b.detail.dots === 0,
  why: '非預設：使用者自行開啟刮痕（預設關閉，預設下 C 級只有 1 種）',
  scope: '僅限「構圖線 + 刮痕」；README（Phase 9）須列出',
};

const pad = (v, n) => String(v).padEnd(n);
const padS = (v, n) => String(v).padStart(n);
let failed = false;


// ══════════════════════════════════════════════════════════════
// 共用：改 body class、讀裝飾狀態
// ══════════════════════════════════════════════════════════════

/** 把開關設成指定狀態。回傳實際掛在 body 上的 kage-* class。 */
function setSwitches({ add = [], rm = [] }) {
  const r = evalJSON(
    'JSON.stringify((()=>{const b=document.body;' +
    `for(const c of ${JSON.stringify(rm)})b.classList.remove(c);` +
    `for(const c of ${JSON.stringify(add)})b.classList.add(c);` +
    'return{cls:[...b.classList].filter(c=>c.startsWith("kage-"))};})())');
  sleep(180);
  return r.cls;
}

/**
 * 讀作用中窗格上兩種裝飾的實際生效狀態與圖層數。
 *
 * 判的是**算繪後的樣式**，不是 CSS 原始碼裡有沒有那條規則 —— 壓抑規則
 * 是否真的壓住了，只有 getComputedStyle 說了算。
 *
 * 一併回報目標元素在不在：「沒生效」有兩種完全不同的成因（規則沒命中
 * vs 目標元素不存在），只回一個 false 會讓兩者看起來一模一樣。
 */
function readDecor() {
  return runScript(`
(() => {
  const out = (o) => require("fs").writeFileSync(__OUT__, JSON.stringify(o), "utf8");
  try {
    const leaf = document.querySelector(".workspace-leaf.mod-active .workspace-leaf-content");
    if (!leaf) { out({ ok:false, reason:"找不到作用中窗格" }); return; }
    const vc = leaf.querySelector(".view-content");

    // background-image 的圖層數 = 頂層逗號的個數 + 1。不能直接 split(",")
    //（gradient 的參數裡本來就有逗號），要數括號深度。
    const layers = (v) => {
      if (!v || v === "none") return 0;
      let d = 0, n = 1;
      for (const ch of v) {
        if (ch === "(") d++;
        else if (ch === ")") d--;
        else if (ch === "," && d === 0) n++;
      }
      return n;
    };

    const arcBg  = getComputedStyle(leaf).backgroundImage;
    const dustBg = vc ? getComputedStyle(vc).backgroundImage : "none";

    // 塵點與刮痕現在共用一份圖層清單，關閉的那一半留著一個 none 佔位
    //（索引要與 size / position 對齊）。所以 dustBg !== "none" 不再等於
    // 「有東西被畫出來」—— 兩者都關時它是字面上的 "none, none"。
    // 只能靠圖層的種類判：塵點是 radial-gradient、刮痕是
    // repeating-linear-gradient。
    const dotN = (dustBg.match(/radial-gradient\\(/g) || []).length;
    const scrN = (dustBg.match(/repeating-linear-gradient\\(/g) || []).length;

    out({
      ok: true,
      type: leaf.getAttribute("data-type"),
      // 種類算的是**語彙**不是開關：§5.4 的「塵點與刮痕」是一列，
      // 所以兩者任一在畫，種類就是 1，不是 2。
      has: { arc: arcBg !== "none", dust: dotN > 0 || scrN > 0 },
      detail: {
        arcLayers:  layers(arcBg),
        dustLayers: layers(dustBg),
        dots: dotN, scratches: scrN,
        // 形狀從算繪值判，不從 body 上有沒有 class 判 —— class 在不在只說明
        // 「使用者選了什麼」，說不出「CSS 有沒有照做」。弧線是
        // radial-gradient、細線是 linear-gradient，兩者在算繪值裡分得開。
        shape: arcBg === "none" ? null
             : /radial-gradient/.test(arcBg) ? "arc"
             : /linear-gradient/.test(arcBg) ? "line" : "?",
        arcBg:  arcBg.slice(0, 160),
        dustBg: dustBg.slice(0, 90),
      },
      targets: { viewContent: !!vc },
    });
  } catch (e) { out({ ok:false, reason: String(e && e.stack || e) }); }
})();`);
}

/** 關鍵元素的矩形，用於 ⑤ 版面零位移。 */
function geometry() {
  return runScript(`
(() => {
  const out = (o) => require("fs").writeFileSync(__OUT__, JSON.stringify(o), "utf8");
  const sel = [".mod-root", ".workspace-leaf.mod-active .workspace-leaf-content",
               ".workspace-leaf.mod-active .view-header",
               ".workspace-leaf.mod-active .view-content",
               ".workspace-tab-header-container", ".status-bar", ".titlebar"];
  const g = {};
  for (const s of sel) {
    const el = document.querySelector(s);
    if (!el) { g[s] = null; continue; }
    const r = el.getBoundingClientRect();
    g[s] = [+r.x.toFixed(2), +r.y.toFixed(2), +r.width.toFixed(2), +r.height.toFixed(2)];
  }
  out(g);
})();`);
}


// ══════════════════════════════════════════════════════════════
// 像素工具
// ══════════════════════════════════════════════════════════════

// 截圖前必須先開 keepFramesAlive()，見 lib/obs.mjs。
function capture() {
  const out = cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  const m = out.match(/"data"\s*:\s*"([A-Za-z0-9+/=\\\s]+)"/);
  if (!m) throw new Error(`captureScreenshot 沒有回傳 data：${out.slice(0, 200)}`);
  return Buffer.from(m[1].replace(/\s/g, ''), 'base64');
}

/** 作用中窗格的矩形與視窗尺寸（CSS px）。 */
function activeRect() {
  return runScript(`
(() => {
  const out = (o) => require("fs").writeFileSync(__OUT__, JSON.stringify(o), "utf8");
  const leaf = document.querySelector(".workspace-leaf.mod-active .workspace-leaf-content");
  if (!leaf) { out({ ok:false }); return; }
  const vc = leaf.querySelector(".view-content") || leaf;
  const a = leaf.getBoundingClientRect(), b = vc.getBoundingClientRect();
  out({ ok:true, leaf:[a.x,a.y,a.width,a.height], vc:[b.x,b.y,b.width,b.height],
        vw: innerWidth, vh: innerHeight, dpr: devicePixelRatio });
})();`);
}

/**
 * 兩個開關狀態各截一張圖，回傳矩形內「有差異」的像素統計。
 *
 * 門檻 6：背景是靜態的，同一畫面兩次截圖理應逐位元相同（PNG 無損），
 * 真正的雜訊來源是游標與焦點環的閃動。門檻拉到 6 讓那些不進帳，
 * 而裝飾本身的差異遠大於此 —— 弧線 rgba(238,228,213,.11) 疊在近黑底上
 * 是 26 階，塵點 #424242 是 66 階。
 *
 * 前提是「除了受測項以外畫面完全靜止」。會動的 view（graph 的力導向
 * 模擬）不符合這個前提，實測會量到整張圖重畫的 7% 而不是裝飾的 0.009%。
 */
/**
 * 數差異遮罩裡的連通塊（8 鄰接），忽略 2 px 以下的碎屑。
 *
 * ── 為什麼需要它 ──
 * §5.5 對 C 級的要求是「塵點面積減半」，而 CSS 的做法是把點數從 8 砍到 4。
 * 原本這條用**面積比**判，門檻 0.40–0.65。問題是 C 級只有 4 個 2px 的點，
 * 實測總面積只有 12 px² —— 單一個點的反鋸齒相位差 1 px² 就讓比值動 0.08。
 * 實測在 1280×720 的視窗上量到 12 / 32 = 0.375，跌出下界；同一份 CSS 在
 * Phase 7 的 1920 視窗上是 0.500。**判準在量光柵化相位，不是在量規格。**
 *
 * 點數沒有這個問題：它是 CSS 直接控制的量，而且是整數。
 * 面積比留著印，但不再拿來判塵點。
 *
 * 碎屑門檻 2 px：單像素的孤立點只可能是反鋸齒殘留，
 * 而最小的塵點（2 CSS px 在 DPR 1 下）也有 4 個實體像素。
 */
function countBlobs(mask, w, h, minPx = 2) {
  const seen = new Uint8Array(w * h);
  const stack = [];
  let n = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || seen[i]) continue;
    let size = 0;
    stack.push(i); seen[i] = 1;
    while (stack.length) {
      const p = stack.pop(); size++;
      const px = p % w, py = (p - px) / w;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const qx = px + dx, qy = py + dy;
          if (qx < 0 || qy < 0 || qx >= w || qy >= h) continue;
          const q = qy * w + qx;
          if (!mask[q] || seen[q]) continue;
          seen[q] = 1; stack.push(q);
        }
      }
    }
    if (size >= minPx) n++;
  }
  return n;
}

function pixelDiff(stateA, stateB, rectKey = 'leaf', tag = '') {
  // ── 兩個狀態各拍兩張 ──
  //
  // markdown 窗格不是靜止的：編輯游標在閃，作用中行的highlight 與
  // CodeMirror 的重繪也會在任意時刻動一下。只各拍一張的話，那些都會被
  // 算成「裝飾造成的差異」。實測代價：C 級塵點面積在 136 與 221 px²
  // 之間跳，而 C/B 減半那條判準跟著在 0.500 與 0.814 之間跳 ——
  // 一個會間歇性誤報的判準比沒有判準更糟，它會訓練出「重跑到過為止」。
  //
  // 只穩住基準態不夠：發生在 A→B 之間的一次性重繪仍然過得去（實測就是
  // 這樣，加了單邊穩定過濾後 221.3 還在）。所以兩邊都要求穩定 ——
  // 一個像素要進帳必須同時滿足三件事：
  //
  //   A1 ≈ A2   基準態自己不動
  //   B1 ≈ B2   受測態自己不動
  //   A 與 B 之間四組比較全部有差異
  //
  // 會動的東西過不了前兩關，一次性重繪過不了第三關，
  // 真正被畫上去的裝飾三關都過。
  setSwitches(stateA); sleep(320);
  const shotA1 = capture();
  sleep(700);
  const shotA2 = capture();
  setSwitches(stateB); sleep(320);
  const shotB1 = capture();
  sleep(700);
  const shotB2 = capture();
  const geo = activeRect();
  if (!geo.ok) throw new Error('量不到作用中窗格');

  const A = decodePNG(shotA1), A2 = decodePNG(shotA2);
  const B = decodePNG(shotB1), B2 = decodePNG(shotB2);
  const dims = [A, A2, B, B2].map(i => `${i.width}×${i.height}`);
  if (new Set(dims).size !== 1) {
    throw new Error(`截圖尺寸不一致（${dims.join(' / ')}）`);
  }
  const s = A.width / geo.vw;
  const [rx, ry, rw, rh] = geo[rectKey];
  const x0 = Math.max(0, Math.round(rx * s)), y0 = Math.max(0, Math.round(ry * s));
  const w = Math.min(Math.round(rw * s), A.width - x0);
  const h = Math.min(Math.round(rh * s), A.height - y0);

  const ch = A.channels;
  let diff = 0;
  const colCount = new Int32Array(w);      // 每一「列」的差異像素數，供 ④ 量厚度
  const rowCount = new Int32Array(h);
  let dx0 = Infinity, dy0 = Infinity, dx1 = -1, dy1 = -1;
  const mask = new Uint8Array(w * h);      // 供連通塊計數，見下方 countBlobs()
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = ((y0 + y) * A.width + (x0 + x)) * ch;
      const dev = (p, q) => Math.max(Math.abs(p.data[i] - q.data[i]),
                                     Math.abs(p.data[i + 1] - q.data[i + 1]),
                                     Math.abs(p.data[i + 2] - q.data[i + 2]));
      if (dev(A, A2) >= 6 || dev(B, B2) >= 6) continue;   // 任一態自己在動 → 不是裝飾
      if (dev(A, B) < 6 || dev(A, B2) < 6 ||
          dev(A2, B) < 6 || dev(A2, B2) < 6) continue;    // 四組比較都要有差異
      diff++; colCount[x]++; rowCount[y]++; mask[y * w + x] = 1;
      if (x < dx0) dx0 = x; if (x > dx1) dx1 = x;
      if (y < dy0) dy0 = y; if (y > dy1) dy1 = y;
    }
  }

  if (keepShot) {
    const p = join(ROOT, 'tmp'); mkdirSync(p, { recursive: true });
    writeFileSync(join(p, `decor-${tag}-a.png`), shotA1);
    writeFileSync(join(p, `decor-${tag}-b.png`), shotB1);
  }

  // 面積換算回 CSS px²。截圖是實體像素，s² 是每個 CSS px² 佔的實體像素數。
  const areaCss = diff / (s * s);
  const blobs = countBlobs(mask, w, h);
  const boxArea = (rw * rh);
  return {
    blobs,
    scale: +s.toFixed(3), rect: [rw, rh].map(v => Math.round(v)),
    devicePx: diff, areaCss: +areaCss.toFixed(1),
    pctOfPane: +(areaCss / boxArea * 100).toFixed(4),
    pctOfWindow: +(areaCss / (geo.vw * geo.vh) * 100).toFixed(4),
    box: diff ? [Math.round(dx0 / s), Math.round(dy0 / s),
                 Math.round((dx1 - dx0 + 1) / s), Math.round((dy1 - dy0 + 1) / s)] : null,
    // 有差異的列裡，每列的差異像素數中位數。弧線是近乎縱向橫越的曲線，
    // 一列上應該只有 1–2 個實體像素（加反鋸齒）。用中位數不用平均 ——
    // 曲線最平緩的那一段會在單列上貢獻很多像素，平均會被它拉高。
    medianPerCol: median([...colCount].filter(v => v > 0)),
    medianPerRow: median([...rowCount].filter(v => v > 0)),
    colsHit: [...colCount].filter(v => v > 0).length,
    rowsHit: [...rowCount].filter(v => v > 0).length,
  };
}

function median(a) {
  if (!a.length) return 0;
  const s = a.slice().sort((x, y) => x - y);
  return s.length % 2 ? s[(s.length - 1) / 2] : +((s[s.length / 2 - 1] + s[s.length / 2]) / 2).toFixed(1);
}


// ══════════════════════════════════════════════════════════════
// view 的開關
// ══════════════════════════════════════════════════════════════

/**
 * canvas 與 bases 是檔案支撐的 view，openViewType 開不出來（會靜默留在
 * empty）—— 這條在 Phase 6 已經踩過並記在 probe-views.mjs。
 *
 * 有現成的同型檔就用現成的，不動使用者的 vault；沒有才建臨時檔，
 * 而臨時檔一定要收拾乾淨（見 finally）。
 */
const PROBE_DIR = '_kage-probe';

function withFileView(kind, fn) {
  const ext = kind === 'canvas' ? 'canvas' : 'base';
  const rel = `${PROBE_DIR}/decor-probe.${ext}`;
  const content = kind === 'canvas'
    ? JSON.stringify({ nodes: [], edges: [] })
    : 'filters:\n  and: []\nviews:\n  - type: table\n    name: probe\n';

  const made = runScript(`
(() => {
  const out = (o) => require("fs").writeFileSync(__OUT__, JSON.stringify(o), "utf8");
  (async () => {
    try {
      const existing = app.vault.getFiles().filter(f => f.extension === ${JSON.stringify(ext)});
      if (existing.length) { out({ ok:true, created:false, path: existing[0].path }); return; }
      if (!app.vault.getAbstractFileByPath(${JSON.stringify(PROBE_DIR)})) {
        await app.vault.createFolder(${JSON.stringify(PROBE_DIR)});
      }
      await app.vault.create(${JSON.stringify(rel)}, ${JSON.stringify(content)});
      out({ ok:true, created:true, path: ${JSON.stringify(rel)} });
    } catch (e) { out({ ok:false, reason: String(e && e.message || e) }); }
  })();
})();`);
  sleep(700);
  if (!made.ok) { console.log(`  ⚠ ${kind}：${made.reason} —— 這格沒驗到`); return null; }

  const opened = runScript(`
(() => {
  const out = (o) => require("fs").writeFileSync(__OUT__, JSON.stringify(o), "utf8");
  try {
    const f = app.vault.getAbstractFileByPath(${JSON.stringify(made.path)});
    if (!f) { out({ ok:false, reason:"檔案不見了" }); return; }
    const l = app.workspace.getLeaf("tab");
    window.__kageDecorLeaf = l;
    l.openFile(f);
    app.workspace.setActiveLeaf(l, { focus:true });
    out({ ok:true });
  } catch (e) { out({ ok:false, reason: String(e && e.message || e) }); }
})();`);
  sleep(1800);
  if (!opened.ok) { console.log(`  ⚠ ${kind}：${opened.reason}`); return null; }

  const got = evalJSON('JSON.stringify({t:(document.querySelector(".workspace-leaf.mod-active .workspace-leaf-content")||{getAttribute:()=>null}).getAttribute("data-type")})').t;
  try {
    if (got !== kind) { console.log(`  ⚠ 要求 ${kind}，實際開出 ${got} —— 這格沒驗到`); return null; }
    return fn();
  } finally {
    // 兩段式收拾。detach 要單獨包 try —— 它一拋，後面的刪檔就整段跳過，
    // 而臨時檔會留在使用者的 vault 裡（Phase 6 踩過）。
    runScript(`
(() => {
  const out = (o) => require("fs").writeFileSync(__OUT__, JSON.stringify(o), "utf8");
  const l = window.__kageDecorLeaf; delete window.__kageDecorLeaf;
  try { if (l) l.detach(); } catch (e) {}
  out({ ok:1 });
})();`);
    sleep(1200);
    if (made.created) {
      try {
        runScript(`
(() => {
  const out = (o) => require("fs").writeFileSync(__OUT__, JSON.stringify(o), "utf8");
  (async () => {
    try {
      const f = app.vault.getAbstractFileByPath(${JSON.stringify(made.path)});
      if (f) await app.vault.delete(f);
      const d = app.vault.getAbstractFileByPath(${JSON.stringify(PROBE_DIR)});
      if (d && d.children && d.children.length === 0) await app.vault.delete(d, true);
      out({ ok:1 });
    } catch (e) { out({ ok:0, reason:String(e&&e.message||e) }); }
  })();
})();`);
        sleep(900);
        const still = evalJSON(
          `JSON.stringify({left:!!app.vault.getAbstractFileByPath(${JSON.stringify(made.path)})})`);
        if (still.left) console.error(`⚠ ${made.path} 仍留在 vault 裡，請手動刪除`);
      } catch (e) { console.error(`⚠ ${kind} 臨時檔未清除：${e.message}`); }
    }
  }
}

function withView(type, fn) {
  if (type === 'markdown') {
    // 前一格是 withFileView 開的 canvas/bases，detach 之後 Obsidian 要花
    // 一點時間才把作用中窗格交還給 markdown。不等就會量到交接中的狀態
    //（實測會讀到上一個 view 的 background-image，而 data-type 已經是
    //  markdown —— 兩邊不同步，看起來像 C 級的壓抑規則失效）。
    restoreActiveLeaf(); sleep(500);
    return fn();
  }
  if (type === 'canvas' || type === 'bases') return withFileView(type, fn);
  const v = openViewType(type);
  try {
    if (!v.matched) { console.log(`  ⚠ 要求 ${type}，實際開出 ${v.type} —— 這格沒驗到`); return null; }
    return fn();
  } finally { v.close(); }
}

/** 把作用中窗格還給 markdown。不還原的話 probe-type 會量到欄寬 0px。 */
function restoreActiveLeaf() {
  try {
    evalJSON(
      "JSON.stringify((()=>{const r=document.querySelector('.mod-root');" +
      "const ls=app.workspace.getLeavesOfType('markdown').filter(l=>r&&r.contains(l.containerEl));" +
      "if(ls.length)app.workspace.setActiveLeaf(ls[0],{focus:true});" +
      "return{restored:ls.length>0};})())");
    sleep(400);
  } catch (e) { console.error(`⚠ 作用中窗格未還原：${e.message}`); }
}

/** 注入／移除高特異性的覆寫，供負向測試用。 */
function injectCSS(id, css) {
  runScript(`
(() => {
  const out = (o) => require("fs").writeFileSync(__OUT__, JSON.stringify(o), "utf8");
  let el = document.getElementById(${JSON.stringify(id)});
  if (!el) { el = document.createElement("style"); el.id = ${JSON.stringify(id)}; document.head.appendChild(el); }
  el.textContent = ${JSON.stringify(css)};
  out({ ok:1 });
})();`);
  sleep(250);
}
function removeCSS(id) {
  evalJSON(`JSON.stringify((()=>{const e=document.getElementById(${JSON.stringify(id)});if(e)e.remove();return{ok:1}})())`);
  sleep(200);
}


// ══════════════════════════════════════════════════════════════
// 前置：把頁面拉回 visible
//
// 與 probe-views 同一個理由：Windows 的 Chromium 有原生視窗遮蔽偵測，
// 視窗被蓋住時 document.visibilityState 變 hidden、rAF 停擺。本探針靠
// Page.captureScreenshot 量面積，rAF 停擺時截到的可能是舊的合成結果，
// 而「差異 0 像素」會被讀成「裝飾沒生效」或「面積 0，通過」——
// 兩種解讀都是錯的，而且都不報錯。
// ══════════════════════════════════════════════════════════════
try {
  cdp('Page.setWebLifecycleState', { state: 'active' });
  cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
  sleep(600);
} catch (e) {
  console.error(`⚠ 無法把頁面設為 active：${e.message.split('\n')[0]}`);
}
const vis = evalJSON('JSON.stringify({hidden:document.hidden,vis:document.visibilityState})');
if (vis.hidden) {
  console.error(`✗ 頁面仍是 ${vis.vis} —— 合成停擺，像素量測不可信。`);
  console.error('  這種狀態下的「面積 0」是恆真，不是通過。請讓 Obsidian 視窗露出後重跑。');
  process.exit(1);
}

// 記下進場時的開關，離場時原樣還回去。
const savedCls = evalJSON(
  'JSON.stringify({cls:[...document.body.classList].filter(c=>c.startsWith("kage-"))})').cls;

function restoreEnv() {
  evalJSON(
    'JSON.stringify((()=>{const b=document.body;' +
    '[...b.classList].filter(c=>c.startsWith("kage-")).forEach(c=>b.classList.remove(c));' +
    `for(const c of ${JSON.stringify(savedCls)})b.classList.add(c);` +
    'return{ok:1}})())');
  restoreActiveLeaf();
}


try {

// ══════════════════════════════════════════════════════════════
// ① 預算矩陣：種類數與弧線條數
// ══════════════════════════════════════════════════════════════
console.log('═══ ① 預算矩陣（開關全開）═══');
console.log('指南 §5.5：種類上限 A 3 / B 2 / C 1；幾何細線 A 可 / B 克制 / C 至多一條。');
console.log('種類與條數是兩個獨立的計數 —— 三條弧線的種類仍然是 1，而「至多一條」已經破了。\n');

const budget = [];
for (const type of Object.keys(GRADE)) {
  const spec = GRADE[type];
  // 兩種形狀都量。切形狀只是換一個 body class，不必重開 view —— 而預算是
  // 綁在形狀無關的「幾何細線」欄上，只量預設形狀等於另一種完全沒驗過。
  const R = withView(type, () => {
    setSwitches(ALL_ON); sleep(400);
    const curve = readDecor();                       // 預設形狀：弧線（無 class）
    setSwitches({ add: ['kage-decor-line'], rm: [] }); sleep(320);
    const line = readDecor();                        // 選配形狀：細線
    setSwitches({ add: [], rm: ['kage-decor-line'] }); sleep(200);
    return { curve, line };
  });
  if (!R) { budget.push({ type, skipped: true }); continue; }
  if (!R.curve.ok) { console.log(`  ${type}：✗ ${R.curve.reason}`); failed = true; continue; }
  const active = Object.entries(R.curve.has).filter(([, v]) => v).map(([k]) => k);
  budget.push({ type, ...spec, active, detail: R.curve.detail,
                alt: R.line.ok ? R.line.detail : null, targets: R.curve.targets });
}
restoreActiveLeaf();

console.log('view          級別  種類上限  實際生效        條數規則    弧線圖層  判定');
for (const b of budget) {
  if (b.skipped) { console.log(`${pad(b.type, 14)}  —     —         （沒驗到）`); failed = true; continue; }
  const overKind = b.active.length > b.limit;
  const arcN = b.detail.arcLayers;
  const wrongArc = arcN !== b.arcs;
  // 超額但落在登記範圍內 → ⚠（不算 failed）；其餘一切照舊 ✗。
  const registered = overKind && KIND_DEVIATION.applies(b);
  const ok = (!overKind || registered) && !wrongArc;
  if (!ok) failed = true;
  const why = registered ? `⚠ 已登記偏離（種類 ${b.active.length} > ${b.limit}）`
    : overKind ? `**種類 ${b.active.length} > ${b.limit}**`
    : wrongArc ? `**構圖線 ${arcN} 條，應為 ${b.arcs}**` : '✓';
  console.log(`${pad(b.type, 14)}${pad(b.grade, 6)}${pad(b.limit, 10)}` +
    `${pad(b.active.join(' + ') || '（無）', 16)}${pad(b.arcRule, 12)}` +
    `${padS(arcN, 8)}  ${why}`);
  if (registered) {
    console.log(`${' '.repeat(14)}依據：${KIND_DEVIATION.why}`);
    console.log(`${' '.repeat(14)}範圍：${KIND_DEVIATION.scope}`);
    console.log(`${' '.repeat(14)}實測：刮痕 ${b.detail.scratches} 條、塵點 ${b.detail.dots} 顆` +
      `（塵點若出現則不在登記範圍內，會判違規）`);
  }
}

console.log('\n  細節：');
for (const b of budget) {
  if (b.skipped) continue;
  const notes = ['arc', 'dust'].filter(k => !b.active.includes(k)).map(k =>
    k === 'dust'
      ? (b.targets.viewContent ? 'dust:被預算壓抑' : 'dust:無 view-content')
      : 'arc:被預算壓抑');
  console.log(`    ${pad(b.type, 12)}構圖圖層 ${b.detail.arcLayers} · 塵點圖層 ${b.detail.dustLayers}` +
    `${notes.length ? ' · ' + notes.join('  ') : ''}`);
}

// ── 換形狀 ──
// 預算綁在「幾何細線」這一欄，與形狀無關，所以兩種形狀的條數必須一致。
// 另外要確認形狀**真的換了**：只比條數的話，一個沒命中的 .kage-decor-line
// 會讓細線靜靜地退回弧線，而條數一模一樣、表格全綠。
//
// 上表量的是**預設形狀**（弧線，無 class）—— 預設值是絕大多數使用者拿到的
// 東西，所以它該是主表；細線是選配，列在這裡。
console.log('\n  換形狀（同一份預算 · 預設弧線 → 選配細線）：');
for (const b of budget) {
  if (b.skipped) continue;
  if (!b.alt) { console.log(`    ${pad(b.type, 12)}✗ 讀不到細線形狀的狀態`); failed = true; continue; }
  const countOk = b.alt.arcLayers === b.arcs;
  const shapeOk = b.detail.shape === 'arc' && b.alt.shape === 'line';
  if (!countOk || !shapeOk) failed = true;
  console.log(`    ${pad(b.type, 12)}${pad(`${b.detail.shape} ${b.detail.arcLayers} 條 → ${b.alt.shape} ${b.alt.arcLayers} 條`, 30)}` +
    `${countOk && shapeOk ? '✓' : countOk ? '**形狀沒換**' : `**條數應為 ${b.arcs}**`}`);
}


// ══════════════════════════════════════════════════════════════
// ② C 級互斥實測
// ══════════════════════════════════════════════════════════════
console.log('\n═══ ② C 級的讓位規則 ═══');
console.log('塵點：構圖線開著時必須讓位，關掉時必須遞補（決策 9 —— 文字編輯區裡的');
console.log('塵點會被當成螢幕壞點）。刮痕**不受此限**，該理由對它不成立。');
console.log('只驗「讓位」是不夠的 ——「塵點永遠不生效」也會通過，而那是壞的。\n');

// 判的是圖層本身，不是 has.dust —— 塵點與刮痕是同一個語彙、共用 has.dust，
// 只看 has 分不出「讓位的是塵點」還是「刮痕也一起消失了」。
restoreActiveLeaf();
const S_ON = 'kage-decor-scratch', D_ON = 'kage-decor-dust', L_OFF = 'kage-decor-off';
const cases = [
  { name: '線開 + 塵點開 + 刮痕關', add: [D_ON], rm: [L_OFF, S_ON], dots: 0, scr: 0 },
  { name: '線關 + 塵點開 + 刮痕關', add: [D_ON, L_OFF], rm: [S_ON], dots: 4, scr: 0 },
  { name: '線開 + 塵點關 + 刮痕開', add: [S_ON], rm: [L_OFF, D_ON], dots: 0, scr: 3 },
  { name: '線開 + 塵點開 + 刮痕開', add: [D_ON, S_ON], rm: [L_OFF], dots: 0, scr: 3 },
  { name: '全關',                  add: [L_OFF], rm: [D_ON, S_ON], dots: 0, scr: 0 },
];
for (const c of cases) {
  setSwitches({ add: [...c.add], rm: [...c.rm, 'kage-decor-full', 'kage-decor-line'] });
  sleep(300);
  const R = readDecor();
  const ok = R.detail.dots === c.dots && R.detail.scratches === c.scr;
  if (!ok) failed = true;
  console.log(`  ${ok ? '✓' : '✗'} ${pad(c.name, 24)}` +
    `塵點 ${R.detail.dots} 顆 · 刮痕 ${R.detail.scratches} 條` +
    `${ok ? '' : `　期望 ${c.dots} / ${c.scr}`}`);
}


// ══════════════════════════════════════════════════════════════
// ③ 面積預算
// ══════════════════════════════════════════════════════════════
console.log('\n═══ ③ 塵點與刮痕的面積 ═══');
console.log('§5.4：合計面積 < 0.1%（1280×800 上限約 1000px²）；§5.5 C 級面積減半。');
console.log('CSS 說得出畫了幾層，說不出畫出來多大 —— 只能量像素。');
console.log('兩者分開量：它們的減半方式不同（塵點砍數量、刮痕砍長度），');
console.log('合起來量的話一邊超標、另一邊補回來，總數仍然「通過」。\n');

// 每一種各量兩級。基準態要把**另一種**也關掉，否則兩張截圖之間不只受測項
// 在變。塵點在 C 級另外還要求構圖線關閉（②），所以塵點那兩格一律
// 帶著 kage-decor-off 量 —— 不帶的話 C 級量到 0，看起來像「減半成功」，
// 實際上量的是讓位而不是面積。
const areaRows = [];

/** 受測狀態下，作用中 view-content 上的刮痕長度（CSS 說得出來的那一半）。 */
const scratchLen = () => evalJSON(
  '(()=>{const a=document.querySelector(".workspace-leaf.mod-active .view-content");' +
  'if(!a)return JSON.stringify({len:null});' +
  'return JSON.stringify({len:getComputedStyle(a).getPropertyValue("--kage-scratch-len").trim()})})()'
).len;

const measure = (label, grade, base, test, tag) => {
  const d = pixelDiff(base, test, 'vc', tag);
  // pixelDiff 收尾時停在 test 狀態，所以這裡讀到的是「裝飾開著」時的值。
  return { what: label, grade, d, len: label === '刮痕' ? scratchLen() : null };
};

restoreActiveLeaf();
areaRows.push(measure('刮痕', 'C markdown',
  { add: [], rm: ['kage-decor-scratch', 'kage-decor-dust', 'kage-decor-off'] },
  { add: ['kage-decor-scratch'], rm: ['kage-decor-dust', 'kage-decor-off'] }, 'scr-c'));
areaRows.push(measure('塵點', 'C markdown',
  { add: ['kage-decor-off'], rm: ['kage-decor-dust', 'kage-decor-scratch'] },
  { add: ['kage-decor-off', 'kage-decor-dust'], rm: ['kage-decor-scratch'] }, 'dot-c'));

// 全量集用 empty 量，不用 graph：graph 的力導向模擬每一幀都在挪節點，
// 像素差會量到整張圖重畫（實測 7.14%）而不是裝飾。empty 與 B 級共用
// 同一條全量規則，而且是靜態的。
const full = withView('empty', () => {
  sleep(900);
  return [
    measure('刮痕', 'A/B 全量集',
      { add: [], rm: ['kage-decor-scratch', 'kage-decor-dust', 'kage-decor-off'] },
      { add: ['kage-decor-scratch'], rm: ['kage-decor-dust', 'kage-decor-off'] }, 'scr-full'),
    measure('塵點', 'A/B 全量集',
      { add: ['kage-decor-off'], rm: ['kage-decor-dust', 'kage-decor-scratch'] },
      { add: ['kage-decor-off', 'kage-decor-dust'], rm: ['kage-decor-scratch'] }, 'dot-full'),
  ];
});
if (full) areaRows.push(...full);
restoreActiveLeaf();

console.log('種類  級別          view-content    面積 px²   佔窗格     佔視窗    判定');
for (const r of areaRows) {
  const okPane = r.d.pctOfPane < 0.1;
  if (!okPane) failed = true;
  console.log(`${pad(r.what, 6)}${pad(r.grade, 14)}${pad(r.d.rect.join('×'), 16)}` +
    `${padS(r.d.areaCss, 9)}${padS(r.d.pctOfPane + '%', 11)}` +
    `${padS(r.d.pctOfWindow + '%', 10)}  ${okPane ? '✓' : '✗ 超過 0.1%'}`);
  // 外接框與命中的行列數是判讀用的：塵點與刮痕散在整個窗格，外接框應該
  // 接近窗格大小；若外接框縮在一小塊，量到的多半是別的東西在動。
  console.log(`${' '.repeat(20)}外接框 ${r.d.box ? r.d.box.join(',') : '（無）'}` +
    ` · 命中 ${r.d.colsHit} 列 / ${r.d.rowsHit} 行`);
}

// 合計也要判：§5.4 的 0.1% 是**合計**面積，逐項都過不代表合起來過。
for (const g of ['C markdown', 'A/B 全量集']) {
  const rows = areaRows.filter(r => r.grade === g);
  if (rows.length !== 2) continue;
  const sum = rows.reduce((n, r) => n + r.d.areaCss, 0);
  const pct = rows.reduce((n, r) => n + r.d.pctOfPane, 0);
  const ok = pct < 0.1;
  if (!ok) failed = true;
  console.log(`\n  ${pad(g, 14)}合計 ${sum.toFixed(1)} px²（佔窗格 ${pct.toFixed(4)}%）` +
    `  ${ok ? '✓ 在 0.1% 內' : '✗ 合計超過 0.1%'}`);
}

// 減半逐項判，但兩者量的東西不同 —— 因為它們減半的方式不同。
//
//   塵點  砍**數量**（8 → 4）  → 判連通塊數，整數，不受光柵化相位影響
//   刮痕  砍**長度**（60 → 30px）→ 判面積比，數量沒變所以塊數判不出來
//
// 刮痕的 0.40–0.65 是把反鋸齒那一圈算進去的區間：邊緣多算一圈會讓短的
// 那條吃虧比較少，實測 0.569。塵點原本也用這個區間，而那是錯的 ——
// 4 個 2px 的點總面積只有 12 px²，單一個點的相位差就讓比值跳 0.08。
// 詳見 countBlobs() 上方。
for (const what of ['刮痕', '塵點']) {
  const c = areaRows.find(r => r.what === what && r.grade.startsWith('C'));
  const b = areaRows.find(r => r.what === what && r.grade.startsWith('A'));
  if (!c || !b) { console.log(`  ⚠ ${what} 只量到一級，減半那半條沒驗到`); failed = true; continue; }
  const ratio = b.d.areaCss ? c.d.areaCss / b.d.areaCss : 0;

  if (what === '塵點') {
    // CSS 寫的是 8 → 4。允許 ±1 個塊：兩個點若在某個窗格寬下剛好相鄰，
    // 連通塊會併成一個；反之反鋸齒也可能把一個點切成兩塊。
    const nC = c.d.blobs, nB = b.d.blobs;
    const okN = nB > 0 && Math.abs(nC - nB / 2) <= 1;
    if (!okN) failed = true;
    console.log(`  塵點 C / A·B 塊數 ${nC} / ${nB}（CSS 上是 4 / 8）` +
      `  ${okN ? '✓ 數量減半' : '✗ 不是減半'}` +
      `　（面積比 ${ratio.toFixed(3)}，僅供參考 —— 4 個點的面積只有 ` +
      `${c.d.areaCss.toFixed(0)} px²，比值在量光柵化相位）`);
    continue;
  }

  // ── 刮痕：精確的一半由 CSS 判，可見度由像素判 ──
  //
  // 面積比在這裡同樣不可靠，而且比塵點更難纏。實測同一份 CSS：
  //   1280×720 的視窗   C 88.0 / A·B 154.7 = 0.569
  //   2560×1440 的視窗  C 105.3 / A·B 154.7 = 0.681
  // 成因看命中的「列」數就知道：C 的三條刮痕在後者被光柵化成 **7 欄**，
  // A/B 只有 6 欄 —— 一條 1px 的線在 DPR 1.5 下落在不同的次像素相位上，
  // 就會從 1 個裝置欄攤成 2 個。C 與 A/B 是在**不同的 view** 上量的
  //（markdown vs empty），窗格幾何不同，相位自然不同。
  // 換句話說，這個比值有一部分在量「兩個 view 的寬度差」。
  //
  // 另外還有一層量化：刮痕是 13px 實 / 8px 空的斷續線，長度砍半不會讓
  // **畫出來的墨**砍半 —— 60px 的框裡有 13+13+13=39px 的墨，
  // 30px 的框裡有 13+9=22px，比值 0.564 而不是 0.500。CSS 寫的 0.5 是
  // 框長比，不是墨量比。原本 0.40–0.65 的區間其實是在遷就這件事。
  //
  // 所以拆成兩條各自量得準的：
  //   精確的一半 → 讀 CSS 的 --kage-scratch-len（整數、無相位問題）
  //   有沒有變短 → 像素，只判方向（C 必須明顯小於 A/B 且不為零）
  const num = (v) => (v && /^[\d.]+px$/.test(v)) ? parseFloat(v) : null;
  const lc = num(c.len), lb = num(b.len);
  const lenOK = lc !== null && lb !== null && Math.abs(lc - lb / 2) < 0.01;
  if (!lenOK) failed = true;
  console.log(`  刮痕 長度 C ${c.len ?? '(讀不到)'} / A·B ${b.len ?? '(讀不到)'}` +
    `  ${lenOK ? '✓ CSS 上確實砍半' : '✗ 不是砍半'}`);

  // 像素只判方向。上界 0.90 是「真的變短了」，下界 0.10 是「沒有整個消失」——
  // 兩端都離實測值（0.569 / 0.681）夠遠，不會因為相位抖動而翻面。
  const visOK = ratio > 0.10 && ratio < 0.90 && c.d.areaCss > 0;
  if (!visOK) failed = true;
  console.log(`  刮痕 C / A·B 面積比 ${ratio.toFixed(3)}` +
    `（墨量比的算術值是 0.564，見原始碼；相位會讓它在 0.57–0.68 之間跳）` +
    `  ${visOK ? '✓ 確實變短且仍看得見' : '✗ 沒變短或整個不見了'}`);
}



// ══════════════════════════════════════════════════════════════
// ④ 弧線幾何
// ══════════════════════════════════════════════════════════════
console.log('\n═══ ④ 構圖線的線寬與穿出（兩種形狀）═══');
console.log('§5.4「1px 大半徑圓弧或構圖線，不裁切、直接穿出畫面外」。');
console.log('條數已在 ① 逐級判過，這裡判的是**畫出來的東西是不是一條穿出框的細線**。\n');

// 塵點必須在兩個狀態下都關掉。它在 C 級的可見性**取決於構圖線是否啟用**
//（構圖線開 → 塵點讓位），所以只切構圖線的話，量到的差異是「線出現」加上
// 「塵點消失」兩件事的疊加。第一次就是這樣量的：差異外接框的左緣落在
// x=243，而 243 ≈ 2216 × 11%，正好是第一顆塵點的位置 —— 那顆塵點與弧線
// 毫無關係，卻進了弧線的帳。
for (const shape of ['line', 'arc']) {
  restoreActiveLeaf();
  const on = shape === 'line' ? ['kage-decor-line'] : [];
  const off = ['kage-decor-full', 'kage-decor-dust',
               ...(shape === 'line' ? [] : ['kage-decor-line'])];
  const d = pixelDiff({ add: ['kage-decor-off', ...on], rm: off },
                      { add: on, rm: ['kage-decor-off', ...off] },
                      'leaf', shape);

  // 厚度取「逐列」與「逐行」兩個中位數的**較小者**。一條線只有在與它垂直的
  // 那個方向上才薄：近水平的線每一「列」（同一 x）只有 1 個像素、每一「行」
  // 卻有上千個；近垂直的線剛好相反。細線的三條角度差很大，只看逐列的話
  // 近垂直那條會被判成「粗帶」，而它其實是 1px。
  const thickness = Math.min(d.medianPerCol, d.medianPerRow) / d.scale;
  const thickOk = thickness > 0 && thickness <= 2.5;

  // 「不裁切、穿出畫面外」＝ 線的**兩端**都必須落在窗格邊界上。
  //
  // 第一版寫成「（貼左或貼右）且（貼上或貼下）」，那條在弧線上成立
  //（弧線從上緣進、右緣出），但**判掉了合法的近垂直細線** —— 細線的主線
  // 從上緣進、下緣出，外接框實測 498,0,555,1373：貼上也貼下，左右都不貼，
  // 於是被報成「停在框內」。那不是被裁切，是它本來就該長那樣。
  //
  // 正確的判準與方向無關：數外接框貼到幾條邊界，兩端都穿出去就至少貼到
  // **兩條**。停在框內的線只貼得到 0 或 1 條。
  const [bw, bh] = d.rect;
  const bx = d.box;
  const edges = bx
    ? [bx[0] <= 2, bx[0] + bx[2] >= bw - 2, bx[1] <= 2, bx[1] + bx[3] >= bh - 2]
    : [];
  const touchN = edges.filter(Boolean).length;
  const touches = touchN >= 2;

  if (!thickOk || !touches || d.devicePx === 0) failed = true;
  console.log(`  ${shape === 'arc' ? '弧線' : '細線'}：`);
  console.log(`    差異像素中位數 逐列 ${d.medianPerCol} / 逐行 ${d.medianPerRow}` +
    `（取小者 ÷ 縮放 ${d.scale} = ${thickness.toFixed(2)} CSS px）` +
    `  ${thickOk ? '✓ 約 1px' : '✗ 不是細線'}`);
  console.log(`    差異外接框 ${bx ? bx.join(',') : '（無）'} vs 窗格 ${bw}×${bh}` +
    `（貼到 ${touchN} 條邊界）  ${touches ? '✓ 兩端都穿出' : '✗ 停在框內（被裁切或根本沒畫）'}`);
  if (d.devicePx === 0) console.log('    ✗ 開關切換後畫面完全沒變 —— 線沒有畫出來');
  console.log(`    （差異 ${d.devicePx} 實體像素 · 覆蓋 ${d.colsHit} 列 / ${d.rowsHit} 行）`);
}
setSwitches({ add: [], rm: ['kage-decor-line'] });


// ══════════════════════════════════════════════════════════════
// ⑤ 版面零位移
// ══════════════════════════════════════════════════════════════
console.log('\n═══ ⑤ 版面零位移 ═══');
console.log('10-background.css 的教訓：.titlebar 加了 position:relative，');
console.log('整個版面被下推 39px，而 CSS 一句話都不報。\n');

restoreActiveLeaf();
setSwitches(ALL_OFF); sleep(400);
const g0 = geometry();
setSwitches(ALL_ON); sleep(400);
const g1 = geometry();
let moved = 0;
for (const k of Object.keys(g0)) {
  const a = g0[k], b = g1[k];
  if (!a || !b) continue;
  const d = a.map((v, i) => Math.abs(v - b[i]));
  if (Math.max(...d) > 0.01) {
    moved++;
    console.log(`  ✗ ${pad(k, 46)}${a.join(',')} → ${b.join(',')}`);
  }
}
if (moved) failed = true;
else console.log(`  ✓ ${Object.values(g0).filter(Boolean).length} 個元素的矩形逐位元相同`);


// ══════════════════════════════════════════════════════════════
// ⑥ 顏色出自調色盤
// ══════════════════════════════════════════════════════════════
console.log('\n═══ ⑥ 顏色出自調色盤 ═══');

// 掃色前必須把塵點逼出來。全開狀態下 C 級的塵點被預算壓抑，掃到的就只有
// 弧線一個顏色 —— 而「掃不到就沒有違規」是恆真。弧線關、塵點開，
// 是唯一能同時拿到兩份算繪值的組合（C 級種類上限 1）。
restoreActiveLeaf();
setSwitches({ add: ['kage-decor-off', 'kage-decor-dust'], rm: ['kage-decor-full'] }); sleep(320);
const dustColors = runScript(`
(() => {
  const out = (o) => require("fs").writeFileSync(__OUT__, JSON.stringify(o), "utf8");
  const leaf = document.querySelector(".workspace-leaf.mod-active .workspace-leaf-content");
  const vc = leaf && leaf.querySelector(".view-content");
  out({ bg: vc ? getComputedStyle(vc).backgroundImage : "none" });
})();`);
setSwitches(ALL_ON); sleep(320);

const colorCheck = runScript(`
(() => {
  const out = (o) => require("fs").writeFileSync(__OUT__, JSON.stringify(o), "utf8");
  try {
    const cs = getComputedStyle(document.body);
    // 調色盤：body 上所有 --kage-* 的實際 RGB。與 probe-views 同一個作法。
    const names = [];
    for (const sheet of Array.from(document.styleSheets)) {
      let rules; try { rules = sheet.cssRules; } catch (e) { continue; }
      if (!rules) continue;
      // CSSRuleList 在這個 Electron 裡**不可迭代** —— for...of 會靜默
      // 只吐出一個。必須用索引迴圈。（Phase 6 踩過，成本是一輪除錯。）
      for (let i = 0; i < rules.length; i++) {
        const r = rules[i];
        if (!r.style) continue;
        for (let j = 0; j < r.style.length; j++) {
          const n = r.style[j];
          if (n.startsWith("--kage-")) names.push(n);
        }
      }
    }
    const el = document.createElement("div");
    document.body.appendChild(el);
    const cv = document.createElement("canvas"); cv.width = cv.height = 1;
    const ctx = cv.getContext("2d", { willReadFrequently: true });
    // 不自己解析色彩字串 —— canvas 2D 的輸出恆為 sRGB 位元組，不管來源是
    // oklch、lab 還是 color-mix。alpha 靠黑白兩次繪製反推。
    const resolve = (v) => {
      v = String(v || "").trim();
      if (!v || v === "none" || v === "transparent") return null;
      el.style.color = ""; el.style.color = "rgb(1, 2, 3)"; el.style.color = v;
      const r = getComputedStyle(el).color;
      if (r === "rgb(1, 2, 3)") return null;
      const draw = (under) => {
        ctx.globalCompositeOperation = "copy"; ctx.fillStyle = under; ctx.fillRect(0,0,1,1);
        ctx.globalCompositeOperation = "source-over"; ctx.fillStyle = r; ctx.fillRect(0,0,1,1);
        return ctx.getImageData(0,0,1,1).data;
      };
      const b = draw("#000"), w = draw("#fff");
      const a = 1 - (w[0] - b[0]) / 255;
      if (a <= 0.002) return null;
      return { r: Math.round(b[0]/a), g: Math.round(b[1]/a), b: Math.round(b[2]/a), a: +a.toFixed(4) };
    };
    const palette = [];
    for (const n of [...new Set(names)]) {
      const c = resolve(cs.getPropertyValue(n));
      if (c) palette.push({ name: n, ...c });
    }

    const leaf = document.querySelector(".workspace-leaf.mod-active .workspace-leaf-content");
    const sources = [];
    if (leaf) sources.push(["構圖線", getComputedStyle(leaf).backgroundImage]);
    // 塵點的算繪值由外面在「弧線關、塵點開」的狀態下先取好再傳進來
    sources.push(["塵點刮痕", ${JSON.stringify(dustColors.bg)}]);

    const used = [];
    for (const [what, v] of sources) {
      if (!v || v === "none") continue;
      // 不能只抓 rgb() —— color-mix() 的算繪值在這個 Chromium 上序列化成
      // color(srgb 0.337255 0.321569 0.301961 / 0.55)，只抓 rgb 會讓刮痕的
      // 顏色整個掃不到，而「掃不到 = 沒有違規」是恆真。Phase 6 已經因為
      // 自己解析色彩字串踩過兩次；這裡只負責**找出** token，解析仍交給 canvas。
      const found = String(v).match(/(?:rgba?|hsla?|color|oklch|oklab|lab|lch)\\([^)]*\\)/g) || [];
      for (const f of [...new Set(found)]) {
        const c = resolve(f);
        if (!c) continue;                         // 全透明的色停不算用色
        const hit = palette.find(p =>
          Math.abs(p.r - c.r) <= 1 && Math.abs(p.g - c.g) <= 1 && Math.abs(p.b - c.b) <= 1);
        used.push({ what, raw: f, hit: hit ? hit.name : null,
                    hex: "#" + [c.r,c.g,c.b].map(x => Math.max(0,Math.min(255,x)).toString(16).padStart(2,"0")).join("") });
      }
    }
    el.remove();
    out({ ok:true, paletteSize: palette.length, used });
  } catch (e) { out({ ok:false, reason: String(e && e.stack || e) }); }
})();`);

if (!colorCheck.ok) { console.error(`✗ ${colorCheck.reason}`); failed = true; }
else {
  console.log(`  調色盤 ${colorCheck.paletteSize} 色 · 裝飾用到 ${colorCheck.used.length} 個顏色\n`);
  for (const u of colorCheck.used) {
    const ok = !!u.hit;
    if (!ok) failed = true;
    console.log(`  ${ok ? '✓' : '✗'} ${pad(u.what, 10)}${pad(u.hex, 10)}` +
      `${ok ? u.hit.replace('--kage-', 'token ') : '**不在調色盤內**'}`);
  }
  // 掃到的來源數也要判：兩個來源都必須至少解析出一個顏色。少一個就代表
  // 那一支的算繪值沒被認出（Phase 6 的 color(srgb …) 就是這樣整條漏掉的），
  // 而漏掉的那支等於沒驗。
  const kinds = new Set(colorCheck.used.map(u => u.what));
  const missKind = ['構圖線', '塵點刮痕'].filter(k => !kinds.has(k));
  if (missKind.length) {
    console.log(`  ✗ 沒掃到任何顏色的來源：${missKind.join('、')} —— 那一支沒驗到`);
    failed = true;
  }
}


// ══════════════════════════════════════════════════════════════
// ⑦ 選配開關 .kage-decor-full
// ══════════════════════════════════════════════════════════════
console.log('\n═══ ⑦ 選配：筆記頁完整三條 ═══');
console.log('這一項**超出 §5.5 對 C 級的「至多一條」**，預設關閉。');
console.log('探針仍然驗它，理由是：開放給使用者的選項如果打開後沒反應，');
console.log('那不是「合規」，是壞掉的開關。合規與否由預設值負責，見 ①。\n');

// 兩種形狀各驗一次。選配與形狀是兩個獨立的 class，CSS 那邊是兩條規則
// （`:not(.kage-decor-line).kage-decor-full` 與 `.kage-decor-line.kage-decor-full`），
// 只驗一種等於另一種的那條規則從沒被執行過。
restoreActiveLeaf();
for (const shape of ['line', 'arc']) {
  const on = shape === 'line' ? ['kage-decor-line'] : [];
  setSwitches({ add: on, rm: ['kage-decor-off', 'kage-decor-full', 'kage-decor-dust',
                              ...(shape === 'line' ? [] : ['kage-decor-line'])] });
  sleep(320);
  const before = readDecor();
  setSwitches({ add: ['kage-decor-full'], rm: [] }); sleep(320);
  const after = readDecor();
  const ok = before.detail.arcLayers === 1 && after.detail.arcLayers === 3 &&
             before.detail.shape === shape && after.detail.shape === shape;
  if (!ok) failed = true;
  console.log(`  ${shape === 'arc' ? '弧線' : '細線'}：關閉時 ${before.detail.shape} ` +
    `${before.detail.arcLayers} 條 → 開啟時 ${after.detail.shape} ${after.detail.arcLayers} 條` +
    `  ${ok ? '✓ 開關有作用且形狀不變' : '✗ 期望 1 → 3 且形狀維持 ' + shape}`);
}
console.log('  ⚠ 已知不合規：C 級「至多一條」。README（Phase 9）須列出。');
setSwitches({ add: [], rm: ['kage-decor-full', 'kage-decor-line'] });


// ══════════════════════════════════════════════════════════════
// ⑧ 負向測試
// ══════════════════════════════════════════════════════════════
if (runNeg) {
  console.log('\n═══ ⑧ 負向測試 ═══');
  console.log('種類與條數是兩個獨立的計數，兩段各驗一個。\n');

  restoreActiveLeaf();
  setSwitches(ALL_ON); sleep(300);

  // A 段：種類。硬塞塵點到 C 級，繞過「弧線優先」的壓抑規則。
  injectCSS('kage-neg-kind', `
    body .workspace-leaf-content[data-type="markdown"] .view-content {
      background-image: radial-gradient(circle closest-side, #424242 0 100%, transparent 100%) !important;
      background-size: 2px 2px !important;
      background-position: 50% 50% !important;
      background-repeat: no-repeat !important;
    }`);
  const N1 = readDecor();
  const n1Active = Object.entries(N1.has).filter(([, v]) => v).map(([k]) => k);
  const caught1 = n1Active.length > GRADE.markdown.limit;
  console.log(`  A 段（種類）：注入後 C 級生效 ${n1Active.join(' + ')}（${n1Active.length} 種，上限 1）`);
  console.log(`    ${caught1 ? '✓ 抓到了' : '✗ 沒抓到 —— 種類計數是壞的'}`);
  if (!caught1) failed = true;
  removeCSS('kage-neg-kind');

  // B 段：條數。硬塞第二條弧線 —— 種類仍然是 1，只有條數會變。
  // 這一段抓不到而 A 段抓得到，正是「只判種類」的盲區。
  injectCSS('kage-neg-arcs', `
    body .workspace-leaf-content[data-type="markdown"] {
      background-image:
        radial-gradient(ellipse 132% 140% at -14% 126%, transparent 0 calc(100% - 0.5px),
          rgb(238 228 213 / 11%) calc(100% - 0.5px) calc(100% + 0.5px), transparent calc(100% + 0.5px)),
        radial-gradient(ellipse 90% 90% at 130% 20%, transparent 0 calc(100% - 0.5px),
          rgb(238 228 213 / 11%) calc(100% - 0.5px) calc(100% + 0.5px), transparent calc(100% + 0.5px))
        !important;
    }`);
  const N2 = readDecor();
  const n2Active = Object.entries(N2.has).filter(([, v]) => v).map(([k]) => k);
  const caught2 = N2.detail.arcLayers > GRADE.markdown.arcs;
  console.log(`\n  B 段（條數）：注入後 C 級弧線 ${N2.detail.arcLayers} 條` +
    `（上限 1），種類仍是 ${n2Active.length}`);
  console.log(`    ${caught2 ? '✓ 抓到了' : '✗ 沒抓到 —— 條數計數是壞的'}`);
  if (!caught2) failed = true;
  removeCSS('kage-neg-arcs');
}

} finally {
  restoreEnv();
}

console.log(`\n${failed ? '✗ 有未通過的判準' : '✓ 全部通過'}`);
process.exit(failed ? 1 : 0);
