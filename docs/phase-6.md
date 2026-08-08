# Phase 6 — graph / canvas / bases 三種檢視的色彩

產出：`src/50-views.css`、`tools/probe-views.mjs`。

決策 9 把這三個檢視判為 **B 結構型**。B 級的「不套中央沉暗構圖、改用表面色加
顆粒層」在本主題**已經自動成立** —— 漏光畫在 `.app-container::before` 的單一
fixed 層（決策 4 視窗錨定），leaf 層級拿不到它（`10-background.css` 檔尾）。
所以本階段只處理顏色。

---

## 一、關卡的措辭照字面執行會判掉自己的調色盤

PLAN.md §7 把 Phase 6 寫成「色相不越出 18–30°」。實測各 token 的色相：

| token | 色相 | token | 色相 |
| --- | --- | --- | --- |
| `#eee4d5` 米白正文 | 36.0° | `#bba893` 次要文字 | 31.5° |
| `#e8dfcf` 內容紙張 | 38.4° | `#d8c8aa` 泛黃信紙 | 39.1° |
| `#6b7350` 狀態成功 | 73.7° | `#9a7433` 狀態警告 | 37.9° |
| `#9c4a3c` 狀態錯誤 | 8.8° | `#5c6b78` 狀態資訊 | 207.9° |

八個全在帶外，而八個全是規格明文指定的 —— 紙張色見指南 §5.2 調色盤，四個狀態色
見 §5.3「成功用低飽和橄欖綠，警告用暗赭黃，錯誤用低飽和磚紅，資訊用低飽和灰藍」。

18–30° 的正確出處是 §6.4 第 7 條，原文限定「**背景像素**色相僅落在 18–30° 或
180–192°，或飽和度 < 0.08」。那是背景層條款，不是全域調色盤條款；前景色由 §5.3 管。

**因此判準改成兩段式：**

1. 顏色出自 Kage 調色盤（`--kage-*` 的實際 RGB 三元組）→ 合格
2. 不在調色盤內 → 才要求 18–30° / 180–192°，或彩度 < 12

比對 RGB 時忽略 alpha —— §5.1 明文「同一橘棕色系以深淺、面積與**透明度**區分狀態」。

這是 Phase 4「先有結論再去規格裡找像是支持它的句子」那個病根的反面版本：
條款有前提句，抽掉前提就會拿它去否決規格自己的其他明文。

---

## 二、`.theme-dark` 遮蔽了三個強調色覆寫，而且完全沒有徵兆

**症狀**：graph 控制面板裡開啟狀態的切換開關是紫色，bases 工具列的 `is-active`
按鈕是 `#a68af9`。但 `30-components.css` 明明有
`body { --interactive-accent: var(--kage-accent-primary); }`。

**先被排除的假設**：`30-components.css` 原本推測成因是「使用者改過強調色時
Obsidian 寫成 body 的行內樣式，主題蓋不掉」。實測推翻 —— body 的行內自訂屬性
只有三個（`--zoom-factor`、`--font-text-size`、`--indent-size`），
`--accent-h` 與 `--interactive-accent` 都不在其中。

**真正的成因是特異性**。app.css 對同一個變數宣告了兩次：

```css
body        { --interactive-accent: var(--color-accent-1); }
.theme-dark { --interactive-accent: var(--color-accent);   }
```

`.theme-dark` 是 class（0,1,0），`body` 是型別選擇器（0,0,1）。主題在 `body`
的覆寫只和 app.css 的 `body` 那條打平、靠載入順序勝出，但打不過 `.theme-dark`。

這正是 Obsidian 官方主題指南那句話的實例：**「一般變數覆寫放 `body`，顏色覆寫放
`.theme-light` 或 `.theme-dark`」**。本主題把顏色覆寫都放 `body`，對絕大多數變數
沒問題（app.css 只在 `body` 宣告它們），只有 Obsidian 自己也放進 `.theme-dark`
的那幾個會靜默失效。

**範圍是可窮舉的**：主題在 `body` 宣告 163 個變數，Obsidian 在 `.theme-dark`
宣告 56 個，交集恰好三個：`--interactive-accent`、`--interactive-accent-hover`、
`--text-accent`。修正加在 `30-components.css` 的 `.theme-dark` 區塊。

