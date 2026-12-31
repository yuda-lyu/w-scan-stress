# 規則帳本

本檔為套件設計與開發階段之規則帳本,為要求程式碼須長成什麼樣,或由規格產出之測試(項目/說明/流程)有哪些,包含軸、單一擁有者、已知限制、破壞性變更紀錄,以及對應是哪些測試檔案或指令等,由agent自行編列、擴充與維護.

以[規則]為單位(而非以缺陷站點為單位).每條附:規則內容、盤點指令(可重跑)、站點全集與判準(已套/未套/刻意不套)、對應測試.盤點指令皆於套件根目錄執行.

## 分冊索引

2026-12-26 起依類型分冊(只搬移,條號、節號、標題與內容不變).他處所引之「rulebook.md 之某條」依下表找到所在之檔.新增規則時編號續用、寫入所屬分冊,並更新本表.

| 檔 | 內容 | 條號或節 |
|---|---|---|
| `rulebook.md`(本檔) | 總說明、套件定位與單一擁有者、模組分工、JSDoc、測試規範、Lint、文件、規則 → 測試對照、破壞性變更紀錄 | §0 套件定位與單一擁有者、R01、R02、R09、R10、R12、§2 規則 → 測試對照、§3 破壞性變更紀錄 |
| `rulebook_input.md` | 參數檢核、session 生命週期與遮蔽、情境格式與執行、路徑與出檔、測試目標、報告、日期、檔案讀寫、外來之鍵與內容 | R03、R04、R06～R08、R13、R17～R21 |
| `rulebook_process.md` | 子行程、打包、k6.exe、依埠找行程、w-playwright、擷取之請求本體 | R05、R11、R14～R16、R22 |

## 0. 套件定位與單一擁有者

- 本套件為基於 k6 且可注入情境(scenario)與工作階段(session)之壓力測試工具,僅支援 Windows.作法比照 `w-scan-dep`、`w-scan-vulnerability`(單一主函數,子模組分工,JSDoc 與 README 寫法一致).
- 單一擁有者:

| 事項 | 唯一擁有者 | 他處只引用不重寫 |
| --- | --- | --- |
| 對外主函數 | `src/WScanStress.mjs` 之 `WScanStress(fdOut, opt)`(預設匯出) | README `Options`、`g.mjs`、jsdoc `@example` 皆自此衍生 |
| k6 之取得(下載、校驗、快取、鏡像、離線) | `src/ensureBins.mjs`(轉呼叫 wsemi `fsEnsureBins`)與 `bin/manifest.json`(由 `toolg/genBinManifest.mjs` 產生),見 R14 | README〈外部執行檔〉;`WScanStress.ensureBins` 為其靜態屬性 |
| k6 之執行、安全閘判定 | `src/k6.mjs` 之 `runK6`、`gateTriggered`、`locateK6Script` | — |
| 情境格式 | `src/k6Scenario.js` 檔頭說明(k6 讀取端)與 `src/scenario.mjs` 之 `validateScenario`(檢核端) | README〈情境〉 |
| 預設參數、安全閘 | `src/config.mjs` 之 `DEFAULTS`、`GATE` | README `Options`、`k6Scenario.js` 之環境變數預設值 |
| 資源記錄 | `src/procStat.mjs` | — |
| 文字報告、對照 | `src/report.mjs`、`src/compare.mjs` | — |
| 報告與對照共用之格式輔助(`g`、`ms`、`pad`、`padL`)與外來內容之取值(`own`、`isNum`、`objOf`、`labelOf`、`thsOf`;R21) | `src/fmt.mjs`(內部,不經主函數匯出,README 不引用;R20) | `report.mjs`、`compare.mjs`、`WScanStress.mjs`(只 `objOf`)只匯入不重寫 |
| `{{鍵}}` 之寫法 | `src/k6Scenario.js` 之 `fill`(代入)與 `src/scenario.mjs` 之 `VAR_RE`(計缺鍵);k6 腳本不經打包故各寫一份,由 `unit-k6Scenario` 斷言兩者一致 | — |
| 寫入/讀取失敗之取原因與訊息(`errReason`、`writeError`、`readError`)與取錯誤碼(`codeOf`:只收非空字串,讀取即拋錯視為無碼) | `src/scenario.mjs`(R20) | `WScanStress.mjs`、`capture.mjs`、`report.mjs` 只匯入不重寫 |
| 瀏覽器擷取 | `src/capture.mjs`(經 `w-scan-stress/src/capture.mjs` 引用,不在 `dist` 內) | — |
| 擷取之請求本體編號與暫存 | `src/capBody.mjs`(內部,README 與 `dist` 不引用;R22) | `capture.mjs` 只匯入 |

