// 負向測試：第 ⑦ 條佈局檢查真的抓得到那個缺陷嗎？
//
// 一條永遠亮綠燈的判準沒有價值。這裡把當初的元凶規則
// （.mod-*-split > * { position: relative }）暫時注回畫面，
// 用和探針 ⑦ 完全相同的量法量一次，看它是否翻成違規；量完立刻移除。
import { makeCli } from './lib/obs.mjs';
const { runScript } = makeCli();

const out = runScript(`
(() => {
  const write = (o) => require("fs").writeFileSync(__OUT__, JSON.stringify(o), "utf8");

  // 與 probe-chrome.mjs 檢查 ⑦ 同一套量法
  // 收合的側欄量不到 —— 它的寬是 0，裡面的 .workspace-tabs 也沒有版面。
  // 回 null 表示「這一側沒驗到」，不是「這一側合格」。
  // 這個區別是實測逼出來的：右側欄收合時 gap 恆為 0，於是負向測試會報
  // 「判準無效」，而判準其實在左側欄上正確地抓到了 339px 的位移。
  // 一個因為介面狀態而誤報的負向測試，比沒有負向測試更糟 ——
  // 它會讓人去「修」一條沒壞的判準。
  const gapOf = (containerSel, contentSel) => {
    const el = document.querySelector(containerSel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return null;      // 收合
    const c = el.querySelector(contentSel);
    if (!c) return null;
    return Math.round(c.getBoundingClientRect().top - r.top);
  };
  const snap = () => ({
    left: gapOf('.workspace-split.mod-left-split', '.workspace-tabs'),
    right: gapOf('.workspace-split.mod-right-split', '.workspace-tabs'),
  });

  const before = snap();

  // 注入元凶規則
  const st = document.createElement('style');
  st.id = 'kage-neg-layout';
  st.textContent =
    '.workspace-split.mod-left-split > *, .workspace-split.mod-right-split > * { position: relative; }';
  document.head.appendChild(st);
  document.body.offsetHeight;          // 強制重排，確保量到注入後的版面

  const during = snap();

  st.remove();
  document.body.offsetHeight;

  const after = snap();

  const TOL = 4;   // 與探針 ⑦ 相同的容差
  // 只判量得到的那幾側：全部都要被抓到，且至少要有一側量得到。
  const sides = ['left', 'right'].filter(k => during[k] !== null && before[k] !== null);
  write({
    before, during, after, sides,
    caught: sides.length > 0 && sides.every(k => during[k] > TOL),
    restored: sides.every(k => after[k] === null || after[k] <= TOL),
  });
})();
`);

console.log(JSON.stringify(out, null, 2));
const skipped = ['left', 'right'].filter(k => !out.sides.includes(k));
if (skipped.length) {
  console.log(`– ${skipped.join(' / ')} 側欄收合，該側未驗（不是通過）`);
}
console.log(out.caught
  ? `✓ 注入元凶後 ⑦ 判為違規（已驗 ${out.sides.join(' / ')}）—— 這條判準抓得到它該抓的東西`
  : '✗ 注入元凶後 ⑦ 仍判為合格 —— 判準無效，需重寫');
if (!out.caught || !out.restored) process.exitCode = 1;
console.log(out.restored ? '✓ 已還原，畫面回到合格狀態' : '✗ 還原失敗，畫面仍是壞的');
