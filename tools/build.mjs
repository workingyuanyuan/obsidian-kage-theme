// build.mjs — 串接 src/*.css → theme.css，內嵌顆粒 base64。
//
// Obsidian 官方要求所有資源打包在主題內、不得載入遠端資源，
// 因此顆粒圖只能走 data URI。
//
// 用法：
//   node tools/build.mjs             只產出 theme.css
//   node tools/build.mjs --install   同時寫入 vault 的 themes/Kage/
//
// --install 的目標由 KAGE_VAULT 環境變數指定，或用 --vault=<path>。

import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'src');
const THEME_NAME = 'Kage';

const args = process.argv.slice(2);
const install = args.includes('--install');
const vaultArg = args.find(a => a.startsWith('--vault='))?.slice(8);

// 顆粒圖 → data URI。位元組層級可重現，不重新生成。
const grain = readFileSync(join(ROOT, 'assets', 'grain-200.png'));
const grainURI = `url("data:image/png;base64,${grain.toString('base64')}")`;

// 依檔名的數字前綴排序，串接順序即層級順序。
const parts = readdirSync(SRC).filter(f => f.endsWith('.css')).sort();
if (parts.length === 0) throw new Error('src/ 裡沒有任何 CSS');

const manifest = JSON.parse(readFileSync(join(ROOT, 'manifest.json'), 'utf8'));

const header = `/* ${THEME_NAME} v${manifest.version} — https://github.com/${
  manifest.authorUrl.split('/').pop()}/obsidian-kage-theme

   GENERATED. Built from src/*.css by tools/build.mjs; edits here are lost on
   the next build. Comments are stripped from this artefact — the reasoning
   behind every rule lives next to it in src/.

   Design language and grain asset ported from kage-visual-kit. See NOTICE.md.
   Grain: 200x200, 8-bit greyscale, fixed seed, mean 127.73 / SD 75.10. */

body { --kage-grain-url: ${grainURI}; }
`;

/**
 * 去掉註解。
 *
 * src/ 的註解是這個專案的主要文件 —— 每一條規則為什麼長這樣、踩過哪個坑，
 * 都寫在旁邊。但那些是給**讀原始碼的人**看的，而 theme.css 是給 Obsidian
 * 載入的產物：實測 120 KB 裡註解佔 56 KB（47%），比全部 CSS 規則還多，
 * 上架檢查因此報「檔案比建議值大」。註解留在 src/，產物不帶。
 *
 * 不用單純的 /\/\*.*?\*\//g：那會把字串內容裡的 "/*" 當成註解開頭。
 * 這裡逐字元掃，遇到引號就整段跳過。（顆粒的 base64 不含 `*`，
 * 所以它本身不會被誤判，但 content: "…" 之類的宣告將來可能會。）
 */
function stripComments(src) {
  let out = '', i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '"' || c === "'") {
      const q = c; out += c; i++;
      while (i < src.length && src[i] !== q) {
        if (src[i] === '\\') { out += src[i]; i++; }
        out += src[i]; i++;
      }
      out += src[i] ?? ''; i++;
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end === -1 ? src.length : end + 2;
      // 註解整段消失時，把它獨佔的那些空行也一起收掉
      while (/[ \t]/.test(src[i] ?? '')) i++;
      if (src[i] === '\n') i++;
      continue;
    }
    out += c; i++;
  }
  // 連續空行壓成一行，行尾空白去掉
  return out.replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n');
}

const body = parts
  .map(f => `\n/* ${f} */\n${stripComments(readFileSync(join(SRC, f), 'utf8'))}`)
  .join('\n');

const css = header + body;
const outPath = join(ROOT, 'theme.css');
writeFileSync(outPath, css, 'utf8');
console.log(`theme.css  ${parts.length} 個來源檔 · ${(css.length / 1024).toFixed(1)} KB`);
console.log(`           ${parts.join('  ')}`);

if (install) {
  const vault = vaultArg ?? process.env.KAGE_VAULT;
  if (!vault) {
    console.error('--install 需要 --vault=<path> 或 KAGE_VAULT 環境變數');
    process.exit(1);
  }
  // 資料夾名必須與 manifest.json 的 name 逐字相同，否則 Obsidian 不認。
  const dest = join(vault, '.obsidian', 'themes', THEME_NAME);
  mkdirSync(dest, { recursive: true });
  writeFileSync(join(dest, 'theme.css'), css, 'utf8');
  writeFileSync(join(dest, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log(`installed  ${dest}`);
}
