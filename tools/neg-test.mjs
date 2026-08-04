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
// ── 用法 ──
//
//   node tools/neg-test.mjs on    注入 text-decoration:none
//   node tools/probe-comp.mjs     應看到「登記失效」而非「已登記偏離」
//   node tools/neg-test.mjs off   還原
//
// 注入的是 <head> 裡的一個 <style>，不動 theme.css，所以 off 之後
// 或重啟 Obsidian 都會回到乾淨狀態。
//
// 預期輸出（on 之後）：
//   ✗ <span> .cm-underline — 18px #a95d35 對比 3.98 < 4.5
//       ⚠ 已登記色，但補償措施「underline」不存在 —— 登記失效

import { makeCli } from './lib/obs.mjs';
const { evalJSON } = makeCli();

const mode = process.argv[2] === 'off' ? 'off' : 'on';
const ID = 'kage-neg-test';

if (mode === 'on') {
  evalJSON(
    '(()=>{let s=document.getElementById(' + JSON.stringify(ID) + ');' +
    'if(!s){s=document.createElement("style");s.id=' + JSON.stringify(ID) + ';document.head.appendChild(s);}' +
    's.textContent=".markdown-rendered a,.cm-link,.cm-hmd-internal-link,.cm-underline,.cm-url{text-decoration:none !important;}";' +
    'return JSON.stringify({ok:true,injected:true})})()'
  );
  console.log('已注入：連結底線被移除。');
  console.log('現在跑 node tools/probe-comp.mjs —— 應該看到「登記失效」。');
  console.log('測完記得 node tools/neg-test.mjs off');
} else {
  evalJSON(
    '(()=>{const s=document.getElementById(' + JSON.stringify(ID) + ');if(s)s.remove();' +
    'return JSON.stringify({ok:true,removed:true})})()'
  );
  console.log('已移除注入樣式，恢復正常。');
}