淺色模式**沒有**預先寫 —— app.css 對 `.theme-light` 有同一組宣告，Phase 8 會撞到
一樣的問題，但淺色的強調色該用 `#a95d35` 還是 §5.3 指定給淺色表面的 `#7c4120`，
是 Phase 8 的決定。

---

## 三、視窗被蓋住 → rAF 停擺 → canvas 的檢查變成恆真

Windows 的 Chromium 有原生視窗遮蔽偵測。Obsidian 被其他視窗蓋住時
`document.visibilityState` 變成 `hidden`，**`requestAnimationFrame` 隨之停擺**。

canvas 的節點是虛擬化的：Obsidian 先建好 `nodeEl`，再由 rAF 驅動的那一輪把它掛進
DOM。rAF 不跑，節點就停在 `hasEl: true` / `inDoc: false`，DOM 上一個
`.canvas-node-container` 都沒有 —— 而「沒有節點」自然「沒有違規」。

實測同一份 canvas 檔：視窗露出時掃到 208 個元素，被蓋住時只有 89 個，**兩次都
不報錯**。

`Win32 SetForegroundWindow` 不可靠（背景行程沒有前景權限），而且會動使用者的桌面。
解法是 CDP：

```js
cdp('Page.setWebLifecycleState', { state: 'active' });
cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
```

不需要把視窗真的叫到前面。探針在開頭執行這兩條，然後**驗證 `document.hidden`
確實變成 false，沒變就中止**——這種狀態下的「通過」是恆真。

另外加了一條斷言：上色節點少於 6 個就判失敗。六個使用者色的檢查要成立，六個節點
必須真的在 DOM 上。

---

## 四、色彩字串不要自己解析（踩了兩次，兩次都靜默給出合理的錯數字）

第一版用 `/[\d.]+/g` 硬抓數字。遇到 `color-mix()` 的計算值
`color(srgb 0.662745 0.364706 0.207843 / 0.12)`，把 0–1 浮點當成 0–255，
`#a95d35` 讀成 `#010000` —— 而 `#010000` 剛好比中 `--kage-bg-base` (`#000000`)，
判定「合格」。

第二版加了 `color(srgb …)` 分支。遇到 Obsidian canvas 真正在用的
`oklch(0.509731 0.112636 31.2689 / 0.7)` 又掉回舊路徑，把 chroma 0.11 與
hue 31.27 當成 G、B，於是**六個暖色節點全部被報成色相 240° 的藍色違規**。

正解是讓瀏覽器做色彩空間轉換：canvas 2D 的輸出恆為 sRGB 位元組，不管來源是
oklch、oklab、lab、hwb 還是 color-mix。alpha 用兩次繪製（黑底、白底）反推。
`probe-comp.mjs` 早就是這樣做的，它在 callout 的 oklch 上踩過同一件事 ——
**同一個坑在同一個倉庫裡踩第二次，代價是三輪除錯。**

連帶要調的是調色盤比對容差：半透明色的原色由 `b[0]/a` 反推，8-bit 量化誤差被放大
`1/a` 倍。Obsidian 的 canvas 卡片底是 alpha 0.07，不確定度就是 ±14；固定用 ±1 會
讓每張卡片都比不中調色盤然後被報成違規。容差改成 `max(1, ceil(1/a))`。

---

## 五、graph 只能量像素，而反鋸齒要跟真違規分開

關聯圖畫在 `<canvas>` 上（pixi），節點顏色由 JS 初始化時讀走 CSS 變數再進 WebGL。
DOM 上沒有節點元素，`getComputedStyle` 完全看不到它們。因此 graph 走像素路徑：
截圖 → 裁 `.view-content` → 對有彩度的像素做色相直方圖。

附帶性質：**改了變數之後 graph 不會自己重畫**，探針每次都開新的 leaf。

允許區間不能只用 18–30°。graph 節點會被塗成 `--kage-paper-letter`（39.1°）與
`--kage-text-muted-on-dark`（31.5°），兩者都在帶外但都是判準 ① 的合格色。
所以允許區間 = 兩條規格帶 ∪ 每個調色盤色的色相 ±3°，合併後使用。

即使如此仍有 21 px（0.02%）落在 45–50°。那是兩個合法色相鄰時的反鋸齒 ——
**sRGB 線性內插不保持色相**，邊界會冒出中間色相；文字的次像素反鋸齒更明顯。

