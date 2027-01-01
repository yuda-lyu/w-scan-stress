# 現況(state)

本檔只記現況(各功能做到哪裡、對應之規則帳本條目與測試檔、已知缺口與待辦、最近一次驗證),不寫過程(過程寫入 `sgud/exp/experience.md`).接續工作先讀本檔.

## 功能現況

| 功能 | 狀態 | 規則帳本 | 測試檔 |
| --- | --- | --- | --- |
| 壓力測試主函數 `WScanStress(fdOut, opt)`(逐級施壓、安全閘、session、遮蔽、報告) | 完成(2026-12-29 sx1833:`stay` 以開始時刻加 t 秒為準;`check.status` 所列之 4xx、5xx 不計連線失敗,不符者恰計入兩比例之一;`{{鍵}}` 之鍵名放寬、只認自有鍵、缺鍵提示一次;數值之 session 值遮蔽、`BigInt` 可用;`gate` 未知子鍵、`smoke` 之無效 `levels`、`procPorts` 之 `__proto__`、無法轉 JSON 之 `meta` 即拒;`fpPending` 既有內容不覆寫;預設標籤不逾 100 字元;本套件之 k6 腳本所印之文字不帶路徑,見 R03、R04、R06、R18、R21。2026-12-22 ss1441:僅 Windows〔非 win32 最先拒〕;`mode` 只收 `level`/`smoke`;嚴格鍵與訊息格式〔V19、不帶值〕見 R03;類別實例不再收;主控台不帶使用者路徑,各級標題不回顯人數,資料夾建立/列舉失敗以固定詞彙加 `code`。2026-12-23 ss1441b:情境之拒絕訊息為 `invalid <位置>: must …`;`k6Version` 之失敗依 `execCli` 之 `failReason` 分類;`meta` 函數之回傳值須為一般物件才附加。2026-12-15 ws1221:結果夾內 `.manifest.json`、`sys.json`、`report.txt` 與 `k6.log` 遮蔽改寫改 wsemi `fsWriteTextAtomic`〔`createParent: false`,失敗流程同改前,訊息 `無法寫入 <檔名>: <原因>`〕,清單檔刪除改 `fsDeleteFileSafe`〔失敗只記日誌〕,取原因統一為 `errReason`,見 R20。2026-12-05 第 909 項:`fdOut` 於讀 opt、取得 k6、取 session、建夾之前以 wsemi `chkPath` 檢;`meta.json` 改原子寫入;`opt.fpPending` 給而無效即拒。2026-12-04 第 896 項:opt 經 `getOptReader` 與 wsemi 判型;k6 輸出遮蔽後寫入 `k6.log`/主控台;子行程 windowsHide) | R20、R19、R01、R03、R04、R05、R06、R13、R18、R21 | `unit-WScanStress`、`unit-WScanStressFake`、`unit-k6Scenario`、`unit-config`、`unit-scenario`、`unit-k6`、`unit-procStat`、`unit-report`、`unit-compare` |
| 報告與對照之讀檔(`src/report.mjs`、`src/compare.mjs`) | 完成(2026-12-31 fe1940:對照之門檻段與 p95 段以同一判定認定未發出;`failedChecks`、`failStat`、`cpuOf`、`ratio` 之必須參數給了而無效即拒;`scenario` 之階段內容不合格者整個從缺並加註;`labels` 之數字 0 顯示為 0,見 R13、R21。2026-12-29 sx1833:`meta.json`、`sys.json`、`summary.json` 逐層檢形狀,不合者該項從缺並照常產出;以外來文字為鍵者只取自有鍵;公開輔助函數之必須參數以固定訊息拒絕,見 R21。2026-12-15 ws1221:共用之 `g`、`ms`、`pad`、`padL` 合併為內部檔 `src/fmt.mjs`,輸出不變〔改前改後逐字對拍 0 差異〕;檔案存在判斷經 `fsExists`、`failStat` 讀 `k6.log` 經 `fsReadText`〔失敗拋 `無法讀取 k6.log: <錯誤碼>`〕;`buildReport` 之 `statSync` 刻意維持,見 R20。2026-12-05 第 909 項):`readSummary` 單一擁有(讀不到、非 JSON、非物件以固定訊息加 `code` 拋,不帶路徑與內容);`buildReport` 之 `fpIn` 參數檢核與 `statSync` 包裝;結果夾 `meta.json` 損毀不再拋錯、加註記列;`metrics` 非一般物件(含陣列)拒且訊息不帶路徑;`summary.json` 內容非一般物件者該級回 `null`(2026-12-22 ss1441) | R19、R13、R21 | `unit-report`、`unit-compare`、`unit-fmt` |
| **依埠找監聽行程(`procPorts` 之資源記錄)**:`src/procStat.mjs` 之 `pidOfPort`/`snapProcs`/`listSnapErrors` | 完成:經 wsemi `execProcessPortPids`(`useSync: true`)(netstat 查無再 `Get-NetTCPConnection`,不依狀態欄;2026-12-15 起以 `returnDetail: true` 取 `ok`/`pids`/`msg`,原以 `onTrace` 取失敗原因,改前改後對拍 74 情境 0 差異);`pidOfPort` 回 PID 數字陣列(收數字字串),失敗拋 `監聽查詢失敗(netstat <原因>, powershell <原因>)`(固定詞彙與離開碼,原文在 `cause`;2026-12-23);行程資源經 `isPidAlive`＋一次 `execProcessList`(`useSync: true`)(2026-12-04,原 `tasklist`);`snapProcs` 失敗記 `{ error }`,日誌/`sys.json`/報告皆列;多 PID 取最小者;每埠每次查詢約 1 秒(本機 OS) | R15、R05、R13 | `unit-procStat`、`unit-report`、`unit-WScanStress` |
| 瀏覽器擷取 `src/capture.mjs` | 完成(不在 `dist` 內);2026-12-29 sx1833:請求本體以整次擷取內唯一之編號對應、用完即刪(內部檔 `src/capBody.mjs`),排空之等候數與請求數成正比,`maskUrlDef` 逐字保留未遮蔽之部分,`fpBase` 內容不合格式者提示而不比對,見 R22;2026-11-13 起預設啟動點經 `w-playwright` 之 `launchChromium`(`dependencies` 含 `w-playwright`,已移除 `playwright`;`playwright-core` 之精確版由其帶入);瀏覽器介面之錯誤為 `<動作>失敗(<錯誤碼>)`(帶 `code`,原始錯誤在 `cause`;2026-12-23);不自動下載;README〈擷取〉與 jsdoc 已寫安裝/離線/守門參數/Chrome、Edge 驗證狀態。2026-12-05 第 909 項:擷取結果 `fpOut` 於啟動瀏覽器前以 `chkPath` 檢(空字串、純空白、NUL 即拒),結果改原子寫入(失敗保留舊檔、不留暫存檔)。`opt` 全部鍵嚴格讀取(給了而無效或讀取拋錯即拒,先於啟動瀏覽器與寫檔;無寬鬆鍵,逐鍵判準見 R03;函數鍵 2026-12-22、其餘 2026-12-23),等待 request 本體用 wsemi `waitFun`,訊息不帶 `url` 與值 | R16、R19、R03、R21、R22 | `unit-capBody`、`unit-capture`(〈實擷〉各案需受管 headless shell:`await wpw.ensureChromium()`;其餘以替身或假瀏覽器,不啟動瀏覽器)、`unit-pwOnly` |
| 文件與程式同步(README、jsdoc、`g.mjs`、opt 鍵) | 完成 | R12 | `unit-docs` |
| 日期與時間字串不自寫(結果資料夾名之本機時間、`meta.time`、清單工具之查得日) | 完成(2026-12-04,第 866 項):資料夾名取自 wsemi `date2str(d)` 之年月日時分,時間無效或換算後年份超出 0000～9999 於取 k6、取 session、建夾之前拋錯;`meta.time` 同一 `Date`、查得日 `nowDay2str()`;相依 `wsemi ^1.9.98`;`src` 不匯入 dayjs,`dist` 已重產且不含 dayjs(測試工具 `test/tools/dateChild.mjs` 仍匯入 dayjs 以模擬使用端全域語系) | R17 | `unit-dateTime`(子行程 `env.TZ`,35 案) |
| **外部執行檔 k6.exe 之存放、下載、校驗與離線**(主控之跨套件規格〈外部執行檔之存放下載校驗與離線〉) | 完成(2026-10-29):C 類、主幹模式;`bin/manifest.json` 記 k6 版本標籤資產網址與校驗值;`src/ensureBins.mjs` 轉呼叫 wsemi `fsEnsureBins`(2026-12-15 起一行版:`opt` 原樣交 `callerOpt`,九鍵不採用,對拍 36 情境 27 相同、9 項預期之差異,見 R14、README〈Breaking changes〉);`WScanStress` 經它取得 k6;已移除 `src/download.mjs`、`fdTools`、`TOOLS`;離線缺檔(`E_OFFLINE_MISSING`)訊息只列檔名與準備方法,sha256、大小、`cachePath`/`mirrorPath` 在 `err.missing[]`(wsemi 1.9.64 起,2026-11-18 測試與 README〈外部執行檔〉已跟進,套件端無包裝) | R14、R11、R09 | `unit-binManifest`、`api-ensureBins`、`unit-genBinManifest`、`unit-WScanStress`(末案:真 k6 經鏡像取得) |
| k6 版本更新工具 `toolg/genBinManifest.mjs`(`--tag`、`--dry`) | 完成;已連網實跑:v2.3.0,乾跑 unchanged | R14 | `unit-genBinManifest` |
| **檔案存在、讀取、寫入、刪除經 wsemi;取原因與格式輔助各只一份**(`fsExists`、`fsIsFile`、`fsReadText`、`fsWriteTextAtomic`、`fsDeleteFileSafe`;`errReason`、`writeError`、`readError`;`src/fmt.mjs`) | 完成(2026-12-15 ws1221):逐站之失敗處置同改前(拋或記日誌),訊息不帶路徑;刻意不套者(`buildReport` 之 `statSync` 與 `readdirSync`、`mkdirSync`/`rmdirSync`、`createWriteStream`、`waitBody`)與理由見 R20 站點表 | R20 | `unit-WScanStressFake`、`unit-scenario`、`unit-report`、`unit-k6`、`unit-fmt` |

