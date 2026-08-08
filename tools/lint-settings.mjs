// lint-settings.mjs — @settings 區塊與 CSS 的交叉稽核（Phase 9）。
//
// ── 為什麼需要 ──
//
// Style Settings 的兩種型別用**不同的東西**當 class 名：
//
//   class-toggle   掛的是設定的 **id**
//   class-select   掛的是被選中那個 option 的 **value**
//
// 兩邊拼錯不會有任何錯誤訊息 —— 外掛照樣把 class 掛上去，CSS 照樣什麼都
// 不比對，畫面就是「打開開關沒反應」。Phase 7 的刮痕正是這樣死的：
// 設定 id 是 kage-decor-scratch，CSS 寫的是 .kage-scratch-on，
// 使用者回報「我在 Style Settings 裡開了，沒看到刮痕」才發現。
//
// 還有一個更安靜的失效：**外掛沒安裝時，body 上一個 class 都沒有。**
// 所以任何 class-toggle 的 default 只能是 false，而 class-select 的預設值
// 必須是「沒有 class 的那個狀態」—— 否則沒裝外掛的使用者拿到的東西
// 與設定面板宣稱的預設值不同，而這件事在裝了外掛的機器上永遠看不到。
//
// ── 判什麼 ──
//
//   ① 每個 class-toggle 的 id、每個 class-select 的 option value，
//      在 src/*.css 裡都要找得到對應的 .class；找不到的唯一合法情形是
//      「它就是 class-select 的預設值」（＝沒有 class 的狀態）。
//   ② class-toggle 的 default 必須是 false。
//   ③ class-select 的 default 必須在自己的 options 裡。
//   ④ variable-select 的 --<id> 必須在 CSS 裡有定義，
//      且 CSS 的宣告值要與 default 相同 —— 兩邊不同步時，沒裝外掛的人
//      拿到的是 CSS 的值，裝了的人拿到的是 default，而報表只會有一份。
//   ⑤ 反向：CSS 裡出現的每個 .kage-* 開關 class，都要在 @settings 裡
//      有人能把它打開。打不開的 class 是死碼 —— 這條抓的是①的反面，
//      Phase 7 那個 bug 從這個方向也看得到。
//
// 這裡的 YAML 解析器只認得 @settings 用到的那個子集（清單、單層映射、
// options 巢狀清單、`>` 折疊字串）。不裝 YAML 相依是刻意的：整條工具鏈
// 零外部相依，而這個子集小到手寫比引入相依更容易驗證。
// 遇到不認得的結構會出聲，不會靜默略過。
//
// 用法：node tools/lint-settings.mjs

import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'src');

const files = readdirSync(SRC).filter(f => f.endsWith('.css')).sort();
const css = Object.fromEntries(files.map(f => [f, readFileSync(join(SRC, f), 'utf8')]));
const allCss = Object.values(css).join('\n');

