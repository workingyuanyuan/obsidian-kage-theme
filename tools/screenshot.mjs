// screenshot.mjs — 產生上架用的截圖。
//
// 尺寸有兩套，來自兩個不同的官方來源，**比例不同**：
//   docs.obsidian.md 的送審說明     512×288  （16:9）→ 目錄卡片的封面
//   community.obsidian.md 的表單    1200×800 （3:2） → 送審頁的圖庫
// 兩者都要，所以輸出尺寸是參數，取圖時的視窗覆寫依輸出比例推出來 ——
// 先截再裁會把版面比例改掉，而這是使用者對這個主題的第一印象，
// 不該是一塊裁歪的畫面。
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
// 關聯圖（--view=graph）另有一個取材問題：節點標籤畫在 canvas 裡，CSS 藏不掉。
// 所以改用關聯圖自己的搜尋過濾器把畫面限縮到一個拿得出去的資料夾，
// 預設 path:03_Cards。過濾器與其餘選項都會在結束時還原。
//
// 用法：
//   node tools/screenshot.mjs [--light] [--out=screenshot/dark.png]
//                             [--file=<vault 內路徑>] [--size=1200x800]
//                             [--view=graph] [--query=path:03_Cards]

import { writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeCli, sleep } from './lib/obs.mjs';
import { decodePNG, encodeRGB8 } from './lib/png.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const arg = (k, d) => args.find(a => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const light = args.includes('--light');
const graph = arg('view', null) === 'graph';
const query = arg('query', 'tag:#演算法');
const [OUT_W, OUT_H] = arg('size', '512x288').split('x').map(Number);
// 取圖解析度取 1920 寬或輸出寬的 1.6 倍，取大者 —— 縮小才有面積可平均。
const shotW = Math.max(1920, Math.round(OUT_W * 1.6));
const shotH = Math.round(shotW * OUT_H / OUT_W);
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
// 關聯圖若指定了 --file，拍的是**區域**關聯圖：它只包含該筆記的鄰居，
// 節點數少、可以逐個驗證來源。全域關聯圖是整個 vault，標籤藏不掉（見下方），
// 所以只有在白名單擋得住的情況下才拍得成。
const tmpLeaf = (graph && !file) ? { close: () => {} }
                                 : ensureMarkdownLeaf({ force: true, longest: !file && !graph, file });
let graphBefore = null;

