# 雲端學習進度

正式網站目錄的「登入與同步」，以及每科的「設定與備份」，都可首次建立代號或登入。代號需 12–64 個英文字母、數字或 `!@#$%^&*_.-`，且含字母和數字；代號等同密碼，應選用不容易猜到且未用於其他網站的代號。遺失時沒有身分驗證管道，無法找回。

每科進度保存在 D1，瀏覽器亦保留該帳號的本機副本；登入首次進入未有雲端進度的科目時，可選擇複製該科訪客紀錄。其他帳號、訪客及不同科目使用獨立本機紀錄。網路中斷時本機保存，恢復連線後重試；裝置同時更新造成衝突時停止上傳，使用者可匯出本機進度或選擇雲端進度，系統先保留本機備份。清除本教材進度會同步清除該科進度。離線 HTML 不使用雲端。

Worker 與 GitHub Pages 不同網域，登入優先使用 Secure、HttpOnly、SameSite=None、Partitioned Cookie；若瀏覽器封鎖跨網站 Cookie（例如 iOS Safari 的防止跨網站追蹤），登入後會改以本機 `localStorage` 保存工作階段權杖（不含登入代號，登出即失效）並隨同步請求驗證。若連本機儲存空間也被封鎖，仍可使用訪客功能。使用公用電腦時應登出，並注意該瀏覽器仍可能留有本機進度；不應將機密或個人敏感資訊放入學習進度。

代號使用伺服器密鑰產生查詢索引，並以獨立隨機 salt 和 scrypt 保存驗證值；工作階段只保存 token 的雜湊。Worker 限制網站來源、請求大小及頻率。Cloudflare 的頻率限制是各地區近似值，不能保證阻止所有代號猜測；代號長度和不可預測性仍重要。

## 部署

在現有 `study-pack-metrics` D1 先執行 `schema.sql`，它只新增 `sync_` 資料表與索引，不更動原統計表；以 `wrangler.jsonc` 部署 Worker，使用 Worker secret `SYNC_PEPPER`（至少 32 隨機位元組）。**不得更換或遺失此密鑰**：帳號查詢索引依賴它，換掉後既有代號將無法登入。密鑰不寫進儲存庫或日誌。Cloudflare Worker 和 D1 Free 額度與其他服務共用，達限制時保留本機進度並提示同步失敗。

`.github/scripts/prepare-pages.mjs` 僅將登入客戶端注入正式線上學科頁；本地離線產物保持原先的離線行為。發布前執行 `npm run verify` 與使用隔離資料庫的實際跨裝置測試。回滾不刪除 D1 資料或密鑰；帳號檢查版本的回復限制見下節。

### 帳號切換保護與版本相容

一般同步與整合備份的讀取、寫入及登出請求，必須攜帶頁面預期的 `account`；Worker 在同一請求驗證它與目前工作階段相符。分頁開啟後若另一分頁切換帳號，伺服器回覆 403，不讀寫新帳號；原分頁暫停同步並保留本機待同步紀錄，重新載入後才依目前登入帳號使用資料。版本衝突仍以 409 處理。

發布時先部署 Worker 的帳號檢查，再發布 Pages 客戶端。舊快取客戶端未帶帳號會收到 403，不能上傳，但本機資料不會清除；須重新載入最新版頁面後恢復。不得為相容舊客戶端移除檢查。回滾網站時仍保留 Worker 帳號檢查，避免重新開啟跨帳號串寫；不更動資料表與 `SYNC_PEPPER`。

## 全部教材與進度備份

學科目錄的「匯出整合備份 JSON」包含所有十個教材／題庫頁面、此瀏覽器訪客紀錄及已登入帳號的全部雲端紀錄；尚未同步的本機資料也會納入。涉及未解決同步衝突時，需先到該科處理，避免漏掉任一版本。整合備份不包含登入代號或工作階段。

「匯入整合備份 JSON」只還原個人紀錄，網站教材和題庫保持最新版；先在本機保留原紀錄，帳號進度以版本檢查逐科同步。同步失敗的學科會提示，原有雲端紀錄不會被靜默覆蓋，匯入的本機資料保留待處理。舊版單科 JSON 仍於各科「設定」匯入。匯入前請關閉其他正在使用本站的分頁，避免同時操作。備份檔含個人學習紀錄，請妥善保存。

### 隔離環境驗收（不連正式 D1）

執行 `npm run test:sync-local`，使用專案現有 Wrangler 所附 Miniflare／workerd、僅綁定 127.0.0.1，以暫時密鑰和空白 D1 套用 `sync/schema.sql`，結束後銷毀。涵蓋 Cookie 與無 Cookie token 登入、跨裝置讀寫、舊版本 409、不同帳號 403、不同科目隔離及登出失效。這不是正式 Cloudflare、真機 Safari 或配額驗證。

一般限流仍回 429。限流服務例外則回帶原有 CORS 與 no-store 的 503，不讀寫 D1；客戶端保留本機待同步進度，稍後重試。這不增加日誌欄位，也不改變正式 Worker 設定。

### Sync reliability acceptance

- A token request does not send ambient cookies for reads/writes. When both are present, the Worker uses the explicit token and never falls back to a different cookie, including during logout.
- A write that returns 409 is followed by an account-scoped read. When the remote data confirms the submitted snapshot, adopt the current revision without writing again; keep any newer local edit pending. Different progress still requires an explicit conflict decision. The current tab remembers an unacknowledged attempt; a reload only auto-acknowledges a matching local snapshot.
- Run npm test, npm run test:sync-local and node tests/sync-browser.cjs after building. Browser fixtures simulate lost responses and blocked cookies. They do not certify physical iOS storage persistence.
