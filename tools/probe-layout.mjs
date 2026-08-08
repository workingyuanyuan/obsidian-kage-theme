// probe-layout.mjs — 拿**預設佈景**當基準，比對 Kage 的版面幾何。
//
// ── 為什麼需要這一支 ──
//
// 到 Phase 7 為止，所有探針量的都是**同一個佈景內**開關前後的差分：
// 注入某條規則、量、移除、再量。那種量法對「這條規則做了什麼」很有效，
// 但有一整類缺陷它結構上看不見 —— **在開關的兩側同時存在的位移**。
//
// 實際踩到過三次，全部是同一個成因（為了視覺層級去改 position）：
//
//   .titlebar        原生 position: fixed，改成 relative → 整個工作區下推 39px
//   .mod-*-split > * 原生 static，改成 relative → 側欄頂部多出空白
//   .status-bar      原生 position: fixed，改成 relative → 吃掉 26.7px
//
// 第三次是**使用者從畫面上發現的**，不是探針抓到的。當時的探針只比對
// Kage 內部的開關前後，而那 26.7px 在兩側都在，差分完全是零。
// src/10-background.css 檔尾把這件事記成「Phase 8 該補的一條回歸」，
// 這支就是那條。
//
// ── 判什麼 ──
//
// ① 覆蓋層的 position 必須與預設佈景相同。
//    fixed / absolute 的元素不佔正常流；一旦被改成 relative 就開始佔位，
//    而佔多少取決於它自己的高度 —— 症狀是別的東西被擠走，看起來與
//    「那個元素壞了」毫無關係。這條不看像素，直接比字串，沒有容差。
//
// ② 框架矩形與預設佈景的差 ≤ 2px。
//    workspace / mod-root / 左右側欄 / 分頁列 —— 這些是 Obsidian 的骨架，
//    佈景只該換顏色。容差 2px 是留給「主題加了一條 1px 邊框」這種正當改動；
//    上面三個 bug 的位移是 26.7 / 39 / 8+，離容差有一個數量級。
//
// **不判**內容尺寸：--file-line-width 從 700px 改成 37em、字級階梯、
// 行高，都會讓 .cm-sizer 與文字塊的矩形合理地與預設佈景不同。那是主題
// 該做的事。把它們列進來只會製造一堆必須逐條解釋的「差異」，
// 而一份充滿例外的清單等於沒有清單。它們仍然量、仍然印，只是標成「參考」。
//
// ── 負向測試 ──
//
// 判準只有在抓得到它該抓的東西時才有意義。--neg 會把當初的元凶
// （.status-bar { position: relative }）暫時注回畫面，用完全相同的量法
// 再跑一次，確認 ① 與 ② 都翻成違規，然後移除。
//
// 用法：
//   node tools/probe-layout.mjs
//   node tools/probe-layout.mjs --neg     ← 判準有效性驗證

import { makeCli, sleep } from './lib/obs.mjs';

const args = process.argv.slice(2);
const neg = args.includes('--neg');

const { evalJSON, runScript } = makeCli();

// 覆蓋層：原生就不佔正常流的元素。position 一被改就會出事。
const OVERLAYS = ['.titlebar', '.status-bar'];

// 骨架：佈景只該換顏色的矩形。
const FRAME = [
  '.workspace',
  '.workspace-split.mod-root',
  '.workspace-split.mod-left-split',
  '.workspace-split.mod-right-split',
  '.workspace-tab-header-container',
  '.workspace-ribbon.side-dock-ribbon',
  '.horizontal-main-container',
];

// 只印不判：主題本來就會改動它們。
const INFO = ['.cm-sizer', '.markdown-preview-sizer', '.view-header'];

const TOL = 2;

const SNAP = `
(() => {
  const write = (o) => require("fs").writeFileSync(__OUT__, JSON.stringify(o), "utf8");
  const OVERLAYS = ${JSON.stringify(OVERLAYS)};
  const FRAME = ${JSON.stringify(FRAME)};
  const INFO = ${JSON.stringify(INFO)};

  const rectOf = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return {
      x: Math.round(r.x * 10) / 10, y: Math.round(r.y * 10) / 10,
      w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10,
      position: cs.position, zIndex: cs.zIndex, display: cs.display,
    };
  };

  const out = { overlays: {}, frame: {}, info: {},
    win: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio },
    theme: (window.app && app.customCss && app.customCss.theme) || "",
    scheme: document.body.classList.contains("theme-dark") ? "dark" : "light" };
  for (const s of OVERLAYS) out.overlays[s] = rectOf(s);
  for (const s of FRAME) out.frame[s] = rectOf(s);
  for (const s of INFO) out.info[s] = rectOf(s);
  write(out);
})();
`;

const snap = () => runScript(SNAP);

function setTheme(name) {
  evalJSON(`(()=>{app.customCss.setTheme(${JSON.stringify(name)});return JSON.stringify({ok:1})})()`);
  sleep(1600);
}

function injectNeg(on) {
  evalJSON(
    '(()=>{const id="kage-neg-statusbar";const old=document.getElementById(id);' +
    'if(old)old.remove();' +
    (on ? 'const st=document.createElement("style");st.id=id;' +
          'st.textContent=".status-bar{position:relative;z-index:1}";' +
          'document.head.appendChild(st);' : '') +
    'document.body.offsetHeight;return JSON.stringify({ok:1})})()'
  );
  sleep(600);
}