- 已知限制:①僅 Windows(k6 之 Windows 版、依埠找行程經 wsemi `execProcessPortPids`(`useSync: true`)〔`netstat`＋`Get-NetTCPConnection`,見 R15〕、行程清單經 wsemi `execProcessList`(`useSync: true`)〔PowerShell〕、`tar.exe`).②主函數捕捉不到 Ctrl+C/行程被終止:此時 `finally` 不執行,session 未釋放且結果資料夾內 `.manifest.json`(含 session 之值)留存,須使用方自行處理(README〈Notes〉).③`capture.mjs` 經 `w-playwright`(自有套件,其精確版之 `playwright-core` 由它帶入;見 R16)啟動 Chromium 系瀏覽器並需其瀏覽器,`dist`(`main`)不含之.④k6 取得走清單之版本標籤資產網址(不查 GitHub API),主幹模式連網時每次呼叫先取一次 `raw.githubusercontent.com` 之主幹清單(2026-10-29 起,見 R14).

## 1. 規則(程式碼須長成什麼樣)

本節之 R03～R08、R11、R13～R20 已分冊,所在之檔見〈分冊索引〉.

### R01 公開入口與模組分工

- 內容:`src/WScanStress.mjs` 只有一個預設匯出之 async 函數;k6 執行/安全閘、情境、資源記錄、報告、對照、擷取各在子模組(k6 之取得在 `ensureBins.mjs`,為預設匯出之薄轉呼叫,亦作為 `WScanStress.ensureBins` 靜態屬性;報告與對照共用之格式輔助在內部檔 `fmt.mjs`,擷取之請求本體暫存在內部檔 `capBody.mjs`);主檔只做參數檢核與流程編排.子模組之函數可具名匯出供單元測試,但不經主檔再匯出.
- 盤點:`grep -n "^export" src/*.mjs`;`grep -c "^export default" src/WScanStress.mjs`
- 站點全集與判準:`WScanStress.mjs` 僅 `export default`(已套;`ensureBins` 以靜態屬性掛上,不加具名匯出,否則 rollup UMD 改輸出 `exports.default`,破壞 `require('w-scan-stress')`);其餘模組僅具名匯出(`fmt.mjs`、`capBody.mjs` 為內部檔,只具名匯出,不入 README 與公開匯出),`capture.mjs`、`ensureBins.mjs` 另有預設匯出(刻意:README 以 `import capture from 'w-scan-stress/src/capture.mjs'`、`import ensureBins from 'w-scan-stress/src/ensureBins.mjs'` 引用).
- 對應:`test/unit-WScanStress.test.mjs`、各 `unit-*.test.mjs` 以模組為單位.

### R02 JSDoc 風格(同 w-scan-dep、w-scan-vulnerability)

