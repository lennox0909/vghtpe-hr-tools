# web-LLM — 效能優化機制彙整

本文彙整 `web-LLM/` 專案中，為了在純瀏覽器端（client-side）執行本地語言模型（LLM）與 FAQ 檢索所採用的效能優化技術。

---

## 1. 本地推論：WebGPU + MLC LLM (`js/engine.js`)

- 使用 `@mlc-ai/web-llm@0.2.89` 的 `CreateMLCEngine` 在瀏覽器端直接執行 Gemma 2 (2B 參數，量化後約 1.9GB) 模型。
- **前置條件**：`engine.js` 會先檢查 `navigator.gpu`，若瀏覽器不支援 WebGPU 會直接拋錯，強制要求硬體加速推論。
- **優勢**：
  - 完全離線，零 API 費用，無網路傳輸延遲。
  - 推論在用戶裝置本地完成，隱私與資安佳（適合處理人事室內部 FAQ）。

> 對應使用說明：`user-guide/gemma2.md` — 模型執行時（含 KV Cache）約需 3~4GB 可用記憶體，建議啟用 WebGPU 硬體加速以維持生成速度。

---

## 2. FAQ 檢索卸載到 Web Worker：Wasm (`js/search-worker.js`, `js/search.js`)

- FAQ 模糊檢理由 Go 編譯的 Wasm 二進位檔 (`search.wasm`) 執行，透過 `WebAssembly.instantiateStreaming` 串流式載入。
- 檢索邏輯跑在獨立的 **Web Worker** (`search-worker.js`) 中，主執行緒不會被阻塞。
- 通訊採用 **READY 握手** 模式：worker 初始化完成後發送 `READY` 訊號，`search.js` 的 `FaqSearcher` 才標記 `isReady = true`；未就緒時搜尋會直接回傳空結果，避免主執行緒等待。

> 對應使用說明：`user-guide/HybridFuzzySearch.md` — 不依賴龐大的向量資料庫，改用字串前處理 + 加權評分（精準命中 / 關鍵字 / 全文包含 / 雙連字模糊比對） + Top-3 截斷，維持輕量與低延遲。

---

## 3. 延後載入（Lazy Loading） (`js/main.js`)

- 頁面載入時**不自動載入模型**。模型僅在使用者點擊「載入模型」按鈕（`DOM.loadBtn`）後，才透過 `loadModel()` 初始化 `initEngine()`。
- 這樣可以避免首次進入頁面時就下載數 GB 模型參數，改善首屏載入速度。

---

## 4. 對話與狀態快取 (`js/main.js`)

使用 `localStorage` 持久化，減少重複輸入與重新載入成本：

| Key | 用途 |
|-----|------|
| `vghtpe_hr_chat_history` | 對話歷史紀錄，重新載入頁面後可還原對話氣泡 |
| `vghtpe_hr_asked_questions` | 已詢問過的問題集合，用於建議按鈕去重 |

- `loadModel()` 會從 `localStorage` 還原 `messageHistory` 與 `askedQuestions`，使用者刷新頁面後可接續對話，無需重新問同樣問題。
- 建議問題按鈕會過濾掉 `askedQuestions` 中已詢問過的項目，避免重複推論。

---

## 5. 上下文視窗截斷（Context Window Truncation） (`js/main.js`)

- 當 `messageHistory` 超過 7 筆時，僅保留系統訊息（index 0）與最後 6 筆對話：
  ```js
  if (messageHistory.length > 7) {
      messageHistory = [messageHistory[0], ...messageHistory.slice(-6)];
  }
  ```
- **目的**：控制傳給模型的 Prompt 長度，縮小 KV Cache，維持小模型生成速度與準確度，避免長對話導致「遺忘」或推論變慢。

---

## 6. 繞過 LLM 推論的捷徑（Short-Circuit） (`js/main.js`)

針對簡短關鍵字查詢，系統會先判斷是否可以完全由前端回答，跳過 LLM 推論：

- **建議按鈕點擊**：直接呼叫 `getExactFAQ()` 從 Wasm 檢索標準答案，即時顯示，0 秒等待模型生成。
- **短關鍵字攔截**：若查詢未精準命中、建議問題超過 1 筆、且清洗後長度 ≤ 10 個字元，直接渲染「請點擊下方按鈕選擇」選單，不呼叫 `engine.chat.completions.create`，節省推論時間與避免小模型複誦內部 Prompt。

---

## 7. 串流生成與提前中斷 (`js/main.js`)

- 呼叫模型時設定 `stream: true`，令牌（token）一產生即顯示，使用者感知回應更快。
- **串流防洩漏守門員**：若生成中偵測到模型開始複誦內部標籤（如 `【系統】`、`--- [資料` 等），立即呼叫 `engine.interruptGenerate()` 中斷生成，避免浪費計算資源並切換為按鈕選單。

---

## 8. UI 忙碌狀態鎖定 (`js/ui.js` via `updateUIState`)

- 在 `loading` / `generating` 狀態下，輸入框與發送按鈕會被禁用，防止使用者重複送出請求導致多筆推論併發、阻塞主執行緒。
- `css/chat.css` 含進度條動畫（`progressMove`），在模型載入期間提供視覺回饋，降低使用者等待焦慮（屬於感知效能優化）。

---

## 9. 檢索結果 Top-K 截斷 (`js/search.js`, `user-guide/HybridFuzzySearch.md`)

- 檢索後僅保留分數最高的前 3 筆 FAQ（`slice(0, topK)`，預設 `topK = 3`），並過濾掉零分無關項目。
- 這樣傳給 LLM 的參考資料（context）保持精簡，降低 Prompt 長度與生成延遲。

---

## 總結：效能優化技術一覽

| 技術 | 檔案 | 效益 |
|------|------|------|
| WebGPU 本地推論 | `js/engine.js` | 零網路延遲、零 API 費用、離線執行 |
| Wasm + Web Worker 檢索 | `js/search-worker.js`, `js/search.js` | 主執行緒不阻塞、串流載入 Wasm |
| 延後載入模型 | `js/main.js` (`loadBtn`) | 改善首屏載入，依需求下載模型 |
| `localStorage` 對話快取 | `js/main.js` | 重新整理後可接續對話，減少重複輸入 |
| 上下文截斷（最近 6 輪） | `js/main.js` | 控制 KV Cache 大小，維持生成速度 |
| 短關鍵字 / 建議按鈕繞過 LLM | `js/main.js` | 0 秒回覆常見 FAQ，省推論時間 |
| 串流生成 + 提前中斷 | `js/main.js` | 感知回應快、避免無效計算 |
| UI 忙碌狀態鎖定 | `js/ui.js` | 防止併發請求阻塞主執行緒 |
| Top-3 檢索截斷 | `js/search.js` | 縮小傳給模型的參考資料長度 |

---

## 建議（若未來要進一步優化）

1. **Service Worker 快取模型檔**：目前模型參數由 MLC LLM 管理快取，可考慮以 Service Worker 預先快取靜態資源，進一步加速二次載入。
2. **模型量化等級選擇**：提供更小的量化版本（如 4-bit vs 8-bit）供記憶體較低的裝置選擇（參見 `gemma2.md` 記憶體需求 3~4GB）。
3. **WebGPU 回退方案**：目前不支援 WebGPU 時直接報錯，可考慮回退到 CPU Wasm 推論（速度較慢但可運行），或明確引導使用者換瀏覽器。
4. **對話歷史長度自動調整**：根據裝置記憶體動態調整保留的對話輪數。
