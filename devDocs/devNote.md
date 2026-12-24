在 VS Code 需開啟兩個 Terminal（或 Split Terminal 並排），一個跑 node.js，另一個跑 ruby。

- node.js（監聽並編譯 Tailwind CSS）

```powershell
npx tailwindcss -i ./assets/css/input.css -o ./assets/css/style.css --watch
```

- ruby（啟動本地端 Jekyll 伺服器進行預覽，Windows 建議加上 `--force_polling` 確保檔案變更即時觸發重建）

```powershell
bundle exec jekyll serve --force_polling

# Server address: http://127.0.0.1:4000/
```

---

## 本機開發注意事項

1. **避免 Service Worker 快取干擾開發**
   - 本專案透過 `sw.js` 對同源 CSS / JS 與允許之 CDN 資源採用 `stale-while-revalidate` 策略（先回舊快取、背景更新）。
   - 本機修改 CSS / JS 後，第一次重整畫面可能仍顯示舊版；開發時建議在 Chrome DevTools → **Application → Service Workers** 勾選 **Update on reload**（或 **Bypass for network**）。

2. **CSS 壓縮與 GitHub Actions CI 部署**
   - `--watch` 模式產出的 `assets/css/style.css` 未經壓縮；提交前可手動執行一次：
     ```powershell
     npm run build:css
     ```
   - 推送至 `main` 後，`.github/workflows/jekyll-gh-pages.yml` 會自動執行 `npm ci`、`npm run build:css` 與架構圖產生（`npm run build:graph`）。
   - 架構圖 `assets/images/architecture.svg` 僅在 GitHub Actions 手動觸發（`workflow_dispatch`）時才會自動 commit 回 `main`，避免一般 push 產生額外 bot commit 造成衝突。

3. **外部 CDN 版本鎖定注意**
   - 鎖定 CDN 版本時需確認實際路徑（例如 `marked` v16+ 已移除根目錄 `/marked.min.js`，改為 `/lib/marked.umd.js`，目前 `diagram/index.html` 使用 `marked@15.0.12/marked.min.js`）。
   - `diagram/` 已啟用 `DOMPurify` 與 Mermaid `securityLevel: 'strict'`，新增外部套件或調整渲染邏輯後建議於本機瀏覽器實際開啟確認無 MIME / Console 錯誤。