- 內容:①檔頭 `//` 註解說明本檔職責.②每個函數(含模組私有、具名匯出者)有 `/** */`,繁體中文,首行一句話,必要時空行後補充;`@param {型別} 名稱 輸入…`、`@returns {型別} 回傳…`,非同步為 `@returns {Promise} 回傳Promise，resolve回傳…，reject回傳錯誤訊息`.③主函數 `@class` 並附 `@example`,內容與 `g.mjs`、README 範例一致.④`src/` 不得有 BigInt 字面值(jsdoc 會當掉).⑤箭頭函數之極短輔助(`ms`、`pad` 等單行)可不加.
- 盤點:`grep -nE "^(export )?(async )?function |^(export )?const [A-Za-z]+ = (async )?\(" src/*.mjs`(逐一對照其前有 `*/`);`grep -nE "\b[0-9]+n\b" src/*.mjs src/*.js`(須無輸出).
- 判準:函式型站點皆有 jsdoc 為已套(`WScanStress.mjs` 之 `releaseAll` 與 `WScanStress`、`k6.mjs`/`config.mjs`/`procStat.mjs`/`scenario.mjs` 之匯出函數、`ensureBins.mjs` 之 `ensureBins`、`capture.mjs`、`report.mjs`、`compare.mjs` 之匯出函數);單行 `const xx = (...) =>` 輔助為刻意不套(`fmt.mjs` 之全部,`capture.mjs` 之 `queryNameOf`、`ckReqs`、`capIdOf`,`report.mjs` 之 `pct`、`cpuTxt`、`memTxt`、`sysCpuTxt`、`mustObj`、`arrOf`、`isProcSnap`、`isSys`、`isScenarioMeta`,`WScanStress.mjs` 之 `jsonOf`,`compare.mjs` 之 `uniq`,`scenario.mjs` 之 `isNum`、`isB64`).2026-10-18 盤點:無 BigInt 字面值.
- 對應指令:`node_modules/.bin/jsdoc -c <以 .jsdoc 為底、destination 改至 ./tmp/ 之設定>` 須 exit 0.

### R09 測試規範(本套件對 role-coder-for-test 之落實)

- 內容:①檔名 `unit-*.test.mjs`(純函式、注入之 `fetch`、本機示範服務、真 k6/真瀏覽器之整合亦屬此層)與 `api-*.test.mjs`(`api-ensureBins`:`ensureBins` 之取得、鏡像、快取、離線與主函數之接線;本機 HTTP 伺服器與真實資料夾,不另開子目錄);輔助工具在 `test/tools/`(無 `.test.`).②每條 assertion 上方有 `//規則:` 註解對應本帳本/README/jsdoc 之一句.③`package.json` 之 scripts 僅 `test`(與 `deploy`)、mocha 指令為 `mocha --parallel "test/*.test.mjs" --timeout 180000`;不用 `.mocharc.json`.④測試不寫 `./tmp/`.⑤實跑所需之 k6(測試不連網):環境變數 `K6_PATH` → `PATH` 內之 `k6.exe` → 清單所載之 k6 已在快取(`bin-cache/` 或 `W_BIN_CACHE`)或 `W_BIN_MIRROR` 鏡像者(`test/tools/findK6.mjs`,經 `ensureBins` 離線取得並校驗);皆無則實跑各案略過(印出提示,不假綠也不下載).新複製之 repo 須於可連網環境執行一次 `src/ensureBins.mjs` 暖快取.
- 盤點:`ls test`;`grep -n "\./tmp" test/*.mjs test/tools/*.mjs`(須無輸出);`ls .mocharc* 2>/dev/null`(須無).

### R10 風格與 Lint

- 內容:4 空白縮排、單引號、無分號、`brace-style` 為 stroustrup(`try`/`catch` 不可單行)、物件屬性若跨行則一行一個(`object-property-newline`)、Promise 建構子參數命名為 `resolve`/`reject`.
- 盤點:`node_modules/.bin/eslint src test g.mjs --ext .mjs`(0 error);`node_modules/.bin/eslint src/k6Scenario.js`(0 error).`toolg/gDistRollup.mjs` 之未使用 `getFiles` 沿用參考套件範本,不在 lint 範圍.

### R12 文件與程式同步

- 內容:①主函數與 `normOpt` 讀取之每個 `opt.<鍵>`,皆在 README〈Options〉表(以 `` `鍵` `` 列出)與主函數 jsdoc 之 `@param` 出現.②README 之範例、主函數 jsdoc 之 `@example` 與 `g.mjs` 為同一份程式(以 `g.mjs` 為源,僅 import 行不同);改範例時三處同步改.③`docs/` 由發布流程產製,不手動產.
- 盤點:`grep -ohE "opt\.[A-Za-z0-9_]+" src/WScanStress.mjs src/config.mjs | sort -u`(含註解中者,測試只取程式碼行);`node node_modules/mocha/bin/mocha.js --no-parallel test/unit-docs.test.mjs`.
- 站點全集:`opt` 鍵共 22 個(buildScenario、scenario、getSessions、releaseSessions、fpPending、mode、levels、ramp、dur、gap、batchPerHost、gate、label、k6Path、offline、procPorts、labels、meta、quiet、fdTools〔已移除〕、debug、funLog),以測試擷取為準(2026-12-04 起鍵經 wsemi 讀取函數取得;2026-12-22 起嚴格鍵為 `rd.strict*`,擷取式含 `removed:` 之鍵,見 `unit-docs`).

