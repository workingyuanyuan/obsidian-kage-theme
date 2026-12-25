// paper.mjs — 紙張模式的八條像素驗收。
//
// ── 為什麼不是改 bg.mjs ──
//
// bg.mjs 是從 kage-visual-kit 逐字移植的，檔頭寫著「未作修改」。那句話
// 的價值在於「這份判定邏輯與 kit 的產出可以互相對照」，一旦為了紙張去
// 動它，那個保證就沒了，而且沒有任何人會發現。所以這裡：
//   共用的統計（顆粒 SD、殘差、中央/邊緣、正文欄）呼叫 bg.mjs 的 measure()，
//   紙張特有的（地板明度帶、紙張色相帶、三通道相對振幅）自己掃一遍。
//
// ── 八條門檻怎麼來的 ──
//
// PLAN.md 決策 3：紙張模式在指南之外，但**不引進任何指南沒有的數字**，
// 唯一改變的是它們被套用的方向。落實成一句可執行的話：
//
//     暗色的門檻全部是「與繪製基色的距離」。暗色基色是 #000000、
//     luma 0，所以那些距離**恰好等於絕對明度**，於是被寫成 32/48/80。
//     紙張基色是 --kage-paper-light #f0e8da、luma 232.69，同樣的距離
//     就變成 200.69 / 184.69 / 152.69 三道地板。
//
// 這個讀法在暗色上完全等價（0 + 32 = 32），所以它不是為紙張發明的新規則，
// 而是原規則的一般式。第 1 條（中央 vs 邊緣）的方向、第 8 條（正文欄）的
// 上限變下限，都是同一個代換的結果。
//
// 兩條需要另外交代：
//
// 第 5 條「三通道殘差振幅差異 < 5%」。紙張顆粒走 multiply（§1.2 的
// .surf--paper::after 明文），而 multiply 的振幅正比於底色**該通道**的值。
// 紙張底色 240/232/218 不是灰的，絕對振幅必然差 (240-218)/240 = 9.2%，
// 與顆粒是不是無彩完全無關。這條在紙張上只有讀成**相對**振幅
// （振幅 ÷ 該通道均值）才問得到它原本想問的事：顆粒有沒有帶色。
// 兩個數字都算、都印；判定用相對值，絕對值標成參考。
//
// 第 7 條「色相僅落在 18–30° 或 180–192°」。紙張的色相帶直接從調色盤的
// 三個紙張色算出來（#f0e8da 38.18°、#e8dfcf 38.40°、#d8c8aa 39.13°），
// 帶寬沿用指南自己的 12°（18–30 就是 12° 寬），中心取三者的中點。
// 飽和度帶同樣取自這三個色（0.092 / 0.108 / 0.213）。

import { decodePNG, toLuma } from './png.mjs';
import { measure } from './bg.mjs';

/** --kage-paper-light。繪製基色，所有距離都是相對它量的。 */
export const PAPER_BASE_RGB = [240, 232, 218];

/** 調色盤的三個紙張色，色相帶與飽和度帶由它們算出。 */
const PAPERS = [[240, 232, 218], [232, 223, 207], [216, 200, 170]];

const luma709 = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** HSV 的色相與飽和度。d 為彩度（0–255）。 */
export function hsv([r, g, b]) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (d === 0) return { hue: null, sat: 0, chroma: 0 };
  let hue;
  if (mx === r) hue = 60 * (((g - b) / d) % 6);
  else if (mx === g) hue = 60 * ((b - r) / d + 2);
  else hue = 60 * ((r - g) / d + 4);
  if (hue < 0) hue += 360;
  return { hue, sat: d / mx, chroma: d };
}

export const PAPER_BASE_LUMA = luma709(PAPER_BASE_RGB);

// 色相帶：中心取三個紙張色的中點，帶寬沿用指南暗色帶的 12°。
const paperHues = PAPERS.map(p => hsv(p).hue);
const hueMid = (Math.min(...paperHues) + Math.max(...paperHues)) / 2;
export const HUE_BAND = [hueMid - 6, hueMid + 6];

