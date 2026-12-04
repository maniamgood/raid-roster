# Discord 出團報名串接

建議採用「Discord 按鈕報名、網頁看整月」：保留現有 Google 試算表，同一筆出席資料同時供網頁與 Discord 使用。所有參與成員使用相同功能，不分團長、成員或僅檢視。

先看[可點擊的操作示範](https://maniamgood.github.io/raid-roster/discord/preview.html)；示範使用合成資料，不會修改正式紀錄。

## 團員會怎麼用

1. 在指定 Discord 伺服器輸入 `/raid date:2026-12-05`。
2. App 會發出當日副本、可出席成員數、可用角色數，以及「○ 可以／△ 不確定／× 不行／清空」按鈕。
3. 點按鈕後，只有操作者看得到角色選單；選擇一隻角色完成登記。角色超過 25 隻時分頁顯示。
4. 出席寫回原本試算表，公開訊息更新人數；網頁於下一次同步後顯示。
5. 從網頁修改出席後，按 Discord 訊息的「更新人數」讀取最新摘要。

出席仍按「角色 × 日期」記錄。兩場副本在同一天使用同一天的出席資料；同一成員的分身不會重複計入可出席人數。角色目前由使用者每次選擇，沒有綁定 Discord 帳號或自動判定主角色。

## 已備妥與尚待完成

| 項目 | 狀態 |
| --- | --- |
| 簽章驗證、指定伺服器限制、延後回覆 | 程式與測試已完成 |
| `/raid`、出席按鈕、角色分頁、公開摘要更新 | 程式與模擬 API 測試已完成 |
| Google Apps Script 原子更新單格出席、版本保護 | 在根目錄 `Code.gs` v2，需部署到原 Google 專案 |
| Discord App、Bot、邀請與指令註冊 | 需要用你的 Discord 帳號設定 |
| Cloudflare Worker 正式部署 | 需要用你的 Cloudflare 帳號設定 |
| 真實 Discord 伺服器端到端驗證 | 等帳號設定與部署完成後執行 |

程式存在不代表 Bot 已加入伺服器。這次不會自動向 Discord 頻道發送訊息。

## 架構與選擇原因

```mermaid
flowchart LR
  D[Discord 指令與按鈕] --> W[Cloudflare Worker]
  W --> A[Apps Script v2]
  A --> S[原 Google 試算表]
  H[現有 GitHub Pages] --> A
  W --> M[Discord 摘要訊息]
```

Discord 的互動必須在 3 秒內先回應，因此 Worker 先確認收到操作，再讀寫試算表及更新訊息，不會等待 Sheets 完成才回應。[Discord 官方互動文件](https://docs.discord.com/developers/interactions/receiving-and-responding)

Apps Script v2 的 `setAttendance` 會在伺服器鎖定內只改指定的出席格；Worker 不會先下載整個成員資料再整包覆寫。網頁的版本檢查也需要同時啟用，避免舊畫面蓋掉 Discord 剛寫入的出席。

## 第一步：更新 Google 後端

1. 打開目前存放出團資料的 Google 試算表，進入「擴充功能 → Apps Script」。
2. 用根目錄新的 `Code.gs` 整段覆蓋原程式。沿用既有試算表，不刪除 `Players`、`Raids` 或 `Meta`。
3. 「部署 → 管理部署 → 編輯 → 新版本 → 部署」。沿用原部署網址。
4. 開啟部署網址，應能在回傳資料看到 `apiVersion: 2` 與 `capabilities.attendancePatch: true`。
5. 所有已開啟出團表的人重新整理一次，讓前端讀取新版後端能力。

原先的資料會保留，缺少 `revision` 的舊成員視為第 0 版。Discord 更新和其他人的變更會提高版本；舊版本的修改會被擋下，讓使用者保留自己的修改後載入最新內容。

## 第二步：建立 Discord App

1. 到 [Discord Developer Portal](https://discord.com/developers/applications) 建立一個新的出團 App。
2. 記下 General Information 的 **Application ID**、**Public Key**。
3. 在 Bot 頁面取得 **Bot Token**，存在自己的設定中。
4. 在 Discord 開啟「使用者設定 → 進階 → 開發者模式」，對Discord 伺服器按右鍵複製 **Server ID**，作為 `DISCORD_SERVER_ID`。
5. 在 App 的 Installation／OAuth2 設定使用伺服器安裝，選 `bot` 與 `applications.commands`。給 Bot「檢視頻道、傳送訊息、嵌入連結」權限，再用安裝連結加入Discord 伺服器。

這是 HTTP 指令與按鈕 App，不需要開啟 Message Content Intent。若頻道另外限制權限，也要讓 Bot 可以查看、發送及編輯自己的摘要訊息。

## 第三步：準備設定

在專案根目錄執行：

```sh
cp discord/env.example discord/.dev.vars
```

在自己的電腦填入 `discord/.dev.vars`：

| 名稱 | 值 |
| --- | --- |
| `DISCORD_APPLICATION_ID` | App 的 Application ID |
| `DISCORD_PUBLIC_KEY` | App 的 Public Key |
| `DISCORD_SERVER_ID` | Discord Server ID |
| `DISCORD_BOT_TOKEN` | App 的 Bot Token |
| `DISCORD_BRIDGE_SECRET` | 自訂至少 32 字元的隨機字串 |
| `APPS_SCRIPT_URL` | 目前 Apps Script 的 `/exec` 部署網址 |

可用 `openssl rand -hex 32` 產生串接密鑰。把相同的 `DISCORD_BRIDGE_SECRET` 加到 Apps Script 的「專案設定 → 指令碼屬性」。這是兩個服務之間的設定，不需要團員輸入，也不會顯示在網頁。

`.dev.vars` 已被 Git 忽略；不要把 Bot Token 或串接密鑰寫進 `index.html`、公開倉庫或對話。

## 第四步：部署 Worker 與註冊指令

以下命令需 Node.js 22.15 以上。先完成 Cloudflare 登入：

```sh
npx wrangler login
npx wrangler deploy --config discord/wrangler.jsonc
npx wrangler secret bulk discord/.dev.vars --config discord/wrangler.jsonc
```

`secret bulk` 支援 `.env` 格式並上傳服務設定；它不會把密鑰寫入前端。[Cloudflare Wrangler 指令文件](https://developers.cloudflare.com/workers/wrangler/commands/workers/#secret-bulk)

部署後取得 `https://你的-worker.workers.dev` 網址：

- 檢查 `/health`：`configured: true` 只代表所需設定已提供，完整功能仍需下列測試。
- 在 Discord Developer Portal 的 General Information 設定 **Interactions Endpoint URL** 為 `https://你的-worker.workers.dev/interactions`。Discord 會送出已簽章的 PING 進行驗證。

先預覽要註冊的指令，再正式註冊到Discord 伺服器：

```sh
node discord/register-command.mjs
node --env-file=discord/.dev.vars discord/register-command.mjs --apply
```

預覽不會對 Discord 寫入。`--apply` 只建立或更新這個 App 的 `/raid`，不會清除它的其他指令。

## 第五步：在自己的測試頻道驗證

1. 網頁新增一筆測試副本，輸入日期、合理人數。
2. 在 Discord 測試頻道執行該日期的 `/raid`，核對副本與成員人數。
3. 按「可以」，選擇測試角色；核對 Discord 與網頁的同一天同一格。
4. 改成「不確定」「不行」，再清空，確認其他角色和其他日期不受影響。
5. 從網頁更改一次出席，按 Discord 的「更新人數」核對摘要。
6. 兩隻同一成員的角色都設「可以」，確認可出席成員仍只增加一人。
7. 測試完成後刪除測試排團；刪除排團會保留角色出席，若要清除測試出席請另行清空。

## 現階段限制

- 仍使用 Google Sheets，讀寫延遲不會因為多了 Discord 就消失；先回覆已收到操作，再顯示完成結果。
- 網頁目前每 10 秒嘗試同步；輸入或有未儲存變更時暫停更新畫面。
- 網頁修改不會主動推送到所有既有 Discord 訊息。每則訊息有「更新人數」按鈕；Discord 成功報名後會更新該則來源訊息。
- 尚未提供自動開團通知、定時提醒、Discord 帳號綁定或多伺服器共用。需要這些功能時再擴充，避免現在改動團員的使用方式。
- 真實頻道權限、Discord App 與 Cloudflare 帳號設定尚未完成，因此目前只通過模擬 API 測試。

## 開發檢查

在根目錄執行 `npm test`，包含真正的 Ed25519 簽章驗證、錯誤伺服器阻擋、延後回覆、角色分頁、單格出席寫入與 Discord 訊息長度限制。測試不會連線到真實 Discord 頻道。

打包檢查可使用 `npx wrangler@4.171.0 deploy --dry-run --config discord/wrangler.jsonc`。此檢查已通過，不會部署 Worker。
