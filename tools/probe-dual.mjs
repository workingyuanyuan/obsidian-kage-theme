// probe-dual.mjs — 中英雙層標示（design.md §1.6）的可行性探針。
//
// §1.6 要求「中文主標 + 英文副標」，字級比約 3:1，副標大寫、.28em 字距、
// --sans、muted 色。kit 的做法是在 HTML 裡直接寫一個 span：
//
//   <h2 class="section-title">材質與顆粒
//     <span class="section-title__en">Material &amp; Grain</span></h2>
//
// **Obsidian 的使用者不寫 HTML，寫的是 `## 材質與顆粒`。**
// 主題是純 CSS，變不出一個帶英文譯名的元素 —— 那需要知道「材質與顆粒」
// 的英文是什麼，那是內容，不是樣式。
//
// 所以要問的不是「怎麼做」而是「有沒有鉤子」。這支探針量：
//
//   ① 純中文標題 `## 標題` 的 DOM（有沒有可分離的子節點）
//   ② 標題內含 <span class="kage-en"> 的 inline HTML 是否被保留
//   ③ 編輯模式與閱讀模式是否一致
//   ④ 帶 **粗體** 與 `code` 的標題產生什麼子元素
//
// ③ 最要緊：Obsidian 兩個模式是兩套 DOM，編輯模式根本沒有 h2 元素，
// 只有帶 class 的 .cm-line。只驗閱讀模式會得到「做得到」的錯誤結論，
// 而使用者有一半時間待在編輯模式。
//
// 用法：node tools/probe-dual.mjs

import { makeCli } from './lib/obs.mjs';

const { runScript, evalJSON } = makeCli();

// 一份已知內容的臨時筆記。不借用使用者的筆記：不能假設他的 vault 裡剛好
// 有中英雙層標題，也不該為了量測去改他的檔案。量完連檔案一起刪。
const NOTE = `# 影 kage

## 材質與顆粒 <span class="kage-en">Material &amp; Grain</span>

一般的中文段落。

## 純中文標題

### 帶 **粗體** 與 \`code\` 的標題

正文。
`;

const REL = 'kage-probe-dual.md';

// 建檔走 app.vault.create，不走 fs.writeFileSync。
//
// 從外部寫檔要等 Obsidian 的檔案監看器掃到才進索引，那個延遲沒有可依賴的
// 上限 —— 實測等 2.5 秒仍拿到 null，`getAbstractFileByPath` 回 null 就直接
// 拋「vault 裡找不到 markdown 檔」。vault API 則是建檔與註冊索引在同一個
// await 內完成。
//
// 這裡的 async IIFE 沒有被 await：evalRaw 拿到的是 Promise 而非結果。
// 但下一步的 sleep 遠長於建檔時間，而真正的把關在探針裡 —— 它找不到標題
// 元素就會如實報錯，不會靜默量到空窗格。
evalJSON(
  '(()=>{const p=' + JSON.stringify(REL) + ';' +
  'const old=app.vault.getAbstractFileByPath(p);' +
  '(async()=>{if(old)await app.vault.delete(old);' +
  'const f=await app.vault.create(p,' + JSON.stringify(NOTE) + ');' +
  'const l=app.workspace.getLeaf("tab");window.__kageDualLeaf=l;await l.openFile(f);})();' +
  'return JSON.stringify({ok:true})})()'
);
console.log(`臨時筆記   ${REL}（量完自動刪除）`);

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
sleep(2500);

