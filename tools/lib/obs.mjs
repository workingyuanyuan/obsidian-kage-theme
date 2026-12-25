// obs.mjs — Obsidian CLI 的薄封裝，外加一條「大 payload 專用」的通道。
//
// ── 為什麼需要 runScript()，而不是直接 obsidian eval ──
//
// `obsidian eval code=<js>` 走的是 Unix domain socket / named pipe 的 IPC。
// Obsidian 主行程（obsidian-1.13.4.asar/main.js）對 socket 的每一個 chunk
// 直接 JSON.parse，**沒有先把 chunk 拼回完整訊息**。payload 一旦大到被
// 作業系統拆成兩個 chunk，主行程就會拋
//
//   SyntaxError: Unexpected token ']', ..."":["eval",],"tty":fa"... is not valid JSON
//
// 並且**整個 Obsidian 崩潰** —— 不是回傳錯誤，是應用程式被帶走。
// 實測 4.4 KB 的 code 會觸發；2 KB 左右安全。這是 Obsidian 的 bug，
// 不是本專案能修的，只能繞。
//
// 繞法：程式碼與結果都不走 IPC。
//   1. 把探針寫成一個 .js 檔（可以是多行、正常縮排的程式碼）。
//   2. IPC 只送一行 `eval(require("fs").readFileSync("<path>","utf8"))`，
//      約 60 字元，穩穩在單一 chunk 內。
//   3. 探針把結果 JSON.stringify 後**寫進檔案**，node 端讀檔。
//
// 附帶好處：obsidian CLI 會把回傳字串裡的 CJK 轉成 '?'，走檔案就沒這問題,
// 不必再用 encodeURIComponent 包一層。