## 已知缺口與待辦

- ws1221(2026-12-15)後之已知:①連結情境之真實驗證受限於本機:本機無建立符號連結之權限(`EPERM`),`unit-k6` 之真實符號連結案於無權限之機器只印說明而略過;`locateK6Script` 之 `followLink` 已改以替身驗(使 `lstat` 回報為連結、`stat` 仍為檔案),但 `fsExists`/`fsDeleteFileSafe` 對連結之處置(懸空連結視為存在;刪除連結回 error)仍僅依 wsemi 之文件與原始碼推論、本套件無對應案;②`WScanStress.mjs` 之 `fs.mkdirSync`/`fs.rmdirSync`(結果夾之原子保留與空夾移除)、`k6.mjs` 之 `createWriteStream` 為刻意維持(R20),若 wsemi 日後提供同語意之原子建夾函數再評估.

- 第 909 項後仍未做(範圍外):`procStat.mjs` 之測試注入 `opt` 直讀;`opt.meta` 之鍵可覆蓋保留鍵(如給 `scenario: 'x'`)仍未防,惟報告遇形狀不合者只加註、不再失敗(2026-12-29);`capture` 之 `browser.close()` 失敗會取代先前之錯誤.
- `capture` 取不到重新導向(307、308)後請求之二進位本體:瀏覽器介面之 `headers()` 於該請求不含本套件所加之編號(2026-12-29 實測;改前即如此);須改用非同步之 `allHeaders()` 並改寫事件處理之順序,未做(README 已載).
- 未給 `check.status` 之請求得 200 以外之 2xx、3xx 時,只列於報告〈失敗之檢核〉而不計入安全閘之兩個比例(刻意維持,R06).
- `fpPending` 之既有內容於寫入前讀一次再寫回:多個行程同時寫同一檔者不保證皆保留(README 已載).
- 實跑所需之 k6 取自快取:新複製之 repo 須於可連網環境執行一次 `ensureBins()` 暖 `bin-cache/`(見 experience);否則 `unit-WScanStress` 之實跑與「經鏡像取得」案略過(印出提示).
- 清單對真實廠商檔之正確性:測試不連網,故只由 `toolg/genBinManifest.mjs`(產生時核對廠商 checksums)與首次真實使用(2026-10-29 實測)保證;`bin/manifest.json` 之校驗值不在測試中硬編(避免指紋測試).
- wsemi 尚未實作項(規格 §6 E4):鏡像 `manifest-last.json` 退路、雜湊不符重取主幹清單、檔案組(本套件不需).主幹清單取不到時現行為直接用包內基準清單.
- `docs/`(jsdoc 輸出)含已移除之 `download.mjs.html`:由發布流程重產,不手動動.
- 未驗證項(誠實記錄):本套件的測試不啟動真 Chrome、Edge 或完整 Chromium,故 `browserChannel: 'chrome'|'msedge'` 只驗到「選項轉傳給 w-playwright」(接線測試),其守門生效與否依 `w-playwright` README〈驗證狀態〉(2026-11-13:Chrome 157.0.8103.78、Edge 157.0.4341.46 無頭已驗;有頭、beta/dev/canary 未驗);README 已如實轉述.