判準因此改成「侵蝕後」：只採計四鄰域中至少兩個鄰居也違規的像素。孤立點與一像素
寬的邊緣線會被侵蝕掉，實心色域的內部完好。實測乾淨版侵蝕後 0 px，注入綠色後
53778 → 53684（保留 99.8%）。

**負向測試判的是 `solid` 而不是 `bad`。** 若拿 `bad` 當判準，侵蝕寫錯而把真違規
一起吃掉時 `bad` 仍然很大、測試照樣通過，而關卡已經失效。

---

## 六、canvas 在 detach 時會存檔，把剛刪掉的檔案寫回來

探針的臨時 `.canvas` 一直留在 vault 裡。`app.vault.delete()` 從頭到尾沒報錯，
回傳也是成功，`getAbstractFileByPath` 卻仍查得到，檔案系統上也還在，`.trash` 裡沒有。

成因：canvas 檢視在 `detach()` 時會把畫布存回檔案。同一次呼叫裡「detach 然後刪檔」，
刪除確實執行，但那個待寫入的存檔隨後又把檔案寫了回來。

解法是拆成兩次呼叫、中間等 1.2 秒，**而且刪完回頭確認**——`delete()` 回傳成功
不代表檔案不見了。

順帶修掉同一段的另一個問題：原本寫成 `if(l)l.detach(); …刪檔…`，leaf 已經不在時
`detach()` 會拋，於是後面的刪檔整段不執行。`detach` 要單獨 try。

---

## 七、`CSSRuleList` / `StyleSheetList` 在這個 Electron 上不可迭代

用 `for (const r of sheet.cssRules)` 掃全部自訂屬性，掃到 **1 個**（實際有 1168 個），
而且不拋錯。改成索引迴圈 `for (let i = 0; i < list.length; i++)` 就正常。

這條記在探針的 `walkNames()` 旁邊，因為它的失敗方式是「靜默回傳幾乎空的結果」，
而不是任何看得出來的錯誤。

---

## 八、一筆已登記的既有偏離：`#8a7d6d`

判準是「顏色必須出自調色盤」。`#8a7d6d` 不在調色盤裡 —— 它是 `30-components.css`
直接寫死的 `--text-faint` 十六進位字面量，不是任何 `--kage-*` token，
kage-visual-kit 的 `tokens.json` 裡也查無此色。

它是 Phase 4 的既有決定，不是 Phase 6 引入的：`40-chrome.css` 有一整段在講它
（對比 3.83:1、chrome 全層禁止拿它當文字色、以及「改那個變數會波及正文層，
而 Phase 3/4 的驗收建立在既有值上」）。

因此**登記而不修改**，報表上是 ⚠ 不是 ✓。Phase 6 無權推翻另一個階段寫明理由的
決定，但也不該讓它從關卡下溜過去而不留痕跡。

要清掉它有兩條路，都不屬本階段：換成 `--kage-text-muted-on-dark`（faint 與 muted
會失去層級差），或正式收進 tokens 並在 kit 的 `tokens.json` 立案（等於替設計語言
新增一個色）。

出現位置：canvas 的 `svg.svg-icon.lucide-undo-2`（18 處）、bases 的
`.view-header-breadcrumb-separator`（1 處）。

---

## 對映表

| Obsidian 變數 | → | 依據 |
| --- | --- | --- |
| `--graph-node` | `--kage-text-muted-on-dark` | 數量最多，不該搶眼 |
| `--graph-text` | `--kage-text-on-dark` | §5.3 深色背景主文字 |
| `--graph-line` | `--kage-border-on-dark` | §5.3「邊框用低透明度米白」 |
| `--graph-node-tag` | `--kage-accent-secondary` | §5.2「導覽標記……限小面積高辨識度元件」 |
| `--graph-node-attachment` | `--kage-paper-letter` | 附件是文件，用信紙色 |
| `--graph-node-unresolved` | `--kage-dust` | 無彩、最不顯眼；「還不是實體」 |
| `--graph-node-focused` | `--kage-accent-hover` | §5.2「作用中項目」逐字命中 |
| `--canvas-color` | `--kage-border-on-dark` | 未指定顏色的卡片邊框 |
| `--canvas-card-label-color` | `--kage-text-muted-on-dark` | 原為 `#8a7d6d` |
| `--canvas-dot-pattern` | `--kage-hairline` | 退到材質層級 |
| `--canvas-color-1..6` | error / accent / warning / success / info / pressed | 四個對得上 §5.3 狀態色，其餘回暖色家族兩端 |
| `--bases-table-cell-background-selected` | `accent-primary` 12% 混合 | 原為 `hsl(258…)` 紫 |
| `--bases-table-header-background-hover` | `text-on-dark` 7% 混合 | 原為 `white` 6.7%，§5.3 禁純白 |
| `--bases-filter-input-background` | `--kage-surface-dark` | 原為中性灰 `#2e2e2e` |

