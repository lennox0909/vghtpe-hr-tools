# Google Apps Script 資料庫系統（XLSX / CSV 匯入 + 雙白名單權限控管 + iframe 嵌入）

以 **Google Sheets** 作為資料庫儲存層、**Google Apps Script (GAS) Web App** 作為前端介面的輕量級資料庫系統。  
支援 **`.xlsx` / `.xls` 與 `.csv` 檔案匯入**（固定擷取來源 `C、G、H、L` 欄）、**Google 帳號白名單**、**非 Google 帳號白名單**、**個人帳號管理（登出／修改個人資訊／修改密碼／忘記密碼 6 位數驗證碼）** 與 **iframe 外部嵌入**。

---

## 目錄結構

```text
gas-csv-db/
├── Code.gs                                              # GAS 後端主程式（資料表、匯入、權限、寄信、試算表選單）
├── index.html                                           # 前端單頁應用（XLSX/CSV 解析、CRUD、登入閘門、個人設定、iframe 產生器）
├── appsscript.json                                      # GAS 專案資訊清單（含完整 oauthScopes）
├── sample_data.csv                                      # 測試用 13 欄範例資料（A～M 欄）
├── README.md                                            # 專案說明與部署指南
└── .agents/
    └── skills/
        └── gas-webapp-access-control/                   # 跨廠牌 Agent Skill（供各家 AI Agent 呼叫重用）
            ├── SKILL.md
            └── references/
                └── oauth-scopes.json
```

---

## 核心功能一覽

### 1. 資料匯入與試算表資料庫
- **支援 XLSX / XLS / CSV**：前端整合 SheetJS 解析 Excel（支援多工作表切換、保留格式化日期與字串），以及 RFC 4180 CSV 解析器（支援 `UTF-8` 與台灣 Excel `Big5` 編碼、逗號／分號／Tab 自動偵測）。
- **固定讀取來源 `C、G、H、L` 欄**：無論來源檔有幾欄，系統統一只擷取第 `3、7、8、12` 欄並支援自訂對應目標欄位名稱。
- **三種匯入模式**：`Append`（新增附加）、`Upsert`（依自選主鍵欄位比對更新或新增）、`Replace`（清空覆蓋），前端每批 500 筆分批寫入，後端搭配 `LockService` 避免競態。
- **前導零與 `_id` 完整性保護**：寫入前針對 `_id`、含前導零數字（如六位數卡號 `006127`）及代碼類欄位自動套用純文字格式（`@`），且 `_id` 統一加上 `id_` 前綴，避免 Google Sheets 吃掉前導零或轉成科學記號（如 `8.08E+07`）。
- **資料瀏覽與稽核**：支援搜尋、排序、分頁、單筆新增／編輯、批次刪除、匯出含 BOM 的 UTF-8 CSV，以及 `_import_logs` 匯入歷程紀錄。

### 2. 雙白名單權限控管（`_access_control` 工作表）
- **三層驗證機制**：
  1. **試算表擁有者**：自動具備 `admin` 權限；若於「所有人」匿名部署下 Google 隱藏 Email，可透過試算表選單一鍵開啟管理後台。
  2. **Google 帳號白名單**：填入 Gmail / Google Workspace Email，登入對應 Google 帳號後自動通過驗證。
  3. **非 Google 帳號白名單**：可核發自訂帳號或非 Google Email（如公司信箱、Yahoo、Outlook）與通行碼，通行碼以 **SHA-256** 雜湊儲存，登入後簽發 6 小時有效的 Session Token（存於 `CacheService`），且每次 API 呼叫皆即時複查帳號狀態，停用或刪除立即失效。
- **三級角色權限（RBAC）**：
  - `admin`（管理員）：完整資料操作 + 白名單管理 + iframe 產生器
  - `editor`（編輯者）：XLSX/CSV 匯入 + 資料表與紀錄新增／修改／刪除
  - `viewer`（唯讀檢視）：僅可瀏覽、搜尋、匯出 CSV（前端隱藏編輯按鈕，後端同步強制阻擋）

### 3. 個人帳號自助功能
- **登出**：全帳號類型皆可登出並切換帳號（清除本地與後端 Token）。
- **修改個人資訊**：登入後點選頂部「個人設定」，可修改顯示名稱、聯絡 Email（接收重設密碼驗證碼用）與備註。
- **修改密碼**：非 Google 白名單帳號可驗證舊通行碼後自行變更密碼（至少 6 碼，SHA-256 雜湊儲存）。
- **忘記密碼**：登入畫面提供 2 步驟重設流程，透過 GAS 內建 `MailApp` 寄送 6 位數驗證碼至聯絡信箱（15 分鐘有效、最多錯誤 5 次、用過即作廢）。

### 4. iframe 外部嵌入
- 後端啟用 `HtmlService.XFrameOptionsMode.ALLOWALL`，支援 URL 參數 `?embed=1`（精簡嵌入模式）與 `?tab=import|browse|logs`。
- 管理員分頁內建 **iframe 嵌入設定與程式碼產生器**，可自訂寬高與預設分頁，一鍵複製嵌入網址（Google Sites / Notion）或 `<iframe ...></iframe>` HTML（WordPress / 企業內網）。

---