// 飽和度帶：三個紙張色的實際飽和度，取最小與最大。
const paperSats = PAPERS.map(p => hsv(p).sat);
export const SAT_BAND = [Math.min(...paperSats), Math.max(...paperSats)];

// 明度帶：三個紙張色的 luma。第 4 條的「合成後仍是紙」用它。
export const LUMA_BAND = [Math.min(...PAPERS.map(luma709)),
                          Math.max(...PAPERS.map(luma709))];

// 與繪製基色的距離門檻。暗色的 32 / 48 / 80 原值，方向朝暗。
const D_NEAR = 32, D_MID = 48, D_FAR = 80;
// 第 8 條：正文欄的距離上限與欄內極差上限，兩個都是暗色原值。
const COL_D = 20, COL_RANGE = 8;

// 彩度門檻沿用 bg.mjs 的 12/255：低於它時 ±1 的 8 bit 捨入就能讓色相
// 跳好幾度，判色相沒有意義。紙張色的彩度是 22–46，本來就遠高於門檻，
// 這裡留著只為了讓兩式的量法一致。
const CHROMA_MIN = 12;

/**
 * 紙張版量測。回傳 bg.mjs 的全部欄位，外加 paper 前綴的紙張專用統計。
 * 判定交給 evaluatePaper()。
 */
export function measurePaper(buf, opts = {}) {
  const m = measure(buf, opts);

  const img = decodePNG(buf);
  const { width: w, height: h, channels, data } = img;
  const lum = toLuma(img);
  const n = w * h;

  let near = 0, mid = 0, far = 0, min = 255;
  for (let i = 0; i < n; i++) {
    const d = PAPER_BASE_LUMA - lum[i];   // 往暗的方向為正
    if (d < D_NEAR) near++;
    if (d >= D_MID) mid++;
    if (d >= D_FAR) far++;
    if (lum[i] < min) min = lum[i];
  }

  // 色相／飽和度，以及三通道均值（相對振幅要除以它）
  let hueOK = 0, hueBad = 0, hueSkip = 0, satOK = 0, satBad = 0, satSum = 0, satN = 0;
  const chMean = [0, 0, 0];
  if (channels >= 3) {
    for (let i = 0; i < n; i++) {
      const p = i * channels;
      const px = [data[p], data[p + 1], data[p + 2]];
      chMean[0] += px[0]; chMean[1] += px[1]; chMean[2] += px[2];
      const { hue, sat, chroma } = hsv(px);
      if (chroma < CHROMA_MIN) { hueSkip++; continue; }
      if (hue >= HUE_BAND[0] && hue <= HUE_BAND[1]) hueOK++; else hueBad++;
      satSum += sat; satN++;
      if (sat >= SAT_BAND[0] && sat <= SAT_BAND[1]) satOK++; else satBad++;
    }
    for (let c = 0; c < 3; c++) chMean[c] /= n;
  }

  // 相對振幅：每通道的高通殘差 SD ÷ 該通道均值。
  // multiply 疊在有彩底色上時，絕對振幅必然照底色的通道比例分配，
  // 除掉之後剩下的才是「顆粒本身有沒有帶色」。
  const chRel = m.chSD.length === 3 ? m.chSD.map((s, c) => s / (chMean[c] || 1)) : [];
  const relSpread = chRel.length === 3
    ? (Math.max(...chRel) - Math.min(...chRel)) / (Math.max(...chRel) || 1) * 100 : 0;

  return {
    ...m,
    paperNearPct: near / n * 100,
    paperMidPct: mid / n * 100,
    paperFarPct: far / n * 100,
    paperMin: min,
    paperHueOK: hueOK, paperHueBad: hueBad, paperHueSkip: hueSkip,
    paperHueBadPct: hueOK + hueBad ? hueBad / (hueOK + hueBad) * 100 : 0,
    paperSatOK: satOK, paperSatBad: satBad,
    paperSatBadPct: satOK + satBad ? satBad / (satOK + satBad) * 100 : 0,
    paperSatMean: satN ? satSum / satN : 0,
    paperChMean: chMean, paperChRel: chRel, paperRelSpread: relSpread,
  };
}