/** 比對兩份快照，回傳違規清單。 */
function compare(base, theme) {
  const posBad = [];
  for (const s of OVERLAYS) {
    const a = base.overlays[s], b = theme.overlays[s];
    if (!a || !b) continue;                    // 兩邊都沒有的元素不判
    if (a.position !== b.position) posBad.push({ sel: s, base: a.position, theme: b.position });
  }

  const geomBad = [];
  for (const s of FRAME) {
    const a = base.frame[s], b = theme.frame[s];
    if (!a || !b) continue;
    // 側欄收合時 display:none，兩邊都是 0×0 —— 不是違規，是沒開。
    if (a.w === 0 && a.h === 0 && b.w === 0 && b.h === 0) continue;
    const d = { x: b.x - a.x, y: b.y - a.y, w: b.w - a.w, h: b.h - a.h };
    const worst = Math.max(...Object.values(d).map(Math.abs));
    if (worst > TOL) geomBad.push({ sel: s, d, worst, base: a, theme: b });
  }
  return { posBad, geomBad };
}

function report(base, theme, label) {
  const { posBad, geomBad } = compare(base, theme);

  console.log(`\n── ${label} ──`);
  console.log(`視窗 ${theme.win.w}×${theme.win.h} @ DPR ${theme.win.dpr} · ${theme.scheme}`);

  console.log('\n① 覆蓋層的 position');
  for (const s of OVERLAYS) {
    const a = base.overlays[s], b = theme.overlays[s];
    if (!a || !b) { console.log(`  – ${s}：${!a ? '預設佈景' : 'Kage'}下不存在，未比`); continue; }
    const ok = a.position === b.position;
    console.log(`  ${ok ? '✓' : '✗'} ${s.padEnd(14)} 預設 ${a.position} / z ${a.zIndex}` +
      `　→　Kage ${b.position} / z ${b.zIndex}`);
  }

  console.log(`\n② 骨架矩形（容差 ${TOL}px）`);
  console.log('   元素                             預設 x,y,w,h                Δ x,y,w,h');
  for (const s of FRAME) {
    const a = base.frame[s], b = theme.frame[s];
    if (!a || !b) { console.log(`  – ${s}：不存在，未比`); continue; }
    if (a.w === 0 && a.h === 0 && b.w === 0 && b.h === 0) {
      console.log(`  – ${s.padEnd(32)} 兩邊皆 0×0（側欄收合），未比`); continue;
    }
    const d = [b.x - a.x, b.y - a.y, b.w - a.w, b.h - a.h].map(v => Math.round(v * 10) / 10);
    const ok = Math.max(...d.map(Math.abs)) <= TOL;
    console.log(`  ${ok ? '✓' : '✗'} ${s.padEnd(32)} ` +
      `${[a.x, a.y, a.w, a.h].join(',').padEnd(26)} ${d.join(',')}`);
  }

  console.log('\n   參考（主題本來就會改，不判）');
  for (const s of INFO) {
    const a = base.info[s], b = theme.info[s];
    if (!a || !b) { console.log(`     ${s}：不存在`); continue; }
    console.log(`     ${s.padEnd(28)} 預設 w ${a.w} h ${a.h}　→　Kage w ${b.w} h ${b.h}`);
  }

  const ok = posBad.length === 0 && geomBad.length === 0;
  console.log(`\n${ok ? '✓ 版面幾何與預設佈景一致' :
    `✗ ${posBad.length} 個覆蓋層的 position 被改、${geomBad.length} 個骨架矩形超出容差`}`);
  return { ok, posBad, geomBad };
}

// ── 主流程 ──
const themeBefore = evalJSON(
  '(()=>JSON.stringify({t:(app.customCss&&app.customCss.theme)||""}))()').t;

if (!themeBefore) {
  console.error('✗ 目前沒有套用任何佈景 —— 這支要比的是「Kage vs 預設」，請先啟用 Kage。');
  process.exit(1);
}
console.log(`目前佈景   ${themeBefore}（量完會切回）`);

let ok = false;
try {
  const themed = snap();
  setTheme('');
  const base = snap();
  setTheme(themeBefore);

  const r = report(base, themed, `${themeBefore} vs 預設佈景`);
  ok = r.ok;

  if (neg) {
    // 判準有效性：把當初的元凶注回去，同一套量法必須翻成違規。
    console.log('\n\n════ 負向測試：注入 .status-bar { position: relative } ════');
    injectNeg(true);
    const broken = snap();
    injectNeg(false);
    sleep(400);
    const after = snap();

    const rb = report(base, broken, '注入元凶後 vs 預設佈景');
    const caught = !rb.ok;
    console.log(caught
      ? '\n✓ 判準抓得到它 —— 這兩條不是恆真的綠燈'
      : '\n✗ 注入元凶後判準仍然全綠 —— 判準無效，需重寫');

    const ra = compare(base, after);
    const restored = ra.posBad.length === 0 && ra.geomBad.length === 0;
    console.log(restored ? '✓ 已移除，畫面回到合格狀態' : '✗ 移除失敗，畫面仍是壞的');
    ok = ok && caught && restored;
  }
} finally {
  // 佈景是使用者的設定。任何路徑都要切回去，包含拋錯的路徑。
  try {
    const now = evalJSON('(()=>JSON.stringify({t:(app.customCss&&app.customCss.theme)||""}))()').t;
    if (now !== themeBefore) setTheme(themeBefore);
  } catch (e) { console.error(`⚠ 佈景未還原（原為 ${themeBefore}）：${e.message}`); }
  try { injectNeg(false); } catch { /* 沒注入過 */ }
}

if (!ok) process.exitCode = 1;