// 探針本體刻意保持**同步**。runScript 用 evalRaw 觸發後立刻讀結果檔，
// 不等 Promise —— 非同步探針會撞上「探針沒有產出結果檔」。
// 所以模式切換不在探針裡做，由 node 端切完、等完，再跑一次同步的探針。
const SCAN = `
(() => {
  const out = (o) => require("fs").writeFileSync(__OUT__, JSON.stringify(o), "utf8");
  try {
    // 必須是**自己開的**那個 leaf。
    // 第一版取 .mod-root 裡的 leaves[0]，量到的是使用者原本開著的 Home
    // 筆記 —— 輸出裡出現 bases-embed 與 internal-link 才露餡。那樣量出來的
    // 「標題沒有 .kage-en」是必然的，因為那份筆記裡本來就沒有，
    // 是個看起來像結論的假陰性。
    const leaf = window.__kageDualLeaf;
    if (!leaf) { out({ ok: false, reason: "臨時筆記的 leaf 不存在 —— 建檔或開檔失敗" }); return; }
    const path = (leaf.view && leaf.view.file && leaf.view.file.path) || "?";
    if (!/kage-probe-dual/.test(path)) {
      out({ ok: false, reason: "leaf 開的不是臨時筆記，而是 " + path });
      return;
    }
    const host = leaf.containerEl;

    const desc = (el) => ({
      tag: el.tagName.toLowerCase(),
      cls: (el.className || "").toString().trim().split(/\\s+/).slice(0, 5).join(" "),
      text: el.textContent.trim().slice(0, 30),
      kids: [...el.children].map(c => ({
        tag: c.tagName.toLowerCase(),
        cls: (c.className || "").toString().trim().slice(0, 44),
        text: c.textContent.trim().slice(0, 24),
      })),
    });

    const rendered = [...host.querySelectorAll(
      ".markdown-rendered h1, .markdown-rendered h2, .markdown-rendered h3")];
    const cm = [...host.querySelectorAll(".cm-line")]
      .filter(l => /HyperMD-header|cm-header/.test(l.className));

    const R = {
      ok: true,
      path,
      // 讀 view.getMode() 而非 getViewState().state.mode —— 後者回的是
      // 「我剛才設進去的值」，DOM 沒換它也照樣回報成功，是自我應驗的確認。
      mode: (leaf.view && leaf.view.getMode) ? leaf.view.getMode() : "?",
      rendered: rendered.map(desc),
      cm: cm.map(desc),
      // 診斷欄：閱讀模式量不到 h2 時，要能分辨是「渲染容器根本不存在」
      // 還是「容器在、但標題不在我找的那層」。少了這個就只能猜。
      diag: {
        previewView: host.querySelectorAll(".markdown-preview-view").length,
        renderedRoot: host.querySelectorAll(".markdown-rendered").length,
        anyH: host.querySelectorAll("h1,h2,h3").length,
        anyEn: host.querySelectorAll(".kage-en").length,
        htmlEmbed: host.querySelectorAll(".cm-html-embed").length,
      },
    };

    // 副標若存在就量它的實際樣式 —— §1.6 要求 3:1 字級比。
    const en = host.querySelector(".kage-en");
    if (en) {
      const cs = getComputedStyle(en);
      const h = en.closest("h1,h2,h3") || en.parentElement;
      R.enStyle = {
        fontSize: cs.fontSize,
        parentSize: h ? getComputedStyle(h).fontSize : null,
        letterSpacing: cs.letterSpacing,
        transform: cs.textTransform,
        family: cs.fontFamily.slice(0, 34),
        color: cs.color,
        display: cs.display,
      };
    }
    out(R);
  } catch (e) {
    out({ ok: false, reason: String(e && e.stack || e) });
  }
})();
`;

// 確保停在編輯模式（開檔預設就是，這裡只是把前提釘住而非假設）。
const ensureSource = () => {
  evalJSON(
    '(()=>{const l=window.__kageDualLeaf;if(!l)return JSON.stringify({ok:false});' +
    'app.workspace.setActiveLeaf(l,{focus:true});' +
    'const cur=l.view&&l.view.getMode?l.view.getMode():"?";' +
    'if(cur!=="source")app.commands.executeCommandById("markdown:toggle-preview");' +
    'return JSON.stringify({ok:true,from:cur})})()'
  );
  sleep(1200);
};