// 把註解剝掉再找選擇器 —— @settings 本身就是一段註解，不剝的話
// 每個 id 都會在「自己」裡找到，①永遠通過。
const cssNoComments = allCss.replace(/\/\*[\s\S]*?\*\//g, '');

// ── 取出 @settings 區塊 ──
const m = allCss.match(/\/\*\s*@settings\s*([\s\S]*?)\*\//);
if (!m) {
  console.error('✗ 找不到 /* @settings … */ 區塊');
  process.exit(1);
}
const yaml = m[1];

// ── 極小 YAML 子集解析 ──
// 純靠縮排決定歸屬，不用任何啟發式。@settings 的結構固定成這樣：
//
//   settings:            ← 0
//     -                  ← 2   一個設定項開始
//       id: …            ← 4   設定項的鍵
//       options:         ← 4
//         -              ← 6   一個選項開始
//           value: …     ← 8   選項的鍵
//
// 第一版用「看到 id/type/title 就假設 options 結束」的啟發式，結果把
// 帶 options 的兩個 class-select 整個吃掉 —— 報表上只剩三個 class-toggle，
// 而那看起來像「這個主題只有三個設定」，不像解析器壞了。
function parseSettings(text) {
  const lines = text.split(/\r?\n/);
  const items = [];
  const unknown = [];
  let cur = null, curOpt = null;
  let itemIndent = null, optIndent = null;
  let fold = null;

  for (const raw of lines) {
    if (!raw.trim()) { fold = null; continue; }
    const indent = raw.length - raw.trimStart().length;
    const line = raw.trim();

    if (fold !== null) {
      if (indent > fold.indent) { fold.target[fold.key] += ' ' + line; continue; }
      fold = null;
    }

    if (line === '-') {
      if (itemIndent === null || indent === itemIndent) {
        itemIndent = indent;
        cur = {}; curOpt = null; optIndent = null;
        items.push(cur);
      } else if (indent > itemIndent) {
        optIndent = indent;
        curOpt = {};
        (cur.options ??= []).push(curOpt);
      }
      continue;
    }

    const kv = line.match(/^([A-Za-z][\w-]*):\s*(.*)$/);
    if (!kv) { unknown.push(line); continue; }
    const [, key, rest] = kv;

    if (key === 'options') { cur.options ??= []; curOpt = null; continue; }

    // 歸屬完全由縮排決定：比 option 的 dash 深 → 是選項的鍵，否則是設定項的鍵。
    const isOptKey = curOpt !== null && optIndent !== null && indent > optIndent;
    if (!isOptKey && itemIndent !== null && indent <= itemIndent) {
      // 回到設定項層級（或更淺）—— options 到此結束。
      curOpt = null; optIndent = null;
    }
    const target = isOptKey ? curOpt : cur;
    if (!target) continue;              // name/id/settings 三行在任何項目之前

    if (rest === '>' || rest === '|') {
      target[key] = '';
      fold = { key, target, indent };
      continue;
    }
    target[key] = rest.replace(/^['"]|['"]$/g, '');
  }
  return { items: items.filter(i => i.id), unknown };
}

const { items, unknown } = parseSettings(yaml);

// ── 輔助 ──
/** 這個 class 在 CSS 的選擇器裡出現過嗎？分成「正用」與「只出現在 :not()」。 */
function classUse(name) {
  const plain = new RegExp(`\\.${name}(?![\\w-])`, 'g');
  let positive = 0, negated = 0;
  let mm;
  while ((mm = plain.exec(cssNoComments))) {
    const before = cssNoComments.slice(Math.max(0, mm.index - 6), mm.index);
    if (/:not\($/.test(before)) negated++; else positive++;
  }
  return { positive, negated, total: positive + negated };
}

/** 取某個選擇器的規則區塊裡的自訂屬性宣告。selRe 需能匹配整條 selector。 */
function declsOf(selRe) {
  const out = {};
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let mm;
  while ((mm = re.exec(cssNoComments))) {
    const sel = mm[1].trim();
    if (!selRe.test(sel)) continue;
    for (const d of mm[2].matchAll(/(--[\w-]+)\s*:\s*([^;]+)/g)) {
      out[d[1]] = d[2].trim();
    }
  }
  return out;
}

/**
 * class-select 的預設選項若有自己的 class，必須確認「沒裝外掛」與「裝了外掛
 * 並選預設值」兩種狀態等價 —— 否則設定面板宣稱的預設值只對裝了外掛的人成立。
 *
 * 做法是把 body 的宣告與 body.<class> 的宣告逐項比對。
 */
function defaultClassEquivalent(cls) {
  const withCls = declsOf(new RegExp(`(^|,\\s*)body\\.${cls}(\\s|,|$)`));
  const props = Object.keys(withCls);
  if (!props.length) return { ok: null, why: '該 class 的規則不是 body.<class> 形式，需人工確認' };
  const bare = declsOf(/^body$/);
  const diff = props.filter(p => bare[p] !== withCls[p]);
  return diff.length
    ? { ok: false, why: `與 body 的預設值不同：${diff.map(p => `${p} ${bare[p] ?? '(未宣告)'} → ${withCls[p]}`).join('；')}` }
    : { ok: true, why: `${props.length} 個屬性與 body 的宣告逐字相同` };
}

/** CSS 裡對某個自訂屬性的宣告值（取最後一個，就是實際生效的那個）。 */
function cssVarValue(name) {
  const re = new RegExp(`--${name}\\s*:\\s*([^;}]+)`, 'g');
  let last = null, mm;
  while ((mm = re.exec(cssNoComments))) last = mm[1].trim();
  return last;
}

// ── 稽核 ──
let fail = 0;
const declaredClasses = new Set();

console.log(`@settings：${items.length} 個項目（來源 src/90-settings.css）\n`);
console.log('型別              id / value                     CSS 用法        判定');

for (const it of items) {
  if (it.type === 'heading') continue;

  if (it.type === 'class-toggle') {
    declaredClasses.add(it.id);
    const u = classUse(it.id);
    const ok = u.positive > 0;
    if (!ok) fail++;
    console.log(`${pad('class-toggle', 18)}${pad(it.id, 31)}` +
      `${pad(u.total ? `${u.positive} 正用 / ${u.negated} 否定` : '找不到', 16)}` +
      `${ok ? '✓' : '✗ CSS 裡沒有這個 class —— 開關打開會沒反應'}`);

    // class-toggle 的 default 只能是 false：沒裝外掛時 class 不存在，
    // default: true 等於宣稱一個永遠達不到的預設值。
    if (String(it.default) === 'true') {
      fail++;
      console.log(`${' '.repeat(18)}${pad('', 31)}${pad('', 16)}` +
        `✗ default: true —— 沒裝 Style Settings 時這個 class 不存在，預設值到不了`);
    }
    continue;
  }

  if (it.type === 'class-select') {
    const values = (it.options ?? []).map(o => o.value).filter(Boolean);
    if (!values.includes(it.default)) {
      fail++;
      console.log(`${pad('class-select', 18)}${pad(it.id, 31)}${pad('', 16)}` +
        `✗ default ${it.default} 不在 options 裡`);
    }
    for (const v of values) {
      declaredClasses.add(v);
      const u = classUse(v);
      const isDefault = v === it.default;
      // 找不到 class 的唯一合法情形：它就是預設值，也就是「沒有 class」的狀態。
      const ok = u.total > 0 || isDefault;
      if (!ok) fail++;
      let note;
      if (u.total === 0) {
        note = isDefault ? '✓ 預設＝無 class 狀態（沒裝外掛時即此）' : '✗ CSS 裡沒有這個 class';
      } else if (isDefault && u.positive > 0) {
        // 預設值有自己的 class：必須與「沒有 class」等價，否則沒裝外掛的人
        // 拿到的東西與設定面板寫的預設值不同，而那在裝了外掛的機器上看不到。
        const eq = defaultClassEquivalent(v);
        if (eq.ok === true) note = `✓ 與無 class 狀態等價（${eq.why}）`;
        else if (eq.ok === false) { fail++; note = `✗ ${eq.why}`; }
        else note = `⚠ ${eq.why}`;
      } else {
        note = '✓';
      }
      console.log(`${pad('  └ option', 18)}${pad(v, 31)}` +
        `${pad(u.total ? `${u.positive} 正用 / ${u.negated} 否定` : '找不到', 16)}${note}`);
    }
    continue;
  }

  if (it.type === 'variable-select' || it.type === 'variable-number' ||
      it.type === 'variable-text' || it.type === 'variable-color') {
    const declared = cssVarValue(it.id);
    const same = declared !== null && declared === String(it.default);
    if (!declared) fail++;
    console.log(`${pad(it.type, 18)}${pad('--' + it.id, 31)}` +
      `${pad(declared === null ? '未定義' : declared, 16)}` +
      `${declared === null ? '✗ CSS 裡沒有這個變數'
        : same ? '✓ 與 default 一致'
        : `⚠ CSS 是 ${declared}、default 是 ${it.default} —— 沒裝外掛的人拿到前者`}`);
    if (declared !== null && !same) fail++;
    continue;
  }

  console.log(`${pad(it.type ?? '(無 type)', 18)}${pad(it.id, 31)}${pad('', 16)}⚠ 未知型別，未稽核`);
}

// ── ⑤ 反向：CSS 裡的開關 class 有沒有人能打開 ──
//
// 只看 kage-tier-* 與 kage-decor-* 這兩族 —— 它們是「由 body class 驅動的
// 開關」。其餘 .kage-* 若有，也一併列出讓人自己判斷，不當成錯誤。
const used = new Set();
for (const mm of cssNoComments.matchAll(/\.(kage-[\w-]+)/g)) used.add(mm[1]);
const orphans = [...used].filter(c => !declaredClasses.has(c)).sort();

console.log('\n── 反向：CSS 裡出現、但 @settings 打不開的 class ──');
if (!orphans.length) {
  console.log('  ✓ 沒有。每個開關 class 都有對應的設定項');
} else {
  for (const c of orphans) {
    const u = classUse(c);
    console.log(`  ✗ .${c}（${u.positive} 正用 / ${u.negated} 否定）—— ` +
      `沒有任何設定項會掛上它，這段 CSS 永遠不會生效`);
    fail++;
  }
}

if (unknown.length) {
  console.log('\n── 解析器沒認出來的行（不當成錯誤，但要看一眼）──');
  for (const l of unknown.slice(0, 10)) console.log(`  ${l}`);
}

console.log(`\n${fail ? `✗ ${fail} 項未過` : '✓ @settings 與 CSS 一致'}`);
if (fail) process.exitCode = 1;

function pad(v, n) { return String(v ?? '').padEnd(n); }