六個使用者色刻意維持可區分 —— 它們是使用者手動指派的語意分類，全部壓成同一個
橘棕等於刪功能。§5.1 要的是「以明度差異區分」，不是「只剩一個顏色」。

---

## 驗收結果

```
node tools/probe-views.mjs         → A 0 違規 · B 0 違規（3 處已登記偏離）· C 侵蝕後 0 px
node tools/probe-views.mjs --neg   → A ✓ 抓到 · B ✓ 抓到 · C ✓ 抓到（53684 px 存活侵蝕）
```

回歸：

| 探針 | 結果 |
| --- | --- |
| `verify.mjs` | 7 / 7 ✓ |
| `probe-comp.mjs` | 0 違規，1 已登記偏離 ✓（exit 0）|
| `probe-type.mjs` | exit 0 ✓ —— 但**必須排在 `probe-comp.mjs` 之前**，見下 |
| `probe-chrome.mjs` | exit 1 —— 唯一違規仍是 `.mod-cta` 4.01，與 Phase 5 結束時相同。`.mod-cta` 的底色來自 `--kage-accent-primary` 而非 `--interactive-accent`，不受本階段的 `.theme-dark` 修正影響 |
| `lint-tokens.mjs` | 68 定義，引用全對應 ✓ |

### `probe-comp.mjs` 會弄髒工作區，害下一支探針假性失敗

排回歸時 `probe-type.mjs` 時好時壞。一開始判成「`--install` 之後的主題重載競態」
（phase-5.md §一 那條），**那個判斷是錯的** —— 隔離重跑 6/6 全過，反而在完整
序列裡穩定失敗。抓到失敗當下的輸出才看到真正的症狀：

```
字級    欄寬  正文字級     ch   ...
  12px       0      12      0   ✗拉丁 ✗中文
  ...                            0 / 7 個字級通過
```

**欄寬 0px** —— 正是 lesson 5 記過的那個症狀。三段對照可穩定重現：

| 順序 | `probe-type` |
| --- | --- |
| 單獨連跑兩次 | exit 0、exit 0 |
| `probe-comp` → `probe-type` | **exit 1** |
| `probe-views` → `probe-type` | exit 0 |

`probe-comp.mjs` 開臨時筆記、切 preview、刪檔、detach，但**沒有把作用中窗格交還
給某個 markdown leaf**。關鍵在於下一支探針怎麼找窗格：`ensureMarkdownLeaf` 只檢查
「`.mod-root` 裡有沒有 markdown leaf」——有就不開新的，**但也不會把它設為作用中**。
於是 probe-type 量的是那個非 markdown 的作用中窗格，`.cm-sizer` 寬度 0。

`probe-views.mjs` 每次量完都呼叫 `restoreActiveLeaf()`，所以第三列反而是「修好」的
——它把工作區還原成 probe-type 要的樣子。

**已修**：在 `probe-comp.mjs` 的 `finally` 補上同樣的還原，並把 `detach()` 單獨
包 try（它拋錯時後面的刪檔與還原整段都不會執行 —— 同形狀的 bug 在
`probe-views.mjs` 上讓臨時 `.canvas` 檔留在 vault 裡）。還原失敗時印警告，
不靜默。修正後的對照：

| 順序 | `probe-type` |
| --- | --- |
| 單獨連跑兩次 | exit 0、exit 0 |
| `probe-comp` → `probe-type` | exit 0 |
| `probe-comp` → `probe-views` → `probe-type` | exit 0 |

回歸不再受執行順序影響。
