# **npx** 與 **tailwindcss** 指令

**npx** 指令是 **Tailwind CSS 官方 CLI（命令列工具）** 的建置命令，用於將 Tailwind 的原子化工具類編譯成可供瀏覽器使用的靜態 CSS 檔案。


---

## 1. 指令拆解

```
npx tailwindcss -i ./assets/css/input.css -o ./assets/css/style.css --watch
```

| 部分 | 說明 |
|------|------|
| `npx` | Node.js 套件執行工具。會自動下載（或呼叫專案本地已安裝的）`tailwindcss` 二進位工具，無需事先全域安裝。 |
| `tailwindcss` | Tailwind CSS 的 CLI 主程式。 |
| `-i ./assets/css/input.css` | **輸入檔**（input）。這是你的原始 CSS 檔，內部會寫入 Tailwind 的指令（如 `@tailwind base;`、`@tailwind components;`、`@tailwind utilities;`）。 |
| `-o ./assets/css/style.css` | **輸出檔**（output）。建置後產出的最終 CSS 檔，會被 HTML 頁面引用。 |
| `--watch` | **監看模式**。CLI 會持續監控輸入檔與「被引用的模板檔案」變動，一旦偵測到修改就自動重新建置輸出檔，無需手動重跑。 |

---

## 2. 整體用途

這個指令的核心目的是：

> **將 Tailwind 的工具類（utility classes）從 HTML/模板中「提取」出來，編譯成一份精簡、可直接被瀏覽器解讀的 CSS 檔案。**

Tailwind 不像傳統 CSS 框架那樣提供一個巨大的預編譯 `bootstrap.css`，而是讓你在 HTML 中直接寫類別名（例如 `class="bg-blue-600 text-white p-4"`），然後在建置時掃描這些類別，只產出你**實際用到**的樣式規則。

---

## 3. 原理（Tailwind JIT 引擎）

Tailwind CSS v3 起預設使用 **JIT（Just-In-Time）引擎**，其運作流程如下：

### 步驟一：讀取輸入檔
讀取 `./assets/css/input.css`，裡面通常長這樣：

```css
@tailwind base;
@tailwind components;
@tailwind utilities;
```

這三個 `@tailwind` 指令是 Tailwind 的佔位符，分別對應：
- `base`：基礎樣式（Normalize 類重設、字型設定等）
- `components`：元件層樣式（可透過 `@apply` 自定義）
- `utilities`：工具類樣式（`flex`, `text-center`, `mt-4` 等）

### 步驟二：掃描模板檔案
Tailwind 會依據 `tailwind.config.js` 中的 `content` 設定，掃描你的專案檔案（例如 `.html`, `.js`, `.liquid`, `.erb` 等），尋找所有出現過的 Tailwind 類別名稱。

### 步驟三：產生對應 CSS
針對掃描到的每個類別，產出對應的 CSS 規則，並取代輸入檔中的 `@tailwind` 指令。例如，如果 HTML 中出現 `bg-blue-600`，輸出檔就會包含：

```css
.bg-blue-600 {
  --tw-bg-opacity: 1;
  background-color: rgb(37 99 235 / var(--tw-bg-opacity));
}
```

### 步驟四：輸出最終 CSS
產出 `./assets/css/style.css`，這個檔案只包含「實際被使用的樣式」，體積遠小於完整的 Tailwind 函式庫。

### 步驟五（--watch）：持續監看
加上 `--watch` 後，CLI 會進入監看模式：
- 監控 `input.css` 的變更
- 監控 `content` 設定中指定的所有模板檔案變更
- 任何一個檔案被修改，就自動重新執行步驟一至四，更新 `style.css`

---

## 4. 此 Jekyll 專案中的應用

此專案有：

- `tailwind.config.js`：Tailwind 的設定檔
- `assets/` 資料夾：放置原始 CSS 與輸出 CSS

在 Jekyll 專案中，一般的工作流程是：

1. **撰寫 HTML/Liquid 模板**（例如 `diagram/index.html`、`_includes/navbar.html`），直接使用 Tailwind 類別。
2. **執行這個 `npx tailwindcss` 指令**，將模板中用到的類別編譯進 `assets/css/style.css`。
3. **在 HTML 中引用**這個產出的 CSS：
   ```html
   <link rel="stylesheet" href="{{ '/assets/css/style.css' | relative_url }}">
   ```
4. **執行 `bundle exec jekyll build / serve`** 產生最終靜態網站。

---

## 5. 重要注意事項

### (1) `tailwind.config.js` 的 `content` 必須設定正確
如果 `content` 路徑沒涵蓋到你的 HTML 模板，Tailwind 掃描不到任何類別，產出的 `style.css` 會是幾乎空白的（只有 base 樣式），頁面樣式就會失效。

範例設定：
```javascript
module.exports = {
  content: [
    './**/*.html',
    './**/*.md',
    './_includes/**/*.html',
    './_layouts/**/*.html',
  ],
  theme: { extend: {} },
  plugins: [],
}
```

### (2) `--watch` 與 Jekyll 並行使用
`npx tailwindcss --watch` 負責編譯 CSS，而 `bundle exec jekyll serve` 負責建置 Jekyll 網站。兩者是獨立的，通常需要分別在兩個終端視窗中執行：

- 終端 A：`npx tailwindcss -i ./assets/css/input.css -o ./assets/css/style.css --watch`
- 終端 B：`bundle exec jekyll serve`

### (3) 生產環境建議去掉 `--watch`
在部署到 GitHub Pages 或伺服器時，應該只執行不帶 `--watch` 的版本，產出最終的 `style.css` 後再提交：

```bash
npx tailwindcss -i ./assets/css/input.css -o ./assets/css/style.css
```

---

## 總結

這個指令就是 **Tailwind CSS 的編譯器**，負責把你寫在 HTML 裡的「類別名稱」轉換成瀏覽器能看懂的 CSS，並透過 `--watch` 讓你在開發時即時看到樣式變更。若你在 Jekyll 專案中使用 Tailwind，這是建置前端樣式的必要步驟之一。

