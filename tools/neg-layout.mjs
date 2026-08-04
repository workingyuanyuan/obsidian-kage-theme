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
  const gapOf = (containerSel, contentSel) => {
    const el = document.querySelector(containerSel);
    if (!el) return null;
    const c = el.querySelector(contentSel);
    if (!c) return null;
    return Math.round(c.getBoundingClientRect().top - el.getBoundingClientRect().top);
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
  write({
    before, during, after,
    caught: during.left > TOL && during.right > TOL,
    restored: after.left <= TOL && after.right <= TOL,
  });
})();
`);

console.log(JSON.stringify(out, null, 2));
console.log(out.caught
  ? '✓ 注入元凶後 ⑦ 判為違規 —— 這條判準抓得到它該抓的東西'
  : '✗ 注入元凶後 ⑦ 仍judged合格 —— 判準無效，需重寫');
console.log(out.restored ? '✓ 已還原，畫面回到合格狀態' : '✗ 還原失敗，畫面仍是壞的');
