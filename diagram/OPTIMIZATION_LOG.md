# Diagram 圖表即時編輯器 — 優化與修正紀錄

日期：2026-12-08

---

## 一、問題背景與排查摘要

本次針對 `diagram/` 模組在實際使用與瀏覽器測試時發現的三類問題進行排查與修復：

1. **預覽區卡在「載入中，請稍候...」**
   * **原因**：將 `marked` CDN 鎖定為 `marked@18.4.1/marked.min.js` 時，因 `marked` v16+ 已將 UMD 檔案改為 `lib/marked.umd.js`，導致該 URL 回傳 404（`text/plain`）並被瀏覽器嚴格 MIME 檢查拒載、`window.marked` 為 `undefined`，使 `renderer.js` 的 `renderContent()` 持續進入 `else` 分支。
   * **對策**：經確認原站解析版本為 `15.0.12`，將 `diagram/index.html` 的 `<script>` 改為 `https://cdn.jsdelivr.net/npm/marked@15.0.12/marked.min.js`。

2. **多子圖流程圖（`flowchart TB`）渲染擁擠與工具列遮擋**
   * **原因**：
     * `attachToolbar()` 原先強制設定 `svg.style.width = '100%'; svg.style.minWidth = '100%';`，使寬度約 `1390px` 的流程圖在右側雙欄預覽區被壓縮到約 26% 比例。
     * `.toolbar` 採 `position: absolute; top-3 right-3` 浮動於 SVG 上方，直接遮住右上角 `Client` 等圖塊。
     * Mermaid v11（`11.17.2`）預設間距較緊，`Storage` 標題與 `SQLITE` 圓柱僅距 `1px`，且 `HTTP JSON / X-Admin-Code` 與 `HTTP JSON / CSV` 兩條連線標籤因 `wrappingWidth: 200` 折行而上下碰撞。
     * `diagram/css/mermaid-fixes.css` 存在重複宣告區塊，且 `.edgeLabel span { padding: 4px 8px }` 造成標籤額外膨脹。
   * **對策**：調整卡片佈局、工具列位置、自然尺寸縮放邏輯與 Mermaid 全域 `flowchart` 設定，並清理重複 CSS。

3. **匯出 SVG / 2x PNG 跑版與 KaTeX 公式塌陷**
   * **原因**：
     * 預覽區寫入 `<svg>` 的縮放 inline 樣式（`width` / `min-width`）在複製匯出時一併帶出，覆蓋原本尺寸；`handlePngDownload()` 混用 `getBoundingClientRect()` 與 `viewBox`，導致在「適應」模式或縮放狀態下匯出比例失真。
     * `buildSvgFromMathElement()` 量測 `.katex-html` 整行寬度，導致公式左右留白過寬。
     * `diagram/index.html` 載入 `katex.min.css` 未加 `crossorigin="anonymous"`，加上 `sw.js` 快取 opaque 回應，使 `fetch(KATEX_CSS_URL)` 在 CORS 模式下失敗，導致匯出的公式 SVG / PNG 缺少 `.mtable`、`.frac-line` 與 Base64 `woff2` 字型而塌陷。
     * 獨立匯出的 SVG 缺少預覽頁的 Tailwind Preflight / `mermaid-fixes.css` 樣式，且預覽使用網路字型 `Noto Sans TC`、匯出改用系統字型，造成字寬不一致。

---

## 二、修正項目與異動檔案

