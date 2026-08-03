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

import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePNG, encodeRGB8 } from './lib/png.mjs';
import { measure, evaluate } from './lib/bg.mjs';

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


if (!vault) {
  console.error('需要 --vault=<path> 或 KAGE_VAULT 環境變數');
  process.exit(1);
}

// ── Obsidian CLI 的薄封裝 ──
// 用 execFileSync 傳 argv 陣列，避免 shell 對 JSON 參數的引號動手。
let OBSIDIAN;
function resolveObsidian() {
  const out = execFileSync(process.env.COMSPEC ?? 'cmd.exe', ['/c', 'where', 'obsidian'],
    { encoding: 'utf8' });
  const first = out.split(/\r?\n/).find(l => l.trim());
  if (!first) throw new Error('PATH 上找不到 obsidian CLI');
  return first.trim();
}

function cli(...argv) {
  return execFileSync(OBSIDIAN, argv, { encoding: 'utf8', maxBuffer: 1 << 28 });
}

function cdp(method, params) {
  const argv = ['dev:cdp', `method=${method}`];
  if (params) argv.push(`params=${JSON.stringify(params)}`);
  return cli(...argv);
}

/** obsidian eval 的輸出前綴是 "=> "，取後面那段當 JSON。 */
function evalJSON(code) {
  const out = cli('eval', `code=${code}`);
  const m = out.match(/=>\s*([\s\S]*)$/);
  if (!m) throw new Error(`eval 沒有回傳值：${out}`);
  return JSON.parse(m[1].trim());
}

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

// ── 主流程 ──
OBSIDIAN = resolveObsidian();
console.log(`obsidian   ${OBSIDIAN}`);

const sleep = ms => execFileSync(process.execPath, ['-e', `setTimeout(()=>{},${ms})`]);

let ok = false;
try {
  cdp('Emulation.setDeviceMetricsOverride',
    { width, height, deviceScaleFactor: dpr, mobile: false });
  if (dpr !== 1) {
    console.log(`⚠ DPR ${dpr} 探測模式 —— 截圖是實體像素，尺度型判準（第 6 條、粒徑）失準。`);
  }

  const leaf = activateMarkdownLeaf();
  if (!leaf.ok) {
    console.error(`✗ ${leaf.reason} —— C 級驗收需要一個開著筆記的窗格。`);
    process.exit(1);
  }
  console.log(`leaf       ${leaf.file}（.mod-root 內共 ${leaf.total} 個 markdown 窗格）`);

  installProbe();
  // 讓 Obsidian 完成 reflow 與 snippet 套用。
  sleep(1200);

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


  console.log(`viewport   ${geom.vw}×${geom.vh} · DPR ${geom.dpr} · ${geom.theme}`);
  console.log(`mod-root   x ${Math.round(geom.root[0])} · w ${Math.round(geom.root[2])} × h ${Math.round(geom.root[3])}`);
  console.log(`--kage-leak-a  ${geom.leak || '(未設)'}`);

  // 靜默失效 ①：background-image 含任何無效值就整條退回 none 且不報錯。
  if (/^none/.test(geom.bgimg)) {
    console.error('\n✗ .app-container::before 的 background-image 是 none —— 漏光整層失效。');
    console.error('  最可能的原因：漸層半徑用了 % 而非 vw（% 無法混入 min()）。');
    process.exitCode = 1;
  }

  const shot = capture();
  const raw = decodePNG(shot);
  console.log(`screenshot ${raw.width}×${raw.height}（CSS px 對齊：${raw.width === geom.vw ? '是' : '否 —— DPR 覆寫未生效'}）`);

  const [rx, ry, rw, rh] = geom.root;
  const crop = cropPNG(shot, rx, ry, rw, rh);
  if (keepShot) {
    const p = join(ROOT, 'tmp'); mkdirSync(p, { recursive: true });
    writeFileSync(join(p, `modroot-${width}x${height}.png`), crop.png);
  }

  // 正文欄用實際的 .cm-sizer 邊界，換算成裁切後的座標。
  const opts = { tier: 'c' };
  if (geom.col) opts.column = [geom.col[0] - rx, geom.col[0] + geom.col[1] - rx];

  const m = measure(crop.png, opts);
  const rows = evaluate([m], { tier: 'c' });

  console.log(`\n量測框 .mod-root ${crop.width}×${crop.height}\n`);
  let fail = 0;
  for (const r of rows) {
    const mark = r.skip ? '–' : r.pass ? '✓' : '✗';
    if (!r.skip && !r.pass) fail++;
    console.log(`${mark} ${r.id}. ${r.name}`);
    console.log(`    ${r.detail}`);
  }
  const graded = rows.filter(r => !r.skip).length;
  console.log(`\n${graded - fail} / ${graded} 通過${fail ? `（${fail} 條未過）` : ''}`);
  ok = fail === 0;
} finally {
  removeProbe();
  cdp('Emulation.clearDeviceMetricsOverride');
}

if (!ok) process.exitCode = 1;
