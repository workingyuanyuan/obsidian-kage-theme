// reset-probe.mjs — 把 Obsidian 從「量測中」的狀態拉回乾淨。
//
// verify.mjs 的 finally 會自己清理，但它被 Ctrl-C 或 Stop-Process 中斷時
// finally 不會執行，於是留下三樣東西：啟用中的 kage-probe snippet（畫面
// 一片空白，看起來像主題壞了）、CDP 的視窗尺寸覆寫、以及矩陣模式開的
// 分割窗格。三者都不會自己消失，也都不會報錯。
//
// 用法：node tools/reset-probe.mjs

import { makeCli } from './lib/obs.mjs';

const { cli, cdp, evalJSON } = makeCli();

try { cli('snippet:disable', 'name=kage-probe'); console.log('✓ snippet 已停用'); }
catch { console.log('– snippet 已是停用狀態'); }

try { cdp('Emulation.clearDeviceMetricsOverride'); console.log('✓ 視窗覆寫已清除'); }
catch (e) { console.error(`⚠ 清除視窗覆寫失敗：${e.message}`); }

const state = evalJSON(
  '(()=>{let closed=0;' +
  'for(const k of ["__kageSplitLeaf","__kageProbeLeaf"]){' +
  'const l=window[k];if(l){try{l.detach();closed++}catch(e){}delete window[k];}}' +
  'const r=document.querySelector(".mod-root");' +
  'const n=app.workspace.getLeavesOfType("markdown").filter(x=>r&&r.contains(x.containerEl)).length;' +
  'return JSON.stringify({closed,leaves:n,dpr:devicePixelRatio,vw:innerWidth,vh:innerHeight});})()'
);

console.log(`✓ 關閉臨時窗格 ${state.closed} 個`);
console.log(`  現況：${state.leaves} 個 markdown 窗格 · ${state.vw}×${state.vh} @ DPR ${state.dpr}`);