// ── 閱讀模式量不到，這裡如實記下四條走過的死路 ──
//
// 目標是同時驗兩個模式。編輯模式量到了，閱讀模式沒有：切過去之後
// view.getMode() 確實回 "preview"，但 renderer.sizerEl 裡永遠是空的
// （sizerLen 98、h1–h3 為 0、renderer.rendered 是 []）。試過：
//
//   ① setViewState({mode:"preview"}) —— getViewState 忠實回報成功，
//      DOM 沒換。狀態物件與畫面是兩件事。
//   ② toggle-preview 命令 —— getMode() 真的變了，sizerEl 仍空。
//   ③ previewMode.rerender(true) / renderer.queueRender() —— 無效。
//   ④ Page.bringToFront —— 無效。
//   ⑤ MarkdownRenderer 離屏渲染 —— 拿不到 API：`require("obsidian")` 在
//      renderer 全域不存在（只注入插件沙箱），window 上也沒掛，
//      而這個 vault 是零插件，沒有任何一份 API 參考可借。
//
// 閱讀模式的渲染排在 Obsidian 自己的排程上，CLI 這條路推不動它。
// 所以本探針**只回報編輯模式**，不假裝驗了兩個。
//
// 這樣夠不夠回答 §1.6 能不能做？夠。要問的是「inline HTML 的 class
// 會不會被保留」，而編輯模式是**較嚴格**的那個：閱讀模式走的是標準
// markdown → HTML 管線，span 與 class 原樣輸出是它的既定行為；
// 編輯模式才是會把 HTML 包成 widget 的那個，也就是可能吃掉 class 的
// 那個。較嚴格的一側過了，寬鬆的一側不會更差。
//
// 留下的缺口要說清楚：閱讀模式下 .kage-en 的**計算樣式**沒有實測。
// 樣式規則同時掛在 .kage-en 上（兩個模式共用），但閱讀模式的 h2 有沒有
// 別的規則干擾（例如 margin 疊加）尚未量過。列為未解項。
const results = {};
try {
  ensureSource();
  results['編輯（live preview）'] = runScript(SCAN);
} finally {
  // 先關分頁再刪檔：反過來會在使用者工作區留下「檔案不存在」的空白視圖。
  try {
    evalJSON(
      '(()=>{const l=window.__kageDualLeaf;delete window.__kageDualLeaf;if(l)l.detach();' +
      'const f=app.vault.getAbstractFileByPath(' + JSON.stringify(REL) + ');' +
      'if(f)app.vault.delete(f);return JSON.stringify({ok:1})})()'
    );
  } catch (e) { console.error(`⚠ 臨時筆記未清除：${e.message}`); }
}

let enStyle = null;
for (const [mode, R] of Object.entries(results)) {
  console.log(`\n── ${mode} 模式（實際 mode=${R.mode || '?'}）──`);
  if (!R.ok) { console.log(`  ✗ ${R.reason}`); continue; }
  if (R.enStyle) enStyle = R.enStyle;

  const d = R.diag || {};
  console.log(`  容器：markdown-preview-view ${d.previewView} · markdown-rendered ${d.renderedRoot}` +
    ` · h1–h3 ${d.anyH} · .kage-en ${d.anyEn} · .cm-html-embed ${d.htmlEmbed}`);

  const list = R.rendered.length ? R.rendered : R.cm;
  const kind = R.rendered.length ? '渲染後的標題元素' : '編輯器的標題行';
  console.log(`  ${kind}，共 ${list.length} 個`);
  for (const h of list) {
    console.log(`  <${h.tag}>${h.cls ? ' .' + h.cls.replace(/ /g, '.') : ''}`);
    console.log(`      文字：${h.text}`);
    if (h.kids.length) {
      for (const k of h.kids) {
        console.log(`      └ <${k.tag}> ${k.cls ? '.' + k.cls.replace(/ /g, '.') : '(無 class)'} — ${k.text}`);
      }
    } else {
      console.log('      └ （無子元素：純文字節點）');
    }
  }
}

console.log('\n── 副標 span 的實際樣式 ──');
if (!enStyle) {
  console.log('  找不到 .kage-en —— inline HTML 未被保留，或尚未有樣式規則。');
} else {
  const e = enStyle;
  const ratio = e.parentSize ? (parseFloat(e.parentSize) / parseFloat(e.fontSize)).toFixed(2) : '?';
  console.log(`  font-size      ${e.fontSize}（主標 ${e.parentSize} → ${ratio}:1，§1.6 要求約 3:1）`);
  console.log(`  letter-spacing ${e.letterSpacing}（§1.6 要求 .28em）`);
  console.log(`  text-transform ${e.transform}（§1.6 要求大寫）`);
  console.log(`  font-family    ${e.family}（§1.6 要求 --sans）`);
  console.log(`  color          ${e.color}`);
  console.log(`  display        ${e.display}`);
}
