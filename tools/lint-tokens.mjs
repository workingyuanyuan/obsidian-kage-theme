// lint-tokens.mjs — 抓「拼錯的 CSS 變數」。
//
// 為什麼需要這個：var(--kage-typo) 拼錯時 **CSS 不會報錯**，該屬性
// 直接當成無效值丟掉，元素退回繼承值。畫面看起來「差不多對」，
// 而且瀏覽器主控台一片安靜。
//
// Phase 4 實際踩到：30-components.css 用了 --kage-sans / --kage-mono，
// 我以為它們在 00-tokens.css。它們其實在 20-typography.css —— 這次是
// 虛驚，但同樣的疏忽只要換成真的打錯字，tag 的 mono 字族就會靜默失效，
// 而探針量的是字級與顏色，不會發現字族不對。
//
// 規則：掃 src/ 全部 CSS，任何 var(--kage-*) 都必須在某個檔案裡有定義。
// 例外走白名單，且必須寫明理由。
//
// 用法：node tools/lint-tokens.mjs

import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';

const SRC = 'src';

// 白名單：不在 src/ 裡定義，但確實會在執行期存在的變數。
// 每一筆都要有理由 —— 沒理由的例外就是漏洞。
const ALLOW = new Map([
  ['--kage-grain-url', 'build.mjs 產生顆粒 PNG 後注入 theme.css'],
]);

const files = readdirSync(SRC).filter((f) => f.endsWith('.css')).sort();

// 定義：`--kage-x:` 出現在宣告位置。
// 引用：`var(--kage-x`。
const defs = new Map();
const uses = [];

for (const f of files) {
  const text = readFileSync(join(SRC, f), 'utf8');
  // 去掉註解 —— 註解裡示範用的變數名不算定義，也不算引用。
  const code = text.replace(/\/\*[\s\S]*?\*\//g, '');

  for (const m of code.matchAll(/(--kage-[a-z0-9-]+)\s*:/g)) {
    if (!defs.has(m[1])) defs.set(m[1], f);
  }
  for (const m of code.matchAll(/var\(\s*(--kage-[a-z0-9-]+)/g)) {
    // 行號讓錯誤訊息可以直接跳到現場。
    const line = code.slice(0, m.index).split('\n').length;
    uses.push({ name: m[1], file: f, line });
  }
}

const bad = uses.filter((u) => !defs.has(u.name) && !ALLOW.has(u.name));

console.log(`掃描 ${files.length} 個檔 · 定義 ${defs.size} 個 token · 引用 ${uses.length} 處`);

if (bad.length) {
  console.log(`\n✗ ${bad.length} 處引用了未定義的變數：`);
  for (const b of bad) console.log(`    ${b.file}:${b.line}  ${b.name}`);
  console.log('\nCSS 不會為此報錯 —— 該宣告會被靜默丟棄。');
  process.exitCode = 1;
} else {
  console.log('✓ 所有 var(--kage-*) 都有對應定義');
}

// 反向檢查：定義了卻沒人用的 token。這不是錯誤（tokens 層本來就是
// 給後續階段預留的字彙表），但列出來可以看出哪些是規格搬過來、
// 實際還沒接上的部分。
const used = new Set(uses.map((u) => u.name));
const unused = [...defs.keys()].filter((d) => !used.has(d));
if (unused.length) {
  console.log(`\n未被引用的 token ${unused.length} 個（尚未接上的字彙，非錯誤）：`);
  console.log('    ' + unused.join('  '));
}

for (const [k, why] of ALLOW) {
  if (!used.has(k)) continue;
  console.log(`\n白名單：${k} — ${why}`);
}
