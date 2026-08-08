// verify.mjs — 驅動執行中的 Obsidian 取圖，跑背景層的八條像素驗收。
//
// kit 的 verify.mjs 是用 headless Chrome 開 HTML 檔量。本專案要量的是
// 執行中的 Obsidian，因此驅動層重寫，量測層（lib/bg.mjs）逐字沿用。
//
// 三個 Obsidian 特有的決定：
//
// ① 量測框是 .mod-root，不是整個視窗。被側欄永久遮住的背景不是使用者
//    看得到的背景，拿它算「邊緣 10%」是在量一個看不見的東西。
//
// ② deviceScaleFactor 必須壓成 1。dev:screenshot 會忽略 CDP 的 DPR 覆寫
//    而輸出實體像素（實測 1920×1080 的覆寫下吐出 2880×1620），
//    那會讓「64/128px 尺度殘差」與「粒徑 1–2 device px」的門檻失準。
//    因此改用 Page.captureScreenshot，它遵守覆寫。
//
// ③ 前景文字要遮掉。第 3、7 條是背景層本身的規範，米白正文會直接把
//    luma ≥ 80 的面積撐爆。遮罩透過 vault 的 CSS snippet 掛載，
//    量完即停用 —— 不污染 theme.css。
//
// 用法：
//   node tools/verify.mjs --vault="<path>" [--width=1920] [--height=1080]
//   node tools/verify.mjs --vault="<path>" --matrix        ← Phase 2 關卡
//   node tools/verify.mjs --vault="<path>" --matrix --panes=1,2,3
//   node tools/verify.mjs --vault="<path>" --grain-sweep   ← 六個 DPR 斷點
//   node tools/verify.mjs --vault="<path>" --rule2         ← 第 2 條的對照實驗
//   node tools/verify.mjs --vault="<path>" --light         ← 紙張模式（Phase 8）
//   node tools/verify.mjs --vault="<path>" --matrix --light ← Phase 8 關卡
//   node tools/verify.mjs --vault="<path>" --sweep [--light] ← Phase 9：非預設組合
//
// --matrix 跑 5 視窗 × {1,2 窗格} × DPR {1, 1.5} = 20 格。
// 第三維用 DPR 而非 PLAN.md §6 寫的「紙張」，因為紙張模式當時（Phase 2）
// 還沒實作，而 DPR 是 Phase 0 留下的風險 4（顆粒被插值抹平）。
// Phase 8 之後兩個第三維都在：DPR 那一維由 --matrix 跑，紙張那一維由
// --matrix --light 跑同一個 20 格矩陣。兩式都過才算數。
//
// --panes 可加開 3 窗格。預設仍是 1,2 —— Phase 2 關卡的「20 格」是照那個
// 組合記錄的，改預設會讓前後兩次的數字不可比。3 窗格的數據另跑另記。

import { writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeCli, sleep } from './lib/obs.mjs';
import { decodePNG, encodeRGB8 } from './lib/png.mjs';
import { measure, evaluate } from './lib/bg.mjs';
import { measurePaper, evaluatePaper, PAPER_BASE_RGB } from './lib/paper.mjs';



const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SNIPPET = 'kage-probe';

