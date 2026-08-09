// lint-float.mjs — 浮層透明度稽核。
//
// ── 為什麼要有這支 ──
//
// 背景層把 --background-primary / -alt 與 --background-secondary / -alt
// 四個變數設成 transparent，好讓漏光與顆粒從工作區容器透上來。那對鋪滿
// 窗格的容器是對的，但 Obsidian 的**浮層**也用同一組變數當底色，於是
// 每一個浮層都會變成透明，文字直接疊在筆記文字上。
//
// 這個 bug 已經出現三次，每一次都是使用者用眼睛發現的：
//   Phase 5  右鍵選單全透明
//   Phase 8  淺色模式的設定面板（成因同源，暗色下剛好看不出來）
//   Phase 9 後  左側搜尋欄的建議清單
//
// 三次的修法都是「補一條規則」，而不是「找出還有幾個」。這支工具做後者：
// 掃 app.css 裡所有把背景綁回那四個變數的規則，比對主題是否覆蓋。
//
// ── 判準：同名選擇器 ──
//
// 不算特異度，而是要求主題有一條**逐字相同**的選擇器。理由是特異度相同時
// 由載入順序決勝，主題永遠後載入 —— 所以「同名」就足以贏；而「主題有一條
// 更高特異度的別的選擇器可能也蓋得到」這種推論會產生假陰性，正是前三次
// 漏掉的原因。寧可嚴格。
//
// 允許清單裡的每一條都要寫明**為什麼透明無害**，不接受「看起來還好」。
//
// 用法：node tools/lint-float.mjs

import { makeCli } from './lib/obs.mjs';

const { runScript } = makeCli();

// 透明無害的例外。判準是「它有沒有不透明的祖先」——
// 浮層本身透明會穿到筆記文字上；浮層**內部**的元件透明只會穿到浮層自己的
// 表面色，那是設計上本來就想要的。
const ALLOW = [
  [/^\.is-phone\b/, '行動版不在驗收矩陣內（README〈沒做的〉）'],
  [/^\.notice /, '.notice 自己是不透明表面，內部元件透明只會穿到它身上'],
  [/^\.modal\.mod-sync-log /, '同上：.modal 已是不透明表面'],
  [/^\.community-modal-/, '同上：社群面板在 .modal 內'],
  [/^\.password-item:hover$/, '同上：位於 .modal 內'],
  [/^\.search-result-file-match:hover /, '搜尋結果在側欄內，側欄是不透明表面'],
  [/^\.mobile-|^\.is-mobile\b/, '行動版不在驗收矩陣內（README〈沒做的〉）'],
  [/workspace-tab-header\.is-active$/,
   '分頁標題本來就刻意透明：選取態走底線與米白字，不用膠囊底（§3.2 禁止大型彩色膠囊）。' +
   '分頁列位在工作區上緣，不會有內容從它底下捲過'],
  [/^\.mod-macos.*sidebar-toggle-button/,
   'macOS 專屬的無框視窗按鈕，位於分頁列上，同樣沒有捲動內容從底下經過'],
  [/^\.search-result-file-matches$/,
   '搜尋結果容器在側欄內，側欄有全域的表面色與顆粒；它不浮在任何東西之上'],
  [/^\.file-embed$/,
   '嵌入區塊在筆記**內**，透明只會露出筆記自己的背景 —— 沒有兩層文字互疊的問題。' +
   '§5.4 的表面色留給有明確邊界的浮層，不是每一個區塊。它的 :hover 另外補（見 40-chrome.css）'],
];