## 2. 規則 → 測試對照

| 規則 | 測試檔 | 案例 |
| --- | --- | --- |
| R01 | `unit-*.test.mjs` | 各模組之匯出被各檔直接引用 |
| R03 | `unit-WScanStress.test.mjs`、`unit-config.test.mjs`、`unit-WScanStressFake.test.mjs`、`unit-scenario`、`unit-capture`、`unit-report`、`unit-k6`、`unit-compare` | 〈參數檢查〉各案(接線:不取 session、不建資料夾);`normOpt` 之直接案例與〈嚴格鍵 × 輸入形態〉;〈嚴格讀取、平台與去值(假 k6)〉(副作用計次、訊息與主控台不帶值、非 Windows);函數鍵先於啟動瀏覽器;彙總與情境之物件判定 |
| R12 | `unit-docs.test.mjs` | opt 鍵與文件;範例三處一致 |
| R04 | `unit-WScanStress.test.mjs`、`unit-scenario.test.mjs`、`unit-WScanStressFake.test.mjs` | 〈實跑〉:smoke 之釋放與遮蔽、逐級之 pending、釋放拋錯、非陣列、情境產生失敗仍釋放、並行呼叫各自獨立、k6.log 遮蔽、getSessions 失敗移除空夾、fdOut 為檔案;`releaseAll`/`maskDeep`/`maskFile` 之直接案例;假 k6:`meta.json` 原子寫入、寫入失敗、更新時序列化拋錯(照常出報告、遮蔽)與不遮蓋原始錯誤 |
| R05 | `unit-k6.test.mjs`、`unit-procStat.test.mjs` | spawn 失敗 reject(含日誌不可寫);`gateTriggered`;`pidOfPort`/`procStat`/取樣器 |
| R06 | `unit-scenario.test.mjs`、`unit-k6Scenario.test.mjs`、`unit-WScanStress.test.mjs` | `validateScenario` 各案(型別、equals、稀疏陣列、原型名稱、base64);〈各欄無效〉逐站釘住全部拒絕訊息(`invalid <位置>: must …`);k6 腳本以替身模組與虛擬時鐘執行(`test/tools/k6Stub.mjs`:`stay` 之發送時刻、`{{鍵}}`、兩個失敗比例、印出之文字);真 k6 之 4 案(1 位虛擬使用者 1 趟) |
| R13 | `unit-report.test.mjs`、`unit-compare.test.mjs` | fixtures 在 `test/fixtures/run`(唯讀,有雜湊快照);級距不完整/損毀/排序/零門檻/邊界 |
| 擷取 | `unit-capture.test.mjs` | 實擷需受管之 headless shell(`await wpw.ensureChromium()` 取得);事件處理用假瀏覽器(階段歸屬、事件錯誤、排空、fpBase);各鍵之嚴格讀取(先於啟動瀏覽器、起子行程與寫檔);瀏覽器介面之錯誤(固定文字加錯誤碼、`cause`) |
| R21 | `unit-fmt`、`unit-report`、`unit-compare`、`unit-k6Scenario`、`unit-config`、`unit-WScanStressFake` | 名為 `constructor`、`toString` 等之分組、計時、行程、session 鍵;`meta.json`、`sys.json`、`summary.json` 各層形狀不合;公開輔助函數之必須參數(含沒有值與無效之分別);`scenario` 各階段之內容 |
| R22 | `unit-capBody.test.mjs`、`unit-capture.test.mjs` | 頁面腳本(以替身之 `XMLHttpRequest` 執行)、暫存表之認領、取用、釋放、清空;兩份文件與框架之實擷;釋放後無殘留;排空之等候數與請求數成正比 |
| R16 | `unit-pwOnly.test.mjs`、`unit-capture.test.mjs` | 無直接匯入 playwright/playwright-core 與 `package.json` 宣告;預設啟動點經 w-playwright(`setBrowserTypeForTest` 替身,不啟動瀏覽器)、通道與執行檔轉傳、注入、缺檔 `E_BROWSER_MISSING` |
| R17 | `unit-dateTime.test.mjs` | 結果資料夾時間段與 `meta.time`(多時區、邊界、單一時刻、時間無法表示之拒絕)、清單工具之預設查得日 |
| R14 | `unit-binManifest.test.mjs`、`api-ensureBins.test.mjs`、`unit-genBinManifest.test.mjs`、`unit-WScanStress.test.mjs` | 清單與打包(T1/T2)、取得(T3~T8)、主函數接線、更新工具、真 k6 經鏡像實跑 |
| R15 | `unit-procStat.test.mjs`、`unit-report.test.mjs`、`unit-WScanStress.test.mjs` | 依埠找行程:替身(netstat 有列、狀態錯置、反列 LISTENING、漏列、查詢失敗、多 PID、埠號不合法、數字字串)＋真實監聽＋真實失敗;行程清單一次列舉、PID 不存在、清單失敗;子行程 windowsHide;`{error}` 之報告;呼叫鏈(日誌、sys.json、報告) |
| R18 | `unit-k6`、`unit-scenario`、`unit-WScanStressFake`、`unit-WScanStress` | 主控台與 k6.log 之遮蔽(跨塊、跨串流交錯、兩層跳脫形、尾列、quiet);清單檔值(toJSON);報告;取值拋錯仍釋放;多列之值;超長文字 |
| R19 | `unit-WScanStressFake`、`unit-WScanStress`、`unit-capture`、`unit-compare`、`unit-report`、`unit-config` | `fdOut`/`fpPending`/`fpOut` 無效於副作用前拒絕、`.` 與相對路徑照常;`buildReport`/`buildCompare` 之參數檢核、讀檔固定訊息與 `code`、`meta.json` 損毀加註記、`metrics` 非物件拒 |
| R20 | `unit-WScanStressFake`、`unit-scenario`、`unit-report`、`unit-k6`、`unit-fmt`、`unit-compare`、`api-ensureBins` | 寫入失敗(磁碟已滿注入、位置被資料夾占住、結果夾或該級資料夾被外力刪除)之三處流程與訊息;`sys.json` 內容與格式;清單檔刪除失敗有碼/無碼與日誌路徑;`k6Path` 不存在;成功時結果夾無暫存與半份檔;`maskFile` 原子、寫入/讀取失敗;`errReason`/`writeError`/`readError`;`failStat`/`buildReport` 之 `k6.log` 為資料夾、`\r` 相接進度列、無 `meta.json`;`loadLevel` 無 `metrics`;`locateK6Script` 同名資料夾與連結(替身與真實符號連結);`fmt.mjs`(`unit-fmt` 直接案與既有 fixtures 案);`ensureBins` 之 opt 存取器拋錯、注入鍵與 `callerOpt` 不採用 |
| 改動範圍 → 測試 | `test/*.test.mjs`(全套約 40 秒,一律全跑) | 本套件無瀏覽器 e2e 分組;`unit-capture` 之實擷 3 案用受管 headless shell |

