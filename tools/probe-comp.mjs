// probe-comp.mjs — 元件層（Phase 4）的鉤子與對比度探針。
//
// Phase 4 的關卡有兩條（PLAN.md §7）：
//   ① 對比度達標 —— 條款是《Kage 設計語言指南》§5.6，
//      kit 收進 material.md §2.4，同一張表、同一組數字
//   ② 小字級文字的對比度不得低於 4.5:1，**除了規格自己登記的例外**
//
// 第 ② 條的措辭很要緊。§5.6 的表列出 #a95d35 只有 3.98:1，而規格在
// §5.7 又把同一個色指定給 --color-link —— 它不是自相矛盾，而是在同一
// 份文件裡附了補償條款：§2.2「文字按鈕須搭配底線、箭頭或幾何符號，
// 不依賴色彩單獨傳達」。
//
// 所以判準不是單一門檻，而是「門檻 + 登記表 + 驗證補償實際存在」。
// 詳見下面 DEVIATIONS 附近的長註解，以及 30-components.css 檔頭。
//
// 因此本探針不問「好不好看」，只問四件事：
//
//   ① 每個元件在 Obsidian 裡的真實 class 是什麼（不推測）
//   ② 前景色 vs **有效**背景色的對比度是多少
//   ③ 哪些小字級文字掉到 4.5:1 以下
//   ④ 那些低於門檻的，是否為登記過的偏離**且補償措施還在**


//
// ── 「有效背景」為什麼要自己算 ──
//
// getComputedStyle(el).backgroundColor 對絕大多數行內元素回 rgba(0,0,0,0)。
// 拿它去算對比度會得到「對透明的對比度」，是個沒有意義的數字，而且不會
// 報錯。必須沿著祖先鏈往上找第一個 alpha > 0 的背景，並把半透明層依序
// 合成 —— 本主題的背景本來就是多層疊出來的（10-background.css），
// 只看一層必定量錯。
//
// 底層的 fallback 是 --kage-bg-global #0d0d0d，也就是 §2.4 那張表的左欄。
//
// 用法：node tools/probe-comp.mjs

import { makeCli } from './lib/obs.mjs';

const { runScript, evalJSON } = makeCli();

// 涵蓋 Phase 4 範圍的所有元件：callout、標籤、表格、引用、checkbox、
// 連結、行內 code、程式碼區塊。按鈕與輸入不在筆記裡（它們在 modal 與
// 設定畫面），由本檔第二階段開設定面板量。
const NOTE = `# 元件探針

一般段落，含 [[內部連結]] 與 [外部連結](https://obsidian.md) 與 \`行內 code\`
以及 #標籤一 #標籤二 與 **粗體** 文字。

> [!note] 提示標題
> note 類型的內文。

> [!warning] 警告
> warning 類型的內文。

> [!danger] 危險
> danger 類型的內文。

> [!success] 成功
> success 類型的內文。

> [!quote] 引用
> quote 類型的內文。

> 一般的引用區塊，不是 callout。
> 第二行。

| 欄位 | 數值 | 說明 |
|---|---|---|
| 甲 | 1234 | 第一列 |
| 乙 | 5678 | 第二列 |

- [ ] 未完成的待辦
- [x] 已完成的待辦

\`\`\`js
const x = 1;
\`\`\`
`;

const REL = 'kage-probe-comp.md';

// 建檔走 vault API 而非 fs：外部寫檔要等檔案監看器掃到，那個延遲沒有
// 可依賴的上限（Phase 3 實測等 2.5 秒仍拿到 null）。
evalJSON(
  '(()=>{const p=' + JSON.stringify(REL) + ';' +
  'const old=app.vault.getAbstractFileByPath(p);' +
  '(async()=>{if(old)await app.vault.delete(old);' +
  'const f=await app.vault.create(p,' + JSON.stringify(NOTE) + ');' +
  'const l=app.workspace.getLeaf("tab");window.__kageCompLeaf=l;await l.openFile(f);})();' +
  'return JSON.stringify({ok:true})})()'
);
console.log(`臨時筆記   ${REL}（量完自動刪除）`);

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
sleep(3000);