/** 把量測值判成八條。介面與 bg.mjs 的 evaluate() 相同，方便呼叫端共用。 */
export function evaluatePaper(shots, opts = {}) {
  const bgOnly = !opts.content;
  const m = shots[0];
  const rows = [];
  const add = (id, name, pass, detail, skip) =>
    rows.push({ id, name, pass, detail, skip: !!skip });

  const B = PAPER_BASE_LUMA;

  // ① 方向翻轉：紙張的中央是最亮處。泛黃只存在於邊緣，與暗色的漏光同構。
  add(1, '中央 20% 亮於邊緣 10%', m.centre > m.edge,
      `中央 ${m.centre.toFixed(1)} → 邊緣 ${m.edge.toFixed(1)}`);

  if (shots.length > 1) {
    const es = shots.map(s => s.edge);
    const spread = (Math.max(...es) - Math.min(...es)) /
                   (es.reduce((a, b) => a + b) / es.length) * 100;
    add(2, '跨截圖邊緣穩定度 ≤ ±10%', spread <= 10,
        `${es.map(v => v.toFixed(1)).join(' / ')} → 極差 ${spread.toFixed(1)}%`);
  } else {
    add(2, '跨截圖邊緣穩定度 ≤ ±10%', true, '只有一張截圖，需三張以上才能驗', true);
  }

  // ③ 三條面積帶，門檻是「與繪製基色 #f0e8da 的距離」，數字未動。
  add(3, `明度面積（距基色 <32 ≥84% · ≥48 <4% · ≥80 <0.15%）`, bgOnly &&
        m.paperNearPct >= 84 && m.paperMidPct < 4 && m.paperFarPct < 0.15,
      `<32 ${m.paperNearPct.toFixed(1)}% · ≥48 ${m.paperMidPct.toFixed(2)}% · ` +
      `≥80 ${m.paperFarPct.toFixed(3)}%（基色 luma ${B.toFixed(1)}，` +
      `最暗像素 ${m.paperMin.toFixed(1)}，僅供參考）`, !bgOnly);

  // ④ 顆粒帶寬 6–14 原值不動；另加「合成後仍落在紙張色的明度帶內」——
  //    那是暗色「底色最終呈現 luma 8–16」的鏡像，帶界取自三個紙張色本身。
  const lumaOK = m.mean >= LUMA_BAND[0] && m.mean <= LUMA_BAND[1];
  add(4, `顆粒 SD 6–14 且合成 luma ${LUMA_BAND[0].toFixed(0)}–${LUMA_BAND[1].toFixed(0)}`,
      m.grainSD >= 6 && m.grainSD <= 14 && lumaOK,
      `SD ${m.grainSD.toFixed(2)} · 全圖 mean ${m.mean.toFixed(2)}` +
      `${lumaOK ? '' : ' ← 掉出紙張明度帶'}`);

  // ⑤ 判相對振幅，絕對值只印不判。理由見檔頭。
  const measurable = m.chSD.length === 3 && Math.max(...m.chSD) >= 2;
  add(5, '三通道**相對**殘差振幅差異 < 5%',
      measurable && m.paperRelSpread < 5,
      m.chSD.length !== 3 ? '灰階圖，無三通道'
        : !measurable ? `殘差振幅僅 ${Math.max(...m.chSD).toFixed(2)}，無顆粒可判 —— 見第 4 條`
        : `相對 ${m.paperChRel.map(v => (v * 100).toFixed(2)).join(' / ')}% → ` +
          `差異 ${m.paperRelSpread.toFixed(2)}%（絕對 ` +
          `${m.chSD.map(v => v.toFixed(2)).join(' / ')} → ${m.chSpread.toFixed(1)}%，` +
          `那是底色 240/232/218 的通道比例，不是顆粒帶色）`,
      m.chSD.length === 3 && !measurable);

  add(6, '乾淨區 64/128px 殘差 < 0.7', m.res64 < 0.7 && m.res128 < 0.7,
      `64px ${m.res64.toFixed(2)} · 128px ${m.res128.toFixed(2)}（參考：32px ${m.res32.toFixed(2)}）`);

  // ⑦ 只判色相，飽和度只印。
  //
  // 第一版把飽和度也判了：要求每個像素落在調色盤三個紙張色的飽和度區間
  // 0.092–0.213。實測 95.47% 違規，而畫面明明是對的。
  //
  // 成因是**這條判準在量 8 bit 捨入**。合成底色 228/220/207 的飽和度
  // (228−207)/228 = 0.0921，而區間下界 0.0917 正是繪製基色 #f0e8da 自己的
  // 飽和度 —— 底色就坐在區間的邊界上。彩度只有 21/255，任何一個通道
  // 捨入 ±1 就讓飽和度位移 ±0.0044，是它與邊界距離的十倍。
  // 這與 bg.mjs 當初把色相門檻從「相對飽和度」改成「絕對彩度」是同一個
  // 教訓：門檻架在量化雜訊的尺度上，量到的就是雜訊。
  //
  // 更根本的是**指南從來沒有規定飽和度下界**。第 7 條的原文是
  // 「色相僅落在 18–30° 或 180–192°，**或**飽和度 < 0.08」—— 飽和度在那裡
  // 是給近乎無彩的像素的**豁免條款**，不是雙邊區間。PLAN.md 決策 3 那張表
  // 裡的「飽和度 0.09–0.22」是從三個紙張色**算出來的描述**，用來定色相帶的
  // 中心，把它讀成驗收條件是我加上去的。
  //
  // 「紙不能是一片死白」這件事由第 4 條（顆粒 SD ≥ 6）承擔 ——
  // §2.1 那句「不得呈現完全均勻的純色，須保留明顯顆粒」講的本來就是顆粒。
  const hueOK = m.paperHueBadPct < 1;
  const satInBand = m.paperSatMean >= SAT_BAND[0] && m.paperSatMean <= SAT_BAND[1];
  add(7, `色相落在 ${HUE_BAND[0].toFixed(1)}–${HUE_BAND[1].toFixed(1)}°`,
      bgOnly && hueOK,
      `chroma ≥12 的像素 ${m.paperHueOK + m.paperHueBad} 個 · 色相違規 ` +
      `${m.paperHueBad}（${m.paperHueBadPct.toFixed(2)}%）· 飽和度均值 ` +
      `${m.paperSatMean.toFixed(4)}（調色盤紙張色 ` +
      `${SAT_BAND[0].toFixed(3)}–${SAT_BAND[1].toFixed(3)}，` +
      `${satInBand ? '在帶內' : '在帶外'}，僅供參考 —— 逐像素判它是在量捨入）`, !bgOnly);

  // ⑧ 上限變下限：正文欄不得掉離基色超過 20，欄內極差仍是 8。
  const tier = String(opts.tier ?? 'c').toLowerCase();
  const colFloor = m.columnMax - m.columnRange;      // p1
  if (tier !== 'c' && !m.columnExplicit) {
    add(8, '正文欄低頻明度', true,
        `${tier.toUpperCase()} 級且未指定 --column，不適用。參考值 p1 ${colFloor.toFixed(1)}`, true);
    return rows;
  }

  const rangeApplies = m.columnIsNarrow;
  const dist = B - colFloor;
  add(8, `正文欄低頻距基色 ≤ ${COL_D}${rangeApplies ? ` 且 p99−p1 ≤ ${COL_RANGE}` : '（欄佔滿寬，極差不適用）'}`,
      dist <= COL_D && (!rangeApplies || m.columnRange <= COL_RANGE),
      `x ${m.columnFrom}–${m.columnTo}${m.columnExplicit ? '（指定）' : '（預設：置中 --measure）'}` +
      ` · 去顆粒後 p1 ${colFloor.toFixed(1)}（距基色 ${dist.toFixed(1)}）· p99−p1 ${m.columnRange.toFixed(1)}`);

  return rows;
}