try {
  if (light) {
    evalJSON('(()=>{app.changeTheme("moonstone");return JSON.stringify({ok:1})})()');
    sleep(1800);
  }

  if (graph) {
    const type = file ? 'localgraph' : 'graph';
    evalJSON(`(()=>{app.commands.executeCommandById(${
      JSON.stringify(file ? 'graph:open-local' : 'graph:open')});return JSON.stringify({ok:1})})()`);
    sleep(1800);
    graphBefore = evalJSON(
      `(()=>{const v=app.workspace.getLeavesOfType(${JSON.stringify(type)})[0]?.view;` +
      'if(!v)return JSON.stringify({ok:false});' +
      // 區域關聯圖的引擎叫 engine，全域的叫 dataEngine —— 同一個類別，兩個名字。
      `const e=v.${file ? 'engine' : 'dataEngine'};` +
      `return JSON.stringify({ok:true,type:${JSON.stringify(type)},opts:e.getOptions(),` +
      'targetScale:v.renderer?.targetScale})})()');
    if (!graphBefore.ok) throw new Error('關聯圖沒有開起來');

    // 過濾器只認 UI 那條路。setOptions({search}) 與 setQuery() 都不會重建它
    // （實測節點數紋風不動，473 個全在），真正生效的是控制盒裡那個
    // input[type=search] 收到 input 事件。
    if (!file) {
      const set = evalJSON(
        "(()=>{const i=document.querySelector('.graph-controls input[type=search]');" +
        'if(!i)return JSON.stringify({ok:false});' +
        `i.value=${JSON.stringify(query)};i.dispatchEvent(new Event('input',{bubbles:true}));` +
        'return JSON.stringify({ok:true})})()');
      if (!set.ok) throw new Error('找不到關聯圖的搜尋輸入框，無法限縮範圍');
      sleep(3000);
    }

    evalJSON(
      `(()=>{const e=app.workspace.getLeavesOfType(${JSON.stringify(type)})[0].view.` +
      `${file ? 'engine' : 'dataEngine'};` +
      `e.setOptions({'collapse-filter':true,close:true});return JSON.stringify({ok:1})})()`);
    sleep(2600);   // 力導向布局要時間收斂，太早截會拍到一團還在飛的點

    // ── 節點標籤是別人的檔名 ──
    //
    // 標籤畫在 canvas 上，CSS 藏不掉。試過五條路要把它關掉，全部無效：
    //   e.setOptions({search})                 只改選項物件，不重建過濾器
    //   e.setQuery([{query}])                  走的是顏色分組，不是過濾器
    //   e.setOptions({textFadeMultiplier:-3})  同樣只進選項物件，renderer 不理
    //   renderer.fTextShowMult = -1e9          設得進去，但 textAlpha 仍是 1
    //   renderer.setScale(0.05)                完全沒有位移，scale 停在 0.229
    // 每一次拍出來都是全 vault 的 473 個節點、標籤清晰可讀 ——
    // 日記日期、專案名稱、私人筆記標題全部在裡面。
    //
    // 既然藏不掉，就換成「確認畫面上只有拿得出去的節點」。
    //
    // 白名單用**標籤**而不是資料夾。第一版用 `path:03_Cards` 過濾、再用
    // `^03_Cards/` 驗證，兩邊當然一致 —— 那個檢查等於沒檢查。實際拍出來
    // 才發現那個資料夾裡不只演算法卡片，還有一堆別的主題筆記，標籤全部可讀。
    // 現在的白名單是「帶指定標籤的檔案集合」，由 metadataCache 現算，
    // 與過濾條件是兩個獨立來源，對不上就中止。
    const tag = arg('tag', '演算法');
    const check = evalJSON(
      `(()=>{const r=app.workspace.getLeavesOfType(${JSON.stringify(graphBefore.type)})[0].view.renderer;` +
      'const ids=(r.nodes||[]).map(n=>n.id);' +
      'const ok=new Set();for(const f of app.vault.getMarkdownFiles()){' +
      'const c=app.metadataCache.getFileCache(f);' +
      'const ts=[...(c?.tags??[]).map(t=>t.tag),...[].concat(c?.frontmatter?.tags??[]).map(String)]' +
      ".map(t=>t.replace(/^#/,''));" +
      `if(ts.includes(${JSON.stringify(tag)}))ok.add(f.path);}` +
      'return JSON.stringify({n:ids.length,outside:ids.filter(i=>!ok.has(i))})})()');
    if (check.outside.length) {
      throw new Error(
        `關聯圖上有 ${check.outside.length} 個節點不帶標籤「${tag}」，` +
        '標籤會把它們的檔名一起發布 —— 中止。\n' +
        `  例：${check.outside.slice(0, 3).join(' / ')}`);
    }
    console.log(`  關聯圖 ${check.n} 個節點，全部帶標籤「${tag}」`);

    // 縮放：setScale() 呼叫得到但畫面完全不動（scale 停在原值），
    // 真正驅動的是 targetScale —— renderer 每一幀往它逼近。
    evalJSON(
      `(()=>{const r=app.workspace.getLeavesOfType(${JSON.stringify(graphBefore.type)})[0].view.renderer;` +
      `r.targetScale=${Number(arg('scale', 0.9))};r.changed();r.queueRender();` +
      'return JSON.stringify({ok:1})})()');
    sleep(1600);

  } else {
    // 作用中窗格設成筆記，並捲到頂 —— 縮圖要看得到標題與正文的排印階梯。
    // 優先用本次自己開的那個 leaf；沒有才退回主文區的第一個。
    evalJSON(
      "(()=>{const root=document.querySelector('.mod-root');" +
      "const ls=app.workspace.getLeavesOfType('markdown').filter(l=>root.contains(l.containerEl));" +
      "const l=window.__kageProbeLeaf ?? ls[0];" +
      "if(l)app.workspace.setActiveLeaf(l,{focus:false});" +
      "const s=document.querySelector('.workspace-leaf.mod-active .cm-scroller');" +
      "if(s)s.scrollTop=0;return JSON.stringify({n:ls.length})})()");
  }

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

  if (img.width !== shotW || img.height !== shotH) {
    console.error(`⚠ 截圖 ${img.width}×${img.height}，預期 ${shotW}×${shotH} —— ` +
      `比例不符，縮出來會變形。`);
  }

  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, encodeRGB8(OUT_W, OUT_H, boxResize(img, OUT_W, OUT_H)));
  console.log(`${outPath}`);
  console.log(`來源 ${img.width}×${img.height} → ${OUT_W}×${OUT_H}（面積平均縮圖）· ` +
    `${light ? '紙張模式' : '暗色模式'}${graph ? ' · 關聯圖 ' + query : ''}`);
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
  // 關聯圖的搜尋過濾器是**使用者的設定**，留著等於改了人家的 vault。
  if (graphBefore?.ok) {
    try {
      evalJSON(
        `(()=>{const v=app.workspace.getLeavesOfType(${JSON.stringify(graphBefore.type)})[0]?.view;` +
        'if(!v)return JSON.stringify({ok:0});' +
        // 過濾器是使用者的設定，用同一條 UI 路徑清掉，不是只還原選項物件。
        "const i=document.querySelector('.graph-controls input[type=search]');" +
        "if(i){i.value='';i.dispatchEvent(new Event('input',{bubbles:true}))}" +
        `const e=v.dataEngine ?? v.engine;e.setOptions(${JSON.stringify(graphBefore.opts)});e.updateSearch();` +
        // 縮放同理：選項物件裡的 scale 不驅動 renderer，要把 targetScale 放回去。
        `if(v.renderer&&${JSON.stringify(graphBefore.targetScale != null)})` +
        `{v.renderer.targetScale=${graphBefore.targetScale};v.renderer.changed()}` +
        'return JSON.stringify({ok:1})})()');
    } catch (e) { console.error(`⚠ 關聯圖選項未還原：${e.message}`); }
  }
  tmpLeaf.close();
  stopFrames();
}
