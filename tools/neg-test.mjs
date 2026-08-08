// neg-test.mjs — 判準的負向測試：故意弄壞補償措施，確認探針會叫。
//
// ── 為什麼這支工具存在 ──
//
// probe-comp.mjs 的 DEVIATIONS 讓 #a95d35（3.98:1）以「已登記偏離」通過，
// 條件是**補償措施（底線）實測存在**。整個機制的可信度全繫於那句話 ——
// 如果 check() 寫錯了（屬性名拼錯、regex 永遠命中、讀到 undefined 後
// 被當成 truthy），探針會對一個規格明文禁止的狀態一路開綠燈。
//
// Phase 4 已經有前例：判準錯了兩次，兩次都顯示綠燈，因為判準與實作是
// 同一個人寫的。所以**修改判準時要附負向測試**：不實際弄壞一次，
// 就不知道它會不會叫。
//
// ── 這支曾經是兩段式的，而它咬了我一口 ──
//
// 原本的用法是 `neg-test.mjs on` → 手動跑 probe-comp → `neg-test.mjs off`，
// 而**不帶參數時預設是 on**。Phase 9 的全場景回歸用一個 for 迴圈跑過
// 所有工具，於是它注入了 `text-decoration: none !important` 就走了。
//
// 後果不是「測試失敗」，是**接下來每一次 probe-comp 都在量一個被弄壞的
// 畫面**：連結的補償措施不見了，登記失效，明暗兩式各報四筆違規。
// 查了半小時才發現兇手是自己 —— 而且第一個假設還是「淺色模式的回歸」。
//
// 教訓與 probe-chrome 那次相同（它跑完把作用中窗格留在 graph，
// 讓後面的 probe-type 報成 0/7）：**工具弄髒共用狀態就該自己收拾**。
// 這裡更嚴重一點 —— 那次留下的是狀態，這次留下的是一個會讓所有後續
// 量測靜默失真的樣式覆寫。
//
// 改成自足：注入 → 自己跑 probe-comp → 判定 → 移除 → 報告。
// 與 neg-layout.mjs、probe-views --neg 同一個形狀，不可能忘記收尾。
//
// ── 用法 ──
//
//   node tools/neg-test.mjs        注入、驗證、還原（預設，安全）
//   node tools/neg-test.mjs on     只注入（手動除錯用）
//   node tools/neg-test.mjs off    只還原

import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeCli } from './lib/obs.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const { evalJSON } = makeCli();

const mode = process.argv[2] ?? 'auto';
const ID = 'kage-neg-test';

const inject = () => evalJSON(
  '(()=>{let s=document.getElementById(' + JSON.stringify(ID) + ');' +
  'if(!s){s=document.createElement("style");s.id=' + JSON.stringify(ID) + ';document.head.appendChild(s);}' +
  's.textContent=".markdown-rendered a,.cm-link,.cm-hmd-internal-link,.cm-underline,.cm-url{text-decoration:none !important;}";' +
  'return JSON.stringify({ok:true,injected:true})})()');

const remove = () => evalJSON(
  '(()=>{const s=document.getElementById(' + JSON.stringify(ID) + ');if(s)s.remove();' +
  'return JSON.stringify({ok:true,removed:!!s})})()');

/** 跑 probe-comp 並回傳它的輸出（exit code 非 0 也要拿到輸出）。 */
function runProbe() {
  try {
    return execFileSync(process.execPath, [join(ROOT, 'tools', 'probe-comp.mjs')],
      { encoding: 'utf8', maxBuffer: 1 << 26 });
  } catch (e) {
    return String(e.stdout ?? '') + String(e.stderr ?? '');
  }
}

if (mode === 'on') {
  inject();
  console.log('已注入：連結底線被移除。跑 node tools/probe-comp.mjs 應看到「登記失效」。');
  console.log('測完務必 node tools/neg-test.mjs off —— 忘了的話後面每一次量測都是壞的。');
} else if (mode === 'off') {
  const r = remove();
  console.log(r.removed ? '已移除注入樣式，恢復正常。' : '沒有殘留的注入樣式。');
} else {
  const LOST = '登記失效';
  let caught = false, restored = false;
  try {
    inject();
    caught = runProbe().includes(LOST);
  } finally {
    remove();
  }
  // 還原後再跑一次：確認畫面真的回到「補償措施存在」的狀態。
  // 只驗「有沒有叫」不夠 —— 移除失敗的話下一次量測仍然是壞的。
  const after = runProbe();
  restored = !after.includes(LOST);

  console.log(caught
    ? '✓ 拔掉底線後 probe-comp 報「登記失效」—— 補償措施的檢查是真的在檢查'
    : '✗ 拔掉底線後 probe-comp 仍讓它以「已登記偏離」通過 —— 那個檢查是假的');
  console.log(restored
    ? '✓ 已還原，底線回來了'
    : '✗ 還原後仍是「登記失效」—— 注入樣式沒清乾淨，後續量測都不可信');
  if (!caught || !restored) process.exitCode = 1;
}