- 依埠找行程:`tasklist` 取不到(`procStat` 回 `null`)仍與「無人監聽」同為 `null`(不涉 TCP 狀態,未改);Linux/macOS 不在範圍(本套件僅 Windows).每次查詢約 1 秒屬 wsemi 在本機 OS 上的實測(netstat 查無 → PowerShell 冷啟動),無法在本套件內縮短.
- `README.md`〈Breaking changes〉已記 `pidOfPort`/`snapProcs`/`sys.json` 之介面改變(內部模組,不經主函數匯出).

## 最近一次驗證

- 2027-01-02(sd2013,晚於 1.0.85 之工作樹;外審裁定之修正與共用函數改用):整機取樣改 w-sysmonitor `startSysSampler`(相依 `^1.0.41`)、相對路徑於呼叫當下固定、`fdOut` 保留名與 `capture` 之 `fpOut` 不可寫者先拒、`genBinManifest` 重試與非同步解壓、`capture` 關閉自行啟動之瀏覽器限時(`w-playwright` ^1.0.23;R05、R14、R16、R19,README〈Breaking changes〉之「versions later than 1.0.85」).新行為之 8 案對改前之 `src`、`toolg` 紅;全套 `npm test` 與變異結果見報告 `sd2013-修正報告.md`(主控任務資料夾).