// 探針必須同步 —— runScript 觸發後立刻讀結果檔，不等 Promise。
const SCAN = `
(() => {
  const out = (o) => require("fs").writeFileSync(__OUT__, JSON.stringify(o), "utf8");
  try {
    const leaf = window.__kageCompLeaf;
    if (!leaf) { out({ ok:false, reason:"臨時筆記的 leaf 不存在" }); return; }
    const path = (leaf.view && leaf.view.file && leaf.view.file.path) || "?";
    if (!/kage-probe-comp/.test(path)) {
      out({ ok:false, reason:"leaf 開的不是臨時筆記，而是 " + path }); return;
    }
    const host = leaf.containerEl;

    // ── 色彩工具 ──
    //
    // 用 canvas 解析，不用正規表示式。第一版只認 rgb()/rgba()，而 Obsidian
    // 新版的 callout 背景是 **oklch(0.60 0.21 257 / 0.1)** —— 正規表示式
    // 直接回 null，於是半透明底被當成不存在，量出來的對比度是「對著
    // 假背景算的」，而且不會報錯。
    //
    // 讓瀏覽器自己做色彩空間轉換：手寫 oklch→sRGB 的矩陣容易出錯，
    // 錯了同樣不報錯，只會給出一個看起來合理的數字。
    //
    // alpha 靠兩次繪製反推：同一個顏色分別畫在純黑與純白上，
    // 兩者的差恰好是 255×(1−a)。
    const cvs = document.createElement("canvas");
    cvs.width = cvs.height = 1;
    const cx = cvs.getContext("2d", { willReadFrequently: true });
    const parse = (s) => {
      s = String(s || "").trim();
      if (!s || s === "none" || s === "transparent") return { r:0, g:0, b:0, a:0 };
      const draw = (under) => {
        cx.globalCompositeOperation = "copy";
        cx.fillStyle = under;
        cx.fillRect(0, 0, 1, 1);
        cx.globalCompositeOperation = "source-over";
        // 哨兵：fillStyle 遇到無效字串會**靜默保留前一個值**，
        // 不檢查的話會把上一次的顏色當成這次的結果。
        cx.fillStyle = "#010203";
        cx.fillStyle = s;
        if (cx.fillStyle === "#010203") return null;
        cx.fillRect(0, 0, 1, 1);
        return cx.getImageData(0, 0, 1, 1).data;
      };
      const b = draw("#000"), w = draw("#fff");
      if (!b || !w) return null;
      const a = 1 - (w[0] - b[0]) / 255;
      if (a <= 0.002) return { r:0, g:0, b:0, a:0 };
      return { r: b[0]/a, g: b[1]/a, b: b[2]/a, a: +a.toFixed(4) };
    };
    // src 疊在 dst 上的結果。背景是多層疊出來的，只看一層必定量錯。
    const over = (src, dst) => ({
      r: src.r * src.a + dst.r * (1 - src.a),
      g: src.g * src.a + dst.g * (1 - src.a),
      b: src.b * src.a + dst.b * (1 - src.a),
      a: 1,
    });
    const lum = (c) => {
      const f = (v) => { v /= 255; return v <= 0.03928 ? v/12.92 : Math.pow((v+0.055)/1.055, 2.4); };
      return 0.2126*f(c.r) + 0.7152*f(c.g) + 0.0722*f(c.b);
    };
    const ratio = (a, b) => {
      const l1 = lum(a), l2 = lum(b);
      return (Math.max(l1,l2) + 0.05) / (Math.min(l1,l2) + 0.05);
    };
    const hex = (c) => "#" + [c.r,c.g,c.b].map(v =>
      Math.round(v).toString(16).padStart(2,"0")).join("");

    // 沿祖先鏈往上合成，直到不透明。底是該介質的**合成**基色。
    //
    // 這個常數不能只有暗色那一個。元件的背景幾乎全是 transparent，
    // 合成鏈最後一定落到這裡 —— 拿 #0d0d0d 去接紙張模式的深色墨，
    // 量出來是 #29241e on #0d0d0d = 1.26:1，整張表全紅，
    // 而畫面上是深墨寫在米白紙上。那不是低對比，是量錯了底。
    //
    // 兩個值都取**疊完顆粒之後**的合成值，因為那才是文字實際坐在上面的
    // 顏色：暗色 #000000 疊 normal 顆粒得 13/13/13；紙張 #f0e8da 疊
    // multiply 顆粒得 228/220/207（推導見 spec/light.md §2）。
    const PAPER = document.body.classList.contains("theme-light");
    const BASE = PAPER ? { r:228, g:220, b:207, a:1 }
                       : { r:13,  g:13,  b:13,  a:1 };
    const effBg = (el) => {
      const stack = [];
      let n = el;
      while (n && n !== document.documentElement) {
        const c = parse(getComputedStyle(n).backgroundColor);
        if (c && c.a > 0) { stack.push(c); if (c.a === 1) break; }
        n = n.parentElement;
      }
      let acc = BASE;
      for (let i = stack.length - 1; i >= 0; i--) acc = over(stack[i], acc);
      return acc;
    };

    const probe = (label, sel, root) => {
      const el = (root || host).querySelector(sel);
      if (!el) return { label, sel, found:false };
      const cs = getComputedStyle(el);
      const fg0 = parse(cs.color);
      const bg = effBg(el);
      const fg = fg0 ? (fg0.a < 1 ? over(fg0, bg) : fg0) : null;
      return {
        label, sel, found:true,
        tag: el.tagName.toLowerCase(),
        cls: (el.className || "").toString().trim().slice(0, 60),
        fontSize: +parseFloat(cs.fontSize).toFixed(2),
        fontWeight: cs.fontWeight,
        color: fg ? hex(fg) : null,
        rawColor: cs.color,
        bg: hex(bg),
        rawBg: cs.backgroundColor,
        borderColor: cs.borderLeftColor,
        borderWidth: cs.borderLeftWidth,
        contrast: fg ? +ratio(fg, bg).toFixed(2) : null,
      };
    };

    const TARGETS = [
      // 排除標題行。第一版寫 ".cm-line" 拿到第一行 —— 那是 h1，
      // 49.5px / 600，量出來是標題的對比度不是正文的。
      // probe-type.mjs 檔頭早就記過這個陷阱。
      ["正文段落",        ".markdown-rendered p, .cm-line:not([class*='header']):not([class*='HyperMD'])"],
      ["內部連結",        "a.internal-link, .cm-hmd-internal-link"],
      ["外部連結",        "a.external-link, .cm-link, .external-link"],
      ["標籤 tag",        "a.tag, .cm-hashtag"],
      ["行內 code",       "code, .cm-inline-code"],
      ["程式碼區塊",      "pre > code, .HyperMD-codeblock"],
      ["引用區 blockquote", ".markdown-rendered blockquote, .HyperMD-quote"],
      ["callout 容器",    ".callout"],
      ["callout 標題",    ".callout-title, .callout-title-inner"],
      ["callout 內文",    ".callout-content"],
      ["表格",            "table"],
      ["表頭 th",         "th"],
      ["表格 td",         "td"],
      ["checkbox",        "input.task-list-item-checkbox, .task-list-item-checkbox"],
    ];

    const R = {
      ok: true, path,
      mode: (leaf.view && leaf.view.getMode) ? leaf.view.getMode() : "?",
      items: TARGETS.map(([l,s]) => probe(l, s)),
      // 兩個模式若回報相同的 DOM 鉤子，就是閱讀模式沒真的渲染出來
      // （Phase 3 記錄過同一件事）。有這欄才分得出「切過去了」與
      // 「切過去但畫面沒換」。
      diag: {
        previewView: host.querySelectorAll(".markdown-preview-view").length,
        renderedRoot: host.querySelectorAll(".markdown-rendered").length,
        cmLine: host.querySelectorAll(".cm-line").length,
        realP: host.querySelectorAll(".markdown-rendered p").length,
        realTable: host.querySelectorAll(".markdown-rendered table").length,
      },
    };

    // callout 逐型：13 種內建要壓成 5 色（決策 8），得先確認
    // data-callout 屬性真的在 DOM 上，且每型拿得到自己的色。
    R.callouts = [...host.querySelectorAll(".callout")].map(el => {
      const cs = getComputedStyle(el);
      const t = el.querySelector(".callout-title");
      return {
        type: el.getAttribute("data-callout"),
        bg: cs.backgroundColor,
        borderLeft: cs.borderLeftColor + " / " + cs.borderLeftWidth,
        radius: cs.borderRadius,
        titleColor: t ? getComputedStyle(t).color : null,
        // Obsidian 用 --callout-color 傳 RGB 三元組給每一型。
        calloutColor: cs.getPropertyValue("--callout-color").trim(),
      };
    });

    // ── 小字級文字的對比違規掃描（關卡 ②）──
    //
    // 不掃「CSS 裡有沒有寫 #a95d35」而是掃**渲染後的計算色**：變數可以
    // 轉好幾手，只有計算值才是使用者真正看到的東西。
    //
    // ── 判準改過兩次，這是重點 ──
    //
    // 第一版：「小字級 × 落在橘色相帶」就記違規。等於把規格讀成「禁止
    // 橘色小字」，但同一張表裡米白 15.5:1 完全放行 —— 門檻是對比度。
    //
    // 第二版：改成純粹「對比 < 4.5 就違規」。這樣**規格自己指定的
    // --color-link: #a95d35（3.98:1）會被判違規**，等於拿 WCAG 去否決
    // 規格明文，逼著實作偏離設計語言。也不對。
    //
    // 現在是三態。關鍵在於：規格確實在少數地方接受了低於 4.5 的對比，
    // 但它**每次都同時指定了補償措施**。所以不是放行，是「登記 + 驗證
    // 補償真的存在」：
    //
    //   ✓ 合格        對比 ≥ 4.5
    //   ⚠ 已登記偏離   對比 < 4.5，色在 DEVIATIONS 裡，且補償措施實測存在
    //   ✗ 違規        其餘一切（含「有登記但補償不見了」）
    //
    // 「補償措施實測存在」是這套判準的重點 —— 白名單如果只比對顏色，
    // 那麼哪天 text-decoration 被別的規則覆蓋掉，探針依然會說沒問題，
    // 而那正是規格明文禁止的狀態（色彩單獨傳達可互動性）。
    const LARGE_PX = 24, LARGE_BOLD_PX = 18.66, AA_BODY_MIN = 4.5;

    // 每一筆都要寫出處條款。沒有條款出處的色不准進這張表。
    const DEVIATIONS = [
      {
        hex: "#a95d35",
        ratio: 3.98,
        why: "指南 §5.7 --color-link；§4 狀態序列明文適用於連結",
        // §2.2「文字按鈕須搭配底線、箭頭或幾何符號，不依賴色彩單獨傳達」
        needs: "underline",
        check: (cs) => /underline/.test(cs.textDecorationLine),
      },
    ];


    const hueSat = (c) => {
      const r = c.r/255, g = c.g/255, b = c.b/255;
      const mx = Math.max(r,g,b), mn = Math.min(r,g,b), d = mx - mn;
      if (d < 0.0001) return { h: 0, s: 0, l: (mx+mn)/2 };
      let h;
      if (mx === r) h = 60 * (((g-b)/d) % 6);
      else if (mx === g) h = 60 * ((b-r)/d + 2);
      else h = 60 * ((r-g)/d + 4);
      if (h < 0) h += 360;
      const l = (mx+mn)/2;
      return { h, s: d / (1 - Math.abs(2*l - 1)), l };
    };
    // 只作標記用，不再參與判定：報表上標出違規色是不是暖色，方便
    // 分辨「調色盤選錯」與「Obsidian 原生的低對比灰」。
    //
    // 明度上限不能省，否則**米白 #eee4d5 也會被算成暖色** —— 它的色相
    // 是 36°、飽和 0.42，前兩個條件都符合。暖白本來就座落在橘色相上，
    // 那是紙張色的定義。分界取 L 0.65：橘棕 #a95d35 是 0.435、
    // 亮版 #c4663e 是 0.506、#db6f39 是 0.541，而米白是 0.884。
    const isWarmAccent = (c) => {
      const { h, s, l } = hueSat(c);
      return h >= 12 && h <= 40 && s >= 0.25 && l <= 0.65;
    };
    const viol = [], devi = [];
    const all = host.querySelectorAll("*");

    for (const el of all) {
      if (!el.textContent || !el.textContent.trim()) continue;
      // 只看真正承載文字的葉節點，避免把整個容器算成一次違規。
      if (el.children.length && [...el.childNodes].every(n => n.nodeType !== 3 || !n.textContent.trim())) continue;
      const cs = getComputedStyle(el);
      const c0 = parse(cs.color);
      if (!c0 || c0.a === 0) continue;
      const fs = parseFloat(cs.fontSize);
      const bold = parseInt(cs.fontWeight, 10) >= 700;
      // 大字級可以只達 3:1，本掃描不管它 —— 那由上面的元件表逐項判。
      if (fs >= LARGE_PX || (bold && fs >= LARGE_BOLD_PX)) continue;
      const bg = effBg(el);
      // 半透明前景要先跟背景合成，否則量到的是「顏料本身」的對比，
      // 不是螢幕上那個顏色的對比。
      const c = c0.a < 1 ? over(c0, bg) : c0;
      const cr = ratio(c, bg);
      if (cr >= AA_BODY_MIN) continue;

      const h = hex(c).toLowerCase();
      const rec = {
        tag: el.tagName.toLowerCase(),
        cls: (el.className || "").toString().trim().slice(0, 50),
        text: el.textContent.trim().slice(0, 20),
        fontSize: +fs.toFixed(1),
        color: h,
        hue: +hueSat(c).h.toFixed(1),
        warm: isWarmAccent(c),
        contrast: +cr.toFixed(2),
      };

      // 登記表比對容許 1/255 的誤差：色值繞過 color-mix 或 alpha 合成
      // 之後，末位常常差一階。
      const near = (a, b) => {
        const p = (s) => [1,3,5].map(i => parseInt(s.substr(i,2),16));
        const [x,y,z] = p(a), [u,v,w] = p(b);
        return Math.abs(x-u) <= 1 && Math.abs(y-v) <= 1 && Math.abs(z-w) <= 1;
      };
      const dev = DEVIATIONS.find(d => near(h, d.hex));
      if (dev) {
        // 有登記還不夠 —— 補償措施必須真的在畫面上。
        if (dev.check(cs)) {
          devi.push({ ...rec, why: dev.why, needs: dev.needs });
        } else {
          viol.push({ ...rec, lostGuard: dev.needs, why: dev.why });
        }
      } else {
        viol.push(rec);
      }
    }

    // 同一個 class 只留一筆，否則一張表會刷出上百列相同的項目。
    const dedupe = (arr) => {
      const seen = new Set();
      return arr.filter(v => {
        const k = v.tag + "|" + v.cls + "|" + v.color;
        if (seen.has(k)) return false;
        seen.add(k); return true;
      });
    };
    R.violations = dedupe(viol);
    R.deviations = dedupe(devi);


    out(R);
  } catch (e) {
    out({ ok:false, reason: String(e && e.stack || e) });
  }
})();
`;

