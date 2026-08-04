// probe-type.mjs — 排印量測探針。
//
// 回答三個 docs/phase-1.md 列為未解的問題：
//   ① 45–75 拉丁字元的窗口在極端字級下是否仍成立
//   ② readable line length 開關關閉時 --file-line-width 的下場
//   ③ :lang() 分流拿不拿得到逐段語系
//
// 順帶回答一個 phase-1 沒問、但更要命的問題：**「拉丁字元」該怎麼量。**
//
// §1.5 只寫「45–75 拉丁字元」，沒說用哪種平均字寬，而不同量法會給出
// 不同的判定：38em 在 Noto Serif TC 上是 68.2 個「ch」但 79 個「散文字元」。
// 同一份 CSS、同一個判準，換個量法就從綠變紅。
//
// **本專案採 ch 量法。** 理由是規格的自我一致性：§1.5 同時寫了
// 「45–75 拉丁字元」與「拉丁用 max-width: 60ch」。若把「字元」讀成
// 散文字元，那 60ch 這個處方本身就不滿足 45–75（Georgia 上是 84.8）——
// 規格會自相矛盾。讀成 ch 則兩句話一致，60ch 剛好落在窗口中段。
//
// 散文欄仍然照報，但只當參考。它衡量的是另一件事（實際排版密度），
// 若哪天要改判準，數據已經在這裡，不必重量。
//
// 執行方式見 tools/lib/obs.mjs：程式碼與結果都走檔案，不走 IPC。

// 直接用 obsidian eval 送這麼長的 code 會讓 Obsidian 主行程崩潰。
//
// 用法：
//   node tools/probe-type.mjs [--sizes=12,16,20,28] [--file=<vault 內路徑>]

import { makeCli, sleep } from './lib/obs.mjs';

