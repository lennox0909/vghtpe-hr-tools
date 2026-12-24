---
name: gas-webapp-access-control
description: Implement Google Apps Script (GAS) Web App dual-whitelist access control (Google account whitelist + non-Google external account whitelist), role-based permissions (admin/editor/viewer), iframe embedding, self-service profile/password management, 6-digit email OTP password reset, and Google Sheets data-integrity guards. Use whenever building, securing, or troubleshooting a Google Apps Script Web App backed by Google Sheets.
---

# Google Apps Script Web App Access Control & iframe Skill

A vendor-neutral Agent Skill for building production-ready **Google Apps Script (GAS) + Google Sheets** Web Apps with dual-whitelist authentication, RBAC, self-service account management, iframe embedding, and Sheets data-integrity protections.

## 1. Platform Services, Scopes, Tools & Dependencies Inventory

This architecture requires **zero external backend servers or paid plugins** — it relies on built-in Google Apps Script services and optional client/CLI tools:

| Category | Service / Tool | Purpose | Required OAuth Scope |
| --- | --- | --- | --- |
| **GAS Database** | `SpreadsheetApp` | Data tables + `_access_control` & `_import_logs` system sheets | `https://www.googleapis.com/auth/spreadsheets` |
| **GAS Web App** | `HtmlService` | Serves single-page UI with `XFrameOptionsMode.ALLOWALL` for iframe embedding | *(built-in)* |
| **GAS Identity** | `Session` | Reads `getActiveUser().getEmail()` & `getEffectiveUser().getEmail()` | `https://www.googleapis.com/auth/userinfo.email` |
| **GAS Email** | `MailApp` | Sends 6-digit OTP verification codes for Forgot Password | `https://www.googleapis.com/auth/script.send_mail` |
| **GAS Sheets UI** | `SpreadsheetApp.getUi()` | Owner-only custom menu (`onOpen`) for one-time admin login & setup | `https://www.googleapis.com/auth/script.container.ui` |
| **GAS Session / OTP** | `CacheService` | Stores 6h session tokens (`auth_*`), 15m one-time `adminkey_*`, 15m `reset_*` OTP | *(built-in)* |
| **GAS Concurrency** | `LockService` | Prevents race conditions on writes via `getScriptLock().waitLock(30000)` | *(built-in)* |
| **GAS Config** | `PropertiesService` | Stores `WEB_APP_URL` (`/exec`), `SPREADSHEET_ID`, `OWNER_PROFILE_JSON` | *(built-in)* |
| **GAS Crypto / Util** | `Utilities` | SHA-256 passcode hashing (`computeDigest`), UUIDs (`getUuid`), timestamps | *(built-in)* |
| **Frontend Library** | SheetJS (`xlsx.full.min.js`) | Client-side `.xlsx`/`.xls` parsing without Drive API conversion | *(CDN script)* |
| **Optional CLI** | `@google/clasp` | Push/deploy GAS projects from local repo | *(CLI tool)* |

See `references/oauth-scopes.json` for the complete `appsscript.json` manifest template.

---

## 2. System Sheet Schema (`_access_control`)

Store both Google and non-Google whitelists in a single reserved sheet named `_access_control` (always excluded from normal table listings and blocked from direct `queryRecords` / `exportTableCsv` / `importCsvData`):

| Col | Header | Values / Format |
| --- | --- | --- |
| 1 | `_id` | `id_<8-char-uuid>` (always formatted as plain text `@`) |
| 2 | `帳號類型` | `google` \| `external` |
| 3 | `帳號 / Email` | Google Email (for `google`) or custom username / non-Google Email (for `external`) |
| 4 | `通行碼_Hash` | Empty for `google`; `sha256:<hex>` for `external` (also accept manual plaintext entered in Sheets) |
| 5 | `顯示名稱` | User display name |
| 6 | `角色` | `admin` (rank 3) \| `editor` (rank 2) \| `viewer` (rank 1) |
| 7 | `狀態` | `active` \| `disabled` |
| 8 | `備註` | Notes / department |
| 9 | `建立時間` | `yyyy-MM-dd HH:mm:ss` (`Asia/Taipei`) |
| 10 | `聯絡 Email` | Recovery email for Forgot Password OTP (auto-defaults to col 3 if col 3 contains `@`) |

> Auto-migration rule: If an existing `_access_control` sheet has fewer than 10 columns, expand row 1 headers automatically in `ensureAuthSheet_()`.

---

## 3. Authentication & RBAC Implementation Procedure

### 3.1 Three-Tier Auth Resolution (`resolveAuthContext_(authToken)`)
Evaluate in strict order on **every** server RPC via `requireAuth_(authToken, requiredRole)`:
1. **Script Owner (`google_owner` → `admin`)**: `Session.getActiveUser().getEmail()` matches `Session.getEffectiveUser().getEmail()` (case-insensitive, non-empty).
2. **Google Whitelist (`google_whitelist`)**: `activeEmail` matches an `active` row in `_access_control` where `type === 'google'`.
3. **Session Token (`CacheService` key `auth_<token>`, TTL 6h)**:
   - If `session.type === 'owner_key'` → return `admin` (`google_owner`).
   - Otherwise re-check `_access_control` in real time for `type === 'external'` and `status === 'active'`. If disabled or deleted, reject immediately.

### 3.2 Role-Based Access Control (RBAC)
- `viewer`: `getDatabaseMeta`, `queryRecords`, `exportTableCsv`, `getImportLogs`, `getMyProfile`, `updateMyProfile`, `changeMyPassword`
- `editor`: all `viewer` + `createTable`, `importCsvData`, `addRecord`, `updateRecord`, `deleteRecords`
- `admin`: all `editor` + `getAccessList`, `saveAccessEntry`, `deleteAccessEntry`
- Frontend must hide unauthorized tabs/buttons (`applyRolePermissions()`), **and** backend must enforce `requireAuth_()` on every function.