- 2026-12-31(fe1940,晚於 1.0.84 之工作樹;外審 7 條之修正,6 條改程式、1 條改文件〔`maskUrlDef` 之判準〕):`meta.json` 內之數值亦遮蔽(R18)、對照之未發出分組(R13)、`fpBase` 之 `reqs` 須為陣列(R20)、公開函數之必須參數(R21)、`scenario` 之階段內容與 `labels` 之 0(R21).新測試對改前之 `src` 紅 11 案;全套 `npm test` 459 passing、0 failing;有效輸入新舊對拍 444 案 0 處不同;eslint、readme-lint、private-guard、eol-check 通過.行為差異見 README〈Breaking changes〉之「versions later than 1.0.84」;`dist/`、`docs/`、README〈API 一覽〉由發布流程反映.

- 2026-12-29(文件):執行、訊息判讀、中斷處置與不可放寬之作法移入 `sgud/proc/process.md` 並改正過時者,`CLAUDE.md` 只留進入點;`src`、`test` 未動.

- 2026-12-29(sx1833,晚於 1.0.83 之工作樹;四件外審發現之修正,`w-*` 相依與版本未動):新測試對改前之 `src` 紅 55 案;全套 `npm test` 451 通過、0 失敗;eslint、jsdoc、readme-lint、private-guard、eol-check 通過;有效輸入新舊對拍 113 案 0 處不同;改動行機械變異 1,132 項,首輪存活 41、逾時 3,補案與重跑後被殺 1,105,餘 26 項等價(附證據)、1 項使迴圈永不結束(同步懸置).另查證「測試中同步阻塞使閒置連線被關閉」一項:伺服器與用戶端同行程時 0/56 次重現(另一行程為伺服器之對照 6/22),本套件無此情形,未改.報告 `sx1833-修正報告.md`(主控任務資料夾).

- 2026-12-26(晚於 1.0.81 之工作樹;配合 wsemi 1.9.128,須同一次升級;以載入掛鉤指向其編譯複本,未安裝):`errReason` 對帶 `code` 而訊息為 wsemi 固定說明之 Error 取 `message`;`unit-capture`(不含實擷)40、`unit-WScanStressFake` 55、`unit-scenario` 36、其餘 13 檔全過.未跑:`unit-capture` 之〈實擷〉(需瀏覽器).

