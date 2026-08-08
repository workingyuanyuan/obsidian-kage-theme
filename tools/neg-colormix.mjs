// neg-colormix.mjs — 引擎下限的負向測試：模擬「不認得 color-mix() 的舊 Chromium」。
//
// ── 為什麼需要這支 ──
//
// manifest.json 的 minAppVersion 只能宣告 **Obsidian 應用版本**，而本主題
// 唯一的硬性引擎需求來自 CSS：`color-mix(in srgb, …)` 需要 Chromium ≥ 111。
// 而 Obsidian 的 Chromium 是由**安裝檔版本**決定的，那是一個 manifest 表達
// 不了、也與應用版本脫鉤的東西（自動更新只換 asar，不換 Electron 殼）。
//
// 既然無法用宣告擋掉，就至少把「真的踩到時會發生什麼」量出來，
// 而不是猜。
//
// ── 模擬手法為什麼成立 ──
//
// 色彩函式在**自訂屬性**裡是寬鬆解析的：舊引擎照樣把整段 token 原封不動
// 存進 --code-keyword，直到 var() 代入時才判定 invalid at computed-value
// time，該宣告退回 unset（color 這類可繼承屬性 → 繼承父層）。
// 把函式名改成不存在的 xcolor-mix( 之後，現代 Chromium 走的是**同一條
// 路徑**；寫在一般宣告上的（如 background-color）則同樣在解析期被丟掉。
// 也就是說這不是「近似」，是同一個失效機制。
//
// 用法：node tools/neg-colormix.mjs [--vault=<path>]
// 自足：注入 → 量 → 還原 → 再量一次確認回得來。中途拋錯也會還原。

import { readFileSync, writeFileSync, copyFileSync, rmSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { makeCli } from './lib/obs.mjs';

const { runScript, evalRaw } = makeCli();

const MEASURE = `
(() => {
  const cs = getComputedStyle(document.body);
  const probe = document.createElement('span');
  probe.style.color = 'var(--code-keyword)';
  probe.style.backgroundColor = 'var(--text-highlight-bg)';
  document.body.appendChild(probe);
  const pc = getComputedStyle(probe);
  const out = {
    raw:        cs.getPropertyValue('--code-keyword').trim(),
    codeColor:  pc.color,
    highlight:  pc.backgroundColor,
    bodyColor:  cs.color,
  };
  probe.remove();
  require('fs').writeFileSync(__OUT__, JSON.stringify(out), 'utf8');
})();
`;

const vaultArg = process.argv.find(a => a.startsWith('--vault='))?.slice(8);
const vault = vaultArg ?? process.env.KAGE_VAULT ??
  runScript(`require('fs').writeFileSync(__OUT__, JSON.stringify(app.vault.adapter.basePath));`);

const dest = join(vault, '.obsidian', 'themes', 'Kage', 'theme.css');
if (!existsSync(dest)) {
  console.error(`找不到已安裝的主題：${dest}\n先跑 node tools/build.mjs --install --vault=<path>`);
  process.exit(2);
}

const tmpDir = join(process.cwd(), 'tmp');
mkdirSync(tmpDir, { recursive: true });
const backup = join(tmpDir, 'neg-colormix.backup.css');

const isTransparent = (c) => /rgba\(0,\s*0,\s*0,\s*0\)|transparent/.test(c);

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * requestLoadTheme() 是非同步的：它排一次讀檔，函式本身立刻回來。
 * 呼叫完馬上量測，量到的還是舊樣式表 —— 而且量出來「一切正常」，
 * 看起來像模擬失敗，不像時序問題。所以這裡輪詢到樣式表真的換掉為止。
 */
const reloadUntil = (want, label) => {
  evalRaw('(()=>{app.customCss.requestLoadTheme();return "ok";})()');
  for (let i = 0; i < 40; i++) {
    const m = runScript(MEASURE);
    if (want(m)) return m;
    sleep(100);
  }
  throw new Error(`主題重載逾時（${label}）—— 4 秒內樣式表沒有換成預期版本`);
};

const injected  = (m) => m.raw.includes('xcolor-mix');
const clean     = (m) => !m.raw.includes('xcolor-mix');

let fail = 0;
copyFileSync(dest, backup);
try {
  const before = runScript(MEASURE);

  const src = readFileSync(dest, 'utf8');
  const hits = (src.match(/color-mix\(/g) ?? []).length;
  writeFileSync(dest, src.replace(/color-mix\(/g, 'xcolor-mix('), 'utf8');
  const after = reloadUntil(injected, '注入');

  console.log(`注入：${hits} 處 color-mix() 失效（含註解內的字面）\n`);
  console.log('  項目                  正常引擎                         舊引擎');
  console.log(`  程式碼 keyword        ${before.codeColor.padEnd(32)} ${after.codeColor}`);
  console.log(`  highlight 底          ${before.highlight.padEnd(32)} ${after.highlight}`);
  console.log(`  正文（對照）          ${before.bodyColor.padEnd(32)} ${after.bodyColor}\n`);

  // 判準：舊引擎下這兩件事**必須**發生，否則模擬沒生效，這支測試就沒有意義。
  if (after.codeColor !== after.bodyColor) {
    console.error('✗ 程式碼色沒有退回繼承的正文色 —— 模擬未生效'); fail++;
  } else {
    console.log('✓ 程式碼語法色全部退回正文色（單色程式碼，仍可讀，但失去分層）');
  }
  if (!isTransparent(after.highlight)) {
    console.error('✗ highlight 底沒有變透明 —— 模擬未生效'); fail++;
  } else {
    console.log('✓ highlight 底變透明 —— ==高亮== 在舊引擎上看不見，這是功能性損失');
  }
} finally {
  copyFileSync(backup, dest);
  rmSync(backup, { force: true });
  try {
    const restored = reloadUntil(clean, '還原');
    console.log('\n✓ 已還原（highlight 底回到 ' + restored.highlight + '）');
  } catch (e) {
    console.error(`\n✗ 還原失敗：${e.message}\n  已安裝的 theme.css 仍是注入版，後續量測都會是髒的`);
    fail++;
  }
}

process.exit(fail ? 1 : 0);