## 使用到的 GAS 內建服務、權限與工具整理

本系統無需額外架設伺服器或付費外掛，全部採用 Google Apps Script 原生服務與標準前端／CLI 工具：

| 類別 | 服務 / 工具 | 用途 | 必要 OAuth Scope |
| --- | --- | --- | --- |
| GAS 資料庫 | `SpreadsheetApp` | 讀寫資料表、`_access_control`、`_import_logs` | `https://www.googleapis.com/auth/spreadsheets` |
| GAS 網頁服務 | `HtmlService` | 提供 Web App 與 iframe 嵌入（`ALLOWALL`） | *(內建)* |
| GAS 身分識別 | `Session` | 取得登入者與擁有者 Google Email | `https://www.googleapis.com/auth/userinfo.email` |
| GAS 寄信服務 | `MailApp` | 忘記密碼寄送 6 位數驗證碼 | `https://www.googleapis.com/auth/script.send_mail` |
| GAS 試算表介面 | `SpreadsheetApp.getUi()` | 試算表自訂選單「🗄️ 資料庫權限管理」 | `https://www.googleapis.com/auth/script.container.ui` |
| GAS 快取與鎖 | `CacheService` / `LockService` | Session Token（6h）、一次性金鑰／OTP（15m）、並發寫入鎖 | *(內建)* |
| GAS 設定與工具 | `PropertiesService` / `Utilities` | 儲存 `/exec` 網址與擁有者設定、SHA-256 雜湊、UUID | *(內建)* |
| 前端套件 | SheetJS (`xlsx.full.min.js`) | 瀏覽器端解析 `.xlsx` / `.xls` 檔案 | *(CDN)* |
| 部署 CLI（選用） | `@google/clasp` | 本地指令推送與管理 Apps Script 版本 | *(CLI)* |

---

## 完整部署與授權步驟

### 步驟 1：貼上程式碼與 OAuth 權限設定
1. 開啟一份 **Google 試算表** → 點選上方 **擴充功能 → Apps Script**。
2. 點選左側齒輪 **「專案設定」** → 勾選 **「在編輯器中顯示『appsscript.json』資訊清單檔案」**。
3. 回到左側 **「編輯器」**，依序貼上並儲存以下三個檔案：
   - `appsscript.json`：貼上本專案 [appsscript.json](./appsscript.json)
   - `Code.gs`：貼上本專案 [Code.gs](./Code.gs)
   - 新增 HTML 檔命名為 **`index`**：貼上本專案 [index.html](./index.html)

### 步驟 2：一次完成寄信與所有權限授權
1. 在 Apps Script 編輯器上方函式下拉選單選擇 **`authorizeMailPermission`**，點選 **`執行`（▶）**。
2. 依畫面指示完成 **「審查權限 → 進階 → 允許」**，確認下方執行紀錄顯示今日剩餘寄信額度（代表試算表、Email 辨識、試算表選單與寄信權限皆已授權完成）。

### 步驟 3：部署 Web App
點選右上角 **部署 → 新增部署作業 → 網頁應用程式 (Web app)**，複製產生的 **`.../exec`** 正式網址：

| 使用情境 | 執行身分 | 誰可以存取 |
| --- | --- | --- |
| 需支援 **非 Google 白名單** 或 **iframe 外部嵌入**（推薦） | 我 (Me) | **所有人 (Anyone)** |
| 僅供 **Google 帳號白名單** 免密自動登入 | 我 (Me) | **所有 Google 帳戶使用者**（或同網域） |

### 步驟 4：擁有者進入管理後台設定白名單
1. 回到 Google 試算表按 `F5` 重新整理，上方會出現 **`🗄️ 資料庫權限管理`** 選單。
2. 點選 **`🌐 設定 Web App 正式網址 (/exec)`**，貼上步驟 3 的 `/exec` 網址（只需設定一次）。
3. 點選 **`🚀 以管理員身分開啟 Web App（免密碼）`** 開啟連結，即可進入 **「權限與 iframe」** 分頁新增 Google 與非 Google 白名單帳號（亦可直接使用選單的 **`🔑 建立外部管理員帳號與通行碼`**）。

---

## 跨廠牌 Agent Skill 使用方式

本專案已將此次實作的 GAS 權限控管、iframe 嵌入與常見踩雷解法整理為標準 **Agent Skill**：
- Skill 路徑：[`.agents/skills/gas-webapp-access-control/SKILL.md`](./.agents/skills/gas-webapp-access-control/SKILL.md)
- OAuth 範本：[`.agents/skills/gas-webapp-access-control/references/oauth-scopes.json`](./.agents/skills/gas-webapp-access-control/references/oauth-scopes.json)

### 各家 AI Agent 載入方式
- **Antigravity / Codex / Gemini CLI**：將 `.agents/skills/gas-webapp-access-control/` 放在專案根目錄（或全域 skills 目錄），Agent 會依 YAML frontmatter 自動發現並按需載入。
- **Claude Code**：可將該資料夾複製到專案的 `.claude/skills/gas-webapp-access-control/`（或 `~/.claude/skills/`）。
- **Cursor / Windsurf**：可直接將 `SKILL.md` 納入 `.cursor/skills/` 或 `.agents/skills/`，或在對話中 `@` 引用該檔。
