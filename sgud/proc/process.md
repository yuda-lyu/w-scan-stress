# 處理要點

本檔記壓測之執行、失敗訊息之判讀、中斷後之處置與開發注意事項.選項、情境格式與報告之說明以 README 為準,規則以 `sgud/rule/` 為準,此處不重述.

## 1. 執行

- 專案內建入口:`node g.mjs`(受測系統為 `test/tools/demoServer.mjs`,`mode: 'smoke'`,輸出於 `./test/output`).臨時壓測他案者,執行檔與輸出皆放 `tmp/`;受測系統之登入與情境屬使用方,不放本套件.
- 先以 `mode: 'smoke'`(1 位虛擬使用者走 1 趟)確認報告〈失敗之檢核〉為空,再給 `levels` 逐級施壓.
- 只對自己有權限測試之系統施壓;本套件之測試與範例一律以 `127.0.0.1` 自建之示範服務為對象(規則 R08).
- 時間約為 級數 ×(`ramp`＋`dur`)＋(級數−1)×`gap`＋各級 k6 之收尾(30 秒內);預設 7 級約 27 分鐘.安全閘觸發即中止該級且不再加壓,故可能較短.
- 施壓期間勿進行其他測試或重啟受測服務.k6 與受測服務同機時,k6 本身亦佔用處理器,報告列整機平均與最高供判斷;各行程之 CPU 以單核為 100%,前後 PID 不同(行程重啟)者不計.

## 2. 完成與失敗之判斷

- resolve 只代表流程跑完,不代表系統通過壓測:須看回傳之 `levels[].gate`(是否觸發安全閘)與報告.
- 參數、情境與 k6 有誤者,於取得 session 之前即 reject;取得 session 之後之失敗仍會釋放 session,釋放時之錯誤不取代原始錯誤.
- `invalid <位置>: must …` 為參數或情境有誤,位置直接指出鍵或欄位(如 `opt.gate`、`phases[0].steps[0][1].url`),訊息不帶所給之值.

reject 之其他訊息:

| 訊息 | 原因 |
|---|---|
| `operating system is not windows` | 非 Windows;最先檢查 |
| `invalid opt.fdTools: removed, use opt.k6Path or env W_BIN_CACHE` | 給了已移除之 `fdTools` |
| `invalid opt.k6Path: must be a k6 executable, not a .cmd or .bat file` | `k6Path` 為批次檔 |
| `系統時間無法表示為結果資料夾名之時間(…)` | 系統時鐘異常 |
| `offline: missing …`(`code` 為 `E_OFFLINE_MISSING`)等 wsemi `fsEnsureBins` 之錯誤 | 離線而快取與鏡像皆無,或下載、校驗失敗;明細在 `err.missing` |
| `無法執行 k6(<原因>)` | 取 session 之前以 `k6 version` 確認失敗(防毒擋下、非執行檔等) |
| `找不到 k6 腳本(本套件之 src/k6Scenario.js), …` | 套件檔案缺漏 |
| `無法啟動 k6(<錯誤碼>)` | 施壓時 k6 無法啟動 |
| `無法寫入 <檔名>: <原因>`、`無法讀取 k6.log: <原因>` | 結果資料夾內之檔寫不出或讀不到;原因為錯誤碼或固定說明,不帶路徑 |
| `無法讀取 fpIn 指定之結果: <錯誤碼>`、`無法解析 <參數> 指定之彙總: 非合法之 JSON` | 報告或對照函數之輸入有誤 |

只記日誌而流程續行者:

| 訊息 | 處置 |
|---|---|
| `invalid opt.releaseSessions: must return an array of the sessions not released …`、`opt.releaseSessions 拋錯, 視為全部未能釋放: …` | 全部視為未能釋放並存檔;`releaseSessions` 須回傳未能釋放者之陣列,全部釋放則 `[]` |
| `未能釋放 N 個, 已存於<位置>…, 請另行處理後刪除` | 逐一登出後刪除該檔(含 session 之值);指定之檔內已有內容者,接於其後或另存新檔名,訊息會寫明 |
| `情境引用而 session 未提供之 {{鍵}} 共 N 個, 該處以原字面送出` | 補上 session 之鍵,或改正情境之鍵名 |
| `無法刪除清單檔 .manifest.json(…), 請手動刪除: <原因>` | 手動刪除(含 session 之值) |
| `第 N 級之 k6.log 遮蔽失敗, …` | 該檔可能含 session 之值,勿外傳 |
| `施壓前(後)查詢監聽行程失敗(…)`、`無法更新 meta.json: <原因>` | 只少該項紀錄 |

每級結束印 `k6 結束 exit=<碼>`:0 為全部門檻通過,99 為有門檻未過或被安全閘中止.印出「完成!」區塊者流程已跑完.

`src/capture.mjs` 之失敗為 `<動作>失敗(<錯誤碼>)`,原始錯誤在 `cause`.

## 3. 中斷後之處置

Ctrl+C 或強制終止時收尾不會執行:session 未釋放,且結果資料夾內留有 `.manifest.json`(含 session 之值).須另行登出該批 session 並刪除該檔.由外部終止者,對該 node 行程以 `taskkill /F /T /PID <pid>` 連同子行程 `k6.exe` 一併結束,之後確認兩者皆已不在.

## 4. 開發注意事項

- 模組分工、單一擁有者與匯出見 `sgud/rule/rulebook.md` 之〈0. 套件定位與單一擁有者〉與 R01;本機測試與實跑所需之 k6 見 R09、R14.
- `src/k6Scenario.js` 由 k6 執行,不經打包,也不引用網路上之函式庫;自 `dist` 執行時以 `../src/k6Scenario.js` 取得,故 `src/` 須隨套件發布.
- `capture.mjs`、`report.mjs`、`compare.mjs` 不經主函數匯出,使用方以 `w-scan-stress/src/…` 引用.
- `src` 新增 `node:` 模組之匯入時,同步列入 `toolg/gDistRollup.mjs` 之 `globals` 與 `external`.
- 瀏覽器一律經 `w-playwright` 啟動(R16);`unit-capture` 之實擷案需其受管之 headless shell,以 `await wpw.ensureChromium()` 取得.
- Lint 兩條指令見 R10,產文件之驗證見 R02(勿覆寫 `docs/`).

下列作法不可放寬,改動前先讀所列規則:

| 作法 | 放寬之後果 | 規則 |
|---|---|---|
| 先檢核參數與固定情境、確認 k6 可執行,再取 session | 登入全部虛擬使用者後才發現有誤,並可能留下 session | R03 |
| 結果資料夾於取 session 之前以非遞迴 `mkdir` 建立,同名者加序號 | 並行呼叫共用同一夾而互相覆寫;或於取 session 後才失敗 | R04 |
| 刪清單檔、釋放、存未釋放者、更新 meta 四步各自獨立 | 一步失敗使其後不執行,或取代原始錯誤 | R04 |
| 遮蔽先於寫入與印出;先遮蔽再序列化 | session 之值留在日誌或報告;或產生不合法之 JSON | R18 |
| k6 之啟動失敗(同步拋錯與 `error` 事件)與日誌開檔失敗皆 reject | 成為未捕捉之例外,或失敗而當成完成 | R05 |
| 彙總損毀或缺安全閘指標者視為觸發 | 被中斷之一級當成通過而繼續加壓 | `rulebook.md` §3 ⑤ |
| 安全閘門檻以 `<=` 比較並於觸發時中止 | 上限給 0 者連零失敗也算未過;或失控時不停止 | `rulebook.md` §3 ⑤ |