## 3. 破壞性變更紀錄

- 第 1 次對齊(2026-10-18,版本維持 1.0.0,尚未發布;對外語意之變動皆因尚未發布而直接改,列於待裁示供確認):
  ①`releaseSessions` 拋錯不再使主函數拋出該錯誤,改視為全部未能釋放並回傳於 `pending`;**回傳非陣列(含未回傳值、`false`、`0`、`''`)亦視為全部未能釋放**(原 falsy 視為全部釋放).
  ②`opt` 之檢核更嚴(格式不符者原本在 k6 內才失敗,現於施壓前拋錯);`levels` 不得重複;`ramp`/`dur` 空字串不再取預設;`gap`/`batchPerHost` 空字串不再當 0;`label` ≤ 100 字元;`fpPending` 須為字串.
  ③`runK6` 等移至 `src/k6.mjs`、`releaseAll`/`maskDeep`/`maskFile` 置於 `src/scenario.mjs`(非對外 API).
  ④情境檢核更嚴:`stay.sec`、`ticks[].every` 須為正整數;`check.header.equals`、`check.json[].equals` 必須給;`method` 允許連字號;`bodies` 須為合法標準 base64;稀疏陣列之空位視為未給;`__proto__` 不得為名稱.
  ⑤安全閘門檻改為 `<=` 上限(原 `<`):上限 `0` 變為可用(零容忍),恰等於上限不再算超過;該級彙總缺任一項安全閘指標視為無結果.
  ⑥結果資料夾改為取 session 之前原子保留(原為取 session 之後才建立,且先檢查後建立);`getSessions` 失敗時移除空夾.
  ⑦`capture` 回傳與結果檔新增 `failedSteps`;`buildReport` 對損毀/缺失之級距列出而不拋錯.