// 元件要在**閱讀模式**量：callout、表格、引用在編輯模式下是 CodeMirror
// 的行，拿不到 .callout / table 這些真正的元件結構。
//
// Phase 3 記錄過閱讀模式在 CDP 下渲染不出來（renderer.sizerEl 恆空）。
// 那次是先開檔於編輯模式、再切過去；這次改成**開檔時就指定 preview**，
// 讓 Obsidian 自己的首次渲染排程直接產出閱讀模式的 DOM，不需要事後推它。
const toPreview = () => {
  evalJSON(
    '(()=>{const l=window.__kageCompLeaf;if(!l)return JSON.stringify({ok:false});' +
    'const s=l.getViewState();s.state.mode="preview";l.setViewState(s);' +
    'app.workspace.setActiveLeaf(l,{focus:true});' +
    'return JSON.stringify({ok:true})})()'
  );
  sleep(2500);
};

const results = {};
try {
  results['編輯 live preview'] = runScript(SCAN);
  toPreview();
  results['閱讀 preview'] = runScript(SCAN);
} finally {
  // ── 收拾自己：刪臨時筆記，並把作用中窗格交還給 markdown ──
  //
  // 還原作用中窗格不是禮貌問題，是正確性問題。本探針 detach 掉自己的
  // 分頁之後，作用中窗格會落在一個非 markdown 的 leaf 上。下一支探針
  // （probe-type.mjs）的 ensureMarkdownLeaf 只檢查「.mod-root 裡有沒有
  // markdown leaf」——有就不開新的，**但也不會把它設為作用中**。於是
  // probe-type 量到的 .cm-sizer 寬度是 0，整份報表變成「0 / 7 個字級通過」，
  // 看起來像排印層壞了。
  //
  // 實測可穩定重現：
  //   probe-type 單獨連跑兩次       → exit 0、exit 0
  //   probe-comp → probe-type      → exit 1（欄寬 0px）
  //
  // detach() 要單獨 try —— 它拋錯時，後面的刪檔與還原整段都不會執行。
  // （同一個形狀的 bug 在 probe-views.mjs 上讓臨時 .canvas 檔留在 vault 裡。）
  try {
    const r = evalJSON(
      '(()=>{const l=window.__kageCompLeaf;delete window.__kageCompLeaf;' +
      'try{if(l)l.detach()}catch(e){}' +
      'const f=app.vault.getAbstractFileByPath(' + JSON.stringify(REL) + ');' +
      'if(f)app.vault.delete(f);' +
      'const rt=document.querySelector(".mod-root");' +
      'const ls=app.workspace.getLeavesOfType("markdown")' +
      '.filter(x=>rt&&rt.contains(x.containerEl));' +
      'if(ls.length)app.workspace.setActiveLeaf(ls[0],{focus:true});' +
      'return JSON.stringify({ok:1,restored:ls.length>0})})()'
    );
    if (!r.restored) {
      console.error('⚠ .mod-root 裡沒有 markdown 窗格可還原 —— ' +
        '下一支探針若依賴作用中窗格，請先自行開一篇筆記。');
    }
  } catch (e) { console.error(`⚠ 臨時筆記未清除或窗格未還原：${e.message}`); }
}

