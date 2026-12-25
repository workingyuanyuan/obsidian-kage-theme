// contrast.mjs — probe-comp 與 probe-chrome 注入 renderer 的對比度工具。
// 探針在 renderer 裡跑，拿不到 node 端的函式，只能整段字串注入。

export const CONTRAST_LIB = `
    // ── 色彩工具 ──
    //
    // 用 canvas 解析，不用正規表示式。第一版只認 rgb()/rgba()，而 Obsidian
    // 新版的 callout 背景是 **oklch(0.60 0.21 257 / 0.1)** —— 正規表示式
    // 直接回 null，於是半透明底被當成不存在，量出來的對比度是「對著
    // 假背景算的」，而且不會報錯。
    //
    // 讓瀏覽器自己做色彩空間轉換：手寫 oklch→sRGB 的矩陣容易出錯，
    // 錯了同樣不報錯，只會給出一個看起來合理的數字。
    //
    // alpha 靠兩次繪製反推：同一個顏色分別畫在純黑與純白上，
    // 兩者的差恰好是 255×(1−a)。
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
        // 哨兵：fillStyle 遇到無效字串會**靜默保留前一個值**，
        // 不檢查的話會把上一次的顏色當成這次的結果。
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
    // src 疊在 dst 上的結果。背景是多層疊出來的，只看一層必定量錯。
    const over = (src, dst) => ({
      r: src.r * src.a + dst.r * (1 - src.a),
      g: src.g * src.a + dst.g * (1 - src.a),
      b: src.b * src.a + dst.b * (1 - src.a),
      a: 1,
    });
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

    // 沿祖先鏈往上合成，直到不透明。底是該介質的**合成**基色。
    //
    // 這個常數不能只有暗色那一個。元件的背景幾乎全是 transparent，
    // 合成鏈最後一定落到這裡 —— 拿 #0d0d0d 去接紙張模式的深色墨，
    // 量出來是 #29241e on #0d0d0d = 1.26:1，整張表全紅，
    // 而畫面上是深墨寫在米白紙上。那不是低對比，是量錯了底。
    //
    // 兩個值都取**疊完顆粒之後**的合成值，因為那才是文字實際坐在上面的
    // 顏色：暗色 #000000 疊 normal 顆粒得 13/13/13；紙張 #f0e8da 疊
    // multiply 顆粒得 228/220/207（推導見 spec/light.md §2）。
    const PAPER = document.body.classList.contains("theme-light");
    const BASE = PAPER ? { r:228, g:220, b:207, a:1 }
                       : { r:13,  g:13,  b:13,  a:1 };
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
`;
