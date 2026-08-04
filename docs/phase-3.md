# Phase 3 — 排印

**狀態：關卡通過。**
關卡條件「行寬 45–75 拉丁字元跨字級成立」達成，7 個字級 × 8 個字族全過。
「中英雙層標示」（§1.6）經實作與實測後**由使用者裁決不移植**，理由見下文。

- 產出：`tools/probe-type.mjs`（修好呼叫端）、`tools/probe-dual.mjs`、本文件
- 環境：Obsidian on Windows 11 · 使用者字級 18px · 語系 zh-TW

---

## 這個 Phase 的實作在 Phase 1 就已經落地

PLAN.md §7 給 Phase 3 的內容是「字級階梯、中英雙層標示、`--file-line-width`」。
翻開 `src/20-typography.css` 會發現前兩項與第三項在 Phase 1 就寫完了：
字級階梯（em 制）、行寬 37em、語系分流、標題字距、結構性元素走無襯線。

**這不是遺漏，是階段邊界畫在了實作的中間。** Phase 1 的關卡是「清空外觀
字型設定時字族鏈回落到襯線」，為了驗那件事就得先把 `--font-text-theme`
那條鏈接通，而接通字族鏈的同一個檔案自然就把字級與行寬一起寫了 ——
拆成兩個檔案再合併，只是為了讓階段表好看。

所以 Phase 3 的工作實際上是**驗收**而非實作：把 Phase 1 當時只在一個
字族上量過的東西，擴到規格要求的完整範圍。

---

## 關卡：7 個字級 × 8 個字族

`--file-line-width: 37em`，判定採 ch（理由見 `probe-type.mjs` 檔頭：
把 §1.5 的「字元」讀成 ch，該節的兩句處方才彼此一致）。

跨字級（使用者字級 12–28px）：

| 字級 | 12 | 14 | 16 | 18 | 20 | 24 | 28 |
|------|----|----|----|----|----|----|----|
| 欄寬 px | 444 | 518 | 592 | 666 | 740 | 888 | 1036 |
| ch 字元 | 66.4 | 66.4 | 66.4 | 66.4 | 66.4 | 66.4 | 66.4 |
| 中文字 | 37 | 37 | 37 | 37 | 37 | 37 | 37 |

**字元數完全不隨字級變動** —— 那正是 em 制的目的，也是這一格的意義所在：
若哪天有人把階梯改回 px，這張表會立刻出現斜率。

跨字族（8 個候選襯線，判定用 ch）：

| 候選 | 最窄 | 最寬 | 判定 |
|------|------|------|------|
| 38em（§1.5 的中文值） | 61.9 | **76.0** | ✗ 拉丁越界 |
| **37em（出貨值）** | 60.3 | 74.0 | ✓ |
| 60ch（§1.5 的拉丁值） | 60.0 | 60.0 | ✓ |

37em 的最寬是 74.0（`ch = 0.5em` 的字族，含**通用 `serif`** —— 沒裝任何
具名字型的機器必定落在這裡），距離 75 的上限只剩 1.0 個字元。
規格寫的 38em 在同一批字族上是 76.0，**已經越界** —— Phase 1 選 37 而非
照抄 38 的理由，在完整字族表上得到了確證。

`60ch` 在定義上恆為 60，看起來更安全，但它的中文字數會隨字族浮動
（Georgia 上 36.8em、Times 上 30em），而 30em 低於 §1.5 的中文下限 28em
的餘裕更小。37em 是同時滿足兩個窗口且對中文更穩的選擇。

---

## 中英雙層標示：做得出來，但不該做（已撤回）

`spec/design.md` §1.6 定義了這一項：主導覽、分類、章節標題採
「中文主標 + 英文副標」，字級比約 3:1（30px / 11px），副標大寫、
`.28em` 字距、`--sans`、muted 色。

**規格能滿足一半，另一半 CSS 原理上做不到。** kit 的範例是手寫 HTML：

```html
<h2 class="section-title">材質與顆粒
  <span class="section-title__en">Material &amp; Grain</span></h2>
```

Obsidian 的使用者寫的是 `## 材質與顆粒`。純 CSS 變不出「Material &
Grain」這串字 —— 那是**內容**，需要知道譯名。考慮並否決的替代路徑：

- `::after` + `attr()` —— markdown 標題沒有任何屬性存得下譯名。
- CJK／拉丁自動分色 —— §1.6 要的是主從關係（3:1 字級），
  不是同級雙色；做出來會是另一件事，且看起來像做到了。

曾實作的處置：**提供 `.kage-en` class，讓要用的人在標題裡手寫一個 span。**

