// screenshot.mjs — 產生市集用的 screenshot.png（512×288）。
//
// 官方要求 512×288。那是 16:9，所以取圖時把視窗覆寫成 1920×1080
// （同樣 16:9）再等比縮到 512 寬 —— 先截再裁的話會把版面比例改掉，
// 而市集縮圖是使用者對這個主題的第一印象，不該是一塊裁歪的畫面。
//
// 縮圖用**面積平均**（box filter），不是取樣。這件事在這個主題上不是
// 細節：顆粒是 1–2 device px 的高頻噪點，最近鄰縮圖會把它變成一片
// 摩爾紋色斑，而面積平均會把它平均成正確的中灰。換句話說，用錯縮圖法
// 的縮圖看起來會像另一個主題。
//
// 取材同樣不是細節。這張圖會**發布**，而 Obsidian 的畫面上到處是作者
// vault 的內容：分頁列、檔案樹、筆記本體。預設「挑最長的筆記」對驗收
// 探針是對的（捲得動才驗得了跨截圖穩定度），對縮圖是錯的。所以這裡
// 用 --file 指定一篇拿得出去的筆記，並把檔案樹收合到只剩資料夾名。
//
// 用法：
//   node tools/screenshot.mjs [--light] [--width=1920] [--out=screenshot.png]
//                             [--file=<vault 內路徑>]

import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeCli, sleep } from './lib/obs.mjs';
import { decodePNG, encodeRGB8 } from './lib/png.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const arg = (k, d) => args.find(a => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const light = args.includes('--light');
const shotW = Number(arg('width', 1920));
const shotH = Math.round(shotW * 9 / 16);
const OUT_W = 512, OUT_H = 288;
const outPath = join(ROOT, arg('out', light ? 'screenshot-light.png' : 'screenshot.png'));

const { evalJSON, cdp, keepFramesAlive, ensureMarkdownLeaf } = makeCli();

/** 面積平均縮圖。src 為 decodePNG 的結果，輸出 RGB8 buffer。 */
function boxResize(img, dw, dh) {
  const { width: sw, height: sh, channels, data } = img;
  const out = Buffer.alloc(dw * dh * 3);
  for (let y = 0; y < dh; y++) {
    const y0 = Math.floor(y * sh / dh), y1 = Math.max(y0 + 1, Math.floor((y + 1) * sh / dh));
    for (let x = 0; x < dw; x++) {
      const x0 = Math.floor(x * sw / dw), x1 = Math.max(x0 + 1, Math.floor((x + 1) * sw / dw));
      let r = 0, g = 0, b = 0, n = 0;
      for (let sy = y0; sy < y1; sy++) {
        for (let sx = x0; sx < x1; sx++) {
          const i = (sy * sw + sx) * channels;
          r += data[i]; g += data[i + 1]; b += data[i + 2]; n++;
        }
      }
      const d = (y * dw + x) * 3;
      out[d] = Math.round(r / n); out[d + 1] = Math.round(g / n); out[d + 2] = Math.round(b / n);
    }
  }
  return out;
}

const stopFrames = keepFramesAlive();
const themeBefore = evalJSON('(()=>JSON.stringify({t:app.vault.getConfig("theme")}))()').t;
const file = arg('file', null);
const tmpLeaf = ensureMarkdownLeaf({ force: true, longest: !file, file });

try {
  if (light) {
    evalJSON('(()=>{app.changeTheme("moonstone");return JSON.stringify({ok:1})})()');
    sleep(1800);
  }

  // 作用中窗格設成筆記，並捲到頂 —— 縮圖要看得到標題與正文的排印階梯。
  // 優先用本次自己開的那個 leaf；沒有才退回主文區的第一個。
  evalJSON(
    "(()=>{const root=document.querySelector('.mod-root');" +
    "const ls=app.workspace.getLeavesOfType('markdown').filter(l=>root.contains(l.containerEl));" +
    "const l=window.__kageProbeLeaf ?? ls[0];" +
    "if(l)app.workspace.setActiveLeaf(l,{focus:false});" +
    "const s=document.querySelector('.workspace-leaf.mod-active .cm-scroller');" +
    "if(s)s.scrollTop=0;return JSON.stringify({n:ls.length})})()");

  // 檔案樹收合到只剩最上層資料夾。理由與隱藏未選取分頁相同：展開的樹會把
  // 作者 vault 裡的筆記檔名一起發布出去，那些不屬於這個專案。
  const collapsed = evalJSON(
    "(()=>{const v=app.workspace.getLeavesOfType('file-explorer')[0]?.view;" +
    "if(!v||!v.tree)return JSON.stringify({ok:false});" +
    "v.tree.setCollapseAll(true);return JSON.stringify({ok:true})})()");
  if (!collapsed.ok) console.error('⚠ 檔案樹沒有收合 —— 縮圖可能帶出其他筆記檔名，發布前請目視確認');

  // 只留作用中的那一個分頁標籤，並且檔案樹只留資料夾。
  //
  // 這不是為了畫面好看：screenshot.png 會**發布**，而分頁列與檔案樹會把
  // 作者 vault 裡其他筆記的標題一起帶出去。那些標題不屬於這個專案，
  // 也不該由一張市集縮圖公開。收合只能藏起資料夾**裡面**的檔案，
  // 根目錄的檔案照樣露在外面，所以這裡再補一條 .nav-file。
  // 隱藏的僅止於此，畫面其餘部分完全是實機渲染。
  evalJSON(
    '(()=>{let s=document.getElementById("kage-shot");' +
    'if(!s){s=document.createElement("style");s.id="kage-shot";document.head.appendChild(s)}' +
    's.textContent=".workspace-tab-header:not(.is-active){display:none}' +
    '.nav-files-container .nav-file{display:none}";' +
    'return JSON.stringify({ok:1})})()');
  sleep(400);

  cdp('Emulation.setDeviceMetricsOverride',
    { width: shotW, height: shotH, deviceScaleFactor: 1, mobile: false });
  sleep(1600);

  const out = cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  const m = out.match(/"data"\s*:\s*"([A-Za-z0-9+/=\\\s]+)"/);
  if (!m) throw new Error('captureScreenshot 沒有回傳 data');
  const img = decodePNG(Buffer.from(m[1].replace(/\s/g, ''), 'base64'));

  if (img.width !== shotW) {
    console.error(`⚠ 截圖 ${img.width}×${img.height}，預期 ${shotW}×${shotH} —— ` +
      `比例可能不是 16:9，縮出來會變形。`);
  }

  writeFileSync(outPath, encodeRGB8(OUT_W, OUT_H, boxResize(img, OUT_W, OUT_H)));
  console.log(`${outPath}`);
  console.log(`來源 ${img.width}×${img.height} → ${OUT_W}×${OUT_H}（面積平均縮圖）· ` +
    `${light ? '紙張模式' : '暗色模式'}`);
} finally {
  cdp('Emulation.clearDeviceMetricsOverride');
  try {
    evalJSON('(()=>{const s=document.getElementById("kage-shot");if(s)s.remove();' +
      'return JSON.stringify({ok:1})})()');
  } catch (e) { console.error(`⚠ 臨時樣式未移除：${e.message}`); }
  if (light) {
    try {
      evalJSON(`(()=>{app.changeTheme(${JSON.stringify(themeBefore)});return JSON.stringify({ok:1})})()`);
      sleep(800);
    } catch (e) { console.error(`⚠ 佈景未還原（原為 ${themeBefore}）：${e.message}`); }
  }
  tmpLeaf.close();
  stopFrames();
}