const pad = (v, n) => String(v).padEnd(n);
const padS = (v, n) => String(v).padStart(n);

// §2.4：正文 4.5:1、大字級 3:1。
const AA_BODY = 4.5, AA_LARGE = 3;

let worst = null;
for (const [mode, R] of Object.entries(results)) {
  console.log(`\n══ ${mode}（實際 mode=${R.mode || '?'}）══`);
  if (!R.ok) { console.log(`  ✗ ${R.reason}`); continue; }

  const d = R.diag || {};
  console.log(`  容器：markdown-preview-view ${d.previewView} · markdown-rendered ${d.renderedRoot}` +
    ` · .cm-line ${d.cmLine} · 真正的 <p> ${d.realP} · <table> ${d.realTable}`);

  console.log('\n元件              字級  字重  前景      背景      對比   判定');
  for (const it of R.items) {
    if (!it.found) { console.log(`${pad(it.label, 18)}—  找不到（${it.sel}）`); continue; }
    const need = it.fontSize >= 24 ? AA_LARGE : AA_BODY;
    const ok = it.contrast >= need;
    // 登記在 DEVIATIONS 的色不算最差格 —— 它是規格的選擇，不是缺陷。
    // 但仍標成 ⚠ 而非 ✓，帳面上不抹平。
    const reg = (R.deviations || []).some(d => d.color === (it.color || '').toLowerCase());
    if (!ok && !reg && (!worst || it.contrast < worst.contrast)) worst = { mode, ...it };
    console.log(`${pad(it.label, 18)}${padS(it.fontSize, 5)} ${padS(it.fontWeight, 5)}  ` +
      `${pad(it.color, 9)} ${pad(it.bg, 9)} ${padS(it.contrast, 6)}  ` +
      `${ok ? '✓' : (reg ? '⚠' : '✗')} 需 ${need}${!ok && reg ? '（已登記偏離）' : ''}`);
  }


  console.log(`\n  DOM 鉤子（實際 class）`);
  for (const it of R.items) {
    if (it.found) console.log(`    ${pad(it.label, 18)}<${it.tag}> .${it.cls || '(無)'}`);
  }

  if (R.callouts.length) {
    console.log(`\n  callout 逐型（共 ${R.callouts.length} 個）`);
    console.log('    type        --callout-color   背景                圓角');
    for (const c of R.callouts) {
      console.log(`    ${pad(c.type, 12)}${pad(c.calloutColor || '(無)', 18)}` +
        `${pad(c.bg, 20)}${c.radius}`);
    }
  }

  const dv = R.deviations || [];
  if (dv.length) {
    console.log(`\n  已登記的規格偏離：${dv.length} 種（補償措施實測存在）`);
    for (const v of dv) {
      console.log(`    ⚠ <${v.tag}> .${v.cls || '(無)'} — "${v.text}" ` +
        `${v.fontSize}px ${v.color} 對比 ${v.contrast} < 4.5`);
      console.log(`        依據：${v.why}`);
      console.log(`        補償：${v.needs} ✓ 實測存在`);
    }
  }

  console.log(`\n  小字級對比違規（關卡 ②）：${R.violations.length} 種`);
  for (const v of R.violations) {
    console.log(`    ✗ <${v.tag}> .${v.cls || '(無)'} — "${v.text}" ` +
      `${v.fontSize}px ${v.color}（色相 ${v.hue}°${v.warm ? '、暖色強調帶' : ''}）` +
      `對比 ${v.contrast} < 4.5`);
    // 這一類最該吵：色是規格授權的，但撐住它的結構訊號不見了。
    if (v.lostGuard) console.log(`        ⚠ 已登記色，但補償措施「${v.lostGuard}」不存在 —— 登記失效`);
  }
  if (!R.violations.length) console.log('    ✓ 沒有未登記的低對比小字');
}

console.log('\n判準：指南 §5.6 ≡ material.md §2.4 —— 正文 4.5:1、大字級 3:1');
console.log('（大字級＝ ≥24px，或 ≥18.66px 且 bold）。');
console.log('#a95d35 是 3.98:1，低於正文門檻 —— 但規格 §5.7 自己把它指定給');
console.log('--color-link，並要求搭配底線（§2.2）。故列為已登記偏離，');
console.log('且**每次都驗證底線真的在**；底線若消失，立刻降級為違規。');



if (worst) {
  console.log(`\n最差的一格：${worst.mode} 的「${worst.label}」 ${worst.contrast}:1`);
  process.exitCode = 1;
}