- 第 2 次(2026-10-29,外部執行檔制式規格改造,原則 14:不留相容層,下游連帶修正;版本未動):
  ①k6 改經 `ensureBins`(wsemi `fsEnsureBins`)依 `bin/manifest.json` 取得並校驗;移除 `src/download.mjs`(`ensureTool`/`ensureAllTools`/`findLatestCached`/`installVerDir`/`cmpVerDesc`)與 `config.mjs` 之 `TOOLS`、`test/unit-download.test.mjs`.
  ②移除選項 `fdTools`(k6 存放資料夾);快取改 `<套件根>/bin-cache/<sha256>/k6.exe`,位置由 `W_BIN_CACHE`/`ensureBins({ cacheDir })` 決定;給了 `fdTools` 不報錯但不讀取(有測試);`fdOut/tools/` 不再產生.
  ③`offline: true` 改為「只用快取與 `W_BIN_MIRROR`」,不再「沿用快取中最新版本」(缺清單所載版本之 k6 → `E_OFFLINE_MISSING`).
- 第 3 次(2026-10-30,依埠找監聽行程改經 wsemi 1.9.32 之 `execProcessPortPids`(`useSync: true`),原則 14:不留相容層;版本未動;詳 R15):
  ①相依 `wsemi` 升 `^1.9.32`.
  ②`src/procStat.mjs`(內部模組,不經主函數匯出)之 `pidOfPort(port)`:回傳由 PID 字串(找不到與查詢失敗皆 `''`)改為 PID 數字陣列(由小到大,`[]`＝已確認無人),查詢失敗與埠號不合法改為拋錯;埠號須為 Number 整數(原 `Number(port)` 轉換,字串型數字不再接受);`snapProcs(kpSvcPort, opt)` 新增查詢失敗之 `{ error }` 形;新增 `listSnapErrors`.
  ③`sys.json` 之 `procBefore`、`procAfter` 之值新增 `{ error: <原因> }` 形(舊形 `{pid,memMb,cpuSec}`、`null` 不變,`pid` 仍為字串);報告明細新增「施壓前/後查詢監聽行程失敗」列;日誌新增同義訊息.
  ④多個行程監聽同一埠:原取 `netstat` 輸出中第一個符合列,現取 PID 最小者.
  ⑤本機 OS(netstat 漏列新起之監聽)上,修前 `procPorts` 之資源欄全為 `-`(誤判無人監聽),修後可取得;代價為每埠每次查詢約 1 秒(施壓前、後各一次).
  ④新增 `WScanStress.ensureBins`、`src/ensureBins.mjs`、環境變數 `W_BIN_CACHE`/`W_BIN_MIRROR`/`W_BIN_OFFLINE`、相依 `wsemi`、`toolg/genBinManifest.mjs`;`npm test` 不再下載 k6(實跑所需之 k6 見 R09 ⑤).
- 第 5 次(2026-12-04,第 896 項,k6 輸出遮蔽、opt 判型與改用 wsemi;版本未動;逐項見 README〈Breaking changes〉;詳 R03、R05、R15、R18):
  ①相依 `wsemi` 升 `^1.9.102`.②k6 之 stdout/stderr 遮蔽 session 值後以列為單位寫入 `k6.log` 與主控台;report.txt 亦遮蔽.③opt 經 `getOptReader`(非一般物件拒、繼承屬性不讀、`null` 視為未給);數值類不收布林/`'0x10'`、收數字字串;`gap` 超限取預設;`label` 尾點/空白拒;`k6Path`/`offline` 嚴格;`ramp`/`dur` 須為字串;`procPorts` 假值拒.④`ensureBins` 非一般物件 `E_ARG`.⑤`k6Version` 非同步、批次檔拒;行程資源改 `execProcessList`(`useSync: true`).