### 3.3 Self-Service Account Features
- **Logout**: Revoke `auth_<token>` via `logoutExternalUser(authToken)`, clear `sessionStorage`/`localStorage`, and set a client-side `manualLoggedOut` flag so Google-auto-authenticated users can also sign out cleanly to the login screen.
- **Edit Profile (`getMyProfile` / `updateMyProfile`)**: Allow editing `displayName`, `contactEmail`, and `note`; sync updated `displayName` back to cached session.
- **Change Password (`changeMyPassword`)**: External accounts only; verify `oldPasscode`, enforce `newPasscode.length >= 6`, store `sha256:<hex>`.
- **Forgot Password (`requestPasswordReset` + `resetPasswordWithCode`)**:
  1. Look up active `external` user; resolve email from `contactEmail` (fallback to `account` if it contains `@`).
  2. Generate 6-digit OTP, store `{ code, account, attempts: 0 }` in `CacheService` for 15 minutes (`900s`), send via `MailApp.sendEmail()`, return masked email (e.g. `mi***@company.com`).
  3. On verification, enforce max 5 wrong attempts before deleting key; on success, update `通行碼_Hash` and delete the one-time OTP.

---

## 4. iframe Embedding Guidelines

1. In `doGet(e)`:
   - Call `.setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)`.
   - Inject template variables: `initialEmbed` (`?embed=1`), `initialTab` (`?tab=import|browse|logs|admin`), `webAppUrl`, and `adminKey` (`?admin_key=...`).
2. In frontend HTML:
   - Detect iframe via `window.self !== window.top || GAS_BOOT.initialEmbed` and apply compact `.embed-mode` CSS.
   - Provide an **iframe Embed Code Generator** in the admin panel (base `/exec` URL, default tab, width/height, `?embed=1` toggle, one-click copy URL & `<iframe>` snippet).
   - Keep public login screens clean: **never** display internal spreadsheet owner instructions to public/external visitors.
3. Deployment Access Matrix:
   - **Non-Google whitelist + iframe embedding**: Deploy as `Execute as: Me`, `Who has access: Anyone (anonymous)`.
   - **Google whitelist auto-detection only**: Deploy as `Execute as: Me`, `Who has access: Anyone with a Google account` (or Workspace domain).

---

## 5. Mandatory GAS Gotchas & Fixes (Always Apply)

1. **Owner Lockout under `Anyone` Deployment**:
   - *Cause*: For consumer `@gmail.com` accounts deployed as `Anyone`, `Session.getActiveUser().getEmail()` returns `""` even for the owner.
   - *Fix*: Add a Google Sheets custom menu (`onOpen`) with:
     - `openAdminWebAppDialog()`: generates a 15-min single-use `adminkey_*` in `CacheService` and opens `.../exec?tab=admin&admin_key=...`, which frontend exchanges via `exchangeAdminKey()` for a 6h `owner_key` admin token.
     - `promptCreateExternalAdmin()`: creates an external `admin` account directly from Sheets.
2. **`ScriptApp.getService().getUrl()` Returning `/dev` URL**:
   - *Cause*: Calling `getUrl()` from a Sheets menu often returns a `/dev` URL, causing Google Drive `"Sorry, unable to open the file at this time"` errors (especially with multi-account Chrome).
   - *Fix*: Auto-persist verified `/exec` URLs in `PropertiesService` (`WEB_APP_URL`) inside `doGet()`, reject `/dev` URLs in `getResolvedWebAppUrl_()`, provide a `promptSetWebAppUrl()` menu item, and show a copyable URL input in the admin dialog.
3. **`MailApp.sendEmail` Missing Permission (`script.send_mail`)**:
   - *Cause*: Adding `MailApp` to an already-deployed script does not automatically trigger re-authorization.
   - *Fix*: Declare explicit `oauthScopes` in `appsscript.json` and include an `authorizeMailPermission()` function calling `MailApp.getRemainingDailyQuota()` for one-click editor re-authorization.
4. **Google Sheets Stripping Leading Zeros & Corrupting Hex IDs**:
   - *Cause*: `setValues()` turns `"006127"` into `6127` and hex IDs like `"808e0007"` into `8.08E+07`.
   - *Fix*: Always prefix generated IDs with `id_` (`id_808e0007`) and call `setNumberFormat('@')` **before** `setValues()` on `_id`, code/card/phone headers, and any column containing `/^\s*0\d+\s*$/` strings.

---

## 6. Verification Checklist

Before finishing any GAS access-control implementation, verify with a Node.js mock test harness (mocking `SpreadsheetApp`, `Session`, `CacheService`, `LockService`, `PropertiesService`, `MailApp`, `ScriptApp`):
- [ ] Inline `<script>` in `index.html` parses with `new vm.Script(...)` (zero syntax errors)
- [ ] Unlisted users are rejected by `requireAuth_`
- [ ] `viewer` cannot call write/admin endpoints; `editor` cannot call admin endpoints
- [ ] Passcodes are stored as `sha256:...` (never plaintext)
- [ ] Disabling/deleting an external user immediately invalidates their active session token
- [ ] `exchangeAdminKey` works when `activeEmail === ''` and cannot be reused
- [ ] `requestPasswordReset` + `resetPasswordWithCode` enforces 6-digit OTP, attempt limit, and single use
- [ ] `_access_control` is hidden from table metadata and blocked from direct query/export