const args = process.argv.slice(2);
const arg = (k, d) => args.find(a => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const vault = arg('vault', process.env.KAGE_VAULT);
const width = Number(arg('width', 1920));
const height = Number(arg('height', 1080));
// 驗收一律 deviceScaleFactor 1，讓截圖回到 CSS px。--dpr 只用於
// 探測「真實 DPR 下顆粒還在不在規格內」（PLAN.md 風險 4），不是驗收模式。
const dpr = Number(arg('dpr', 1));
const keepShot = args.includes('--keep-shot');
const matrix = args.includes('--matrix');
const grainSweep = args.includes('--grain-sweep');
const rule2 = args.includes('--rule2');
// --light：紙張模式（Phase 8）。切到 Obsidian 的 moonstone、改用 lib/paper.mjs
// 的判定，量完把佈景切回原本的設定。
//
// 做成同一支工具的一個旗標而不是另寫一支 probe-light.mjs：驅動層
// （截圖、裁切、量測框、snippet 遮罩、矩陣、捲動取樣）兩式完全相同，
// 複製一份的話兩邊會各自長歪，而「紙張版驗收全過」要的正是**同一個矩陣**
// 在另一種介質上重跑。PLAN.md §6 原本寫的第三維就是 {暗色, 紙張}，
// Phase 2 因紙張未實作而暫時換成 DPR，這裡把它接回去。
// --sweep：Style Settings 的非預設組合（Phase 9）。
//
// 決策 7 只保證**預設值**合規，並要求把不合規的組合寫進 README。
// 那句話要成立，前提是那份清單是量出來的 —— 否則「非預設可能不合規」
// 只是一句免責聲明，使用者無法據此判斷自己那一組能不能用。
const sweep = args.includes('--sweep');
const light = args.includes('--light');
const M = light ? measurePaper : measure;
const E = light ? evaluatePaper : evaluate;
// 診斷用覆寫：暫時改 body 的行內變數再量，用來比較候選值而不必 rebuild。
// 走行內樣式所以量完 removeProperty 即復原，不碰 theme.css。
const grainSize = arg('grain', null);
const grainOpacity = arg('opacity', null);


// Phase 2 關卡矩陣。視窗尺寸出自 PLAN.md §3.4 的實測表。
const VIEWPORTS = [
  [1280, 800], [1440, 900], [1920, 1080], [2560, 1440], [3440, 1440],
];
const LEAF_COUNTS = arg('panes', '1,2').split(',').map(Number);
const DPRS = [1, 1.5];

// 10-background.css 的六個 DPR 斷點，加上無補償的 1。
// 1.75 與 3 的補償值（114.2857…、66.6667…）同樣是無限小數 —— 它們正是
// 「硬寫小數會讓誤差沿 x 軸累積」那個 bug 的同類，必須實測而非推論。
const DPR_SWEEP = [1, 1.25, 1.5, 1.75, 2, 2.5, 3];

// 第 2 條的對照實驗要驅動的頁型。決策 9 的結論是漏光統一 C 級、不隨頁型
// 切換，所以這幾種頁型**應該**量到完全相同的背景 —— 這裡驗的就是那句話。
const VIEW_TYPES = ['empty', 'graph', 'canvas'];



if (!vault) {
  console.error('需要 --vault=<path> 或 KAGE_VAULT 環境變數');
  process.exit(1);
}

const { cli, cdp, evalJSON, keepFramesAlive, ensureMarkdownLeaf, paneCount,
        setLeafCount, scrollTo, openViewType } = makeCli();




// ── 遮罩 snippet ──
// 這裡用 !important 是刻意的：它是量測儀器，不是主題的一部分。
const PROBE_CSS = `/* KAGE PROBE — 由 tools/verify.mjs 產生的量測用遮罩，不屬主題。
   量完即停用。手動啟用它只會讓 Obsidian 看起來壞掉。 */
.mod-root .workspace-leaf-content,
.mod-root .workspace-tab-header-container,
.status-bar,
.titlebar { visibility: hidden !important; }
::-webkit-scrollbar { width: 0 !important; height: 0 !important; }
`;

function installProbe() {
  const dir = join(vault, '.obsidian', 'snippets');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${SNIPPET}.css`), PROBE_CSS, 'utf8');
  cli('snippet:enable', `name=${SNIPPET}`);
}

function removeProbe() {
  try { cli('snippet:disable', `name=${SNIPPET}`); } catch { /* 已停用 */ }
}

// ── 截圖與裁切 ──
//
// 截圖前必須先開 keepFramesAlive()：畫面靜止時 captureScreenshot 會
// 永遠等一個不會來的畫格。完整成因與試錯記錄在 lib/obs.mjs。
function capture() {
  const out = cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  const m = out.match(/"data"\s*:\s*"([A-Za-z0-9+/=\\\s]+)"/);
  if (!m) throw new Error(`captureScreenshot 沒有回傳 data：${out.slice(0, 200)}`);
  return Buffer.from(m[1].replace(/\s/g, ''), 'base64');
}

/** 裁到指定矩形，重新編碼成 RGB PNG 交給 measure()。 */
function cropPNG(buf, x0, y0, w, h) {
  const img = decodePNG(buf);
  const ch = img.channels;
  x0 = Math.max(0, Math.round(x0)); y0 = Math.max(0, Math.round(y0));
  w = Math.min(Math.round(w), img.width - x0);
  h = Math.min(Math.round(h), img.height - y0);
  const out = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const s = ((y0 + y) * img.width + (x0 + x)) * ch;
      const d = (y * w + x) * 3;
      if (ch === 1 || ch === 2) {
        out[d] = out[d + 1] = out[d + 2] = img.data[s];
      } else {
        out[d] = img.data[s]; out[d + 1] = img.data[s + 1]; out[d + 2] = img.data[s + 2];
      }
    }
  }
  return { png: encodeRGB8(w, h, out), width: w, height: h };
}

/** 把 .mod-root 裡的某個 markdown 窗格設為作用中。
    C 級的驗收判準是「正文欄覆蓋的背景」，作用中窗格若是 bases 或 graph，
    量到的是別人的版面。 */
function activateMarkdownLeaf() {
  return evalJSON(
    "JSON.stringify((()=>{const root=document.querySelector('.mod-root');" +
    "const ls=app.workspace.getLeavesOfType('markdown').filter(l=>root.contains(l.containerEl));" +
    "if(!ls.length)return{ok:false,reason:'.mod-root 裡沒有 markdown 窗格'};" +
    "app.workspace.setActiveLeaf(ls[0],{focus:true});" +
    "return{ok:true,file:ls[0].view.file?ls[0].view.file.path:null,total:ls.length};})())"
  );
}

/**
 * 量一格：設視窗尺寸 → 取圖 → 跑八條。
 *
 * quiet 為 true 時只回傳結果不印逐條明細（矩陣模式用）。
 * 呼叫端負責 installProbe/removeProbe 與窗格數 —— 那些在矩陣裡是跨格共用的，
 * 每格重裝 snippet 會讓 Obsidian 重載主題，徒增競態風險。
 */
function runCell({ width, height, dpr, quiet = false }) {
  cdp('Emulation.setDeviceMetricsOverride',
    { width, height, deviceScaleFactor: dpr, mobile: false });
  // 換尺寸後要等 reflow，否則量到的是舊版面。
  sleep(quiet ? 900 : 1200);

  // 診斷覆寫必須在改視窗尺寸「之後」重設：@media (resolution) 會在 DPR
  // 變動時重新套用 --kage-grain-size，把行內值蓋回去。
  if (grainSize || grainOpacity) {
    const r = evalJSON(
      '(()=>{const s=document.body.style;' +
      (grainSize ? `s.setProperty("--kage-grain-size",${JSON.stringify(grainSize)});` : '') +
      (grainOpacity ? `s.setProperty("--kage-grain-opacity",${JSON.stringify(grainOpacity)});` : '') +
      'const a=getComputedStyle(document.querySelector(".app-container"),"::after");' +
      'return JSON.stringify({size:a.backgroundSize,op:a.opacity});})()'
    );
    if (!quiet) console.log(`覆寫       background-size ${r.size} · opacity ${r.op}`);
    sleep(250);
  }


  const geom = evalJSON(

    "JSON.stringify((()=>{const r=document.querySelector('.mod-root').getBoundingClientRect();" +
    "const a=document.querySelector('.workspace-leaf.mod-active .workspace-leaf-content');" +
    "const c=a&&(a.querySelector('.cm-sizer')||a.querySelector('.markdown-preview-sizer'));" +
    "const q=c?c.getBoundingClientRect():null;" +
    "return{dpr:devicePixelRatio,vw:innerWidth,vh:innerHeight," +
    "root:[r.x,r.y,r.width,r.height],col:q&&q.width>0?[q.x,q.width]:null," +
    "type:a&&a.getAttribute('data-type'),mode:a&&a.getAttribute('data-mode')," +
    "theme:document.body.classList.contains('theme-dark')?'dark':'light'," +
    "leak:getComputedStyle(document.body).getPropertyValue('--kage-leak-a').trim()," +
    "bgimg:getComputedStyle(document.querySelector('.app-container'),'::before').backgroundImage.slice(0,40)};})())"
  );


  if (!quiet) {
    console.log(`viewport   ${geom.vw}×${geom.vh} · DPR ${geom.dpr} · ${geom.theme}`);
    console.log(`mod-root   x ${Math.round(geom.root[0])} · w ${Math.round(geom.root[2])} × h ${Math.round(geom.root[3])}`);
    console.log(`--kage-leak-a  ${geom.leak || '(未設)'}`);
  }

  // 靜默失效 ①：background-image 含任何無效值就整條退回 none 且不報錯。
  const leakDead = /^none/.test(geom.bgimg);
  if (leakDead) {
    console.error('\n✗ .app-container::before 的 background-image 是 none —— 漏光整層失效。');
    console.error('  最可能的原因：漸層半徑用了 % 而非 vw（% 無法混入 min()）。');
    console.error('  若 CSS 本身無誤，另一個同形的成因是主題重載競態 —— 重跑一次即可鑑別。');
  }

  // 量到的介質必須就是要驗的那一種。切佈景是非同步的，沒等完就截圖會得到
  // 「紙張版的判定套在暗色的畫面上」—— 那不會報錯，只會八條全滅。
  if (light && geom.theme !== 'light') {
    throw new Error(`--light 但畫面仍是 ${geom.theme} —— 佈景還沒切完或切換失敗。`);
  }
  if (!light && geom.theme !== 'dark') {
    throw new Error(`畫面是 ${geom.theme} —— 這是暗色驗收，紙張版請加 --light。`);
  }

  const shot = capture();
  const raw = decodePNG(shot);
  // 截圖應是 CSS 尺寸 × dpr。若明顯小於這個值，代表 captureScreenshot 自己
  // 降採樣了 —— Chrome 對截圖有材質尺寸上限，超過就縮圖，而且不報錯。
  // 縮圖會把顆粒的高頻抹平，第 4 條的 SD 會憑空掉出下限：那是量測假象，
  // 不是主題失守。兩者在數字上完全同形，只能靠這裡的比對分辨。
  const expectW = Math.round(geom.vw * dpr);
  const shotScale = raw.width / expectW;
  const downscaled = shotScale < 0.995;
  if (!quiet) {
    console.log(`screenshot ${raw.width}×${raw.height}（預期 ${expectW} 寬 · ` +
      `${downscaled ? `已被降採樣 ×${shotScale.toFixed(3)} —— 顆粒判準失準` : '未降採樣'}）`);
  }


  const [rx, ry, rw, rh] = geom.root;
  // 截圖是實體像素，而 getBoundingClientRect 是 CSS px。DPR≠1 時裁切座標
  // 必須乘上 dpr，否則會裁到畫面左上角一小塊 —— 那塊剛好偏亮，第 1 條會
  // 以「中央亮於邊緣」的形式假性失敗，看起來像構圖錯了。
  const s = raw.width / geom.vw;
  const crop = cropPNG(shot, rx * s, ry * s, rw * s, rh * s);
  if (keepShot) {
    const p = join(ROOT, 'tmp'); mkdirSync(p, { recursive: true });
    writeFileSync(join(p, `modroot-${width}x${height}-dpr${dpr}.png`), crop.png);
  }

  // 正文欄用實際的 .cm-sizer 邊界，換算成裁切後的座標（同樣要乘 s）。
  const opts = { tier: 'c' };
  if (geom.col) opts.column = [(geom.col[0] - rx) * s, (geom.col[0] + geom.col[1] - rx) * s];

  const m = M(crop.png, opts);
  const rows = E([m], { tier: 'c' });

  let fail = 0;
  for (const r of rows) if (!r.skip && !r.pass) fail++;
  const graded = rows.filter(r => !r.skip).length;

  if (!quiet) {
    console.log(`\n量測框 .mod-root ${crop.width}×${crop.height}\n`);
    for (const r of rows) {
      const mark = r.skip ? '–' : r.pass ? '✓' : '✗';
      console.log(`${mark} ${r.id}. ${r.name}`);
      console.log(`    ${r.detail}`);
    }
    console.log(`\n${graded - fail} / ${graded} 通過${fail ? `（${fail} 條未過）` : ''}`);
  }

  // ── 紙張版的第三個靜默失效：mix-blend-mode 沒生效 ──
  //
  // 顆粒層在紙張上走 mix-blend-mode: multiply。它遇到任何建立堆疊脈絡的
  // 祖先就會退回 normal，**computed style 仍然回報 multiply**，所以讀樣式
  // 查不出來。而顆粒 SD 兩種混合都在規格內（multiply 6.85、normal 7.51），
  // 第 4 條也擋不住。
  //
  // 唯一分得開的是三通道的**絕對**振幅：multiply 的振幅正比於底色各通道
  // （240/232/218），必然差 9.2%；normal 是同一個灰疊上去，三通道相等，
  // 差 ≈ 0%。所以「絕對差異太小」在紙張上不是好事，是混合掉了的指紋。
  // 這也是第 5 條要改讀相對振幅的同一件事的另一面。
  const blendDead = light && m.chSD.length === 3 &&
                    Math.max(...m.chSD) >= 2 && m.chSpread < 3;
  if (blendDead) {
    console.error(`\n✗ 三通道絕對振幅差僅 ${m.chSpread.toFixed(1)}% —— 顆粒的 ` +
      `mix-blend-mode: multiply 沒有生效（退回 normal）。`);
    console.error('  成因一律是祖先建立了堆疊脈絡（opacity < 1、transform、filter、isolation）。');
  }

  // downscaled 由呼叫端沿用，不要在外面重算。
  // 這裡比的是「原始截圖寬 vs 視窗寬 × dpr」；裁切後的 crop.width 是
  // .mod-root 的寬度，因側欄而必然小於視窗寬 —— 拿它來比會讓每一格都
  // 誤報成「被降採樣」，而那個誤報看起來跟真的降採樣一模一樣。
  return { rows, fail, graded, geom, measured: m, leakDead, blendDead, crop,
           downscaled, shotW: raw.width, expectW };
}

/**
 * Phase 2 關卡：5 視窗 × {1,2 窗格} × DPR {1,1.5} = 20 格。
 *
 * 窗格數擺在最外層迴圈，因為改窗格數要動使用者的工作區（最貴、最容易留下
 * 殘留狀態）；視窗尺寸與 DPR 只是 CDP 覆寫，可以隨意切換。
 *
 * 第 2 條（跨截圖邊緣穩定度）在單格內永遠是 skip —— 它需要三張以上。
 * 矩陣模式在**每一格內**捲動長文取頂／中／底三點來湊足三張，那條才第一次
 * 真的被驗到。這是 Phase 0 明確留下的未解項。
 *
 * 一開始的寫法是把同一組（窗格數 × DPR）的五個**不同視窗**的截圖湊成一組。
 * 那是錯的：降階排程本來就讓 1280 與 3440 的漏光相差一倍，量出來的 13%
 * 極差只證明排程有生效。那樣寫的話這條永遠不會過，而且它失敗時完全
 * 不代表背景有問題 —— 一個必然失敗又無診斷力的判準比沒有判準更糟。
 *
 * 改成捲動之後它會穩定給出 0.0%，因為背景是 fixed 層、本來就不隨捲動變。
 * 這條在本專案因此退化成「錨定沒壞掉」的回歸測試，鑑別力有限 ——
 * 這點必須明講，否則 20 個 ✓ 看起來會像驗過了什麼其實沒驗的東西。
 */


function runMatrix() {
  const cells = [];
  const stability = [];   // 每格一筆：同一視窗下捲動三個位置的第 2 條結果

  for (const leaves of LEAF_COUNTS) {
    const split = setLeafCount(leaves);
    // 分割後作用中窗格可能變成新開的那個，重新指定以確保量的是同一份版式。
    activateMarkdownLeaf();
    try {
      for (const d of DPRS) {
        for (const [w, h] of VIEWPORTS) {
          const r = runCell({ width: w, height: h, dpr: d, quiet: true });
          cells.push({ w, h, leaves, dpr: d, ...r });

          // 第 2 條要在**同一個版面**下比不同截圖的邊緣亮度。
          // 拿不同視窗的截圖互比是錯的：降階排程本來就讓 1280 與 3440
          // 的漏光分別是 0.5 與 1.0 倍，比出來的 13% 差異是排程生效的
          // 證據，不是背景不穩 —— 那樣驗永遠不會過，且過不了也不代表有問題。
          // 正確做法是固定視窗，捲動長文取頂／中／底三點（PLAN.md §6）。
          const ms = [r.measured];
          for (const frac of [0.5, 1]) {
            const s = scrollTo(frac);
            if (!s.scrollable) { ms.length = 0; break; }   // 捲不動 → 這格不驗
            ms.push(runCell({ width: w, height: h, dpr: d, quiet: true }).measured);
          }
          scrollTo(0);

          if (ms.length >= 3) {
            const r2 = E(ms, { tier: 'c' }).find(x => x.id === 2);
            stability.push({ w, h, leaves, dpr: d, r2 });
          } else {
            stability.push({ w, h, leaves, dpr: d, r2: null });
          }
        }
      }
    } finally {
      scrollTo(0);
      split.restore();
      activateMarkdownLeaf();
    }
  }


  // ── 逐格結果 ──
  console.log('\n視窗       窗格 DPR  mod-root  漏光    通過   未過的條款');
  let bad = 0;
  for (const c of cells) {
    const failed = c.rows.filter(r => !r.skip && !r.pass);
    if (failed.length || c.leakDead || c.blendDead) bad++;
    const ids = failed.map(r => r.id).join(',') || '—';
    console.log(
      `${String(c.w + '×' + c.h).padEnd(10)} ${String(c.leaves).padStart(3)} ` +
      `${String(c.dpr).padStart(4)} ${String(Math.round(c.geom.root[2])).padStart(8)} ` +
      `${(c.geom.leak || '?').padEnd(7)} ${String(c.graded - c.fail) + '/' + c.graded}   ${ids}`
    );
  }

  // ── 未過的細節 ──
  // 只印未過的條款。全過時這段完全不出現，避免 20 格 × 8 條把終端塞滿。
  const problems = cells.filter(c => c.fail > 0);
  if (problems.length) {
    console.log('\n── 未過條款明細 ──');
    for (const c of problems) {
      console.log(`\n${c.w}×${c.h} · ${c.leaves} 窗格 · DPR ${c.dpr}`);
      for (const r of c.rows) {
        if (r.skip || r.pass) continue;
        console.log(`  ✗ ${r.id}. ${r.name}`);
        console.log(`     ${r.detail}`);
      }
    }
  }

  // ── 第 2 條：同一版面下捲動頂／中／底三點 ──
  //
  // 這裡的 0.0% 是**預期值**，不是「量得特別準」。決策 4 選了視窗錨定，
  // 漏光與顆粒都畫在 position:fixed 的層上，捲動內容不會改變背景一個像素。
  // 所以這條在本專案實際驗的是「背景不隨內容捲動」（錨定沒有壞掉），
  // 而不是 kit 原本意義上的「不同畫面之間邊緣亮度一致」。
  // 它的鑑別力有限但不為零：若有人把 fixed 改成 absolute，背景會跟著捲，
  // 這裡就會立刻跳出非零極差。
  console.log('\n── 第 2 條（背景不隨捲動移動 · 每格捲動 3 個位置）──');

  let stableFail = 0;
  let unscrollable = 0;
  for (const s of stability) {
    const tag = `${s.w}×${s.h} · ${s.leaves} 窗格 · DPR ${s.dpr}`;
    if (!s.r2) { unscrollable++; console.log(`  – ${tag}：筆記捲不動，未驗`); continue; }
    if (!s.r2.pass) stableFail++;
    console.log(`  ${s.r2.pass ? '✓' : '✗'} ${tag}：${s.r2.detail}`);
  }
  if (unscrollable) {
    console.log(`\n  ⚠ ${unscrollable} 格因筆記捲不動而未驗第 2 條 —— ` +
      `這不是通過。請在 vault 裡放一篇夠長的筆記，或用 --file= 指定。`);
  }


  console.log(`\n${cells.length - bad} / ${cells.length} 格通過` +
    `${stableFail ? ` · 第 2 條 ${stableFail} 組未過` : ''}`);
  return bad === 0 && stableFail === 0;
}

/**
 * --sweep：把 Style Settings 的每一個選項實際套上去再驗一次。
 *
 * 模擬外掛的方式與外掛本身相同：class-select 掛 class、variable-select
 * 寫 body 的行內自訂屬性。收尾一律還原成進來時的 className 與行內樣式，
 * 中斷時也還原（呼叫端的 finally 會處理）。
 *
 * 只掃「會改變背景層」的兩項（構圖強度、顆粒強度）—— 裝飾那三個開關
 * 不影響這八條，它們的預算與可見性由 probe-decor.mjs 負責。
 */
function runSweep() {
  const before = evalJSON(
    '(()=>JSON.stringify({cls:document.body.className,' +
    'op:document.body.style.getPropertyValue("--kage-grain-opacity")}))()');

  const TIERS = [
    ['kage-tier-a', 'A 敘事型 24%/19%'],
    ['kage-tier-b', 'B 結構型 15%/12%'],
    ['kage-tier-c', 'C 閱讀型 10%/8%（預設）'],
  ];
  const GRAINS = ['0.085', '0.10', '0.12'];

  const setTier = (cls) => {
    evalJSON('(()=>{const b=document.body;' +
      "b.classList.remove('kage-tier-a','kage-tier-b','kage-tier-c');" +
      `b.classList.add(${JSON.stringify(cls)});` +
      'return JSON.stringify({ok:1})})()');
    sleep(300);
  };
  const setGrain = (v) => {
    evalJSON('(()=>{const s=document.body.style;' +
      (v === null ? 's.removeProperty("--kage-grain-opacity");'
                  : `s.setProperty("--kage-grain-opacity",${JSON.stringify(v)});`) +
      'return JSON.stringify({ok:1})})()');
    sleep(300);
  };

  const rows = [];
  try {
    console.log(`\n── 構圖強度 × 視窗（${light ? '紙張' : '暗色'}，DPR 1，1 窗格）──`);
    console.log('級別                       視窗        mod-root  通過   未過的條款');
    for (const [cls, label] of TIERS) {
      setTier(cls);
      for (const [w, h] of VIEWPORTS) {
        const r = runCell({ width: w, height: h, dpr: 1, quiet: true });
        const failed = r.rows.filter(x => !x.skip && !x.pass);
        rows.push({ kind: 'tier', opt: label, w, h, failed, r });
        console.log(`${label.padEnd(26)} ${String(w + '×' + h).padEnd(11)} ` +
          `${String(Math.round(r.geom.root[2])).padStart(8)} ` +
          `${r.graded - r.fail}/${r.graded}   ` +
          `${failed.map(x => x.id).join(',') || '—'}`);
      }
    }

    // 顆粒與視窗寬無關（它是材質不是構圖），固定在 1920 掃三檔即可。
    // 真正與視窗寬相關的是 DPR 補償，那是 --grain-sweep 的事。
    setTier('kage-tier-c');
    console.log(`\n── 顆粒強度（1920×1080，只看第 4 條）──`);
    console.log('opacity   顆粒 SD   全圖 mean   判定');
    for (const g of GRAINS) {
      setGrain(g);
      const r = runCell({ width: 1920, height: 1080, dpr: 1, quiet: true });
      const c4 = r.rows.find(x => x.id === 4);
      rows.push({ kind: 'grain', opt: g, failed: c4.pass ? [] : [c4], r });
      console.log(`${g.padEnd(9)} ${r.measured.grainSD.toFixed(2).padStart(7)} ` +
        `${r.measured.mean.toFixed(2).padStart(11)}   ${c4.pass ? '✓' : '✗ ' + c4.detail}`);
    }
  } finally {
    // 還原成進來時的樣子。這裡動的是使用者的 body class 與行內樣式，
    // 不還原的話畫面會停在最後一個掃過的組合上，而且看起來像主題壞了。
    setGrain(before.op || null);
    evalJSON('(()=>{document.body.className=' + JSON.stringify(before.cls) +
      ';return JSON.stringify({ok:1})})()');
    sleep(400);
  }

  // ── 摘要：哪些組合不合規 ──
  const bad = rows.filter(r => r.failed.length);
  console.log('\n── 不合規的組合（README 須列出）──');
  if (!bad.length) {
    console.log('  ✓ 掃到的每一個選項在每一個視窗下都通過');
  } else {
    for (const b of bad) {
      const where = b.kind === 'tier' ? `${b.opt} @ ${b.w}×${b.h}` : `顆粒 ${b.opt}`;
      console.log(`  ✗ ${where}`);
      for (const f of b.failed) console.log(`      ${f.id}. ${f.name} —— ${f.detail}`);
    }
  }
  console.log(`\n${rows.length - bad.length} / ${rows.length} 個組合通過`);

  // 預設組合（C 級 + 0.10）不得出現在不合規清單裡 —— 那是關卡，不是資訊。
  const defaultBad = bad.filter(b =>
    (b.kind === 'tier' && b.opt.includes('預設')) || (b.kind === 'grain' && b.opt === '0.10'));
  if (defaultBad.length) {
    console.log('\n✗ **預設組合**未通過 —— 這不是「使用者的取捨」，是關卡失守。');
  }
  return defaultBad.length === 0;
}

/**
 * --grain-sweep：掃 10-background.css 的六個 DPR 斷點。
 *
 * Phase 2 只實測了 DPR 1 與 1.5，其餘四個斷點的補償值是「照同一個公式寫的」
 * 而非量過的。這個區別很重要：1.75 與 3 的補償值（114.2857…、66.6667…）
 * 同樣無法用有限小數表示，而那正是 133.333px 那個 bug 的成因類型。
 * 「用了 calc() 所以沒事」是推論 —— calc 只保證瀏覽器拿到精確的除法，
 * 不保證它平鋪時的取樣不出別的問題。
 *
 * 只驗第 4 條（顆粒 SD 6–14）。其餘七條與 DPR 無關，掃它們只是浪費時間；
 * 真要跨 DPR 全驗是 --matrix 的事。
 *
 * 固定用最寬的視窗：誤差累積型的失效在寬視窗上最明顯（Phase 2 實測 SD
 * 隨視窗寬單調下滑），窄視窗會讓已經壞掉的值看起來還在規格內。
 */
function runGrainSweep() {
  const W = 3440, H = 1440;
  console.log(`\n── 顆粒 DPR 斷點掃描（${W}×${H}，只驗第 4 條）──`);
  console.log('故意用最寬的視窗：誤差累積型的失效在格數最多時才顯形。\n');
  console.log('DPR   background-size        截圖寬  顆粒 SD  判定');

  const rows = [];
  for (const d of DPR_SWEEP) {
    const r = runCell({ width: W, height: H, dpr: d, quiet: true });
    // 把 CSS 實際算出來的 background-size 一起印出來。只看 SD 的話，
    // 「@media 沒命中」與「補償值算錯」兩種失效完全同形。
    const bs = evalJSON(
      '(()=>{const a=getComputedStyle(document.querySelector(".app-container"),"::after");' +
      'return JSON.stringify({size:a.backgroundSize});})()'
    ).size;

    const sd = r.measured.grainSD;
    const pass = sd >= 6 && sd <= 14;
    // 截圖被降採樣時 SD 會憑空變低 —— 那是量測假象而非主題失守，必須分開報，
    // 否則會有人去「修」一個沒壞的東西。高 DPR × 寬視窗最容易撞到這個上限。
    // 判斷用 runCell 算好的 downscaled（原圖 vs 視窗×dpr），不自己重算。
    const cut = r.downscaled;
    rows.push({ d, bs, sd, pass, cut, shotW: r.shotW });
    console.log(`${String(d).padEnd(5)} ${String(bs).padEnd(22)} ` +
      `${String(r.shotW).padStart(6)} ${sd.toFixed(2).padStart(8)}  ` +
      `${pass ? '✓' : '✗'}${cut ? ` ⚠ 降採樣（預期 ${r.expectW}），數字不可信` : ''}`);
  }

  const bad = rows.filter(r => !r.pass && !r.cut);
  const cut = rows.filter(r => r.cut);
  console.log(`\n${rows.length - bad.length - cut.length} / ${rows.length} ` +
    `個斷點的顆粒 SD 落在 6–14`);
  if (cut.length) {
    console.log(`  ⚠ ${cut.length} 個斷點因截圖被降採樣而未驗（DPR ` +
      `${cut.map(r => r.d).join(', ')}）—— Chrome 的截圖材質有尺寸上限，` +
      `不是主題的問題。這些 DPR 要驗得換小視窗。`);
  }
  return bad.length === 0;
}

/**
 * --rule2：第 2 條的鑑別力補強。用 computed style，不用像素。
 *
 * 起點是一個發現：Phase 2 的第 2 條（捲動三個位置）20 格全是 0.0%，那是
 * 建構上的必然 —— 背景是 fixed 層，捲動不會動它一個像素。它只證明「錨定
 * 沒壞」，沒證明 kit 原意的「不同畫面之間邊緣亮度一致」。
 *
 * 第一版的修法是換掉畫面本身（markdown / empty / graph / canvas 各截一張）
 * 再比邊緣亮度。**那個修法是錯的，而且錯得很像對的**：量測時遮罩
 * `.mod-root .workspace-leaf-content { visibility: hidden }` 正在生效，
 * 而 visibility:hidden 會連元素自己的 background 一起藏掉。於是每種頁型都
 * 只剩下那層 fixed 背景，四張圖必然相同 —— 實測 14.4 / 14.4 / 14.4，
 * 極差 0.0%，一個漂亮的 ✓。換了個方式恆真而已。
 *
 * 把遮罩拿掉也不對：那樣量到的差異主要來自各 view 的前景內容（graph 的節點
 * 是亮點、empty 是空白），第 2 條會因為「內容不同」而失敗，同樣沒有診斷力。
 * 這個問題在像素層面是量不出來的 —— 遮了恆真，不遮則量到別的東西。
 *
 * 所以改問一個像素答不出、但 computed style 答得準的問題：
 * **各 view 的容器鏈上，有沒有人鋪了不透明的背景？** 那正是「頁型會不會蓋掉
 * 背景」的直接成因，也正是 10-background.css 那份透明化清單在防的事。
 * 清單漏掉某個 view 時，這裡會指名道姓地報出是哪個元素、什麼顏色。
 */
function runRule2() {
  console.log('\n── 第 2 條：各頁型的容器是否讓背景透上來 ──');
  console.log('用 computed style 而非像素 —— 量測遮罩 visibility:hidden 會把 view');
  console.log('自己的底色一起藏掉，像素法在這裡只會給出恆真的 0.0%（詳見原始碼註解）。\n');

  // 從 view 容器往上走到 .app-container，逐層取 computed background-color。
  // 不透明（alpha ≥ 0.02）的那一層就是會蓋掉漏光與顆粒的兇手。
  // 門檻不取 0：Obsidian 有些層用 rgba(x,y,z,0.01) 之類的極淡疊色，
  // 那在 luma 13 的底上位移不到 0.3，不值得當成違規。
  //
  // 最後另外查 canvas 元素（graph / canvas view 用它作畫）：它不是 CSS 背景，
  // 而是自己畫的一張圖，透明與否看的是 canvas 自己的 background-color。
  //
  // 模板內不得出現 // 行註解 —— 下面的 replace 會把整段壓成一行，
  // 行註解會把它後面的所有程式碼一起吃掉，得到的錯誤是
  // 「Unexpected end of input」，完全看不出成因。說明一律寫在模板外。
  const Q = `(()=>{
    const a = document.querySelector(".workspace-leaf.mod-active .workspace-leaf-content");
    if (!a) return JSON.stringify({ err: "沒有作用中的窗格" });
    const bad = [];
    const seen = [];
    let el = a;
    while (el && el !== document.documentElement) {
      const bg = getComputedStyle(el).backgroundColor;
      const m = bg.match(/rgba?\\(([^)]+)\\)/);
      const p = m ? m[1].split(",").map(Number) : null;
      const alpha = p ? (p.length > 3 ? p[3] : 1) : 0;
      const tag = el.tagName.toLowerCase() +
        (el.className && typeof el.className === "string"
          ? "." + el.className.trim().split(/\\s+/).slice(0, 2).join(".") : "");
      seen.push(tag);
      if (alpha >= 0.02) bad.push({ tag, bg });
      if (el.classList && el.classList.contains("app-container")) break;
      el = el.parentElement;
    }
    const c = a.querySelector("canvas");
    return JSON.stringify({
      type: a.getAttribute("data-type"),
      bad, depth: seen.length,
      canvasBg: c ? getComputedStyle(c).backgroundColor : null,
    });
  })()`.replace(/\s*\n\s*/g, '');

  const results = [];
  const opened = [];
  try {
    results.push({ want: 'markdown', ...evalJSON(Q), matched: true });
    for (const t of VIEW_TYPES) {
      let v;
      try { v = openViewType(t); }
      catch (e) { console.log(`  – ${t}：開啟失敗（${e.message}），跳過`); continue; }
      opened.push(v);
      results.push({ want: t, ...evalJSON(Q), matched: v.matched });
    }
  } finally {
    for (const v of opened.reverse()) v.close();
    activateMarkdownLeaf();
  }

  console.log('頁型        實際       層數  canvas 底色           不透明的祖先');
  let bad = 0, unverified = 0;
  for (const r of results) {
    // 切換失敗的頁型不算驗過。setViewState 對未安裝的 view 不拋錯、
    // 只是靜默留在 empty —— 那會讓「四種頁型」其實是四張一樣的空白頁。
    if (!r.matched) {
      unverified++;
      console.log(`${r.want.padEnd(11)} ${String(r.type).padEnd(10)} ` +
        `  —      —                     ⚠ 切換失敗，未驗`);
      continue;
    }
    if (r.bad.length) bad++;
    console.log(`${r.want.padEnd(11)} ${String(r.type).padEnd(10)} ` +
      `${String(r.depth).padStart(4)}  ${String(r.canvasBg ?? '（無 canvas）').padEnd(21)} ` +
      `${r.bad.length ? r.bad.map(b => `${b.tag} → ${b.bg}`).join('；') : '無 ✓'}`);
  }

  if (unverified) {
    console.log(`\n⚠ ${unverified} 種頁型未能切換 —— 那不是通過，是沒驗到。`);
    console.log('  canvas 需要 vault 裡有 .canvas 檔，bases 需要對應的核心外掛已啟用。');
  }
  console.log(`\n${results.length - bad - unverified} / ${results.length - unverified} ` +
    `種頁型的容器鏈全透明`);
  if (bad) {
    console.log('\n✗ 上列元素會蓋掉漏光與顆粒。把它加進 10-background.css 的透明化清單。');
  }
  return bad === 0 && unverified === 0;
}

// ── 主流程 ──
// 主文區沒有 markdown 窗格時自動開一個，量完關掉。這讓驗收不依賴

// 使用者當下的工作區狀態（可能開著 bases、graph 或什麼都沒開）。
//
// 矩陣模式額外強制開 vault 裡最長的一篇：第 2 條要捲動取三個位置，
// 使用者當下開的若是短筆記就捲不動，那條會整片變成「未驗」。
//
// --rule2 不需要長文（它換的是頁型不是捲動位置），但仍要 force：它會開
// graph / canvas 分頁再關掉，過程中作用中窗格會換人，借用使用者的窗格
// 等於在他的工作區上進出。
const needsOwnLeaf = matrix || rule2 || sweep;
const tmpLeaf = ensureMarkdownLeaf(
  needsOwnLeaf ? { force: true, longest: matrix } : {});

if (tmpLeaf.opened) console.log('臨時分頁   已開啟（量完自動關閉）');

/**
 * 切到紙張模式，回傳 restore()。
 *
 * 佈景是**使用者的設定**，不是量測用的臨時狀態 —— 中斷時沒還原的話，
 * 使用者下次打開 Obsidian 會發現自己的暗色變成了淺色，而且完全看不出
 * 是誰改的。所以先把原值讀回來再切，restore 用讀到的原值而非硬寫 "obsidian"
 * （使用者原本可能設的是 system）。
 *
 * tools/reset-probe.mjs 不管佈景 —— 它清的是 snippet 與視窗覆寫。
 * 這裡多印一行原值，中斷時使用者至少知道該切回哪一個。
 */
function useLightTheme() {
  const before = evalJSON('(()=>JSON.stringify({t:app.vault.getConfig("theme")}))()').t;
  console.log(`佈景       ${before} → moonstone（紙張版。中斷時請手動切回 ${before}）`);
  evalJSON('(()=>{app.changeTheme("moonstone");return JSON.stringify({ok:1})})()');
  sleep(1800);

  // 繪製基色必須仍是調色盤裡的 --kage-paper-light。paper.mjs 的三條距離
  // 門檻全部以它為原點，token 一旦被改，八條會整組移位而且看起來像實作壞了。
  const got = evalJSON(
    '(()=>{const v=getComputedStyle(document.body).getPropertyValue("--kage-paper-light").trim();' +
    'return JSON.stringify({v})})()').v;
  const want = '#' + PAPER_BASE_RGB.map(c => c.toString(16).padStart(2, '0')).join('');
  if (got.toLowerCase() !== want) {
    throw new Error(`--kage-paper-light 是 ${got}，但 lib/paper.mjs 的門檻是以 ${want} 為原點算的。`);
  }

  return () => {
    try {
      evalJSON(`(()=>{app.changeTheme(${JSON.stringify(before)});return JSON.stringify({ok:1})})()`);
      sleep(800);
    } catch (e) { console.error(`⚠ 佈景未還原（原為 ${before}）：${e.message}`); }
  };
}

let ok = false;
let restoreTheme = () => {};
// 截圖會等畫格，而遮罩一裝上畫面就靜止了。見 lib/obs.mjs 的 keepFramesAlive。
const stopFrames = keepFramesAlive();
try {
  if (light) restoreTheme = useLightTheme();
  const leaf = activateMarkdownLeaf();
  if (!leaf.ok) {
    console.error(`✗ ${leaf.reason} —— C 級驗收需要一個開著筆記的窗格。`);
    process.exit(1);
  }

  installProbe();
  sleep(1200);

  if (matrix) {
    ok = runMatrix();
  } else if (sweep) {
    ok = runSweep();
  } else if (grainSweep) {
    ok = runGrainSweep();
  } else if (rule2) {
    ok = runRule2();
  } else {
    console.log(`leaf       ${leaf.file}（.mod-root 內共 ${leaf.total} 個 markdown 窗格）`);
    if (dpr !== 1) {
      console.log(`⚠ DPR ${dpr} 探測模式 —— 粒徑判準以 device px 計，其餘條款照舊。`);
    }
    const r = runCell({ width, height, dpr });
    ok = r.fail === 0 && !r.leakDead && !r.blendDead;
  }
} finally {
  removeProbe();
  cdp('Emulation.clearDeviceMetricsOverride');
  // 診斷覆寫走行內樣式，不還原會一直留在使用者的 Obsidian 上。
  if (grainSize || grainOpacity) {
    try {
      evalJSON('(()=>{const s=document.body.style;' +
        's.removeProperty("--kage-grain-size");s.removeProperty("--kage-grain-opacity");' +
        'return JSON.stringify({ok:1})})()');
    } catch (e) { console.error(`⚠ 顆粒覆寫未還原：${e.message}`); }
  }
  tmpLeaf.close();
  restoreTheme();
  stopFrames();
}


if (!ok) process.exitCode = 1;