- 第 4 次(2026-12-04,第 866 項,結果資料夾名之時間改 wsemi `date2str`;版本未動;詳 R17):
  ①相依 `wsemi` 升 `^1.9.98`;`src/` 不再 `import dayjs`,`dist` 不再內嵌 dayjs.
  ②系統時間無效或換算後之本機年份超出 0000～9999 時於取得 k6、取 session 之前拒絕(原照常執行並建怪名夾;無效時間則取得 session 後拋 `RangeError`).
  ③偏移含秒之歷史地方平時(約 1972 年以前),夾名時間可能與原值差 1 分鐘(偏移取整分後換算,同 `date2str`;跨時、跨日、跨年時隨之進退位);現今時刻無差(419 時區、1972-02 至 2100 之對拍 0 差).
- 第 6 次(2026-12-05,第 909 項,必須路徑參數、`meta.json` 原子寫入、JSON 讀檔;版本未動;逐項見 README〈Breaking changes〉;詳 R19、R03、R04、R13):
  ①`WScanStress` 之 `fdOut` 非字串、空字串、純空白或含 NUL 者,於讀 opt、取得 k6、取 session、建資料夾之前 reject `invalid fdOut: …`(原 `''` 寫入目前工作目錄;非字串拋 Node `TypeError`);要寫目前工作目錄須明給 `'.'`.
  ②`opt.fpPending` 給了而非有效路徑(含 `''`、純空白、NUL)即拒絕 `invalid opt.fpPending: …`(原 `''` 取預設、純空白與 NUL 接受);非字串之訊息同改.
  ③`capture` 之 `fpOut` 同上之拒絕,先於啟動瀏覽器;擷取結果改原子寫入(`fsWriteTextAtomic`,寫入失敗保留舊檔、不留暫存檔).
  ④`meta.json` 改原子寫入:寫入失敗時保留舊內容(首次失敗 reject `無法寫入 meta.json: <錯誤碼>`;更新失敗只記日誌),中途中止不留半份.
  ⑤(內部模組)`buildReport`、`buildCompare`:路徑參數無效拋 `invalid …`;讀不到或非 JSON 者拋固定訊息(不含路徑與檔案內容,`code` 保留);`meta.json` 損毀不再拋錯,報告加註記列;`metrics` 非一般物件(含陣列)拒絕.
- 第 7 次(2026-12-15,ws1221:改用 wsemi 既有函數、寫檔改原子寫入、套件內重複合併;版本未動;逐項見 README〈Breaking changes〉;詳 R14、R20、R06、R15、R04、R13):
  ①相依 `wsemi` 升 `^1.9.115`.②`ensureBins(opt)` 一行版:`opt` 原樣交 `callerOpt`,九鍵(`pkgRoot`、`floatingManifestUrl`、`callerOpt` 與 Node 內建模組之注入鍵)不採用;存取器拋錯之 `E_ARG` 訊息不帶 `fsEnsureBins:` 前綴與 `cause`;對 `fs`、`path`、`crypto`、`spawn`、`Readable`、`pipeline`、`callerOpt` 給無效值者由 `E_ARG` 改為不採用.③`.manifest.json`、`sys.json`、`report.txt`、`k6.log` 遮蔽改寫改原子寫入;寫入失敗之訊息由 Node 原生訊息(含路徑)改為 `無法寫入 <檔名>: <原因>`,流程不變;失敗不再留下半份檔.④`k6.log` 讀取失敗之訊息改 `無法讀取 k6.log: <錯誤碼>`(`maskFile`、`failStat`).⑤清單檔刪除改 `fsDeleteFileSafe`(占用時重試),失敗日誌之原因不帶路徑.⑥`locateK6Script` 同名資料夾不再當腳本;`k6Path`、`fpBase`、報告之檔案存在判斷經 `fsExists`(懸空連結之處置見 R20).⑦新增內部檔 `src/fmt.mjs`(合併 `report.mjs`、`compare.mjs` 之 `g`、`ms`、`pad`、`padL`,輸出不變);`reasonOf` 併入 `errReason`;base64 判定改 `isb64`(對拍 0 差異);`pidOfPort` 改 `returnDetail`(對拍 74 情境 0 差異).
