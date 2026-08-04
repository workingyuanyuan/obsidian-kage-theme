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

export function makeCli(obsidian = resolveObsidian()) {
  const cli = (...argv) =>
    execFileSync(obsidian, argv, { encoding: 'utf8', maxBuffer: 1 << 28 });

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

  const cdp = (method, params) => {
    const argv = ['dev:cdp', `method=${method}`];
    if (params) argv.push(`params=${JSON.stringify(params)}`);
    return cli(...argv);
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
  const ensureMarkdownLeaf = (file = null, waitMs = 1200) => {
    const r = evalJSON(
      '(()=>{const r=document.querySelector(".mod-root");' +
      'const h=app.workspace.getLeavesOfType("markdown").filter(l=>r&&r.contains(l.containerEl));' +
      'if(h.length)return JSON.stringify({opened:false});' +
      `const f=${file ? `app.vault.getAbstractFileByPath(${JSON.stringify(file)})`
        : 'app.vault.getMarkdownFiles()[0]'};` +
      'if(!f)return JSON.stringify({opened:false,err:"vault 裡找不到 markdown 檔"});' +
      'const l=app.workspace.getLeaf("tab");window.__kageProbeLeaf=l;l.openFile(f);' +
      'return JSON.stringify({opened:true});})()'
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

  return { cli, evalRaw, evalJSON, runScript, cdp, ensureMarkdownLeaf };
}


/** 同步睡眠。CLI 呼叫是同步的，用子行程等比 Atomics.wait 好讀。 */
export const sleep = ms =>
  execFileSync(process.execPath, ['-e', `setTimeout(()=>{},${ms})`]);