const args = process.argv.slice(2);
const arg = (k, d) => args.find(a => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const SIZES = arg('sizes', '12,14,16,18,20,24,28').split(',').map(Number);
const FILE = arg('file', null);

// 掃這些字族。行寬折算成幾個字元，完全取決於字族的平均字寬 ——
// 只在使用者當下那一個字族上量過，等於沒驗過別人的機器。
// 前三個是主題襯線鏈的具名字族，`serif` 是沒裝任何具名字型時的落點，
// 其餘是常見的使用者自選襯線。
const FONTS = [
  '"Noto Serif TC"', '"Source Han Serif TC"', 'Georgia', 'serif',
  '"Times New Roman"', 'Cambria', '"Iowan Old Style"', '"Microsoft JhengHei"',
];

// 候選行寬。§1.5 對拉丁給 60ch、對中文給 38em —— 兩者不等價，
// 必須找一個同時落在兩個窗口內的寫法。
const CANDS = [
  '38em',                     // §1.5 的中文值：ch=0.5 的字族會到 76.0，越界
  '37em',                     // ← 出貨值。安全窗口 28–37.5em 的上緣
  '60ch',                     // §1.5 的拉丁值：定義上恆為 60，但中文字數隨字族浮動
  'min(38em, 60ch)',          // 取窄者
  'clamp(28em, 60ch, 38em)',  // 取窄者但不低於中文下限
  '34em', '33em', '32em',
];


const LAT_LO = 45, LAT_HI = 75;   // §1.5
const CJK_LO = 28, CJK_HI = 42;   // §1.5「38em 約 28–42 字」

const { runScript, ensureMarkdownLeaf } = makeCli();

// ── 臨時窗格 ──
// 主文區不一定有 markdown 窗格（使用者可能開著 bases 或 graph）。
// ensureMarkdownLeaf 會在需要時開檔，已有窗格時不動工作區。
// 傳物件而非裸值：ensureMarkdownLeaf 的參數在 Phase 2 改成解構的選項物件，
// 舊的 ensureMarkdownLeaf(FILE) 在 FILE 為 null 時會炸在解構上。
const leaf = ensureMarkdownLeaf({ file: FILE });
if (leaf.opened) console.log('臨時分頁          已開啟（量完自動關閉）');


// ── 探針本體 ──
// 這段字串是在 Obsidian 的 renderer 裡執行的。因為走檔案通道，
// 它可以是正常縮排的多行程式碼。
const PROBE = `
(() => {
  const R = { ok: false };
  const out = (o) => require("fs").writeFileSync(__OUT__, JSON.stringify(o), "utf8");
  try {
    const root = document.querySelector(".mod-root");
    const leaves = app.workspace.getLeavesOfType("markdown")
      .filter(l => root && root.contains(l.containerEl));
    if (!leaves.length) { out({ ok: false, reason: "主文區沒有 markdown 窗格" }); return; }
    const host = leaves[0].containerEl;
    const sizerOf = () =>
      host.querySelector(".cm-sizer") || host.querySelector(".markdown-preview-sizer");

    // 三種拉丁字寬量法，差異大到會改變判定，故並列。
    const ctx = document.createElement("canvas").getContext("2d");
    const PROSE = "The quick brown fox jumps over the lazy dog. Typography is the craft " +
                  "of arranging type, and its purpose is to make reading effortless. ";
    const widths = (font) => {
      ctx.font = font;
      return {
        alpha: ctx.measureText("abcdefghijklmnopqrstuvwxyz").width / 26,
        prose: ctx.measureText(PROSE).width / PROSE.length,
        ch:    ctx.measureText("0").width,
        cjk:   ctx.measureText("\\u6f22").width,
      };
    };

    // 取「一行真正的正文」。不能用 querySelector(".cm-line") 拿第一行 ——
    // 那常常是 h1，字級是正文的 2.75 倍，會量出遠低於下限的假數字。
    const bodyLine = (base) => {
      const els = [...host.querySelectorAll(".cm-line, .markdown-preview-view p")];
      for (const el of els) {
        if (/header/i.test(el.className)) continue;
        const cs = getComputedStyle(el);
        const fs = parseFloat(cs.fontSize);
        if (fs > base * 1.35) continue;
        return { fs, font: cs.font || (cs.fontWeight + " " + fs + "px " + cs.fontFamily) };
      }
      return null;
    };

    const body = document.body;

    // ── 1. 跨字級的行寬 ──
    // 只改行內樣式，量完立刻還原。不碰 appearance.json（決策 5）。
    const origSize = body.style.getPropertyValue("--font-text-size");
    R.origSize = origSize;
    R.rows = [];
    for (const s of ${JSON.stringify(SIZES)}) {
      body.style.setProperty("--font-text-size", s + "px");
      const sz = sizerOf();
      if (!sz) { R.rows.push({ size: s, err: "no sizer" }); continue; }
      const w = sz.getBoundingClientRect().width;
      const bl = bodyLine(s);
      const m = bl ? widths(bl.font) : null;
      R.rows.push({
        size: s, col: +w.toFixed(1), lineFs: bl ? bl.fs : null,
        prose: m ? +(w / m.prose).toFixed(1) : null,
        alpha: m ? +(w / m.alpha).toFixed(1) : null,
        ch:    m ? +(w / m.ch).toFixed(1)    : null,
        cjk:   m ? +(w / m.cjk).toFixed(1)   : null,
      });
    }
    if (origSize) body.style.setProperty("--font-text-size", origSize);
    else body.style.removeProperty("--font-text-size");

    // ── 2. readable line length 開關 ──
    // 改設定會寫進使用者的設定檔，所以改成暫時移除 class 再裝回去。
    const rlw = host.querySelector(".is-readable-line-width");
    R.readable = { present: !!rlw };
    if (rlw) {
      const on = sizerOf().getBoundingClientRect().width;
      rlw.classList.remove("is-readable-line-width");
      const off = sizerOf().getBoundingClientRect().width;
      rlw.classList.add("is-readable-line-width");
      const back = sizerOf().getBoundingClientRect().width;
      const bl = bodyLine(parseFloat(getComputedStyle(body).fontSize));
      const m = bl ? widths(bl.font) : null;
      Object.assign(R.readable, {
        onW: +on.toFixed(1), offW: +off.toFixed(1), restored: +back.toFixed(1),
        offProse: m ? +(off / m.prose).toFixed(1) : null,
        offCjk:   m ? +(off / m.cjk).toFixed(1)   : null,
      });
    }

    // ── 3. 字族度量 ──
    // 在 100px 下量，換算成 em。有了這張表就能離線試算任何候選寬度在
    // 任何字族下的字元數，不必為每個組合重跑 Obsidian。
    R.fonts = ${JSON.stringify(FONTS)}.map(fam => {
      const w = widths("100px " + fam);
      return {
        fam,
        alpha: +(w.alpha / 100).toFixed(4), prose: +(w.prose / 100).toFixed(4),
        ch:    +(w.ch / 100).toFixed(4),    cjk:   +(w.cjk / 100).toFixed(4),
      };
    });

    // ── 4. 候選寬度會不會被 Obsidian 靜默吃掉 ──
    // min()/clamp() 混用 em 與 ch 在規格上合法，但「合法」與「這條屬性鏈
    // 吃不吃」是兩件事。失效時 max-width 會變成 none 且不報錯。
    const origW = body.style.getPropertyValue("--file-line-width");
    R.cand = ${JSON.stringify(CANDS)}.map(expr => {
      body.style.setProperty("--file-line-width", expr);
      const sz = sizerOf();
      return {
        expr,
        col: sz ? +sz.getBoundingClientRect().width.toFixed(1) : 0,
        maxWidth: sz ? getComputedStyle(sz).maxWidth : null,
      };
    });
    if (origW) body.style.setProperty("--file-line-width", origW);
    else body.style.removeProperty("--file-line-width");

    // ── 5. 語系鉤子 ──
    const line = [...host.querySelectorAll(".cm-line")].find(e => e.textContent.trim());
    const near = line && line.closest("[lang]");
    R.lang = {
      html: document.documentElement.lang || null,
      body: body.lang || null,
      nearest: near ? near.tagName + "[" + near.lang + "]" : null,
      count: host.querySelectorAll("[lang]").length,
    };

    R.fileLineWidth = getComputedStyle(body).getPropertyValue("--file-line-width").trim();
    R.ok = true;
    out(R);
  } catch (e) {
    out({ ok: false, reason: String(e && e.stack || e) });
  }
})();
`;

let res;
try {
  res = runScript(PROBE);
} finally {
  // 量測失敗也要關掉臨時分頁，別把使用者的工作區留在被改動的狀態。
  leaf.close();
}


if (!res.ok) { console.error(`✗ ${res.reason}`); process.exit(1); }

const pad = (v, n) => String(v).padStart(n);

console.log(`--file-line-width  ${res.fileLineWidth}`);
console.log(`使用者字級          ${res.origSize || '(未設)'}\n`);

console.log('── 跨字級行寬 ──');
console.log('字級    欄寬  正文字級     ch   字母   散文   中文   判定（判定用 ch）');
let fail = 0;
for (const r of res.rows) {
  if (r.err) { console.log(`${r.size}px  ${r.err}`); fail++; continue; }
  const lo = r.ch >= LAT_LO && r.ch <= LAT_HI;
  const co = r.cjk >= CJK_LO && r.cjk <= CJK_HI;

  if (!lo || !co) fail++;
  console.log(`${pad(r.size, 4)}px ${pad(r.col, 7)} ${pad(r.lineFs, 7)} ` +
    `${pad(r.ch, 6)} ${pad(r.alpha, 6)} ${pad(r.prose, 6)} ${pad(r.cjk, 6)}   ` +
    `${lo ? '✓' : '✗'}拉丁 ${co ? '✓' : '✗'}中文`);
}
console.log(`\n判準：拉丁 ${LAT_LO}–${LAT_HI} · 中文 ${CJK_LO}–${CJK_HI}（design.md §1.5）`);
console.log('判定採 ch 欄（數字 0 的寬度，即 §1.5 那句 60ch 用的單位）——');
console.log('  把「字元」讀成 ch，§1.5 的兩句話才彼此一致，理由見本檔頭。');
console.log('「散文」欄含空格與標點，量的是實際排版密度，僅供參考。');

console.log(`${res.rows.length - fail} / ${res.rows.length} 個字級通過\n`);

const rd = res.readable;
console.log('── readable line length 開關 ──');
if (!rd.present) {
  console.log('  該窗格沒有 .is-readable-line-width —— 使用者已關閉此開關。');
} else {
  console.log(`  開：欄寬 ${rd.onW}px（--file-line-width 生效）`);
  console.log(`  關：欄寬 ${rd.offW}px → 散文 ${rd.offProse} 字元／行 · 中文 ${rd.offCjk} 字`);
  console.log(`  還原：${rd.restored}px ${rd.restored === rd.onW ? '✓' : '✗ 未還原'}`);
  if (rd.offProse > LAT_HI) {
    console.log(`  ⚠ 關閉時 ${rd.offProse} 字元，遠超 ${LAT_HI} 上限：--file-line-width 完全不生效。`);
    console.log('    這是使用者主動關掉的功能，不是主題失守，但須寫進 README 已知限制。');
  }
}

// ── 離線試算：候選寬度 × 字族 ──
const asEm = (expr, f) => {
  const m = expr.match(/^(\d+(?:\.\d+)?)em$/);
  if (m) return Number(m[1]);
  if (expr === '60ch') return 60 * f.ch;
  if (expr === 'min(38em, 60ch)') return Math.min(38, 60 * f.ch);
  if (expr === 'clamp(28em, 60ch, 38em)') return Math.min(38, Math.max(28, 60 * f.ch));
  return null;
};

console.log('\n── 字族度量（em）──');
console.log('字族                       散文    字母      ch    中文');
for (const f of res.fonts) {
  console.log(`${f.fam.padEnd(25)}${pad(f.prose, 7)}${pad(f.alpha, 7)}${pad(f.ch, 8)}${pad(f.cjk, 8)}`);
}

console.log('\n── 候選行寬 × 字族：ch 字元數（判定用；括號內為散文，參考）──');

console.log(`${'候選'.padEnd(24)}${res.fonts.map(f => f.fam.replace(/"/g, '').slice(0, 8).padStart(9)).join('')}   判定`);
const verdict = [];
for (const expr of CANDS) {
  const cells = [];
  let latOk = true, cjkOk = true, worstProse = 0;
  for (const f of res.fonts) {
    const em = asEm(expr, f);
    if (em === null) { cells.push(pad('n/a', 9)); continue; }
    const n = em / f.ch, c = em / f.cjk;
    worstProse = Math.max(worstProse, em / f.prose);
    if (n < LAT_LO || n > LAT_HI) latOk = false;
    // 中文窗口只在該字族真有漢字時才判（拉丁字族的 cjk 是 fallback 值）。
    if (f.cjk >= 0.9 && (c < CJK_LO || c > CJK_HI)) cjkOk = false;
    cells.push(pad(n.toFixed(1), 9));
  }
  verdict.push({ expr, latOk, cjkOk });
  console.log(`${expr.padEnd(24)}${cells.join('')}   ${latOk ? '✓' : '✗'}拉丁 ` +
    `${cjkOk ? '✓' : '✗'}中文  (散文最寬 ${worstProse.toFixed(1)})`);
}

const winners = verdict.filter(v => v.latOk && v.cjkOk).map(v => v.expr);
console.log(`\n兩個窗口都全過：${winners.length ? winners.join('  ·  ') : '（無）'}`);

console.log('\n── 候選寬度在 Obsidian 裡是否真的生效 ──');
for (const c of res.cand) {
  const dead = /none/.test(c.maxWidth || '');
  console.log(`  ${c.expr.padEnd(24)} 欄寬 ${pad(c.col, 7)}px  max-width: ${c.maxWidth}` +
    `${dead ? '  ✗ 靜默失效' : ''}`);
}

console.log('\n── 語系鉤子（:lang() 分流可行性）──');
console.log(`  <html lang>        ${res.lang.html || '(無)'}`);
console.log(`  <body lang>        ${res.lang.body || '(無)'}`);
console.log(`  正文最近的 [lang]  ${res.lang.nearest || '(無)'}`);
console.log(`  窗格內 [lang] 數   ${res.lang.count}`);

if (fail) process.exitCode = 1;