import { execFileSync } from 'node:child_process';
import { writeFileSync, readFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';

/** IPC payload 的安全上限。超過就別用 eval，改用 runScript()。 */
export const IPC_SAFE_BYTES = 2000;

export function resolveObsidian() {
  const out = execFileSync(process.env.COMSPEC ?? 'cmd.exe', ['/c', 'where', 'obsidian'],
    { encoding: 'utf8' });
  const first = out.split(/\r?\n/).find(l => l.trim());
  if (!first) throw new Error('PATH 上找不到 obsidian CLI');
  return first.trim();
}

/**
 * 單次 CLI 呼叫的逾時（毫秒）。
 *
 * 沒有這個上限時，`Page.captureScreenshot` 這類會**等畫格**的呼叫在畫面
 * 靜止時不會回來 —— 不是回舊圖、不是報錯，是永遠掛著。本專案為此反覆
 * 損失過整輪量測（症狀：探針停在某一節、沒有任何輸出、必須手動 kill，
 * 事後單獨呼叫又完全正常）。有了逾時，同樣的情況會變成一則可讀的錯誤，
 * 而且 finally 會照常還原 snippet 與視窗覆寫。
 *
 * 120 秒遠大於任何正常呼叫（實測 eval 數十毫秒、截圖 1.5–3.3 秒）。
 */
export const CLI_TIMEOUT_MS = 120_000;

export function makeCli(obsidian = resolveObsidian()) {
  const cli = (...argv) =>
    execFileSync(obsidian, argv,
      { encoding: 'utf8', maxBuffer: 1 << 28, timeout: CLI_TIMEOUT_MS });

  /** 小段程式碼走 IPC。回傳 "=> " 之後那段原始文字。 */
  const evalRaw = (code) => {
    if (Buffer.byteLength(code, 'utf8') > IPC_SAFE_BYTES) {
      throw new Error(
        `eval payload ${Buffer.byteLength(code, 'utf8')} bytes 超過安全上限 ` +
        `${IPC_SAFE_BYTES} —— 會讓 Obsidian 主行程崩潰，請改用 runScript()。`);
    }
    const out = cli('eval', `code=${code}`);
    const m = out.match(/=>\s*([\s\S]*)$/);
    if (!m) throw new Error(`eval 沒有回傳值：${out}`);
    return m[1].trim();
  };

  const evalJSON = (code) => JSON.parse(evalRaw(code));

  /**
   * 大段程式碼走檔案。
   *
   * @param body   探針原始碼。可多行。其中 `__OUT__` 會被替換成輸出檔的
   *               絕對路徑字面量；探針須自行把結果寫到該路徑。
   * @param tmpDir 暫存目錄（預設 ./tmp，已在 .gitignore 內）。
   */
  const runScript = (body, tmpDir = join(process.cwd(), 'tmp')) => {
    mkdirSync(tmpDir, { recursive: true });
    const scriptPath = join(tmpDir, `probe-${process.pid}.js`);
    const outPath = join(tmpDir, `probe-${process.pid}.json`);
    // JSON.stringify 產出帶引號且已轉義反斜線的字面量，Windows 路徑安全。
    const src = body.replace(/__OUT__/g, JSON.stringify(outPath));
    writeFileSync(scriptPath, src, 'utf8');
    try {
      // 走 IPC 的只有這一行。用雙引號包路徑，內容不含引號故安全。
      // 末尾必須回傳一個值：探針本體是 IIFE，求值結果是 undefined，
      // 而 CLI 對 undefined 完全不印東西，會被誤判成「沒有回傳值」。
      evalRaw(
        `(()=>{eval(require("fs").readFileSync(${JSON.stringify(scriptPath)},"utf8"));return "ran";})()`
      );

      if (!existsSync(outPath)) {
        throw new Error('探針沒有產出結果檔 —— 它可能在寫檔之前就拋錯了。');
      }
      return JSON.parse(readFileSync(outPath, 'utf8'));
    } finally {
      rmSync(scriptPath, { force: true });
      rmSync(outPath, { force: true });
    }
  };

  /**
   * 讓渲染器持續產生畫格，回傳 stop()。**截圖前必須先開。**
   *
   * ── 問題 ──
   * `Page.captureScreenshot`（預設 fromSurface: true）會**等一個新畫格**。
   * 而 Chromium 對看不見或沒有東西在動的頁面不會產生畫格，於是這個呼叫
   * 不是回舊圖、不是報錯，是**永遠不回來**。本專案為此反覆損失整輪量測。
   *
   * 量測時特別容易踩到，因為遮罩 snippet 把畫面上幾乎所有東西都
   * `visibility: hidden` 了 —— 連游標閃爍與狀態列時鐘都不再重繪，
   * 畫面完全靜止。也就是說「量測」這個動作本身製造了觸發條件。
   *
   * ── 試過但沒用的 ──
   *   Page.setWebLifecycleState {state:'active'}      逾時
   *   Emulation.setFocusEmulationEnabled {enabled}    逾時
   *   fromSurface: false                             逾時
   *   captureBeyondViewport: true                    時好時壞
   *   注入 DOM 變更「敲」一下重繪                       時好時壞
   *
   * 「時好時壞」有個誤導性的規律：失敗一次之後下一次往往會成功，
   * 於是很容易把功勞算在中間那個動作上。實測連拍四張才分得出來 ——
   * 真正的變因是**前一次逾時**，不是那些 nudge。
   *
   * ── 有用的 ──
   * `Page.startScreencast`。DevTools 自己就是靠它在背景分頁上取畫面：
   * 它會強制合成器持續產生畫格。開著之後連拍四張全部成功，
   * 而且從 1.5–3.3 秒降到 0.3–0.4 秒。
   *
   * 串流本身不必接收 —— CLI 是一次一個請求的模型，畫格事件沒有人收，
   * 但「持續產生畫格」這個副作用正是我們要的。
   */
  const keepFramesAlive = () => {
    try {
      cdp('Page.startScreencast', { format: 'png', everyNthFrame: 1 });
    } catch (e) {
      console.error(`⚠ Page.startScreencast 失敗：${e.message.split('\n')[0]}`);
      console.error('  截圖可能會卡住不回來。請讓 Obsidian 視窗露出後重跑。');
      return () => {};
    }
    return () => { try { cdp('Page.stopScreencast'); } catch { /* 已停 */ } };
  };

  const cdp = (method, params) => {
    const argv = ['dev:cdp', `method=${method}`];
    if (params) argv.push(`params=${JSON.stringify(params)}`);
    return cli(...argv);
  };

  /** 截圖成 PNG buffer。先開 keepFramesAlive()，理由見上。 */
  const capture = () => {
    const out = cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    const m = out.match(/"data"\s*:\s*"([A-Za-z0-9+/=\\\s]+)"/);
    if (!m) throw new Error(`captureScreenshot 沒有回傳 data：${out.slice(0, 200)}`);
    return Buffer.from(m[1].replace(/\s/g, ''), 'base64');
  };

  /**
   * 確保主文區有一個開著 markdown 的窗格，量測用。
   *
   * 為什麼需要：使用者的主文區可能開著 bases、graph、canvas 或什麼都沒開，
   * 此時所有排印量測都拿不到 .cm-sizer。要求使用者「先自己開一篇筆記」
   * 會讓工具在 CI 或乾淨環境下無法執行。
   *
   * 回傳 { opened } —— opened 為 true 表示是本函式開的，呼叫端量完後
   * 必須呼叫回傳的 close()。已經有窗格時不動使用者的工作區。
   *
   * 分兩次 CLI 呼叫的理由：leaf.openFile() 回傳 promise，而 eval 不等
   * promise 就回傳。同一次呼叫內量測會量到還沒渲染完的空窗格。
   */
  const ensureMarkdownLeaf = ({ file = null, waitMs = 1200,
                                force = false, longest = false } = {}) => {
    // 選檔策略：longest 取 vault 裡最長的筆記。第 2 條（跨截圖邊緣穩定度）
    // 要在頂／中／底三個捲動位置取圖，短筆記捲不動 —— 三張會完全相同，
    // 那條就變成「恆真」而不是「通過」。
    const pick = file
      ? `app.vault.getAbstractFileByPath(${JSON.stringify(file)})`
      : longest
        ? '(app.vault.getMarkdownFiles().slice().sort((a,b)=>b.stat.size-a.stat.size)[0])'
        : 'app.vault.getMarkdownFiles()[0]';

    const r = evalJSON(
      '(()=>{const r=document.querySelector(".mod-root");' +
      'const h=app.workspace.getLeavesOfType("markdown").filter(l=>r&&r.contains(l.containerEl));' +
      `if(h.length&&!${force})return JSON.stringify({opened:false});` +
      `const f=${pick};` +
      'if(!f)return JSON.stringify({opened:false,err:"vault 裡找不到 markdown 檔"});' +
      'const l=app.workspace.getLeaf("tab");window.__kageProbeLeaf=l;l.openFile(f);' +
      'return JSON.stringify({opened:true,file:f.path,size:f.stat.size});})()'
    );

    if (r.err) throw new Error(r.err);
    if (r.opened) sleep(waitMs);
    return {
      opened: r.opened,
      // 只關自己開的那個 leaf —— 用存下的 handle，不是「關掉最後一個分頁」。
      close: () => {
        if (!r.opened) return;
        try {
          evalJSON('(()=>{const l=window.__kageProbeLeaf;delete window.__kageProbeLeaf;' +
            'if(l)l.detach();return JSON.stringify({c:1});})()');
        } catch (e) { console.error(`⚠ 臨時分頁未關閉：${e.message}`); }
      },
    };
  };

  /**
   * 把主文區的 markdown 窗格數量調整成 n（n ≥ 目前窗格數）。
   *
   * 驗收矩陣需要多種版面：窗格越多，正文欄越窄、越靠邊緣，是 PLAN.md §3.4
   * 裡最容易掉出第 8 條的情境。3 窗格以上另有一個質變 —— 欄寬佔 .mod-root
   * 的比例會掉到 70% 以下，bg.mjs 的 columnIsNarrow 從 false 翻成 true，
   * 第 8 條的「極差 ≤ 8」那半條才會真的開始判。1、2 窗格時它是不適用的。
   *
   * 只支援往上加，不支援縮減：要縮減就得決定關掉哪一個窗格，而那可能是
   * 使用者自己開的。呼叫端拿到的 restore() 只關本函式開出來的那些。
   *
   * 回傳 { restore() } —— 呼叫端量完必須還原，否則會把使用者的工作區
   * 留在被拆分的狀態。
   */
  // 數的是「分割出來的窗格」，不是 leaf。同一個分頁組裡的多個分頁都是
  // 各自獨立的 leaf，但畫面上只佔一個窗格 —— 直接數 leaf 會把背景分頁
  // 也算進去，於是「開一個臨時分頁量測」這個動作本身就會讓窗格數看起來
  // 從 1 變成 2，接著 setLeafCount(1) 就拋「不支援」。
  // leaf.parent 是該分頁組（WorkspaceTabs），數不重複的 parent 才是窗格數。
  const paneCount = () => evalJSON(
    '(()=>{const r=document.querySelector(".mod-root");' +
    'const ls=app.workspace.getLeavesOfType("markdown").filter(l=>r&&r.contains(l.containerEl));' +
    'const ps=new Set();for(const l of ls)if(l.parent)ps.add(l.parent);' +
    'return JSON.stringify({n:ps.size,leaves:ls.length});})()'
  ).n;

  const setLeafCount = (n, waitMs = 900) => {
    const before = paneCount();

    if (n === before) return { restore: () => {} };
    if (n < before) {
      throw new Error(
        `setLeafCount(${n}) 不支援縮減：目前有 ${before} 個窗格。` +
        `縮減得決定關掉哪一個，而那可能是使用者自己開的。`);
    }

    // splitActiveLeaf 在新版被移除，用 getLeaf("split") 並開同一個檔。
    // 分割前先把作用中窗格設回第一個 markdown 窗格 —— getLeaf("split") 是
    // 相對於作用中 leaf 分割的，不重設的話第 n 次會分割到第 n-1 次的產物上，
    // 得到巢狀而非並排的版面（畫面上仍是 n 格，但欄寬分配完全不同）。
    const need = n - before;
    const r = evalJSON(
      '(()=>{const r=document.querySelector(".mod-root");' +
      'const ls=app.workspace.getLeavesOfType("markdown").filter(l=>r&&r.contains(l.containerEl));' +
      'if(!ls.length)return JSON.stringify({err:"沒有可分割的 markdown 窗格"});' +
      'const f=ls[0].view.file;const arr=window.__kageSplitLeaves||[];' +
      `for(let i=0;i<${need};i++){app.workspace.setActiveLeaf(ls[0],{focus:false});` +
      'const l=app.workspace.getLeaf("split","vertical");arr.push(l);if(f)l.openFile(f);}' +
      'window.__kageSplitLeaves=arr;return JSON.stringify({ok:1,opened:arr.length});})()'
    );
    if (r.err) throw new Error(r.err);
    sleep(waitMs + need * 250);

    const after = paneCount();
    if (after !== n) {
      // 不當成錯誤中止：版面已經變了，硬拋會讓呼叫端跳過 restore。
      console.error(`⚠ 期望 ${n} 個窗格，實際 ${after} 個 —— 量到的版面與標示不符。`);
    }

    return {
      restore: () => {
        try {
          evalJSON('(()=>{const a=window.__kageSplitLeaves||[];' +
            'delete window.__kageSplitLeaves;' +
            'for(const l of a){try{l.detach()}catch(e){}}' +
            'return JSON.stringify({c:a.length});})()');
          sleep(400 + need * 150);
        } catch (e) { console.error(`⚠ 分割窗格未還原：${e.message}`); }
      },
    };
  };

  /**
   * 在主文區開一個指定 view type 的分頁並設為作用中，回傳 { close() }。
   *
   * 用途：驗第 2 條（跨畫面邊緣亮度一致）。捲動同一篇筆記只能證明「背景沒有
   * 跟著內容捲」，因為背景是 fixed 層，三張圖在建構上就是同一張。真正的
   * 「不同畫面之間一致」必須換掉畫面本身 —— 即換 view type。
   *
   * type 為 "empty" 時開空白新分頁（getLeaf 之後不 setViewState 即是 empty）；
   * 其餘走 setViewState({type})。graph / canvas / bases 都吃這條路。
   */
  const openViewType = (type, waitMs = 1600) => {
    const r = evalJSON(
      '(()=>{try{const l=app.workspace.getLeaf("tab");' +
      'window.__kageViewLeaf=l;' +
      `if(${JSON.stringify(type)}!=="empty")l.setViewState({type:${JSON.stringify(type)},active:true});` +
      'app.workspace.setActiveLeaf(l,{focus:true});' +
      'return JSON.stringify({ok:true});}' +
      'catch(e){return JSON.stringify({ok:false,reason:String(e&&e.message||e)})}})()'
    );
    if (!r.ok) throw new Error(`開 ${type} 分頁失敗：${r.reason}`);
    sleep(waitMs);

    // 開完再確認 DOM 上的 data-type 真的是要的那個。setViewState 對未安裝的
    // view type 不會拋錯，只是靜默留在 empty —— 那會讓「三種頁型」實際上量到
    // 三張一模一樣的空白頁，第 2 條又變回恆真。
    const got = evalJSON(
      '(()=>{const a=document.querySelector(".workspace-leaf.mod-active .workspace-leaf-content");' +
      'return JSON.stringify({type:a&&a.getAttribute("data-type")});})()'
    ).type;

    return {
      type: got,
      matched: got === type,
      close: () => {
        try {
          evalJSON('(()=>{const l=window.__kageViewLeaf;delete window.__kageViewLeaf;' +
            'if(l)l.detach();return JSON.stringify({c:1});})()');
          sleep(500);
        } catch (e) { console.error(`⚠ ${type} 分頁未關閉：${e.message}`); }
      },
    };
  };

  /**
   * 把作用中筆記捲到 frac（0=頂、0.5=中、1=底），回傳實際捲動位置。
   *
   * 回傳 scrollable=false 表示這篇筆記在此視窗高度下捲不動 —— 呼叫端
   * 必須把它當成「這格沒驗到」，不是「通過」。第 6.4 條要求三個位置各取
   * 一張，三張相同的圖不構成驗證。
   */
  const scrollTo = (frac, waitMs = 450) => {
    const r = evalJSON(
      '(()=>{const a=document.querySelector(".workspace-leaf.mod-active .workspace-leaf-content");' +
      'const s=a&&(a.querySelector(".cm-scroller")||a.querySelector(".markdown-preview-view"));' +
      'if(!s)return JSON.stringify({scrollable:false,reason:"找不到捲動容器"});' +
      'const max=s.scrollHeight-s.clientHeight;' +
      `s.scrollTop=max*${frac};` +
      'return JSON.stringify({scrollable:max>50,max:Math.round(max),top:Math.round(s.scrollTop)});})()'
    );
    sleep(waitMs);
    return r;
  };

  /** 把作用中窗格還給 markdown。不還原的話 probe-type 會量到欄寬 0px。 */
  const restoreActiveLeaf = () => {
    try {
      evalJSON(
        "JSON.stringify((()=>{const r=document.querySelector('.mod-root');" +
        "const ls=app.workspace.getLeavesOfType('markdown').filter(l=>r&&r.contains(l.containerEl));" +
        "if(ls.length)app.workspace.setActiveLeaf(ls[0],{focus:true});" +
        "return{restored:ls.length>0};})())");
      sleep(400);
    } catch (e) { console.error(`⚠ 作用中窗格未還原：${e.message}`); }
  };

  return { cli, evalRaw, evalJSON, runScript, cdp, capture, keepFramesAlive,
           ensureMarkdownLeaf, paneCount, setLeafCount, scrollTo, openViewType,
           restoreActiveLeaf };

}



/** 同步睡眠。CLI 呼叫是同步的，用子行程等比 Atomics.wait 好讀。 */
export const sleep = ms =>
  execFileSync(process.execPath, ['-e', `setTimeout(()=>{},${ms})`]);