```markdown
## 材質與顆粒 <span class="kage-en">Material & Grain</span>
```

這個做法的前提是「inline HTML 的 class 會不會被 Obsidian 吃掉」，
用 `tools/probe-dual.mjs` 實測（非推測）：class 完整保留，
編輯模式（live preview）下 Obsidian 把它包成
`<span class="cm-html-embed">` 而 class 留在裡面。

樣式落地後量到的計算值（規格全部達標）：

| 項目 | §1.6 要求 | 實測 |
|---|---|---|
| 字級比 | 約 3:1 | 33.75px / 11.475px = **2.94:1** |
| 字距 | `.28em` | 3.213px（= .28 × 11.475）|
| 大寫 | uppercase | uppercase |
| 字族 | `--sans` | `"Helvetica Neue", Arial, "PingFang TC"…` |
| 色 | muted | `rgb(187,168,147)` = `--kage-text-muted-on-dark` |

比例寫 `0.34em` 而非 `0.333em`：em 制下後者會算出帶無限小數的 px，
而 Phase 2 才因為硬寫截斷的小數把顆粒抹平過一次。

### 撤回的理由（使用者裁決）

量測全過，但這一條仍然被撤掉了 —— 因為**達標的是樣式，不是這一條規格的
意圖**。§1.6 的雙層標示在 kit 那邊成立，是因為 kit 是純網頁：標題本來就是
作者手寫的 HTML，加一個副標 span 不增加任何負擔。Obsidian 的標題是使用者
的 markdown，`.kage-en` 等於要求每個想要副標的人在筆記裡寫 HTML ——
把網頁的寫法原封搬進筆記，換來一個裝飾性的排印效果。

**媒介不同，這一條不移植。** 這不是能力不足的妥協，是範圍決定：
`.kage-en` 已從 `src/20-typography.css` 移除，本節保留量測數據，
作為「這條路走過、走得通、但選擇不走」的紀錄。

---

## 工具層：一個會讓探針完全跑不起來的呼叫端失配

`probe-type.mjs` 開頭就崩：

```
TypeError: Cannot read properties of null (reading 'file')
    at ensureMarkdownLeaf (tools/lib/obs.mjs:110:33)
```

`ensureMarkdownLeaf` 在 Phase 2 從 `(file)` 改成解構的選項物件
`({ file = null, ... })`，好讓矩陣模式傳 `force` / `longest`。
`verify.mjs` 一起改了，`probe-type.mjs` 沒有 —— 它傳的 `FILE` 預設是
`null`，解構 `null` 直接拋錯。

值得記的不是這個 bug 本身，而是**它為什麼到 Phase 3 才被發現**：
Phase 2 全程只跑 `verify.mjs`，排印探針一次都沒跑過。改共用函式的簽章時，
沒跑到的呼叫端不會給任何回饋 —— 這在只有兩個呼叫端的專案裡靠記憶還撐得住，
再多幾個就撐不住了。

---

## 未解、留給後續階段

- **閱讀模式在 CDP 下量不到。** 這是工具層的限制，`.kage-en` 撤掉後
  仍然存在，後續階段（元件、chrome）只要需要驗閱讀模式就會再撞上：
  切到 preview 後 `view.getMode()` 確實回 `"preview"`，但
  `renderer.sizerEl` 永遠是空的（h1–h3 為 0）。試過 `setViewState`、
  `toggle-preview` 命令、`previewMode.rerender(true)`、
  `renderer.queueRender()`、`Page.bringToFront`，全部無效；
  `MarkdownRenderer` 離屏渲染則拿不到 API（`require("obsidian")` 只存在於
  插件沙箱，而這個 vault 零插件）。目前的替代是量編輯模式 ——
  它是較嚴格的那一側（inline HTML 會被包成 widget）—— 但那不等於驗過
  閱讀模式。若 Phase 4 的元件驗收需要真正的 `.markdown-rendered` DOM，
  這件事得先解決。
- **`--file-line-width` 在 readable line length 關閉時不生效** ——
  本階段重新量到：關閉後欄寬 666 → **1840px**（散文 212.6 字元／行）。
  這是 Phase 1 就記下的已知限制，仍待寫進 README（README 尚未存在）。
- **散文量法下窄字族的行寬超標**（37em 在通用 serif 上是 92.8 散文字元）。
  判準之爭而非實作缺陷：`60ch` 這個規格自己給的處方在散文量法下也是
  84.8，可見散文不是 §1.5 的預期量法。完整度量表在 `probe-type.mjs` 輸出。