- 第 8 次(2026-12-22,ss1441:嚴格讀取、訊息不帶值、僅 Windows;版本未動;逐項見 README〈Breaking changes〉;詳 R03、R13、R15):
  ①`mode` 非 `'level'`、`'smoke'` 即拒(原非 `'smoke'` 一律當 `'level'`,打錯字會全量施壓).②嚴格鍵之 `invalid opt.<鍵>: must be <描述>` 訊息取代原繁體中文訊息(含回顯輸入值者);`capture` 之函數鍵給了而非函數或讀取拋錯即拒.③物件參數與 JSON 內容改 `isPlainObj`:類別實例(含有 `toJSON` 者)、`Map` 作 `gate`、`procPorts`、情境欄位、`getSessions` 元素者改為拒絕;`labels`、`meta` 之類別實例視為未給.④`gate` 子鍵 `null`/`undefined` 改取預設(原拒).⑤錯誤與主控台訊息移除輸入值與使用者路徑.⑥非 Windows 即拒(`operating system is not windows`),先於下載與寫檔.有效設定之行為、結果檔格式與名稱不變(`normOpt` 28 組與假 k6 4 組整輪對拍 0 差異).
- 第 9 次(2026-12-23,ss1441b:情境訊息改 V19、`capture` 全鍵嚴格、原生錯誤改固定文字;版本未動;逐項見 README〈Breaking changes〉;詳 R03、R05、R15、R16、R19):
  ①情境之拒絕訊息由 `<位置>: …須…` 改 `invalid <位置>: must …`(接受之範圍不變);`releaseSessions` 回傳非陣列之日誌與批次檔 `k6Path` 之訊息同改.②`capture` 之 `steps`、`origins`、`interceptXhrBody`、`viewport`、`fpBase`、`diff`、`headless`、`browserChannel`、`executablePath` 給了而無效或讀取拋錯即拒(原寬鬆);`url` 非絕對網址者由 Node 原生訊息改 `invalid opt.url: must be an absolute URL`;`diffCapture` 之 `opt` 非一般物件或 `keyOf`、`skip` 非函數即拒.③瀏覽器介面之錯誤改 `<動作>失敗(<錯誤碼>)`,原始錯誤在 `cause`.④`procPorts` 之查詢失敗改 `監聽查詢失敗(netstat <原因>, powershell <原因>)`(`sys.json` 之 `error`、日誌、報告明細同;欄位不變).⑤`meta` 函數之回傳值為類別實例、陣列、字串等非一般物件者不附加(原 `isObj`,類別實例之自有屬性會併入).
- 第 10 次(2026-12-29,sx1833,晚於 1.0.83;四件外審之修正;逐項見 README〈Breaking changes〉;詳 R03、R04、R06、R13、R18、R21、R22):
  ①`stay` 以開始時刻加 t 秒為準發送,已超過之該秒略過(原逐秒等候並累加請求耗時).②`check.status` 所列之 4xx、5xx 不計入 `http_req_failed`;給有 `check.status` 而得所列以外之 200～399 者計入 `app_errors`(原兩比例皆不計,安全閘不動作).③`gate` 之未知子鍵、`procPorts` 之 `__proto__`、`smoke` 之無效 `levels`、無法轉為 JSON 之 `meta` 物件即拒.④`fpPending` 既有之內容不再被覆寫.⑤`{{鍵}}` 之鍵名放寬、只認自有鍵;數值之 session 值列入遮蔽,`BigInt` 可用.⑥`meta.json` 之 `meta` 以 JSON 表示寫入;預設標籤過長者改用「首級-末級-級數」.⑦(`capture.mjs`、`report.mjs`)`maskUrlDef` 逐字保留未遮蔽之部分;公開輔助函數之必須參數以 `invalid <參數>: must …` 拒絕;`loadLevel` 於 `sys.json` 形狀不合時 `sys` 為 `null`.