- 2026-12-23(ss1441b 接續 ss1441:`mode` 打錯字拒絕、嚴格讀取、訊息不帶值、僅 Windows、情境欄位與 `capture` 全部鍵之訊息與嚴格讀取、原生錯誤改固定文字加錯誤碼;版本 1.0.79 未動):全套 `npm test` 374 通過、0 失敗;eslint、jsdoc、readme-lint、private-guard 通過;ss1441 成品之 `src` 對本輪測試紅 43 案;有效輸入 78 組(`normOpt`、情境、假 k6 全流程、假瀏覽器擷取、報告與對照)新舊對拍 0 差異;本輪改動行機械變異 642 項,存活 16 項為 13 項等價(附證據)、3 項補案後轉被殺(`scenario` 之 316 項以自寫工具跑同一組變異,官方工具只跑抽樣).報告 `ss1441b-修正報告.md`(主控任務資料夾).

- 2026-12-15(ws1221b 接續 ws1221:改用 wsemi 既有函數、寫檔改原子寫入、套件內重複合併;`wsemi ^1.9.115`;版本未動):全套 `npm test` 296 通過、0 失敗、0 略過(改前 263,新增 33 案;連跑 5 次皆同);eslint 兩條指令 0 error;改前改後對拍:`ensureBins` 36 情境(27 相同、9 處為預期之差異,見 README〈Breaking changes〉)、`isb64` 3649 筆 0 差異、`pidOfPort` 74 情境 0 差異、成功路徑之輸出樹 0 差異、報告與對照 20 組逐字 0 差異、寫入與刪除失敗 8 情境之流程同而訊息改為不帶路徑;機械變異(`mutcheck`)首輪 182/212 殺、存活 28、逾時 2,補案後重跑 27/27 轉為被殺,餘 3 項(M023、M108、M109)為等價(附可重跑之證據腳本);另一配置(`npm pack` 解開之目錄,不含 `.gitignore`):295 通過、1 失敗為 `unit-binManifest` 之 npm 包檢查案(該配置無 `.gitignore`,又複製了 `bin-cache/`,配置所致,與本輪改動無關);未 commit、未發布.

- 2026-12-05(第 909 項:ds909w 實作、sn909a 審計修正;必須路徑參數 `fdOut`/`fpPending`/`fpOut`、`meta.json` 原子寫入、JSON 讀檔與 `meta.json` 損毀容忍;`wsemi ^1.9.103`):修前紅 14 案(改前 `src` 重驗;T2 正向對照修前綠);審計另修 `finally` 內 `meta.json` 更新缺 `try/catch` 之回歸(新增 2 案對 ds909w 之 `src` 紅);全套 263 通過、0 失敗、0 略過(含真 k6 實跑);變異 28 項全數由斷言轉紅並還原;eslint(`src test g.mjs` 33 檔)0 error,與 `HEAD` 版同;jsdoc(輸出至 `tmp/`)exit 0;自有套件界線掃描必修 0;未跑 UMD 打包(`dist` 由發布流程重產);未 commit(版本未改).
- 2026-12-04(ss896,第 896 項:k6 輸出遮蔽、opt 判型、自寫改 wsemi;`wsemi ^1.9.102`):修前紅 32 案;全套 247 通過、0 失敗、0 略過(含真 k6 實跑);變異 49 項殺 48、1 項等價(`pidOfPort` 傳原值,wsemi 自行轉換);eslint、jsdoc、UMD 打包(輸出至 `tmp/`)通過;真 k6 探測:修前主控台 4 處印出 session 值,修後 0;外審 sol(high)14 條,屬實並修 8、已修於送審後 1、不採 5.未發布(版本未改).
- 2026-12-04(ss866,結果資料夾時間改 wsemi `date2str`,第 866 項):`wsemi` 1.9.98;改前全套 185 通過(升版後須先修假時鐘:1.9.98 之 `nowDay2str` 改以 `Date.now()` 取現在);改後全套 202 通過、0 失敗、0 略過;eslint 與 jsdoc 通過;外審(sol 額度用盡,遞補 neon)6 條:5 條屬實已處置、1 條不採;改前原始碼跑最終版 `unit-dateTime` 紅 11 案;變異 14 項全被抓(2 項等價存活);新舊對拍 419 時區、1972-02 至 2100 之現代時刻 0 差;`npm pack` 裝入乾淨目錄(解析守門、移除 dayjs)驗兩入口通過.未發布(版本未改).

