// tools/probe-chrome.mjs — Phase 5 chrome 層驗收探針
//
// 依據規格條款（權威來源）：
//   - spec/design.md：
//     - §1.1：字體堆疊（襯線為主；無襯線只做導覽、時間、序號、標籤這類結構性輔助）
//     - §3.1：圓角一律 1px（border-radius ≤ 2px）
//     - §3.2：選取狀態靠文字色、短線、底線或位置偏移表達，不得使用大型彩色膠囊背景
//     - §4.2：狀態訊號（選取狀態用強調色加底線或短線）
//   - spec/material.md：
//     - 不變量 2：每個畫面都必須覆蓋一層肉眼可辨識的細顆粒
//     - 不變量 3：顆粒不得用乘算類混合承載（一律 normal）
//     - 不變量 4：中央沉暗僅全幅影像/全頁背景套用
//     - 不變量 6：背景明度天花板 luma ≥ 48 的面積 < 4%
//     - §1.2：非全幅容器（側欄、面板）不套用中央沉暗構圖，只用表面色加顆粒層；捲動容器用 fixed 會錨到視窗而非容器
//     - §2.4：WCAG AA 小字級文字對比度 ≥ 4.5:1
//
// 本探針進行 Chrome 層（側欄、分頁列、狀態列、檔案樹、命令面板、設定 modal）6 項視覺規格驗收：
//   ① 側欄有顆粒層，且不套中央沉暗 (material.md §1.2, 不變量 2, 3, 4)
//   ② chrome 不得使用大型彩色膠囊背景 (design.md §3.1, §3.2, material.md §2.2)
//   ③ 所有 chrome 文字對比 ≥ 4.5:1 (material.md §2.4)

//   ④ 明度預算不被 chrome 撐爆（.mod-root 內 luma ≥ 48 面積 < 4%）(material.md 不變量 6)
//   ⑤ chrome 文字用無襯線 (design.md §1.1)
//   ⑥ 圓角一律 1px（border-radius ≤ 2px）(design.md §3.1)
//   ⑦ 佈局完整性：主題不得改變 chrome 版面（側欄/modal 頂部不得出現空白）
//   ⑧ 頂端錨定：工作區必須從視窗最頂端開始（抓「整體被下推」，⑦ 抓不到這類）
//

// 用法：node tools/probe-chrome.mjs

import { makeCli } from './lib/obs.mjs';

const { runScript } = makeCli();

