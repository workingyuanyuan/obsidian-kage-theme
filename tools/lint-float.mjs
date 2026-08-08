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
  [/^\.file-embed$/,
   '嵌入區塊在筆記**內**，透明只會露出筆記自己的背景 —— 沒有兩層文字互疊的問題。' +
   '§5.4 的表面色留給有明確邊界的浮層，不是每一個區塊。它的 :hover 另外補（見 40-chrome.css）'],
];

const r = runScript(`
(() => {
  const VARS = ['--background-primary','--background-primary-alt',
                '--background-secondary','--background-secondary-alt'];
  const app = [], theme = new Set();

  Array.from(document.styleSheets).forEach((sh) => {
    let rules; try { rules = sh.cssRules } catch (e) { return }
    const isTheme = sh.ownerNode?.tagName === 'STYLE';
    const scan = (list) => {
      for (const r of list) {
        if (r.cssRules && !r.selectorText) { scan(r.cssRules); continue }
        if (!r.selectorText) continue;
        const bg = r.style.getPropertyValue('background-color')
                || r.style.getPropertyValue('background');
        if (!bg) continue;
        for (const sel of r.selectorText.split(',').map(s => s.trim())) {
          if (isTheme) theme.add(sel);
          else if (VARS.some(v => bg.includes(v))) app.push({ sel, bg });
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
const FLOAT = /menu|popover|suggestion|tooltip|prompt|modal|dialog|notice|switcher|autocomplete|hover|password|community-modal|graph-controls|search-result-file-match|file-embed|workspace-tab-header/i;

const themeSel = new Set(r.theme);
const rows = [];
for (const { sel, bg } of r.app) {
  if (!FLOAT.test(sel)) continue;
  const allow = ALLOW.find(([re]) => re.test(sel));
  if (allow?.[1]) { rows.push({ sel, bg, state: 'allow', why: allow[1] }); continue; }
  rows.push({ sel, bg, state: themeSel.has(sel) ? 'ok' : 'MISS' });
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