// 掃的不是「名字是那四個變數之一」，而是「背景**實際解析出來**是全透明」。
//
// 第一版只比對四個變數名，因此漏掉了 `.bases-thead`：它寫的是
// `var(--bases-table-header-background)`，那個變數自己才指到
// --background-primary。多一層間接就看不見了。現在改成把變數拿到 body 上
// 算一次計算值 —— 中間隔幾層都無所謂。
//
// 同時把 `position: sticky / fixed` 納入判定範圍。浮層之外，sticky 元素
// 同樣會疊在捲動內容上，透明的後果一模一樣（第五次就是撞在這裡）。
const r = runScript(`
(() => {
  const app = [], theme = new Set();
  const cs = getComputedStyle(document.body);
  // 只看「經過變數」的宣告。app.css 直接寫 transparent 是它自己的意圖
  // （多半是把某個狀態的底色清掉），不是背景層造成的；而解析不出值的
  // 變數屬於 PDF.js 與行動版那幾套，本主題管不到。兩者都不該進判定。
  const resolve = (v) => {
    const m = /var\\(\\s*(--[\\w-]+)/.exec(v);
    if (!m) return null;
    const got = cs.getPropertyValue(m[1]).trim();
    return got === '' ? null : got;
  };
  // 「全透明」只認 transparent 關鍵字與 alpha 為 0 的 rgba/hsla。
  // 不能用「結尾是 , 0)」—— rgb(255, 255, 0) 的藍色通道也是 0，
  // 第一版就這樣把三個純黃色的 PDF 標註判成透明。
  const clear = (v) => {
    if (v === 'transparent') return true;
    const m = /^(?:rgba|hsla)\\(([^)]*)\\)$/.exec(v);
    if (!m) return false;
    const parts = m[1].split(/[,/]/).map(s => s.trim());
    return parts.length === 4 && parseFloat(parts[3]) === 0;
  };

  Array.from(document.styleSheets).forEach((sh) => {
    let rules; try { rules = sh.cssRules } catch (e) { return }
    const isTheme = sh.ownerNode?.tagName === 'STYLE';
    const scan = (list) => {
      for (const r of list) {
        if (r.cssRules && !r.selectorText) { scan(r.cssRules); continue }
        if (!r.selectorText) continue;
        const bg = r.style.getPropertyValue('background-color')
                || r.style.getPropertyValue('background');
        const pos = r.style.getPropertyValue('position');
        if (!bg) continue;
        for (const sel of r.selectorText.split(',').map(s => s.trim())) {
          if (isTheme) { theme.add(sel); continue }
          const got = resolve(bg);
          if (got !== null && clear(got)) app.push({ sel, bg, got, pos });
        }
      }
    };
    scan(rules);
  });

  require('fs').writeFileSync(__OUT__,
    JSON.stringify({ app, theme: Array.from(theme) }, null, 1), 'utf8');
})();
`);

// 浮層語彙。掃到的是「會浮在筆記之上、或本身就是獨立表面」的東西。
// `hover` 曾經單獨列在這裡，用意是 .hover-popover，結果把畫面上每一個
// :hover 狀態都拖進來（67 條裡有一半是這樣來的）。改成只認浮窗本身。
const FLOAT = /menu|hover-popover|suggestion|tooltip|prompt|modal|dialog|notice|switcher|autocomplete|password|community-modal|graph-controls|search-result-file-match|file-embed|workspace-tab-header|\.popover/i;
const STICKY = /^(sticky|fixed)$/;

const themeSel = new Set(r.theme);
const rows = [];
for (const { sel, bg, got, pos } of r.app) {
  if (!FLOAT.test(sel) && !STICKY.test(pos)) continue;
  const allow = ALLOW.find(([re]) => re.test(sel));
  if (allow?.[1]) { rows.push({ sel, bg, state: 'allow', why: allow[1] }); continue; }
  rows.push({ sel, bg: `${bg} → ${got}`, state: themeSel.has(sel) ? 'ok' : 'MISS' });
}

const miss = rows.filter(x => x.state === 'MISS');
const ok = rows.filter(x => x.state === 'ok');
const allowed = rows.filter(x => x.state === 'allow');

console.log(`app.css 把浮層背景綁回透明變數的規則：${rows.length} 條`);
console.log(`  ✓ 主題有同名覆蓋 ${ok.length} · 允許透明 ${allowed.length} · 未覆蓋 ${miss.length}\n`);

for (const m of miss) console.log(`  ✗ ${m.sel}\n      app.css: ${m.bg}`);
if (allowed.length) {
  console.log('\n  允許透明（各有理由）：');
  for (const a of allowed) console.log(`    · ${a.sel} —— ${a.why}`);
}
if (!miss.length) console.log('\n沒有未覆蓋的浮層。');

process.exit(miss.length ? 1 : 0);
