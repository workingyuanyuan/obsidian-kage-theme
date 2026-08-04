// reset-probe.mjs — 把 Obsidian 從「量測中」的狀態拉回乾淨。
//
// verify.mjs 的 finally 會自己清理，但它被 Ctrl-C 或 Stop-Process 中斷時
// finally 不會執行，於是留下四樣東西：啟用中的 kage-probe snippet（畫面
// 一片空白，看起來像主題壞了）、CDP 的視窗尺寸覆寫、矩陣模式開的分割窗格、
// 以及頁型驗證開的 graph/canvas 分頁。全都不會自己消失，也都不會報錯。
//
// 這裡的 handle 名稱必須與 obs.mjs 逐字對應。漏掉一個的下場不是報錯，
// 而是「清理跑完了但窗格還在」—— 看起來像 detach 失敗，實際上是根本沒找。
// 故清單集中在 HANDLES，obs.mjs 新增 handle 時這裡要一起加。
//
// 用法：node tools/reset-probe.mjs

import { makeCli } from './lib/obs.mjs';

const { cli, cdp, evalJSON } = makeCli();

try { cli('snippet:disable', 'name=kage-probe'); console.log('✓ snippet 已停用'); }
catch { console.log('– snippet 已是停用狀態'); }

try { cdp('Emulation.clearDeviceMetricsOverride'); console.log('✓ 視窗覆寫已清除'); }
catch (e) { console.error(`⚠ 清除視窗覆寫失敗：${e.message}`); }

// 單一 leaf 的 handle。__kageSplitLeaf 是舊版 setLeafCount 留下的名字，
// 保留在清單裡 —— 中斷發生在升級之前的話，那個變數還躺在使用者的 window 上。
const HANDLES = ['__kageSplitLeaf', '__kageProbeLeaf', '__kageViewLeaf'];
// 陣列型的 handle（setLeafCount 支援 3+ 窗格後改存陣列）。
const ARRAYS = ['__kageSplitLeaves'];

const state = evalJSON(
  '(()=>{let closed=0;' +
  `for(const k of ${JSON.stringify(HANDLES)}){` +
  'const l=window[k];if(l){try{l.detach();closed++}catch(e){}delete window[k];}}' +
  `for(const k of ${JSON.stringify(ARRAYS)}){` +
  'const a=window[k];if(a&&a.length){for(const l of a){try{l.detach();closed++}catch(e){}}}' +
  'delete window[k];}' +
  'const r=document.querySelector(".mod-root");' +
  'const ls=app.workspace.getLeavesOfType("markdown").filter(x=>r&&r.contains(x.containerEl));' +
  'const ps=new Set();for(const l of ls)if(l.parent)ps.add(l.parent);' +
  'return JSON.stringify({closed,leaves:ls.length,panes:ps.size,' +
  'dpr:devicePixelRatio,vw:innerWidth,vh:innerHeight});})()'
);

console.log(`✓ 關閉臨時窗格 ${state.closed} 個`);
// 窗格與分頁分開報：兩者不同（同一分頁組的多個分頁只佔一個窗格），
// 而 setLeafCount 判斷的是窗格數 —— 只印 leaf 數會讓下次的「不支援」看不懂。
console.log(`  現況：${state.panes} 個窗格 / ${state.leaves} 個 markdown 分頁 · ` +
  `${state.vw}×${state.vh} @ DPR ${state.dpr}`);