const SCAN = `
(() => {
  const out = (o) => require("fs").writeFileSync(__OUT__, JSON.stringify(o), "utf8");
  try {
    // ── 色彩與 DOM 輔助工具 ──
    const cvs = document.createElement("canvas");
    cvs.width = cvs.height = 1;
    const cx = cvs.getContext("2d", { willReadFrequently: true });

    const parse = (s) => {
      s = String(s || "").trim();
      if (!s || s === "none" || s === "transparent") return { r:0, g:0, b:0, a:0 };
      const draw = (under) => {
        cx.globalCompositeOperation = "copy";
        cx.fillStyle = under;
        cx.fillRect(0, 0, 1, 1);
        cx.globalCompositeOperation = "source-over";
        cx.fillStyle = "#010203";
        cx.fillStyle = s;
        if (cx.fillStyle === "#010203") return null;
        cx.fillRect(0, 0, 1, 1);
        return cx.getImageData(0, 0, 1, 1).data;
      };
      const b = draw("#000"), w = draw("#fff");
      if (!b || !w) return null;
      const a = 1 - (w[0] - b[0]) / 255;
      if (a <= 0.002) return { r:0, g:0, b:0, a:0 };
      return { r: b[0]/a, g: b[1]/a, b: b[2]/a, a: +a.toFixed(4) };
    };

    const over = (src, dst) => ({
      r: src.r * src.a + dst.r * (1 - src.a),
      g: src.g * src.a + dst.g * (1 - src.a),
      b: src.b * src.a + dst.b * (1 - src.a),
      a: 1,
    });

    // 合成鏈的底色必須跟著介質換。拿 #0d0d0d 去接紙張模式的深色墨，
    // 量出來是 1.26:1 而畫面上是深墨寫在米白紙上 —— 那不是低對比，是量錯底。
    // 兩個值都取疊完顆粒後的合成值（推導見 spec/light.md §2）。
    const BASE = document.body.classList.contains("theme-light")
      ? { r:228, g:220, b:207, a:1 }    // #f0e8da 疊 multiply 顆粒
      : { r:13,  g:13,  b:13,  a:1 };   // #000000 疊 normal 顆粒
    const effBg = (el) => {
      const stack = [];
      let n = el;
      while (n && n !== document.documentElement) {
        const c = parse(getComputedStyle(n).backgroundColor);
        if (c && c.a > 0) { stack.push(c); if (c.a === 1) break; }
        n = n.parentElement;
      }
      let acc = BASE;
      for (let i = stack.length - 1; i >= 0; i--) acc = over(stack[i], acc);
      return acc;
    };

    const lum = (c) => {
      const f = (v) => { v /= 255; return v <= 0.03928 ? v/12.92 : Math.pow((v+0.055)/1.055, 2.4); };
      return 0.2126*f(c.r) + 0.7152*f(c.g) + 0.0722*f(c.b);
    };

    const ratio = (a, b) => {
      const l1 = lum(a), l2 = lum(b);
      return (Math.max(l1,l2) + 0.05) / (Math.min(l1,l2) + 0.05);
    };

    const hex = (c) => "#" + [c.r,c.g,c.b].map(v =>
      Math.round(v).toString(16).padStart(2,"0")).join("");

    // sRGB Luma (0-255) 計算 (material.md 不變量 6：luma = 0.299R + 0.587G + 0.114B)
    const calcLuma255 = (c) => 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;

    // ── 階段 1：開啟命令面板與 Setting Modal ──
    let openedCmd = false;
    let openedSetting = false;

    // 嘗試開啟命令面板
    try {
      app.commands.executeCommandById('command-palette:open');
      openedCmd = !!document.querySelector('.prompt');
    } catch(e) {}

    // 嘗試開啟設定 Modal
    const origShouldUsePopout = app.setting ? app.setting.shouldUsePopout : null;
    try {
      if (app.setting) {
        app.setting.shouldUsePopout = () => false;
        app.setting.open();
        if (app.setting.openTabById) app.setting.openTabById('appearance');
        openedSetting = !!document.querySelector('.modal');
      }
    } catch(e) {}

    // ── 檢查 ①：側欄顆粒層與中央沉暗 (material.md §1.2, 不變量 2, 3, 4) ──
    const checkSidebar = (sel, name) => {
      const el = document.querySelector(sel);
      if (!el) return { name, sel, found: false };

      let hasGrain = false;
      let mixMode = 'normal';
      let pos = 'static';
      let hasRadialGrad = false;

      const inspectBG = (cs) => {
        const bgImg = cs.backgroundImage || '';
        if (bgImg && bgImg !== 'none') {
          if (/radial-gradient/i.test(bgImg)) hasRadialGrad = true;
          if (/grain|noise|url|gradient/i.test(bgImg)) {
            hasGrain = true;
            if (cs.mixBlendMode && cs.mixBlendMode !== 'normal') mixMode = cs.mixBlendMode;
            if (cs.position) pos = cs.position;
          }
        }
      };

      inspectBG(getComputedStyle(el));
      inspectBG(getComputedStyle(el, '::after'));
      inspectBG(getComputedStyle(el, '::before'));

      const subContainers = el.querySelectorAll('.workspace-ribbon, .nav-files-container, .sidebar-toggle-button');
      for (const sub of subContainers) {
        inspectBG(getComputedStyle(sub));
        inspectBG(getComputedStyle(sub, '::after'));
        inspectBG(getComputedStyle(sub, '::before'));
      }

      const mixOk = mixMode === 'normal';
      const posOk = pos !== 'fixed';
      const noRadial = !hasRadialGrad;

      const ok = hasGrain && mixOk && posOk && noRadial;

      const reasons = [];
      if (!hasGrain) reasons.push('缺少顆粒層(background-image)');
      if (!mixOk) reasons.push(\`mix-blend-mode為 \${mixMode} (須為 normal)\`);
      if (!posOk) reasons.push(\`position為 \${pos} (須非 fixed)\`);
      if (!noRadial) reasons.push('出現 radial-gradient 中央沉暗層');

      return {
        name, sel, found: true, ok,
        hasGrain, mixMode, pos, hasRadialGrad,
        reasons
      };
    };

    const sidebars = [
      checkSidebar('.workspace-split.mod-left-split', '左側欄'),
      checkSidebar('.workspace-split.mod-right-split', '右側欄'),
    ];

    // ── 檢查 ②：選取/作用中項目膠囊背景 (design.md §3.1, §3.2, material.md §2.2) ──
    const ACTIVE_TARGETS = [
      ['分頁頁籤(is-active)', '.workspace-tab-header.is-active'],
      ['檔案樹項目(is-active)', '.nav-file-title.is-active, .tree-item-self.is-active'],
      ['命令面板選取項', '.suggestion-item.is-selected'],
      ['設定 Modal 選取頁籤', '.vertical-tab-nav-item.is-active'],
    ];

    const checkCapsule = (label, sel) => {
      const el = document.querySelector(sel);
      if (!el) return { label, sel, found: false };

      const cs = getComputedStyle(el);
      const bg = parse(cs.backgroundColor);
      const alpha = bg ? bg.a : 0;

      const parseRadius = (v) => parseFloat(v) || 0;
      const rTL = parseRadius(cs.borderTopLeftRadius);
      const rTR = parseRadius(cs.borderTopRightRadius);
      const rBL = parseRadius(cs.borderBottomLeftRadius);
      const rBR = parseRadius(cs.borderBottomRightRadius);
      const maxRadius = Math.max(rTL, rTR, rBL, rBR);
      const radiusOk = maxRadius <= 2;

      const rect = el.getBoundingClientRect();
      const area = rect.width * rect.height;
      const isCapsuleBG = alpha > 0.08 && area > 50;

      const bL = parseFloat(cs.borderLeftWidth) || 0;
      const bB = parseFloat(cs.borderBottomWidth) || 0;
      const bT = parseFloat(cs.borderTopWidth) || 0;
      const bR = parseFloat(cs.borderRightWidth) || 0;
      const hasBorderSignal = (bL > 0 || bB > 0 || bT > 0 || bR > 0);
      const hasUnderline = /underline/.test(cs.textDecorationLine);

      const beforeCS = getComputedStyle(el, '::before');
      const afterCS = getComputedStyle(el, '::after');
      const hasPseudoSignal = (beforeCS.content !== 'none' && beforeCS.content !== '') ||
                              (afterCS.content !== 'none' && afterCS.content !== '');

      const weight = parseInt(cs.fontWeight, 10) || 400;
      const hasWeightSignal = weight >= 600;

      const hasStructuralSignal = hasBorderSignal || hasUnderline || hasPseudoSignal || hasWeightSignal;

      const ok = radiusOk && !isCapsuleBG && hasStructuralSignal;

      const reasons = [];
      if (!radiusOk) reasons.push(\`圓角 \${maxRadius}px > 2px\`);
      if (isCapsuleBG) reasons.push(\`不透明背景(alpha=\${alpha})為彩色膠囊\`);
      if (!hasStructuralSignal) reasons.push('缺乏結構訊號(無底線/短線/邊框/標記/字重加重)');

      return {
        label, sel, found: true, ok,
        maxRadius, alpha, area: Math.round(area),
        hasStructuralSignal, isCapsuleBG, radiusOk,
        reasons
      };
    };

    const capsuleResults = ACTIVE_TARGETS.map(([l, s]) => checkCapsule(l, s));

    // ── 檢查 ③：文字對比度 ≥ 4.5:1 (material.md §2.4) ──
    //
    // 掃描範圍用 .modal-container / .modal 等容器，會連帶掃到「開在 chrome 容器裡、
    // 但不歸 chrome 層管」的東西。實測有兩筆固定出現，兩筆都不是本層引入的：
    //
    //   .mod-cta（4.01）—— 米白字配 #a95d35 底。design.md §3.1 的參考實作
    //     逐字寫著 .btn-primary { background:accent-primary; color:text-on-accent }，
    //     這個組合是規格自己指定的。material.md §2.4 管的是「深色背景上的橘棕
    //     *文字*」，方向相反，射程不及於此。屬元件層（30-components.css）。
    //
    //   .search-result-file-matched-text（4.27）—— 搜尋命中高亮的黃底。
    //     來自 Obsidian 內建的 --text-highlight-bg，同樣不在 chrome 層。
    //
    // 兩筆都照實印出、不做白名單 —— 探針的職責是如實回報，
    // 「這筆該不該算」是人看報表時的判斷，寫進程式就變成了掩蓋。

    const CHROME_SELECTION = [
      '.mod-left-split',
      '.mod-right-split',
      '.workspace-ribbon',
      '.workspace-tab-header-container',
      '.status-bar',
      '.prompt',
      '.modal-container',
      '.modal'
    ].join(', ');

    const contrastViolations = [];
    const chromeEls = document.querySelectorAll(CHROME_SELECTION);

    for (const container of chromeEls) {
      const allTexts = container.querySelectorAll('*');
      for (const el of allTexts) {
        if (!el.textContent || !el.textContent.trim()) continue;
        if (el.children.length && [...el.childNodes].every(n => n.nodeType !== 3 || !n.textContent.trim())) continue;

        const cs = getComputedStyle(el);
        const c0 = parse(cs.color);
        if (!c0 || c0.a === 0) continue;

        const fs = parseFloat(cs.fontSize);
        const bold = parseInt(cs.fontWeight, 10) >= 700;
        if (fs >= 24 || (bold && fs >= 18.66)) continue;

        const bg = effBg(el);
        const c = c0.a < 1 ? over(c0, bg) : c0;
        const cr = ratio(c, bg);

        if (cr < 4.5) {
          contrastViolations.push({
            tag: el.tagName.toLowerCase(),
            cls: (el.className || '').toString().trim().slice(0, 50),
            text: el.textContent.trim().slice(0, 20),
            fontSize: +fs.toFixed(1),
            color: hex(c),
            bg: hex(bg),
            contrast: +cr.toFixed(2),
            container: (container.className || container.tagName).toString().slice(0, 30)
          });
        }
      }
    }

    const dedupeContrast = (arr) => {
      const seen = new Set();
      return arr.filter(v => {
        const k = v.tag + '|' + v.cls + '|' + v.color + '|' + v.contrast;
        if (seen.has(k)) return false;
        seen.add(k); return true;
      });
    };
    const contrastResults = dedupeContrast(contrastViolations);

    // ── 檢查 ④：.mod-root 內 luma ≥ 48 面積預算 (< 4%) (material.md 不變量 6) ──
    const modRoot = document.querySelector('.mod-root');
    let lumaBudgetResult = null;

    if (modRoot) {
      const rootRect = modRoot.getBoundingClientRect();
      const totalRootArea = rootRect.width * rootRect.height;

      const allRootEls = modRoot.querySelectorAll('*');
      let highLumaArea = 0;
      const highLumaEls = [];

      for (const el of allRootEls) {
        const cs = getComputedStyle(el);
        const bg = parse(cs.backgroundColor);
        if (!bg || bg.a < 0.5) continue;

        const effectiveBg = effBg(el);
        const luma = calcLuma255(effectiveBg);

        if (luma >= 48) {
          let parentHasHighLuma = false;
          let p = el.parentElement;
          while (p && p !== modRoot) {
            const pBg = parse(getComputedStyle(p).backgroundColor);
            if (pBg && pBg.a >= 0.5 && calcLuma255(effBg(p)) >= 48) {
              parentHasHighLuma = true;
              break;
            }
            p = p.parentElement;
          }

          if (!parentHasHighLuma) {
            const r = el.getBoundingClientRect();
            const elArea = r.width * r.height;
            if (elArea > 0) {
              highLumaArea += elArea;
              highLumaEls.push({
                tag: el.tagName.toLowerCase(),
                cls: (el.className || '').toString().trim().slice(0, 50),
                luma: +luma.toFixed(1),
                area: Math.round(elArea)
              });
            }
          }
        }
      }

      const ratioPct = totalRootArea > 0 ? (highLumaArea / totalRootArea) * 100 : 0;
      const ok = ratioPct <= 4.0;

      lumaBudgetResult = {
        found: true,
        rootArea: Math.round(totalRootArea),
        highLumaArea: Math.round(highLumaArea),
        ratioPct: +ratioPct.toFixed(2),
        ok,
        highLumaEls: highLumaEls.slice(0, 10)
      };
    } else {
      lumaBudgetResult = { found: false };
    }

    // ── 檢查 ⑤：chrome 文字無襯線字族 (design.md §1.1) ──
    const FONT_TARGETS = [
      ['分頁標題', '.workspace-tab-header-inner-title'],
      ['狀態列項目', '.status-bar-item'],
      ['檔案樹項目', '.nav-file-title, .tree-item-self'],
      ['命令面板選項', '.suggestion-item'],
      ['設定 Modal 頁籤', '.vertical-tab-nav-item'],
    ];

    const checkFont = (label, sel) => {
      const el = document.querySelector(sel);
      if (!el) return { label, sel, found: false };

      const cs = getComputedStyle(el);
      const ff = cs.fontFamily || '';
      const firstFont = ff.split(',')[0].replace(/['"]/g, '').trim();

      const isSerif = /serif|noto serif|source han serif|songti|pmingliu|georgia/i.test(firstFont);
      const ok = !isSerif;

      return {
        label, sel, found: true, ok,
        fontFamily: ff.slice(0, 60), firstFont,
        isSerif
      };
    };

    const fontResults = FONT_TARGETS.map(([l, s]) => checkFont(l, s));

    // ── 檢查 ⑥：圓角一律 1px (border-radius ≤ 2px) (design.md §3.1) ──
    const RADIUS_TARGETS = [
      ['左側欄', '.workspace-split.mod-left-split'],
      ['右側欄', '.workspace-split.mod-right-split'],
      ['分頁頁籤', '.workspace-tab-header'],
      ['狀態列項目', '.status-bar-item'],
      ['檔案樹項目', '.nav-file-title, .tree-item-self'],
      ['命令面板容器', '.prompt'],
      ['命令面板選項', '.suggestion-item'],
      ['設定 Modal', '.modal'],
      ['設定 Modal 選項', '.setting-item'],
    ];

    const checkRadius = (label, sel) => {
      const el = document.querySelector(sel);
      if (!el) return { label, sel, found: false };

      const cs = getComputedStyle(el);
      const parseRadius = (v) => parseFloat(v) || 0;
      const rTL = parseRadius(cs.borderTopLeftRadius);
      const rTR = parseRadius(cs.borderTopRightRadius);
      const rBL = parseRadius(cs.borderBottomLeftRadius);
      const rBR = parseRadius(cs.borderBottomRightRadius);
      const maxR = Math.max(rTL, rTR, rBL, rBR);
      const ok = maxR <= 2;

      return {
        label, sel, found: true, ok,
        maxRadius: maxR,
        val: cs.borderRadius
      };
    };

    const radiusResults = RADIUS_TARGETS.map(([l, s]) => checkRadius(l, s));

    // ── 檢查 ⑦：佈局完整性 —— 主題不得改變 chrome 的版面配置 ──
    //
    // 這條是事後補的。前六條全過的那一版，側欄與設定 modal 頂部都有一大片空白：
    // 顆粒層的初版寫法附帶了 ".mod-left-split > * { position: relative }"，
    // 把原本 absolute 的 hr.workspace-leaf-resize-handle 拉回正常流，

    // 它帶著 flex-grow: 1，於是在 flex column 裡分走一整份高度（實測 685px），
    // 把整個檔案樹擠到下半部。
    //
    // 前六條全是「顏色、字體、圓角」這類**表面屬性**，沒有一條看版面，
    // 所以缺陷再明顯也不會被判成違規 —— 那是判準的漏洞，不只是 CSS 的錯。
    //
    // 判準：容器內第一塊實質內容必須貼齊容器頂端。容差 4px 吸收 border 與
    // 既有 padding；真正的缺陷是好幾百 px，不會卡在容差邊緣。
    const LAYOUT_TARGETS = [
      ['左側欄', '.workspace-split.mod-left-split', '.workspace-tabs'],
      ['右側欄', '.workspace-split.mod-right-split', '.workspace-tabs'],
      ['設定 Modal', '.modal', '.modal-content, .vertical-tab-header'],
    ];

    const checkLayout = (label, containerSel, contentSel) => {
      const el = document.querySelector(containerSel);
      if (!el) return { label, found: false };
      const content = el.querySelector(contentSel);
      if (!content) return { label, found: true, noContent: true };
      const gap = Math.round(content.getBoundingClientRect().top
                             - el.getBoundingClientRect().top);
      // 一併記下被拉進正常流的 absolute 子元素 —— 那是這類缺陷的直接成因，
      // 報表指出「誰佔了位置」比只說「有空白」更容易修。
      const intruders = [...el.children]
        .filter(k => {
          const cs = getComputedStyle(k);
          const h = k.getBoundingClientRect().height;
          return cs.position !== 'absolute' && cs.flexGrow !== '0'
                 && h > 40 && /resize-handle|close-button/.test(k.className || '');
        })
        .map(k => (k.className || '').toString().slice(0, 40));
      return { label, found: true, gap, intruders, pass: gap <= 4 };
    };

    const layoutResults = LAYOUT_TARGETS.map(([l, c, k]) => checkLayout(l, c, k));

    // ── 檢查 ⑧：頂端錨定 —— 工作區必須從視窗最頂端開始 ──
    //
    // 這條也是事後補的，而且是⑦漏掉之後才補的：⑦ 上線後，使用者仍回報
    // 頂部有空白。原因是 ⑦ 量的是「容器頂端 → 內部第一塊內容」的相對距離，
    // 當**整個容器連同內容一起被往下推**時，那個相對距離仍然是 0。
    //
    // 實際缺陷：10-background.css 為了讓前景蓋過背景層，對 .titlebar 下了
    // position: relative。Obsidian 的 titlebar 原生是 fixed（z-index 30，
    // 本來就在背景之上，那條規則整個是多餘的），改成 relative 後它開始佔位，
    // 把分頁列、側欄、狀態列連同整個工作區一起下推 39px。
    // ⑦ 對此完全沉默：分頁列相對它父層仍然貼齊。
    //
    // 教訓：量「相對距離」抓不到「整體位移」。要抓得到，判準必須錨在
    // 一個不會跟著移動的參考點 —— 這裡用視窗座標系（rect.top 相對 viewport）。
    const ANCHOR_TARGETS = [
      ['主區分頁列', '.mod-root .workspace-tab-header-container'],
      ['左側欄分頁列', '.mod-left-split .workspace-tab-header-container'],
      ['工作區', '.workspace'],
    ];
    const anchorResults = ANCHOR_TARGETS.map(([label, sel]) => {
      const el = document.querySelector(sel);
      if (!el) return { label, found: false };
      const top = Math.round(el.getBoundingClientRect().top);
      return { label, found: true, top, pass: top <= 4 };
    });
    // 一併回報 titlebar 的定位方式：它是這類缺陷最可能的來源，
    // 一旦不是 fixed/absolute 就代表它開始佔位了。
    const tbEl = document.querySelector('.titlebar');
    const titlebarPos = tbEl ? getComputedStyle(tbEl).position : null;



    // ── 清除/關閉開過的 Modal ──
    try {
      const cp = app.internalPlugins ? app.internalPlugins.getPluginById('command-palette') : null;
      if (cp && cp.instance && cp.instance.modal && cp.instance.modal.close) {
        cp.instance.modal.close();
      }
    } catch(e) {}

    try {
      if (app.setting) {
        app.setting.close();
        if (origShouldUsePopout !== null) {
          app.setting.shouldUsePopout = origShouldUsePopout;
        }
      }
    } catch(e) {}

    // 收尾：把作用中窗格還原成 .mod-root 裡的 markdown。
    // 本探針會開命令面板與設定 modal，關掉之後作用中窗格可能停在 graph 之類的
    // 非 markdown 檢視；acceptance.md 的「量測工具前提二」說得很清楚 ——
    // probe-type.mjs 量的是 .cm-sizer，作用中窗格不是 markdown 就會量到欄寬 0、
    // 報成 0/7。那不是排印壞了，是前一個工具留下的殘留狀態。
    // 實測踩過一次：連跑三次都穩定 0/7，切回 markdown 立刻恢復 5/7。
    try {
      let picked = null;
      app.workspace.iterateAllLeaves(leaf => {
        if (picked) return;
        if (leaf.view && leaf.view.getViewType() === 'markdown'
            && leaf.containerEl.closest('.mod-root')) {
          picked = leaf;
        }
      });
      if (picked) app.workspace.setActiveLeaf(picked, { focus: true });
    } catch(e) {}


    out({
      ok: true,
      openedCmd,
      openedSetting,
      sidebars,
      capsuleResults,
      contrastResults,
      lumaBudgetResult,
      fontResults,
      radiusResults,
      layoutResults,
      anchorResults,
      titlebarPos
    });



  } catch(e) {
    out({ ok: false, reason: String(e && e.stack || e) });
  }
})();
`;

