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
// 用法：
//   node tools/screenshot.mjs [--light] [--width=1920] [--out=screenshot.png]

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
const tmpLeaf = ensureMarkdownLeaf({ force: true, longest: true });

try {
  if (light) {
    evalJSON('(()=>{app.changeTheme("moonstone");return JSON.stringify({ok:1})})()');
    sleep(1800);
  }

  // 作用中窗格設成筆記，並捲到頂 —— 縮圖要看得到標題與正文的排印階梯。
  evalJSON(
    "(()=>{const root=document.querySelector('.mod-root');" +
    "const ls=app.workspace.getLeavesOfType('markdown').filter(l=>root.contains(l.containerEl));" +
    "if(ls.length)app.workspace.setActiveLeaf(ls[0],{focus:false});" +
    "const s=document.querySelector('.workspace-leaf.mod-active .cm-scroller');" +
    "if(s)s.scrollTop=0;return JSON.stringify({n:ls.length})})()");

  // 只留作用中的那一個分頁標籤。
  //
  // 這不是為了畫面好看：screenshot.png 會**發布**，而分頁列會把作者 vault
  // 裡其他筆記的標題一起帶出去。那些標題不屬於這個專案，也不該由一張
  // 市集縮圖公開。隱藏的是未選取的標籤，畫面其餘部分完全是實機渲染。
  evalJSON(
    '(()=>{let s=document.getElementById("kage-shot");' +
    'if(!s){s=document.createElement("style");s.id="kage-shot";document.head.appendChild(s)}' +
    's.textContent=".workspace-tab-header:not(.is-active){display:none}";' +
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