| 檔案 | 主要修正內容 |
| :--- | :--- |
| `diagram/index.html` | 1. 移除重複載入的 `../assets/css/style.css`<br>2. 將 `marked` 鎖定為 `marked@15.0.12/marked.min.js`<br>3. 為 `katex.min.css` 加上 `crossorigin="anonymous"` |
| `diagram/js/renderer.js` | 1. 引入 `DOMPurify`（`3.5.1`）在還原行內程式碼與 KaTeX 公式前淨化 `marked.parse()` 輸出，並以 `textContent` 渲染 Mermaid 錯誤訊息<br>2. 將 `.toolbar` 改為卡片頂部獨立操作列，不再浮動遮擋圖表<br>3. 以 SVG `viewBox` 自然寬度作為 `100%` 基準，新增「適應」切換鈕（`minWidth = '0'`） |
| `diagram/js/theme.js` | 1. 將 `securityLevel` 由 `'loose'` 收緊為 `'strict'`<br>2. 統一採用系統繁中字型（`"Microsoft JhengHei", "PingFang TC", ...`）與匯出一致<br>3. 新增 `flowchart` 設定：`useMaxWidth: false`、`padding: 20`、`nodeSpacing: 45`、`rankSpacing: 55`、`wrappingWidth: 260`、`subGraphTitleMargin: { top: 10, bottom: 18 }` |
| `diagram/css/mermaid-fixes.css` | 1. 移除檔案內重複宣告的 CSS 區塊與 `.edgeLabel span` 多餘 `padding`<br>2. 新增 `.prose .mermaid p { margin: 0 !important; line-height: inherit !important; }` 避免 Tailwind Typography 影響 SVG 排版 |
| `diagram/js/image-export.js` | 1. 新增 `getSvgNaturalBox(svg)`，匯出 SVG 與 PNG 一律以 `viewBox` 自然尺寸為準，並移除預覽區縮放 inline 樣式<br>2. 新增 `measureMathContent(katexNode)` 僅量測 `.base` / `.tag` 實際範圍<br>3. 新增 `loadRawKatexCss()`（`cache: 'no-store'` + `document.styleSheets` 備援讀取，失敗不快取空值）<br>4. 補齊 `resetCss` 中的 `foreignObject` 與空白元素隱藏規則 |
| `diagram/js/utils.js` | `showToast()` 改以 `textContent` 寫入訊息文字 |
| `sw.js` | `putInCache()` 排除 opaque 回應，避免污染 CORS `fetch()` 快取 |

---

## 三、實測與驗證結果

於本機 `http://127.0.0.1:4000/diagram/` 進行瀏覽器實測與建置檢查：

1. **Console 狀態**：`0` 錯誤、`0` 警告。
2. **預覽排版改善**：
   * 卡片頂部操作列與 SVG 完全分離，無遮擋問題；支援 `100%` 自然尺寸水平捲動與「適應」寬度切換。
   * 複雜多子圖 `flowchart TB` 的 `Storage` 標題與 `SQLITE` 節點間距提升至 `21.5 px`；`HTTP JSON / X-Admin-Code` 與 `HTTP JSON / CSV` 標籤水平間距達 `372.1 px`，無重疊。
   * 淺色與深色模式皆正常切換與重繪。
   * *備註*：Mermaid v11 `dagre` 演算法對該 `flowchart TB` 仍會將部分子圖並排（寬約 `1495 px`），與 GitHub 舊版堆疊方式不同；若需強制分層可在圖表內設定 `layout: elk` 或調整方向為 `flowchart LR`。
3. **SVG / 2x PNG 匯出驗證**：
   * **KaTeX 公式**：Math #1（`485x119` SVG / `970x238` PNG）與 Math #2 `T_shift` 矩陣（`534x162` SVG / `1068x324` PNG）均確認已內嵌 KaTeX CSS 與 Base64 `woff2` 字型，分數線、大括號、4×4 矩陣對齊與 `\sum` 上下界皆正常。
   * **Mermaid 圖表**：實測 Flowchart（含「適應」模式開啟狀態下匯出仍維持自然尺寸 `666x581` SVG / `1332x1162` PNG）、Sequence、Class、State、ER、C4（`1148x888`）、Mindmap、Block、Architecture 等多類圖表，皆無裁切、溢位或黑塊。
4. **建置檢查**：`npm run build:css`、`node --check` 與 `bundle exec jekyll build` 均通過。