const pad = (v, n) => String(v).padEnd(n);
const padS = (v, n) => String(v).padStart(n);

let hasViolation = false;

try {
  const res = runScript(SCAN);

  console.log('════════════════════════════════════════════════════════════════════════════════');
  console.log('                 Obsidian 主題 Kage — Phase 5 Chrome 層驗收探針報告');
  console.log('════════════════════════════════════════════════════════════════════════════════\n');

  if (!res || !res.ok) {
    console.error(`✗ 探針執行失敗：${res ? res.reason : '未取得結果'}`);
    process.exitCode = 1;
    process.exit();
  }

  // 介面開啟狀態說明
  console.log('【動態介面開啟狀態】');
  console.log(`  - 命令面板 (.prompt):    ${res.openedCmd ? '✓ 已開啟並驗證' : '⚠ 未能開啟，未驗證'}`);
  console.log(`  - 設定 Modal (.modal):   ${res.openedSetting ? '✓ 已開啟並驗證' : '⚠ 未能開啟，未驗證'}\n`);

  // ① 側欄顆粒層與中央沉暗檢查
  console.log('① 側欄顆粒層與中央沉暗檢查 (material.md §1.2, 不變量 2, 3, 4)');
  console.log('--------------------------------------------------------------------------------');
  console.log('側欄       狀態      顆粒層   混合模式   定位      中央沉暗   判定');
  for (const s of res.sidebars) {
    if (!s.found) {
      console.log(`${pad(s.name, 10)} 找不到   —        —          —         —          ⚠ 未能開啟，未驗證`);
      continue;
    }
    const state = s.ok ? '✓ 合格' : '✗ 違規';
    if (!s.ok) hasViolation = true;
    console.log(`${pad(s.name, 10)}${pad('已找到', 9)}` +
      `${pad(s.hasGrain ? '有' : '無', 8)}` +
      `${pad(s.mixMode, 10)}` +
      `${pad(s.pos, 9)}` +
      `${pad(s.hasRadialGrad ? '有(違規)' : '無', 10)}` +
      `${state}`);
    if (!s.ok && s.reasons.length) {
      console.log(`           └─ 原因: ${s.reasons.join(', ')}`);
    }
  }
  console.log('');

  // ② Chrome 大型彩色膠囊背景檢查
  console.log('② Chrome 選取態大型彩色膠囊背景檢查 (design.md §3.1, §3.2, material.md §2.2)');
  console.log('--------------------------------------------------------------------------------');
  console.log('項目                圓角   Alpha   面積(px²)   結構訊號   判定');
  for (const c of res.capsuleResults) {
    if (!c.found) {
      console.log(`${pad(c.label, 18)}—      —       —           —          ⚠ 未能開啟，未驗證`);
      continue;
    }
    const state = c.ok ? '✓ 合格' : '✗ 違規';
    if (!c.ok) hasViolation = true;
    console.log(`${pad(c.label, 18)}` +
      `${padS(c.maxRadius + 'px', 5)}  ` +
      `${padS(c.alpha, 5)}   ` +
      `${padS(c.area, 8)}    ` +
      `${pad(c.hasStructuralSignal ? '有' : '無', 8)}   ` +
      `${state}`);
    if (!c.ok && c.reasons.length) {
      console.log(`                   └─ 原因: ${c.reasons.join(', ')}`);
    }
  }
  console.log('');

  // ③ Chrome 文字對比度檢查
  console.log('③ Chrome 所有文字對比度檢查 (≥ 4.5:1) (material.md §2.4)');

  console.log('--------------------------------------------------------------------------------');
  if (res.contrastResults.length === 0) {
    console.log('✓ Chrome 層沒有發現低於 4.5:1 的小字級文字');
  } else {
    hasViolation = true;
    console.log('標籤   元素 / Class                           文字        字級  前景色    背景色    對比度   判定');
    for (const v of res.contrastResults) {
      console.log(`${pad('<' + v.tag + '>', 6)} ${pad('.' + (v.cls || '(無)'), 38)} ` +
        `${pad('"' + v.text + '"', 10)} ${padS(v.fontSize + 'px', 5)} ` +
        `${pad(v.color, 8)} ${pad(v.bg, 8)} ${padS(v.contrast, 6)}  ✗ 違規(需 4.5)`);
    }
  }
  console.log('');

  // ④ 明度預算檢查 (.mod-root 內 luma ≥ 48 面積 < 4%)
  console.log('④ 明度預算檢查 (.mod-root 內 luma ≥ 48 面積 < 4%) (material.md 不變量 6)');
  console.log('--------------------------------------------------------------------------------');
  const lb = res.lumaBudgetResult;
  if (!lb || !lb.found) {
    console.log('⚠ 找不到 .mod-root 容器，未能驗證明度預算');
  } else {
    if (!lb.ok) hasViolation = true;
    const state = lb.ok ? '✓ 合格' : '✗ 違規';
    console.log(`.mod-root 總面積: ${lb.rootArea} px² | 高明度(luma≥48)面積: ${lb.highLumaArea} px²`);
    console.log(`高明度面積佔比: ${lb.ratioPct}% (門檻 < 4.00%) — 判定: ${state}`);
    if (lb.highLumaEls && lb.highLumaEls.length > 0) {
      console.log('  高明度元素清單 (前 10 項):');
      for (const el of lb.highLumaEls) {
        console.log(`    - <${el.tag}> .${el.cls || '(無)'} (luma=${el.luma}, 面積=${el.area} px²)`);
      }
    }
  }
  console.log('');

  // ⑤ Chrome 文字無襯線字族檢查 (警告級)
  console.log('⑤ Chrome 文字無襯線字族檢查 (警告級) (design.md §1.1)');
  console.log('--------------------------------------------------------------------------------');
  console.log('項目                第一順位字型                                判定');
  for (const f of res.fontResults) {
    if (!f.found) {
      console.log(`${pad(f.label, 18)}—                                           ⚠ 未能開啟，未驗證`);
      continue;
    }
    // 注意：按 Prompt 指示，此項列為警告而非違規
    const state = f.ok ? '✓ 合格' : '⚠ 警告(使用襯線字型)';
    console.log(`${pad(f.label, 18)}${pad('"' + f.firstFont + '"', 42)}${state}`);
  }
  console.log('');

  // ⑥ Chrome 圓角一律 1px 檢查
  console.log('⑥ Chrome 圓角一律 1px 檢查 (border-radius ≤ 2px) (design.md §3.1)');
  console.log('--------------------------------------------------------------------------------');
  console.log('項目                最大圓角  計算值              判定');
  for (const r of res.radiusResults) {
    if (!r.found) {
      console.log(`${pad(r.label, 18)}—         —                   ⚠ 未能開啟，未驗證`);
      continue;
    }
    const state = r.ok ? '✓ 合格' : '✗ 違規';
    if (!r.ok) hasViolation = true;
    console.log(`${pad(r.label, 18)}${padS(r.maxRadius + 'px', 6)}    ${pad(r.val, 18)}${state}`);
  }
  console.log('');

  // ⑦ 佈局完整性檢查
  console.log('⑦ 佈局完整性檢查 (容器頂端不得出現空白；主題不改版面)');
  console.log('--------------------------------------------------------------------------------');
  console.log('容器                頂端間距  判定');
  for (const l of (res.layoutResults || [])) {
    if (!l.found) {
      console.log(`${pad(l.label, 18)}—         ⚠ 找不到容器，未驗證`);
      continue;
    }
    if (l.noContent) {
      console.log(`${pad(l.label, 18)}—         ⚠ 找不到內容元素，未驗證`);
      continue;
    }
    const state = l.pass ? '✓ 合格' : '✗ 違規';
    if (!l.pass) hasViolation = true;
    console.log(`${pad(l.label, 18)}${padS(l.gap + 'px', 6)}    ${state}`);
    if (!l.pass && l.intruders && l.intruders.length) {
      console.log(`                  └─ 佔住版面的元素: ${l.intruders.join(', ')}`);
    }
  }
  console.log('');

  // ⑧ 頂端錨定檢查
  console.log('⑧ 頂端錨定檢查 (工作區必須從視窗最頂端開始；抓「整體被下推」)');
  console.log('--------------------------------------------------------------------------------');
  console.log(`titlebar 定位方式: ${res.titlebarPos || '(找不到)'}` +
    (res.titlebarPos && !['fixed', 'absolute'].includes(res.titlebarPos)
      ? '  ← 已脫離覆蓋層而開始佔位，會把整個版面下推' : ''));
  console.log('元素                視窗 top  判定');
  for (const a of (res.anchorResults || [])) {
    if (!a.found) {
      console.log(`${pad(a.label, 18)}—         ⚠ 找不到元素，未驗證`);
      continue;
    }
    const state = a.pass ? '✓ 合格' : '✗ 違規';
    if (!a.pass) hasViolation = true;
    console.log(`${pad(a.label, 18)}${padS(a.top + 'px', 6)}    ${state}`);
  }
  console.log('');

  console.log('════════════════════════════════════════════════════════════════════════════════');
  if (hasViolation) {


    console.log('報告結語：發現 Chrome 層有違反設計規格之項目，驗收不合格 (exitCode = 1)');
    process.exitCode = 1;
  } else {
    console.log('報告結語：Chrome 層全部規格項目驗收合格 (exitCode = 0)');
  }

} catch (e) {
  console.error(`✗ 探針執行發生例外狀況：${e.stack || e}`);
  process.exitCode = 1;
}