- 2026-12-04(rwss,日期處理改用 wsemi／dayjs,第 846 項):改前全套 167 通過(wsemi 1.9.95 與升到 1.9.97 後各一次);改後全套 185 通過、0 失敗、0 略過,連跑 5 次;`unit-dateTime` 單跑 20 次各 18 通過;改前原始碼跑新測試紅 2 案(年份 0099 未補零,唯一差異);變異 12 項全被抓;eslint 0 錯;`npm pack` 裝入乾淨目錄(解析守門)後 UMD 與 `src` 兩入口檢查通過;解開之發布包補上忽略檔與 k6 快取後全套 185 通過;外審 sol 9 條已逐條核實處置.未發布(版本未改).

- 2026-11-13(pm-ss,瀏覽器啟動改經 w-playwright,排程第 442 項):`node_modules/w-playwright` 為 1.0.1、`playwright-core` 為 1.64.1(精確);新增 `unit-pwOnly`(3 案)與 `unit-capture` 〈啟動經 w-playwright(接線)〉(4 案),修前 5 紅(以空 `PLAYWRIGHT_BROWSERS_PATH` 執行,未啟動任何瀏覽器)、修後綠;三項變異(改回直接引用 `playwright-core`、刪 `executablePath` 轉傳、刪 `channel` 轉傳)皆轉紅;全套 `npm test` 166 通過、0 失敗、0 略過(修前基線:排除〈實擷〉3 案為 156 通過);R-PW-ONLY 盤點 0 處;eslint 與 jsdoc 通過;測試前後登入錯誤次數 0→0(只啟動過受管 headless shell).`toolg/gDistRollup.mjs` 無需改動(`capture.mjs` 不在 `dist` 可達範圍).未發布.報告 `pm-ss-修正報告.md`(主控任務資料夾).

- 2026-11-02(pk-scan-stress,npm 包檢查對齊 dspec〈自有套件之npm發布範圍〉原則 2〈套件測試之 npm 包檢查〉①):`unit-binManifest` 之 npm 包案改為「不得入包」只列外部執行檔與壓縮檔等、改斷言 `sgud/state/state.md` 與 `test/tools/` 隨包(修前紅:舊斷言 `sgud/` 不在包內;修後綠);`.npmignore` 首段改為 `.gitignore` 逐行抄錄(入包清單前後同為 98 檔);變異(假 `.dll`/`.exe`、排除 `sgud`/`test/tools`、移除 `CLAUDE*.md` 列)皆紅;全套 `npm test` 159 通過.本套件無執行期大小上限斷言(`src/`+`dist/`+`bin/` 實測 392889 位元組),待主控裁定是否新增.報告 `pk-scan-stress-修正報告.md`(主控任務資料夾).未發布.

- 2026-10-30(stress01,依埠找行程改 wsemi):修前紅(舊 `pidOfPort` 對自己的監聽 0/15)→ 修後綠(15/15);`unit-procStat`/`unit-report`/`unit-WScanStress` 通過;變異與全套 `npm test` 結果見報告 `stress01-修正報告.md`(主控任務資料夾).未發布(版本仍為 1.0.3 之 `package.json`,發布為使用者作業).

- 2026-10-29(bin-scanstress):新測試 `unit-binManifest`、`api-ensureBins`、`unit-genBinManifest`、`unit-docs` 與 `unit-WScanStress` 通過;變異 24 項全被殺;真實連網首次使用(主幹清單 404 → 退基準清單 → 下載 zip → 解出 → 校驗)4.7 秒;主控工具 `scan-bins.mjs --only w-scan-stress` 為 OK;全套 `npm test` 結果見報告.
- 未發布:版本仍為 1.0.2(發布為使用者作業);`dist` 不於本輪重產(以 `tmp/` 內之打包副本驗證 UMD:`require` 得函數、`.ensureBins` 為函數、打包後之 `fsEnsureBins` 可用).
