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

const header = `/* GENERATED — 由 tools/build.mjs 產出，請勿直接編輯。
   來源為本倉庫的 src/*.css，直接改這個檔會被下次 build 靜默蓋掉。

   ${THEME_NAME} v${manifest.version}
   設計語言與顆粒素材源自 kage-visual-kit。 */

/* 顆粒源：kage-visual-kit assets/grain-200.png
   200×200、8-bit 灰階、固定種子、mean 127.73 / SD 75.10。 */
body { --kage-grain-url: ${grainURI}; }
`;

const body = parts
  .map(f => `\n/* ═══ src/${f} ═══ */\n${readFileSync(join(SRC, f), 'utf8')}`)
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
