# 規則帳本

本檔為套件設計與開發階段之規則帳本,為要求程式碼須長成什麼樣,或由規格產出之測試(項目/說明/流程)有哪些,包含軸、單一擁有者、已知限制、破壞性變更紀錄,以及對應是哪些測試檔案或指令等,由agent自行編列、擴充與維護.

以[規則]為單位(而非以缺陷站點為單位).每條附:規則內容、盤點指令(可重跑)、站點全集與判準(已套/未套/刻意不套)、對應測試.盤點指令皆於套件根目錄執行.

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
| 報告與對照共用之格式輔助(`g`、`ms`、`pad`、`padL`) | `src/fmt.mjs`(內部,不經主函數匯出,README 與 `dist` 不引用;R20) | `report.mjs`、`compare.mjs` 只匯入不重寫 |
| 寫入/讀取失敗之取原因與訊息(`errReason`、`writeError`、`readError`)與取錯誤碼(`codeOf`:只收非空字串,讀取即拋錯視為無碼) | `src/scenario.mjs`(R20) | `WScanStress.mjs`、`capture.mjs`、`report.mjs` 只匯入不重寫 |
| 瀏覽器擷取 | `src/capture.mjs`(經 `w-scan-stress/src/capture.mjs` 引用,不在 `dist` 內) | — |

- 已知限制:①僅 Windows(k6 之 Windows 版、依埠找行程經 wsemi `execProcessPortPids`(`useSync: true`)〔`netstat`＋`Get-NetTCPConnection`,見 R15〕、行程清單經 wsemi `execProcessList`(`useSync: true`)〔PowerShell〕、`tar.exe`).②主函數捕捉不到 Ctrl+C/行程被終止:此時 `finally` 不執行,session 未釋放且結果資料夾內 `.manifest.json`(含 session 之值)留存,須使用方自行處理(README〈Notes〉).③`capture.mjs` 經 `w-playwright`(自有套件,其精確版之 `playwright-core` 由它帶入;見 R16)啟動 Chromium 系瀏覽器並需其瀏覽器,`dist`(`main`)不含之.④k6 取得走清單之版本標籤資產網址(不查 GitHub API),主幹模式連網時每次呼叫先取一次 `raw.githubusercontent.com` 之主幹清單(2026-10-29 起,見 R14).

## 1. 規則(程式碼須長成什麼樣)

### R01 公開入口與模組分工

- 內容:`src/WScanStress.mjs` 只有一個預設匯出之 async 函數;k6 執行/安全閘、情境、資源記錄、報告、對照、擷取各在子模組(k6 之取得在 `ensureBins.mjs`,為預設匯出之薄轉呼叫,亦作為 `WScanStress.ensureBins` 靜態屬性;報告與對照共用之格式輔助在內部檔 `fmt.mjs`,只供 `report.mjs`、`compare.mjs` 匯入);主檔只做參數檢核與流程編排.子模組之函數可具名匯出供單元測試,但不經主檔再匯出.
- 盤點:`grep -n "^export" src/*.mjs`;`grep -c "^export default" src/WScanStress.mjs`
- 站點全集與判準:`WScanStress.mjs` 僅 `export default`(已套;`ensureBins` 以靜態屬性掛上,不加具名匯出,否則 rollup UMD 改輸出 `exports.default`,破壞 `require('w-scan-stress')`);其餘模組僅具名匯出(`fmt.mjs` 為內部檔,只具名匯出 `g`、`ms`、`pad`、`padL`,不入 README、`dist` 與公開匯出),`capture.mjs`、`ensureBins.mjs` 另有預設匯出(刻意:README 以 `import capture from 'w-scan-stress/src/capture.mjs'`、`import ensureBins from 'w-scan-stress/src/ensureBins.mjs'` 引用).
- 對應:`test/unit-WScanStress.test.mjs`、各 `unit-*.test.mjs` 以模組為單位.

### R02 JSDoc 風格(同 w-scan-dep、w-scan-vulnerability)

- 內容:①檔頭 `//` 註解說明本檔職責.②每個函數(含模組私有、具名匯出者)有 `/** */`,繁體中文,首行一句話,必要時空行後補充;`@param {型別} 名稱 輸入…`、`@returns {型別} 回傳…`,非同步為 `@returns {Promise} 回傳Promise，resolve回傳…，reject回傳錯誤訊息`.③主函數 `@class` 並附 `@example`,內容與 `g.mjs`、README 範例一致.④`src/` 不得有 BigInt 字面值(jsdoc 會當掉).⑤箭頭函數之極短輔助(`ms`、`pad` 等單行)可不加.
- 盤點:`grep -nE "^(export )?(async )?function |^(export )?const [A-Za-z]+ = (async )?\(" src/*.mjs`(逐一對照其前有 `*/`);`grep -nE "\b[0-9]+n\b" src/*.mjs src/*.js`(須無輸出).
- 判準:函式型站點皆有 jsdoc 為已套(`WScanStress.mjs` 之 `releaseAll` 與 `WScanStress`、`k6.mjs`/`config.mjs`/`procStat.mjs`/`scenario.mjs` 之匯出函數、`ensureBins.mjs` 之 `ensureBins`、`capture.mjs`、`report.mjs`、`compare.mjs` 之匯出函數);單行 `const xx = (...) =>` 輔助為刻意不套(`fmt.mjs` 之 `g`、`ms`、`pad`、`padL`,`report.mjs` 之 `pct`、`cpuTxt`、`memTxt`、`sysCpuTxt`,`compare.mjs` 之 `uniq`,`scenario.mjs` 之 `isNum`、`isB64`).2026-10-18 盤點:無 BigInt 字面值.
- 對應指令:`node_modules/.bin/jsdoc -c <以 .jsdoc 為底、destination 改至 ./tmp/ 之設定>` 須 exit 0.

### R03 參數檢核:先檢核再取資源,錯誤訊息指出欄位

- 內容:`WScanStress` 於取得 k6(`ensureBins`)、取 session、建立結果資料夾之前,先檢核全部 `opt`(取得 k6 失敗,如 `E_OFFLINE_MISSING`,亦在取 session 之前):非 Windows(`process.platform !== 'win32'`)於讀 `fdOut`、opt、下載、寫檔、取 session 之前以 `operating system is not windows` 拒絕(`import` 不拋錯);須給情境;固定之情境檢格式;`mode` 只收 `'level'`、`'smoke'`(未給取 `'level'`);`levels` 為正整數之非空陣列且不得重複(各級以人數命名輸出夾);`ramp`/`dur`/`gate.timeout` 為 k6 時間格式之原始字串(須帶單位;空字串不當未給,故用 `??` 而非 `||`);`gap` 為非負數(`gap×1000` 超過計時器上限 2147483647 者視為未給取預設 30,dspec K3);`batchPerHost` 為正整數(空字串、`0` 不當未給);`gate` 之門檻為非負數;`procPorts` 之值為 1~65535 整數;`getSessions`/`releaseSessions`/`buildScenario` 給了則須為函數;`label` 併成 `<時間>_<label>` 後須為合法之單一資料夾名(wsemi `chkPath` segment)且 ≤ 100 字元;`fpPending` 給了而無效即拒(非字串、空字串、純空白、含 NUL;`null`/`undefined` 視為未給,dspec §11〈寫入或刪除目標之路徑 opt 比照〉、R19);`k6Path` 給了須為字串、存在、非 `.cmd`/`.bat` 且可執行 `version`;`offline` 給了須為布林.訊息格式見下列〈訊息〉.
- **opt 之讀法**(2026-12-04,第 896 項;2026-12-22 改嚴格讀取):經 wsemi `getOptReader`(只讀自有屬性、每鍵一次、`undefined`/`null` 視為未給);`opt` 非一般物件或不可讀即拒(`invalid opt: must be a readable object`,由首個嚴格讀取拋出).決定施壓內容、寫入目標與執行方式之鍵一律嚴格(給了而無效或讀取拋錯即拒,不改用預設;規格 §11 K3 例外):
  - `rd.strict*` 讀取者:`buildScenario`、`scenario`、`getSessions`、`releaseSessions`、`k6Path`、`offline`、`mode`(`strictEnum`)、`levels`(非 `smoke` 時;`smoke` 不讀)、`ramp`、`dur`、`gap`(`strictNum`,超過計時器上限者維持「視為未給、取預設、`opt.debug` 時警告」)、`batchPerHost`(`strictInt`)、`gate`(一般物件;子鍵 `failRate`/`appErrRate`/`p95Ms`/`nameP95Ms`/`timeout` 以 `getOptReader(…, { name: 'opt.gate' })` 巢狀嚴格讀取,子鍵 `null`/`undefined` 取預設;未知子鍵照原樣併入)、`label`、`fpPending`(`strictPath`,`nonBlank`)、`procPorts`(一般物件,值 1~65535);`capture` 之全部鍵(2026-12-23 起;逐鍵判準見下列〈capture 逐鍵〉)與 `diffCapture` 之 `keyOf`、`skip`.
  - 〈capture 逐鍵〉(三問:是否決定執行方式?寫入目標?資料口徑?任一為是即嚴格):執行方式——`steps`、`interceptXhrBody`、`viewport`(版面決定發出哪些請求)、`headless`、`browserChannel`、`executablePath`、`prepare`、`launchBrowser`;資料口徑——`origins`、`fpBase`、`diff`、`classify`、`decode`、`maskUrl`;寫入目標只有位置參數 `fpOut`(R19).無一鍵三問皆否,故無寬鬆鍵.陣列鍵經 `strictArray` 於檢核內複製一次(稀疏空位轉 `undefined` 逐索引檢核,檢核之值即使用之值);`steps` 之元素以 `getOptReader(…, { name: 'opt.steps[i]' })` 巢狀嚴格讀取.給了 `launchBrowser` 則不讀 `headless`、`browserChannel`、`executablePath`.
  - 非嚴格(非預期視為未給,`opt.debug` 時警告):`quiet`、`labels`、`meta`.
  - 物件判定一律 wsemi `isPlainObj`(原型為 `Object.prototype` 或 `null`;類別實例、陣列、`Map` 不收),含讀自 JSON 檔之內容.例外:`getSessions` 回傳混有非一般物件時,釋放清單仍以 `isObj` 篩(已取得之物件照樣交 `releaseSessions`).`meta` 為函數時,其回傳值之判定同直接給值(`isPlainObj`,2026-12-23 起;非一般物件者不附加).
  - 數值類以 wsemi `iseint`/`isenum` 判定(布林、`'0x10'` 不收)後以 `cint`/`cdbl` 轉值使用.`buildScenario`/`getSessions`/`meta` 以 `opt` 為 `this` 呼叫(行為不變).
- **訊息**(規格 V19、V20):`invalid opt.<鍵>: must be <描述>`(陣列帶索引,如 `opt.levels[1]`;物件帶鍵名,如 `opt.procPorts.web`);情境欄位為 `invalid <位置>: must be <描述>`(2026-12-23 起;位置以索引與鍵名指出,如 `phases[0].steps[0][1].check.json[2]`,鍵名為使用方自訂之 `bodies`、`bodiesPerVu` 之鍵者照列),描述一律英文固定文字.「輸入無效」以外之執行期失敗維持繁體中文固定文字加錯誤碼(`k6Version` 以 wsemi `execCli` 之 `failReason` 分類,不比對訊息文字;`capture` 之瀏覽器介面錯誤一律經 `browserError` 包成 `<動作>失敗(<錯誤碼>)`,原始錯誤以 `cause` 保留;`pidOfPort` 之查詢失敗見 R15).任何拋錯與主控台輸出皆不含輸入值與使用者路徑(子行程、檔案系統之失敗只帶錯誤碼;Node 原生之 `mkdirSync`/`readdirSync` 等錯誤訊息含路徑,一律經 `mkdirIn`/`readDirNames` 或 `writeError` 包成固定詞彙加 `code`);主控台印出之報告,首行結果資料夾路徑代以 `(路徑見回傳值之 fdRun)`(`report.txt` 與回傳之 `report` 不變).
- 盤點:`grep -ohE "rd(\.strict(Int|Num|Enum|Path)?)?\('[A-Za-z0-9]+'" src/WScanStress.mjs src/config.mjs src/capture.mjs`(33 行:`WScanStress.mjs` 9〔含非嚴格之 `quiet`、`labels`、`meta`〕、`config.mjs` 10、`capture.mjs` 14〔含 `diffCapture` 之 `keyOf`、`skip`〕);`grep -oE "strictArray\(rd, '[a-z]+'" src/capture.mjs`(2 行:`origins`、`steps`);`grep -oE "rs\.strict(Num)?\('[A-Za-z]+'" src/capture.mjs`(3 行:`run`、`name`、`waitMs`);`grep -nE "rd\.read\(" src/capture.mjs`(1 行:`url`,其後自行檢核);`grep -ohE "rg\.strict(Num)?\([^,]+" src/config.mjs`(gate 子鍵 2 行:迴圈之 4 鍵與 `timeout`);`grep -nE "opt\.[A-Za-z]" src/*.mjs`(程式碼行應無直讀 opt 鍵,只剩 `procStat.mjs` 之測試注入與 jsdoc/註解/訊息字串);`grep -nE "throw |reject\(|console\." src/*.mjs`(逐站核對訊息不帶值與路徑).
- 站點全集(opt 鍵 → 檢核/預設):`buildScenario`/`scenario`(須擇一;scenario 先 validate)、`getSessions`(函數;預設 `[{}]`)、`releaseSessions`(函數)、`fpPending`(給了而非字串、空字串、純空白或含 NUL 即拒;預設結果資料夾內)、`mode`(`'level'` 或 `'smoke'`,預設 `'level'`,其他值拒)、`levels`、`ramp`、`dur`、`gap`、`batchPerHost`、`gate`(一般物件覆寫 `GATE`;各值檢核)、`label`、`k6Path`(字串)、`offline`(布林)、`procPorts`、`labels`(一般物件,否則 `{}`)、`meta`(一般物件或函數,否則 `{}`)、`quiet`(布林,否則 `false`)、`debug`/`funLog`(警告出口).`capture`(皆先於啟動瀏覽器與寫檔):`url`(絕對網址字串或 URL,必填)、`maskUrl`/`classify`/`prepare`/`decode`/`launchBrowser`(函數)、`steps`(一般物件之陣列,`run` 函數、`name` 字串或數字、`waitMs` 0~2147483647;空陣列為不執行)、`origins`(來源之標準寫法之陣列)、`interceptXhrBody`/`headless`(布林)、`viewport`(`width`、`height` 為正整數)、`fpBase`/`executablePath`(路徑字串,`''` 為未給)、`diff`(一般物件,`keyOf`、`skip` 為函數)、`browserChannel`(w-playwright 支援者,`''` 為未給).`buildReport`/`buildCompare`:非一般物件視為未給.`diffCapture`:非一般物件即拒.`ensureBins`:`opt` 原樣交 `fsEnsureBins` 之 `callerOpt`(由 wsemi 一處完成檢測與取鍵;非一般物件或不可讀 reject `E_ARG`,存取器以原 opt 為 this、每鍵讀一次);`pkgRoot`、`floatingManifestUrl`、`callerOpt` 與 Node 內建模組之注入鍵(`path`、`fs`、`crypto`、`Readable`、`pipeline`、`spawn`)九鍵不讀不採用(R14).2026-10-29 起無 `fdTools`(見 §3 第 2 次).
- 已知範圍外:~~`fdOut`(位置參數)未檢(`''` 即目前工作目錄)~~(2026-12-05 第 909 項改為必檢,見 R19);`procStat.mjs` 之 `opt`(測試注入)直讀.
- 對應:`test/unit-WScanStress.test.mjs` 之〈參數檢查〉、`unit-WScanStressFake.test.mjs`、`unit-config`、`unit-capture`、`unit-compare`、`unit-report`、`api-ensureBins`.

### R04 session 之生命週期:取得即釋放,釋放失敗不遮蓋原錯誤、不遺失 session

- 內容:①結果資料夾於取 session **之前**以非遞迴 `mkdir` 原子保留(同標籤加序號;並行呼叫不共用);`getSessions` 失敗(拋錯、空、元素非物件)時移除該空夾;回傳之陣列混有非物件者,其中之 session 物件先經 `releaseAndSave`(釋放、未能釋放者存檔,與 `finally` 同一函數)再 reject(2026-12-16;原未釋放即 reject).`getSessions` 回傳後,其後任何失敗(情境產生/格式、meta、k6 執行)皆經 `finally` 呼叫 `releaseSessions`(`try` 之前只有 `collectSecrets` 純運算);報告產製在 `finally` 之後,不影響釋放.②`releaseSessions` **須回傳陣列**;拋錯或回傳非陣列(含 `undefined`、`false`、`0`、`''`)時,視為全部未能釋放(`pending` = 全部 session),記錄訊息(其中 session 之值已遮蔽),仍存檔,**不**遮蓋 try 區塊之原始錯誤.③`finally` 內各項(刪清單檔、釋放、存 pending、更新 meta)各自 `try/catch`,互不阻斷;存 pending 依序嘗試 `opt.fpPending`、結果資料夾內 `sessions_pending.json`,以 wsemi `fsWriteTextAtomic` 寫入(以寫入結果判成敗,不以錯誤訊息空否).④`.manifest.json`(含 session 之值)於 `finally` 第一步即刪.⑤遮蔽見 R18.遮蔽清單於 `try` 內取得(session 取值拋錯亦釋放).⑥`fpPending` 之內容含 session 之值,README 提醒置於不入版控處;`.gitignore` 含 `sessions_pending*.json`、`.manifest.json` 為最後防線.⑦流程被強制終止(Ctrl+C)時 `finally` 不執行,為已知限制(見 §0).⑧`meta.json` 兩次寫入(首次於取 session 後、第二次於 `finally` 補 `nReleased`)皆經 wsemi `fsWriteTextAtomic`(同夾暫存檔後改名取代,不就地改寫):首次失敗於 `try` 內拋 `無法寫入 meta.json: <錯誤碼>`(帶 `code`,不帶路徑;走 `finally` 釋放 session 後 reject);第二次失敗只記「無法更新 meta.json」,舊檔完整保留,流程照常出報告;失敗路徑清除暫存檔.第二次之 `try/catch` 不可省:寫入器之結果物件只涵蓋寫入失敗,引數位置之 `JSON.stringify(maskDeep(meta, secrets))`(含使用方之 `meta` 值)仍可能同步拋錯,拋出 `finally` 即整輪結果遺失、原始錯誤被蓋掉;該例外之訊息記錄前先遮蔽 session 之值.⑨(2026-12-15,ws1221)結果夾內其餘寫檔與清單檔之刪除亦經 wsemi,失敗政策逐站不變(見 R20):`.manifest.json`、`sys.json`、`report.txt` 以 `fsWriteTextAtomic(…, { createParent: false })` 寫入(上層資料夾不存在即失敗,維持改前「不重建結果夾」之流程;`.manifest.json` 之暫存檔清不掉者〔`leftovers`〕記日誌並列出路徑,因其含 session 之值),失敗拋 `writeError(<檔名>, 原因)`(`無法寫入 <檔名>: <原因>`,不帶路徑;`.manifest.json` 之失敗走 `finally` 釋放 session;`sys.json`、`report.txt` 之失敗同為 reject);清單檔之刪除以 `fsDeleteFileSafe`(他行程暫時持有時重試,不存在視為成功),失敗只記日誌 `無法刪除清單檔 …, 請手動刪除: <原因>`(不阻斷釋放,不留 `try/catch`——wsemi 契約為不拋錯);`k6.log` 遮蔽改寫(`maskFile`)亦原子寫入,失敗拋 `writeError`、原檔維持原內容.
- 盤點:`grep -n "releaseSessions\|\.manifest\|maskSecrets\|fpPending" src/WScanStress.mjs`;`git check-ignore -v sessions_pending.json .manifest.json`;`grep -nE "writeFileSync|rmSync|unlinkSync|existsSync" src/*.mjs`(須只剩 R20 站點表所列之「刻意不套」者).
- 對應:`test/unit-WScanStress.test.mjs` 〈實跑〉之各案(釋放、遮蔽、pending、releaseSessions 拋錯);`test/unit-WScanStressFake.test.mjs`〈接線(假 k6)〉內之寫入/刪除失敗各案(`.manifest.json`、`sys.json`、`report.txt` 各兩案:磁碟已滿注入、位置被資料夾占住;結果夾被外力刪除;清單檔刪除失敗有碼/無碼;成功時結果夾只有預期之檔).

### R05 子行程與同步指令:失敗要收尾、輸出要夠大

- 內容:①每個 `spawn` 須掛 `error` 事件,spawn 失敗(ENOENT/EACCES/EPERM,Windows 對非執行檔為同步拋 `spawn UNKNOWN`)時關閉寫入串流並 reject 帶明確訊息,不得成為未捕捉例外;`k6.log` 之寫入串流 `error` 須**先於 spawn** 掛上,`end` 回呼帶出之錯誤亦 reject(不得誤 resolve).②呼叫端以 `try/finally` 停止取樣器(`startSampler` 之計時器不得留著).③子行程一律 `windowsHide: true`(2026-12-04,第 896 項).本套件直接起子行程者只剩 `runK6` 之 `spawn`;版本查詢經 wsemi `execCli`(逾時 30 秒並終止行程樹;失敗原因依回傳之 `failReason` 分類〔`k6FailText`:exit→離開碼 N、timeout 與 stuck→逾時、error→錯誤碼、其餘→啟動失敗〕,不以正規式比對訊息文字,2026-12-23 起),監聽者與行程清單經 wsemi(`execProcessPortPids`(`useSync: true`)、`execProcessList`(`useSync: true`)),其 `maxBuffer` 與隱藏視窗由 wsemi 擁有;不再執行 `tasklist`.④批次檔(`.cmd`/`.bat`)之 `k6Path` 拒收(`runK6` 之 `spawn` 無法啟動,須於取 session 前拋錯,不得因版本查詢能經 cmd 執行而放行).⑤`taskkill`/終止行程不在本套件範圍(k6 隨 stdio 結束,Ctrl+C 時同主控台一併中止).
- 盤點:`grep -nE "\b(spawn|spawnSync|execSync|execFile|execFileSync|exec)\(|execCli\(" src/*.mjs`(應只有 `k6.mjs` 之 `spawn` 一處與 `execCli` 一處;`windowsHide: true` 在 `spawn` 之選項).
- 站點全集與判準:`src/k6.mjs` 之 `runK6`(已套 ①③)、`k6Version`(`execCli`,已套 ③④);`src/procStat.mjs`(不直接起子行程,已套 ③);取樣器停止見 `WScanStress` 之 `finally`(已套 ②).
- 對應:`test/unit-k6.test.mjs`(spawn 失敗、批次檔、windowsHide、版本查詢之失敗分類)、`test/unit-procStat.test.mjs`(取樣所起子行程皆 windowsHide)、`test/unit-WScanStress.test.mjs`.

### R06 情境格式:檢核端須涵蓋 k6 腳本讀取之每個欄位

- 內容:`src/k6Scenario.js` 讀取之欄位,`validateScenario` 須事先檢核,否則錯誤只在施壓開始後於 k6 內以執行期例外出現(迭代中止、無明確訊息).欄位表(讀取端 → 檢核端):

| 欄位 | k6Scenario.js 讀取處 | validateScenario 檢核 |
| --- | --- | --- |
| `bodies[k]` | `b64decode(…, 'std')` | 合法之標準 base64 字串(含補齊 `=`,空字串可);判定經 wsemi `isb64(v, { padded: true })`(2026-12-15 起,不自寫正規式;與原正規式逐筆對拍 3649 筆 0 差異) |
| `bodiesPerVu[k]` | `.map(b64decode)` | 非空陣列,各項同上 |
| `phases[].kind` | 分支 | `requests`/`stay`/`sleep` |
| `phases[].name` | `group(name)` | 給了則須為字串 |
| `requests.steps` | `st.forEach`/`runBatch` | 非空陣列,每步為請求陣列 |
| `requests.timer` | `new Trend(timer)`、`new Rate(timer_ok)`、物件鍵 | 識別字;不得為 k6 內建/本套件指標名或 `__proto__`,不得以 `_ok` 結尾 |
| `stay.sec`/`ticks[].every`/`ticks[].reqs` | 逐秒迴圈 `t <= sec`、`t % every`、`reqs.push(...)` | 正整數/正整數/陣列(小數之 sec 會被截斷、小數之 every 無法整除) |
| `sleep.sec` | `sleep()` | 非負數 |
| `req.name` | 標籤、門檻、物件鍵 | 英數字、底線、點、冒號、連字號;不得為 `__proto__` |
| `req.url` | `fill(url)` | 非空字串 |
| `req.method` | `r.method \|\| 'GET'` | 英文字母開頭、僅含英數字/底線/連字號之字串(HTTP 方法為 token,如 `M-SEARCH`) |
| `req.headers` | `for in` | 物件 |
| `req.body.ref`/`refPerVu`/`text` | 取本體 | 自有鍵存在於 bodies/bodiesPerVu(`Object.hasOwn`,繼承自原型者如 `toString` 不算);text 為字串 |
| `req.check.status` | `sts.includes` | 非空整數陣列 |
| `req.check.header` | `.name`/`.equals` | 物件,`name` 為非空字串,`equals` 為字串 |
| `req.check.json` | `.every(q => q.path/equals)` | 陣列,各項 `path` 為非空字串,`equals` 為字串/有限數字/布林/`null`(缺少時 `undefined === undefined` 使缺欄位反而通過檢核) |
| 所有陣列(phases、steps、ticks、reqs、status、json、bodiesPerVu、levels、sessions) | `forEach`/`every`/`map` 會跳過稀疏陣列之空位 | 以 `Array.from` 逐索引檢核,空位視為未給(序列化後空位會變成 `null`) |

- 盤點:`grep -nE "\b(r|ph|st|tk|c|q)\.[a-zA-Z]+" src/k6Scenario.js | grep -oE "\b(r|ph|st|tk|c|q)\.[a-zA-Z]+" | sort -u`(每一欄位須在上表).
- 對應:`test/unit-scenario.test.mjs`.

### R07 路徑與出檔位置

- 內容:輸出一律在呼叫端指定之 `fdOut`/`fpPending`(場景 A,用 `resolve`);以 `import.meta.url` 取檔案位置者為 `locateK6Script`(場景 B:自帶之 `k6Scenario.js`,src 內同層、`dist` 內為 `../src`)與 `ensureBins.mjs` 之 `pkgRoot`(套件根,`src/`、`dist/` 皆在其下一層,與工作目錄無關;k6 快取預設 `<套件根>/bin-cache/`),使用 `fileURLToPath`;不用 `new URL(import.meta.url).pathname`.測試之臨時檔在 `test/_tmp/<案名>/`,測完即刪.
- 盤點:`grep -n "import.meta" src/*.mjs`;`grep -n "\.pathname" src/*.mjs`(只許 `capture.mjs`/測試中對網址物件之 `url.pathname`,不得用於檔案路徑).

### R08 測試目標只能是本機自建之服務

- 內容:壓力測試之流量只送往測試自建之 `127.0.0.1` 服務(`test/tools/demoServer.mjs`);測試、範例、README 中的網址只許為 `127.0.0.1`/`localhost`/`example.invalid`/`api.github.com`、`github.com`、`raw.githubusercontent.com`(僅作為 k6 取得與清單產生之「原網址」,測試以注入之 `fetch` 改指本機伺服器,斷言網址形式,不連外網;全域 `fetch` 於主函數入口測試中攔截禁用)及文件連結.
- 盤點:`grep -nE "https?://" g.mjs test/*.mjs test/tools/*.mjs README.md | grep -vE "127\.0\.0\.1|localhost|example\.invalid|api\.github\.com|shields\.io|npmjs\.org|github\.com|raw\.githubusercontent\.com|jsdelivr|github\.io|http://a"`(僅允許 `test/tools/demoServer.mjs:55` 一行:以請求標頭組成之樣板字串供解析路徑,非固定網址;`evil.invalid` 一行為不轉傳 `floatingManifestUrl` 之探針網址).
- 埠(≥ 8000,不隨機,各檔唯一):`g.mjs` 8090、`unit-WScanStress` 8091、`unit-capture` 8092、`unit-procStat` 8093、`api-ensureBins` 8094、`unit-genBinManifest` 8095;新增測試服務依序取 8096 起.盤點:`grep -nE "port: ?[0-9]+|PORT = [0-9]+" g.mjs test/*.mjs`.

### R09 測試規範(本套件對 role-coder-for-test 之落實)

- 內容:①檔名 `unit-*.test.mjs`(純函式、注入之 `fetch`、本機示範服務、真 k6/真瀏覽器之整合亦屬此層)與 `api-*.test.mjs`(`api-ensureBins`:`ensureBins` 之取得、鏡像、快取、離線與主函數之接線;本機 HTTP 伺服器與真實資料夾,不另開子目錄);輔助工具在 `test/tools/`(無 `.test.`).②每條 assertion 上方有 `//規則:` 註解對應本帳本/README/jsdoc 之一句.③`package.json` 之 scripts 僅 `test`(與 `deploy`)、mocha 指令為 `mocha --parallel "test/*.test.mjs" --timeout 180000`;不用 `.mocharc.json`.④測試不寫 `./tmp/`.⑤實跑所需之 k6(測試不連網):環境變數 `K6_PATH` → `PATH` 內之 `k6.exe` → 清單所載之 k6 已在快取(`bin-cache/` 或 `W_BIN_CACHE`)或 `W_BIN_MIRROR` 鏡像者(`test/tools/findK6.mjs`,經 `ensureBins` 離線取得並校驗);皆無則實跑各案略過(印出提示,不假綠也不下載).新複製之 repo 須於可連網環境執行一次 `src/ensureBins.mjs` 暖快取.
- 盤點:`ls test`;`grep -n "\./tmp" test/*.mjs test/tools/*.mjs`(須無輸出);`ls .mocharc* 2>/dev/null`(須無).

### R10 風格與 Lint

- 內容:4 空白縮排、單引號、無分號、`brace-style` 為 stroustrup(`try`/`catch` 不可單行)、物件屬性若跨行則一行一個(`object-property-newline`)、Promise 建構子參數命名為 `resolve`/`reject`.
- 盤點:`node_modules/.bin/eslint src test g.mjs --ext .mjs`(0 error);`node_modules/.bin/eslint src/k6Scenario.js`(0 error).`toolg/gDistRollup.mjs` 之未使用 `getFiles` 沿用參考套件範本,不在 lint 範圍.

### R11 打包

- 內容:`toolg/gDistRollup.mjs` 之 `fns` 為 `WScanStress.mjs`;`globals` 與 `external` 須涵蓋主檔可達模組之全部內建模組:`node:path`、`node:url`、`node:os`、`node:fs`、`node:fs/promises`、`node:child_process`(本套件 src),以及 wsemi `fsEnsureBins` 使用之未加前綴者:`path`、`url`、`os`、`fs`、`child_process`、`crypto`、`stream`、`stream/promises`(外部執行檔規格 §9;wsemi 被打包進 UMD,內建模組須外部化);`w-playwright` 只被 `capture.mjs` 使用,該檔不在主檔可達範圍(`dist` 不含 playwright 或 w-playwright),故 `external` 不列入(2026-11-13 自 `playwright` 改 `w-playwright`,`toolg/gDistRollup.mjs` 無需改動).`dist` 可由發布流程重產,`docs` 不手動產.
- 盤點:`grep -hE "^import .* from '" src/WScanStress.mjs src/ensureBins.mjs src/config.mjs src/scenario.mjs src/k6.mjs src/procStat.mjs src/report.mjs | sed -E "s/.*from //" | sort -u` 與 `grep -hE "^import .* from '[a-z/]+'" node_modules/wsemi/src/fsEnsureBins.mjs`(與 gDistRollup 之 `external` 比對);打包驗證須另指定輸出夾至 `./tmp/`(見經驗),不覆寫 `dist/`:`require` 該 UMD 須得函數且 `.ensureBins` 為函數.

### R13 報告與對照:缺值、損毀與邊界

- 內容:①某級 `summary.json` 不存在、損毀或內容非一般物件(陣列、`null`、字串、數值)時,`loadLevel` 回傳 `null`(不拋 SyntaxError),`buildReport` 仍列出該級並指向其 `k6.log`,不得把失敗的最後一級隱去;`sys.json` 損毀視為無資源記錄.②級距依人數數值排序(非字串序).③門檻值 `0` 為有效值,以型別判斷而非 truthy;「超過」門檻才標 ✗(恰等於不標),與 k6 腳本之 `<=` 門檻一致.④數值欄位無值時以 `0` 列(`|| 0`),不得印出 `null`/`undefined`/`Infinity`/`NaN`;`cpuOf` 於秒數非正時回 `null`.⑤`buildCompare` 遇彙總內無 `metrics` 拋明確錯誤;門檻段只在兩方皆有門檻結果且 ✓/✗ 改變時判改善或退步(缺值為無法對照).⑥`failStat` 之逐秒分佈取最近一次進度行之測試時間,屬約略值,報告已註明.⑦讀 JSON 經 wsemi `fsReadJson` 與 `readSummary`(`report.mjs` 單一擁有):讀不到或非合法 JSON 拋固定訊息(指名參數名 `fpIn`/`fpA`/`fpB`,不帶路徑與檔案內容,V20),系統錯誤碼保留於 `code`;內容非一般物件(含 `null`)同以固定訊息拒;`buildCompare` 之 `metrics` 非一般物件(含陣列)亦拒,既有 `彙總內無 metrics(…)` 只指名參數(`fpA`/`fpB`),不帶路徑.⑧結果夾之 `meta.json` 損毀或非物件時不拋,改為報告加一列註記(參數、情境、測試機、各行程欄從缺,分組 p95 之 ✗ 以預設門檻 2.00s 標示),各級照列.⑨`buildReport` 之 `fpIn` 以 `chkPath` 檢(空字串、含 NUL 等即拒),`fs.statSync` 失敗包為 `無法讀取 fpIn 指定之結果: <錯誤碼>`(保留 `code`,不帶路徑).⑩(2026-12-15,ws1221)`loadLevel`、`failStat`、`buildReport` 之「檔案是否存在」判斷經 wsemi `fsExists`,`failStat` 之讀 `k6.log` 經 `fsReadText`:有項目而讀取失敗(如該位置為資料夾)拋 `readError('k6.log', 原因)`(`無法讀取 k6.log: <錯誤碼>`,不帶路徑,保留 `code`;原為 Node 原生訊息,流程同為拋錯);`loadLevel(lv).fpLog` 於該位置為資料夾時仍為其路徑(存在即列);BOM 不處理(`fsReadText` 等同 `readFileSync(fp, 'utf8')`,與改前解析結果相同).`buildReport` 之 `fpIn` 判斷維持 `fs.statSync`(須保留系統錯誤碼,wsemi 之判斷只回布林;R20 刻意不套).
- 盤點:`grep -n "|| 0\|?? " src/report.mjs`;`node node_modules/mocha/bin/mocha.js --no-parallel test/unit-report.test.mjs test/unit-compare.test.mjs`.
- 對應:`unit-report.test.mjs`(〈無請求或無結果〉〈級距不完整、損毀與排序〉)、`unit-compare.test.mjs`.

### R12 文件與程式同步

- 內容:①主函數與 `normOpt` 讀取之每個 `opt.<鍵>`,皆在 README〈Options〉表(以 `` `鍵` `` 列出)與主函數 jsdoc 之 `@param` 出現.②README 之範例、主函數 jsdoc 之 `@example` 與 `g.mjs` 為同一份程式(以 `g.mjs` 為源,僅 import 行不同);改範例時三處同步改.③`docs/` 由發布流程產製,不手動產.
- 盤點:`grep -ohE "opt\.[A-Za-z0-9_]+" src/WScanStress.mjs src/config.mjs | sort -u`(含註解中者,測試只取程式碼行);`node node_modules/mocha/bin/mocha.js --no-parallel test/unit-docs.test.mjs`.
- 站點全集:`opt` 鍵共 22 個(buildScenario、scenario、getSessions、releaseSessions、fpPending、mode、levels、ramp、dur、gap、batchPerHost、gate、label、k6Path、offline、procPorts、labels、meta、quiet、fdTools〔已移除〕、debug、funLog),以測試擷取為準(2026-12-04 起鍵經 wsemi 讀取函數取得;2026-12-22 起嚴格鍵為 `rd.strict*`,擷取式含 `removed:` 之鍵,見 `unit-docs`).

### R14 外部執行檔(k6.exe)之存放、下載、校驗與離線(摘要;制式規格全文見主控之跨套件規格〈外部執行檔之存放下載校驗與離線〉)

- 本套件為 **C 類、主幹模式**(登記於主控帳本 G10:壓測工具須保持新版,使用者 2026-10-28 選):唯一之外部執行檔為廠商檔 `k6.exe`(grafana/k6 Windows zip 內),**不鏡像入 repo**(S3).清單 `bin/manifest.json`(`mode: "floating"`,`manifestPath` 預設)記 k6 版本標籤之資產網址(`https://github.com/grafana/k6/releases/download/<tag>/k6-<tag>-windows-amd64.zip`,不得 `releases/latest`)、zip 與解出之 `k6.exe` 各一組 sha256/大小,`note` 載明核對依據(M2、M3).
- 套件端只做三件事(E2):①清單由 `toolg/genBinManifest.mjs` 產生(不手寫;查 k6 最新版 → 下載 zip 與 `k6-<tag>-checksums.txt` → 核對 checksums、API digest、大小 → 解出 `k6.exe` 自算 → 產清單 → 以 `fsEnsureBins` 做 schema 檢核;`--tag`、`--dry`);②`src/ensureBins.mjs` 轉呼叫 wsemi `fsEnsureBins('bin/manifest.json', { pkgRoot, callerOpt: opt })`(2026-12-15 起一行版:`opt` 原樣交 `callerOpt`,由 wsemi 一處檢測與取鍵,存取器以原 `opt` 為 `this`;`pkgRoot`、`floatingManifestUrl`、`callerOpt`、`path`、`fs`、`crypto`、`Readable`、`pipeline`、`spawn` 九鍵不讀其值、不採用——信任錨與 Node 內建模組之注入鍵只由本套件決定;原自寫之複製與轉傳〈`NOT_FORWARDED`、`forwardOpt`、`errOpt`〉已移除,不另寫);改前改後對拍 36 情境,27 項相同、9 項為預期之差異:存取器拋錯之訊息由 `fsEnsureBins: invalid opt: …`〈帶 `cause`〉變 `invalid opt: must be a readable object`,同為 `E_ARG`、先於下載;`fs`、`path`、`crypto`、`spawn`、`Readable`、`pipeline` 給無效值與 `callerOpt` 給無效值,原轉傳而 `E_ARG`,現不採用而照常取得〈離線缺檔時為 `E_OFFLINE_MISSING`〉;`fs` 偵測用探針不再被呼叫);③`WScanStress` 未給 `k6Path` 時以 `ensureBins({ names: 'k6.exe' })` 取得路徑後才 `k6Version`/`runK6`(且在取 session 之前),並以靜態屬性 `WScanStress.ensureBins` 匯出.不得另寫下載、快取、校驗、解壓.
- 存放(S1、S5):`.npmignore` 首段為 `.gitignore` 之逐行抄錄(含 `/bin-cache/`),其後只加第 1 條(外部執行檔與其附屬)之排除項 `/bin/*`、`!/bin/manifest.json`、`/test/_tmp/`(主控之跨套件規格〈自有套件之npm發布範圍〉原則 2、3);`sgud/`、`docs/`、`test/`(含 `test/tools/`)、`toolg/` 等依原則 1、4 隨包,不得排除;`.gitignore` 列 `/bin-cache/`;`.gitattributes` 設 `bin/** binary`;無 `postinstall`(D1).UMD 打包之 external/globals 見 R11.
- 取得順序(O2):快取(`<套件根>/bin-cache/<sha256>/k6.exe`,或 `W_BIN_CACHE`/`ensureBins({ cacheDir })`,命中亦校驗)→ 鏡像(`W_BIN_MIRROR`,`<鏡像>/w-scan-stress/<sha256>/<name>`)→ 清單之版本標籤網址;主幹模式連網時先取 GitHub 主幹清單,取不到/不合格式時用包內基準清單(M5);離線(`W_BIN_OFFLINE=1` 或 `opt.offline`)缺檔為 `E_OFFLINE_MISSING`(訊息只含檔名與準備方法,不含 sha256、大小與路徑〔V20,wsemi 1.9.64 起〕;sha256、大小、`cachePath`、`mirrorPath` 在 `err.missing[]`,README〈外部執行檔〉有讀取範例).
- 盤點:主控工具 `scan-bins.mjs --only w-scan-stress`(掃描外部執行檔之存放,應為 OK);`npm pack --dry-run --json`(無 exe/dll/node/msi/zip/7z/gz/tgz,`bin/` 下只有 `manifest.json`,無 `CLAUDE*.md`、`tmp/`、`test/_tmp/`、`.env`;`sgud/state/state.md` 與 `test/tools/*` 在包內;本套件無執行期大小上限斷言,量測值:`src/`+`dist/`+`bin/` 共 13 檔 392889 位元組、單檔最大 165122);`grep -nE "fetch\(|api\.github|releases/latest|tar\.exe|fsDownloadFile[^V]" src/*.mjs`(程式碼行須無輸出).
- 對應測試:`unit-binManifest.test.mjs`(S1/S5/T1 含誘餌檔,打包檢查依 dspec〈自有套件之npm發布範圍〉原則 2〈套件測試之 npm 包檢查〉①:不得入包只列外部執行檔與壓縮檔、`bin/` 除 `manifest.json` 外之檔、`CLAUDE*.md`、`tmp/`、`test/_tmp/`、`.env`,並斷言 `sgud/state/state.md` 與 `test/tools/` 現有之檔隨包、T2 改驗網址形式、M1~M3、D1、E4、R11、README 〈外部執行檔〉)、`api-ensureBins.test.mjs`(T3~T8、E2 不轉傳、D3 與 cwd 無關、環境變數、主函數接線:攔截全域 `fetch` 與 `child_process.spawn`/`spawnSync`,斷言啟動者為 `ensureBins` 回傳之路徑)、`unit-genBinManifest.test.mjs`(更新工具,本機伺服器)、`unit-WScanStress.test.mjs`(真 k6 經鏡像取得並實跑)、`unit-docs.test.mjs`.
- k6 之真檔(zip 約 30MB)不入 repo,故下載路徑(T3、T4、T8)以「與真清單同形之合成清單」驗證(沿用真清單之網址、鍵名、成員路徑,僅校驗值換成合成內容之值,套件根為暫存夾內之副本),真清單本身由 T6(經 `src/ensureBins.mjs` 離線缺檔,`err.missing[]` 含真清單之值、訊息不帶值)與 schema 檢核案驗證;真 k6 之取得與實跑僅在快取已暖時執行.
- 更新 k6(U2、U3):`node toolg/genBinManifest.mjs`(`--dry` 乾跑)→ `npm test` → 與程式一併推 GitHub 主幹即生效;包內基準清單於下次發布時隨包更新.

### R15 依埠找監聽行程:不自行解析 netstat,失敗不得與「無人監聽」同形(2026-10-30,主控經驗第三十七節)

- 背景:本機 OS(Windows 11 26300＋KB5127936)之系統回報 TCP 連線狀態值錯誤,`netstat -ano` 整列漏列新起之監聽(修前實測:本程序在 `127.0.0.1`、`0.0.0.0`、`::` 各監聽 5 次,netstat 列出 0/15,舊 `pidOfPort` 查得 0/15,回 `''`),對外連線反列 `LISTENING`.以 netstat 之 `LISTENING` 判斷「誰在監聽某埠」者皆誤判.
- 內容:①依埠找監聽行程只經 wsemi 的 `execProcessPortPids`(`useSync: true`)(Windows 先 `netstat -ano`,查無或失敗再以 `Get-NetTCPConnection -LocalPort` 確認;判定不依狀態欄,以遠端位址為萬用位址且遠端埠 0 判監聽);本套件不自行呼叫或解析 `netstat`,不以 `LISTENING` 字樣判斷.②**查詢失敗不得與無人監聽同形**:`pidOfPort(port)` 回 PID 數字陣列(去重、由小到大),`[]` 只代表已確認無人;查詢失敗與埠號不合法一律拋錯(wsemi `execProcessPortPids(…, { useSync: true, returnDetail: true })` 回傳物件之 `ok` 為假即拋;訊息為 `監聽查詢失敗(<各資料來源之結果>)`,由 `sources` 之固定詞彙與離開碼組成,如 `監聽查詢失敗(netstat none, powershell timeout)`,不帶 wsemi 之 `msg` 原文〔可能含系統路徑〕,原文以 `cause` 保留;2026-12-23 起);埠號須為 1~65535 之整數(十進位數字字串亦可,判定同 wsemi `iseint` 之 `port`;2026-12-04 第 896 項;小數、`'0x1F90'`、`undefined` 皆拋錯).③`snapProcs` 逐鍵 `try/catch`:無人監聽或行程清單取不到為 `null`(舊形不變);行程資源:PID 經 wsemi `isPidAlive` 篩選後,**一次取樣只列舉一次** wsemi `execProcessList`(`useSync: true`)(`memMb` = 工作集位元組/1048576 四捨五入,`cpuSec` = `cpuMs`/1000 捨去;原以 `tasklist /V`);查詢失敗為 `{ error: <原因字串> }`,不使整次取樣中斷、不使壓測失敗(資源記錄為輔助資訊).④失敗須沿呼叫鏈可見:`WScanStress` 於施壓前、後各自 `log` 失敗行程與原因(`listSnapErrors`);`sys.json` 保留 `{ error }`;`report.mjs` 之 `cpuOf`、`memTxt` 遇 `error` 者回 `null`/`-`(不得算出 `NaN`,R13④),明細列出「施壓前/後查詢監聽行程失敗」與原因.⑤同一埠有多個行程監聽時取 PID 最小者(已排序,故前後兩次取樣取同一個,`cpuOf` 之 PID 相等判斷才成立);其餘 PID 不記錄(取捨:一個服務鍵名對應一個行程;多行程共用一埠屬罕見情形).⑥耗時:本機 OS 上新起之監聽與無人之埠每次約 0.8~1.2 秒(netstat 查無後轉 PowerShell 冷啟動),每級施壓前後各一次、每埠一次;`sec` 於 `procAfter` 取樣之前計得,故不受影響;`spawnSync` 期間阻塞事件迴圈,但此時取樣器已停(`procAfter`)或尚未啟(`procBefore`).⑦`pid` 於 `sys.json` 仍為字串(`procStat(pid)` 介面不變);`pidOfPort` 之 `opt`(`exec`、`platform`)與 `procStat`/`snapProcs` 之 `opt.listProcs` 僅供測試注入.
- 盤點:`grep -nE "netstat|LISTENING|ESTABLISHED|TIME_WAIT|Get-NetTCP" src/*.mjs`(程式碼行應無 `netstat` 之執行與解析,僅註解);`grep -n "execProcessPortPids" src/*.mjs`;連線計數類站點:`grep -nE "ESTABLISHED|TIME_WAIT|connections" src/*.mjs`(應無).
- 站點全集與判準:

| 站點 | 作法 | 判準 |
| --- | --- | --- |
| `src/procStat.mjs` `pidOfPort` | 轉呼叫 `execProcessPortPids`(`useSync: true`),失敗拋錯 | 已套 |
| `src/procStat.mjs` `snapProcs` | 逐鍵取最小 PID,`{ error }` 記錄失敗 | 已套 |
| `src/procStat.mjs` `procStat`(`execProcessList`(`useSync: true`)) | 以 PID 取記憶體與處理器時間,不涉 TCP 連線狀態 | 刻意不套(不受狀態錯置影響;失敗仍為 `null`,未與無人監聽區分:清單取不到之原因不屬本規則) |
| `src/WScanStress.mjs` 兩處 `snapProcs` | 施壓前、後各 `log` 失敗行程 | 已套 |
| `src/report.mjs` `cpuOf`、`memTxt`、明細 | `error` 者不計並列原因 | 已套 |
| 純計數連線 | 本套件無(`k6` 之連線失敗比例取自 k6 自己的 `http_req_failed` 指標,不讀 netstat) | 不涉及 |

- 對應測試:`unit-procStat.test.mjs`(替身〈netstat 有列〉〈狀態錯置〉〈進入或對外連線反列 LISTENING〉〈netstat 漏列〉〈兩者皆查無〉〈查詢失敗〉〈訊息不帶原生文字、原因保留於 cause〉〈多 PID〉〈埠號不合法〉;真實〈自己的監聽〉〈0.0.0.0、::〉〈系統資料夾不存在之真實失敗〉;`snapProcs`、`listSnapErrors`)、`unit-report.test.mjs`(`error` 者之 `cpuOf`、明細)、`unit-WScanStress.test.mjs`(查詢失敗之呼叫鏈:日誌、`sys.json`、報告);替身為 spawnSync 形(`test/tools/portExec.mjs`).

### R16 Chromium 系瀏覽器之啟動一律經 w-playwright(2026-11-13,排程第 442 項;同 w-playwright 帳本 R-PW-ONLY、R-PW-WIRING)

- 背景:Windows 上 Chromium 153 起,每啟動一個新的瀏覽器根行程即以無效密碼替目前使用者呼叫一次 `LogonUser`(錯誤密碼次數加 1,10 分鐘內 10 次即鎖定帳號);停用功能 `AutofillAiWalletPrivatePasses` 即不再發生,而 Chromium 對兩個 `--disable-features` 只取最後一個、Playwright 自帶一串預設,故啟動參數須合併為恰一串——此合併與 `playwright-core` 之版本(精確版,由 `w-playwright` 指定)歸 `w-playwright` 單一擁有.
- 內容:①本套件(`src`、`test`、`toolg`、根目錄之 `.mjs`/`.js`)不得以靜態匯入、動態匯入、`require` 引用 `playwright`/`playwright-core`;`package.json` 不得宣告 `playwright`/`playwright-core`,宣告 `w-playwright`(`dependencies`:`src/capture.mjs` 於執行期使用).②`capture` 預設啟動點只有一處(`src/capture.mjs` 之 `wpw.launchChromium(lo)`,`lo` 為 `headless`、`channel`、`executablePath`);不另加啟動參數,不自動安裝(`autoInstall` 維持 w-playwright 預設 false,缺檔 reject `E_BROWSER_MISSING`).③`opt.launchBrowser` 之注入者須注入 `wpw.launchChromium`(jsdoc 與 README 明示;本套件之測試注入者亦然).④本套件之測試不啟動真 Chrome、Edge 或完整 Chromium:接線測試以 `wpw.setBrowserTypeForTest` 之替身(不呼叫 `next`)斷言送出之選項含守門(`args` 最後一個元素為恰一個 `--disable-features` 且含 `AutofillAiWalletPrivatePasses`)並斷言替身確被呼叫;真啟動只有受管 headless shell(〈實擷〉3 案,不觸發登入失敗計數);測試用之 `executablePath` 一律指向不存在之檔案,即使接線失效 Playwright 亦因缺檔而失敗,不會啟動真瀏覽器.⑤README 須寫(w-playwright 設計 §4 六點):經 w-playwright 帶入其指定之 playwright-core 精確版(不寫死版號)、受管瀏覽器以 `ensureChromium()` 取得且不寫 `npx playwright install`、離線以 `PLAYWRIGHT_BROWSERS_PATH`(載入前設定)、真 Chrome/Edge 須自行安裝、一律加入之守門參數與原因、`PWDEBUG`/`SELENIUM_REMOTE_URL` 不支援;Chrome/Edge 之驗證狀態依 w-playwright README〈驗證狀態〉轉述,未列者不視為已證.⑥瀏覽器介面(w-playwright、Playwright)之錯誤一律經 `browserError` 包成 `<動作>失敗(<錯誤碼,無則未知原因>)`(2026-12-23 起;動作為 啟動瀏覽器、準備瀏覽器頁面、處理請求完成事件、等待步驟完成、關閉瀏覽器),`code` 照抄,原始錯誤以 `cause` 保留;使用方注入之函數(`launchBrowser`、`prepare`、`classify`、`maskUrl`)自拋之錯誤原樣拋出.盤點:`grep -n "inBrowser(\|browserError(" src/capture.mjs`(`browser.`、`context.`、`page.` 之呼叫皆須在 `inBrowser` 內或於事件處理之 `browserError` 路徑;例外:`page.on` 之掛載,與預設步驟之 `page.goto`〔步驟失敗記 `failedSteps` 而不拋出,日誌只取網路錯誤代碼〕).
- 盤點(命中須為 0;於套件根執行):`rg -n --glob "*.{mjs,js}" --glob "!**/node_modules/**" --glob "!**/dist/**" "(from\s+|import\(\s*|require\(\s*)['\"\`]playwright(-core)?['\"\`/]" .`;`rg -n "\"playwright(-core)?\"\s*:" package.json`;啟動點全集:`rg -n "wpw\.(launchChromium|launchChromiumPersistent)\(" src`(應只有 `src/capture.mjs` 一處).
- 站點全集與判準:

| 站點 | 作法 | 判準 |
| --- | --- | --- |
| `src/capture.mjs` 預設啟動(未給 `launchBrowser`) | `wpw.launchChromium(lo)` | 已套 |
| `src/capture.mjs` `opt.launchBrowser`(注入) | 由注入者負責;jsdoc、README 要求注入 `wpw.launchChromium` | 已套(文件)；本套件不啟動 |
| `test/unit-capture.test.mjs`〈實擷〉第 3 案之注入 | `() => wpw.launchChromium()` | 已套 |
| `test/` 其餘、`toolg/`、`g.mjs` | 無瀏覽器啟動 | 不涉及 |

- 對應測試:`unit-pwOnly.test.mjs`(盤點正則之正反例與範圍非空、無直接匯入、`package.json` 之宣告)、`unit-capture.test.mjs`〈啟動經 w-playwright(接線)〉(預設啟動點之選項含守門、通道與執行檔轉傳、注入者不經 capture 啟動且注入 `wpw.launchChromium` 者含守門、缺檔之 `E_BROWSER_MISSING`);變異(2026-11-13):改回直接引用 `playwright-core` 啟動、移除 `executablePath` 轉傳、移除 `channel` 轉傳,皆有測試轉紅.

### R17 日期與時間字串經 wsemi,不自寫(2026-12-04,使用者裁示:日期處理優先用 wsemi 之日期函數)

- 內容:①結果資料夾名之 `<時間>` 為**本機時間** `YYYY-MM-DD_HHmm`(給本機使用者辨識,故不改用 UTC),年份固定四位數,數字固定 ASCII;`meta.json` 之 `time`(預設,`opt.meta` 之同名鍵可覆蓋)為**同一時刻**之 UTC ISO 8601(毫秒,如 `2026-10-18T11:11:00.000Z`).只取一次 `Date`(`d`),`tl = date2str(d)`(wsemi,`'YYYY-MM-DDTHH:mm:ss±HH:mm'`)、`ts = tl.slice(0, 16).replace('T', '_').replace(':', '')`、`meta.time = d.toISOString()`.`date2str` 之語意即本套件之語意:偏移含秒之歷史地方平時(約 1972 年以前)偏移取最接近之整分並依之換算,故與主機時鐘可能差 1 分鐘(跨時、跨日、跨年時年月日時隨之進退位);現今時刻無差.**無效時間或換算後之本機年份超出 0000～9999**(`date2str` 回 `''`,系統時鐘異常)於取得 k6、取 session、建立資料夾之前拋錯,不得以空字串組夾名.②`toolg/genBinManifest.mjs` 之預設查得日為本機今日 `nowDay2str()`.③不自寫曆法或時間格式:`src`、`toolg` 不得以 `getFullYear`/`getMonth`/`getDate`/`getHours`/`getMinutes`/`padStart` 組日期字串,不得以 `toLocale*` 取日期.④日期處理用 wsemi 之函數(深層路徑 `wsemi/src/<名>.mjs`);`src`、`toolg` 不 `import dayjs`(主控之跨套件規格〈自有套件之共用依賴宣告〉二之例外只在 wsemi 無對應函數時,本套件現無此情形),`package.json` 不宣告 `dayjs`;`dist` 不得內嵌 dayjs.
- 沿革:2026-12-04 第 846 項因 wsemi 無「格式化指定時刻」之函數而用 `dayjs(d).locale('en').format`(曾以 `nowms2str()` 切字串再解析回 `meta.time`,外審實測三種與改前不同,不用);wsemi 1.9.98(第 864 項)增 `date2str`,同日第 866 項改用.
- 盤點:`grep -nE "new Date|getFullYear|getMonth\(|getDate\(|getHours|getMinutes|padStart|toLocale|dayjs" src/*.mjs src/*.js toolg/*.mjs`.目前命中之日期相關者只應為:`src/WScanStress.mjs` 之 `const d = new Date()`、`d.toISOString()` 所用之同一 `d`,與 `src/capture.mjs` 之 `new Date().toISOString()`;另有兩處非日期用途之 `padStart`(`src/WScanStress.mjs` 之 `vusNNN` 補零、`src/report.mjs` 之欄位對齊);`dayjs` 命中須為 0.`grep -n "\"dayjs\"" package.json`(須無);`grep -c "dayjs" dist/w-scan-stress.umd.js.map`(須 0,發布前以 `node toolg/gDistRollup.mjs` 重產後).
- 站點全集與判準:

| 站點 | 作法 | 判準 |
| --- | --- | --- |
| `src/WScanStress.mjs` 結果資料夾名之時間段 | `date2str(d)` 取至分(回 `''` 即拋錯) | 已套 |
| `src/WScanStress.mjs` `meta.time` | `d.toISOString()`(同一 `Date`) | 刻意不套 wsemi(原生 UTC 時刻戳記) |
| `toolg/genBinManifest.mjs` 預設查得日 | `nowDay2str()`(wsemi 1.9.98 起以 `Date.now()` 取現在、不經 dayjs,不受全域語系影響;系統年份超出 0000～9999 時回 `''`,維護者工具、時鐘異常之情形不另處理) | 已套 |
| `src/capture.mjs` 擷取結果之 `time` | 原生 `new Date().toISOString()`(UTC 時刻戳記,非曆法運算或自寫格式;wsemi 無 UTC ISO 之現在函數,`nowms2str` 為本機偏移格式,改用會改變輸出格式) | 刻意不套 |
| `src/WScanStress.mjs` `t0`/`sec`、`src/capture.mjs` 之 `t0`、`src/procStat.mjs` 取樣之 `t` | `Date.now()` 為期間量測,非日期處理 | 不涉及 |
| `src/k6Scenario.js` 之 `Date.now()` | 由 k6 執行,不引用函式庫(R01 之打包界線) | 不涉及 |

- 對應測試:`unit-dateTime.test.mjs`(子行程以 `env.TZ` 指定 7 個時區〔Asia/Taipei、UTC、America/New_York、Pacific/Kiritimati、America/St_Johns、Asia/Kathmandu、Africa/Monrovia〕並斷言 `getTimezoneOffset()` 已生效;跨年、閏日、跨月、月日時分個位數補零、半小時與 45 分偏移、夏令跳時與重疊、歷史地方平時之偏移取整分(含跨年進退位)、年份 0000/0099/9999 與 UTC 越界而本機在界內;年份 -1/10000、年界換算與無效時間之拒絕(含早於 k6 之取得與檢查、不取 session、不建資料夾);同一時刻以前進式假時鐘驗;使用端改 dayjs 全域語系;工具之查得日).假時鐘(`test/tools/dateChild.mjs`)兩種取「現在」之方式(`new Date()`、`Date.now()`)皆換——wsemi 之 `now*2str` 系用後者.測試走 `src` 之 ESM;`dist` UMD 於重產後另以打包安裝驗證.

### R18 session 值之遮蔽:單一遮罩器,寫入與印出之前遮蔽(2026-12-04,第 896 項)

- 內容:①遮蔽規則只由 wsemi `genDiagStreamMasker` 擁有:`scenario.mjs` 之 `genSessionMasker(secrets)`(秘密項 `{ value, label: '<鍵>' }`,`credPatterns: false`——只遮 session 值,不依憑證樣式另遮),`maskSecrets`/`maskDeep`/`maskFile`/`releaseAll` 與 `runK6` 皆經它;不得另寫字串替換.②**k6 之輸出寫入 `k6.log` 與印到主控台之前遮蔽**:`runK6` 對 stdout、stderr 各用一個遮罩器,以列為單位寫入(跨塊之值整段遮蔽,兩串流不插入彼此之列中),結束時 flush 尾列;`WScanStress` 之 `finally` 內 `maskFile` 為第二道.③遮蔽清單須涵蓋 k6 讀到之值:併入 `JSON.parse(清單檔)` 之 sessions(`toJSON`、取值函數);於 `try` 內取得(取值拋錯亦釋放).④`meta.json`(`maskDeep`,先遮蔽再序列化)與 `report.txt`/回傳之 `report`(`maskSecrets`)亦遮蔽;`summary.json`、`sys.json` 為原始結果,不遮蔽(已知範圍).⑤超過 20000 字元之文字完整保留(串流遮罩器分段,不用截斷之 `maskDiagText`).⑥錯誤訊息先遮蔽再取首列(多列之值不露首列).
- 盤點:`grep -nE "genSessionMasker|maskSecrets|maskDeep|maskFile" src/*.mjs`;`grep -nE "ws\.write|process\.(stdout|stderr)\.write" src/*.mjs`(應只在 `k6.mjs` 之 `emit`).
- 站點全集與判準:

| 站點 | 作法 | 判準 |
| --- | --- | --- |
| `src/k6.mjs` `runK6` 之 stdout、stderr → `k6.log`、主控台 | 各一遮罩器,`emit` 寫出 | 已套 |
| `src/WScanStress.mjs` `maskFile(k6.log)` | 第二道 | 已套 |
| `src/WScanStress.mjs` `meta.json` 兩次寫入 | `maskDeep` | 已套 |
| `src/WScanStress.mjs` 報告 | `maskSecrets(buildReport(…))` | 已套 |
| `src/scenario.mjs` `releaseAll` 之訊息 | 先遮蔽再取首列 | 已套 |
| `summary.json`、`sys.json`、`.manifest.json` | 原始內容(清單檔結束即刪) | 刻意不套 |
| `sessions_pending.json` | 含 session 值(供另行處理) | 刻意不套 |

- 對應:`unit-k6`〈runK6 之主控台遮蔽〉、`unit-scenario`〈maskSecrets〉〈releaseAll〉、`unit-WScanStressFake`、`unit-WScanStress`(真 k6).

### R19 必須路徑參數與寫入目標:先檢再動,訊息不帶值與路徑(2026-12-05,第 909 項)

- 內容:①`WScanStress(fdOut)` 之 `fdOut` 為**必須路徑參數**:非字串、空字串、純空白(含全形空白等 `trim` 後為空者)、含 NUL 即拒,先於讀 `opt`、取得 k6、取 session、建立資料夾(dspec K2、§3.4 S4、V17、V19、V20);經 wsemi `chkPath(fdOut, 'fdOut', { nonBlank: true })`,訊息為其原文(`invalid fdOut: must be a non-empty string`／`must not contain a NUL character`／`must be a non-blank string`),不帶值.`'.'` 與相對路徑照常(`resolve` 不動,檢測之值即使用之值).②寫入目標之 `opt.fpPending`、`capture(fpOut)` 比照 dspec §11〈寫入或刪除目標之路徑 opt 比照〉:給而無效即拒(非字串、空字串、純空白、NUL),`null`/`undefined` 視為未給;`fpOut` 先於啟動瀏覽器.③唯讀路徑 `buildReport(fpIn)`、`buildCompare(fpA,fpB)` 以 `chkPath` 檢基本(非空字串、不含 NUL),讀檔失敗時以固定訊息加錯誤碼(不帶路徑與檔案內容,V20).④不以自寫 `trim()` 等判定,用 wsemi `chkPath`(R15 同原則:不自寫已有之檢測).
- 盤點:`grep -n "chkPath" src/*.mjs`;`grep -nE "fdOut|fpPending|fpOut" src/WScanStress.mjs src/config.mjs src/capture.mjs`(各站點須在 `chkPath` 或 `readSummary`/`statSync` 包裝之內).
- 站點全集與判準:

| 站點 | 作法 | 判準 |
| --- | --- | --- |
| `src/WScanStress.mjs` 入口 `fdOut` | `chkPath(…, { nonBlank: true })`,先於讀 opt | 已套 |
| `src/config.mjs` `normOpt` 之 `opt.fpPending` | 給而無效即拒(`chkPath` `nonBlank`),`null`/`undefined` 未給 | 已套 |
| `src/capture.mjs` 入口 `fpOut` | 同上,先於啟動瀏覽器 | 已套 |
| `src/report.mjs` `buildReport(fpIn)` | `chkPath` + `statSync` 之 try/catch(固定訊息加 `code`) | 已套 |
| `src/compare.mjs` `buildCompare(fpA,fpB)` | `chkPath` + `readSummary` | 已套 |
| `src/capture.mjs` 之 `opt.fpBase`、`opt.executablePath` | `isPathOrEmpty`(`''` 為未給,其餘以 `chkPath` `nonBlank` 判;2026-12-23 起),先於啟動瀏覽器 | 已套 |
| `ensureBins` 之 `cacheDir` | 不改 | 刻意不套(由下游 wsemi 檢) |
| `src/WScanStress.mjs` 之 `opt.k6Path` | 不改 | 刻意不套(`''`＝未給為文件載明之預設;純空白先於 session 與建夾失敗) |

- 對應:`unit-WScanStressFake`(fdOut 無效與 `'.'`)、`unit-WScanStress`(fpPending)、`unit-capture`(fpOut)、`unit-compare`(路徑與讀檔)、`unit-report`(單檔讀檔、`fpIn` 不存在、meta 損毀)、`unit-config`(fpPending).

### R20 檔案之存在、讀取、寫入與刪除經 wsemi,失敗政策逐站不變;取原因與格式輔助各只一份(2026-12-15,ws1221)

- 內容:①檔案存在判斷用 wsemi `fsExists`(`lstat`,連結本身算有,懸空連結亦為真)或 `fsIsFile`(預設不跟進連結;須與 `fs.existsSync` 同樣跟進連結者給 `{ followLink: true }`);判斷結果須含系統錯誤碼者不用只回布林之函數.②讀文字經 `fsReadText`(等同 `readFileSync(fp, 'utf8')`,不處理 BOM,故解析結果與改前相同;回 `{ success | error }`,Error 保留 `code`).③寫文字經 `fsWriteTextAtomic`(同夾暫存檔後改名,回 `{ success | error }`、不拋錯;結果夾內之檔一律 `createParent: false`,維持「上層資料夾不存在即失敗、不重建」之改前流程).④刪檔經 `fsDeleteFileSafe`(不存在視為成功,占用類錯誤重試,資料夾或連結回 error).⑤**失敗之處置逐站維持改前**:改前拋錯者仍拋、改前記日誌續行者仍續行;訊息由 Node 原生(含路徑)改為 `writeError`/`readError` 之 `無法寫入|讀取 <檔名>: <原因>` 與日誌之 `<原因>`,不帶路徑(V20);原子寫入使失敗不再留下半份檔.⑥取原因只有 `scenario.mjs` 之 `errReason(e, fallback)`(字串→原文,Error→`code`,否則 fallback),`writeError`、`readError`、`無法刪除清單檔`、`無法更新 meta.json` 之日誌共用,不另寫(原 `WScanStress.mjs` 之 `reasonOf` 已併入).⑦報告與對照共用之 `g`、`ms`、`pad`、`padL` 只在 `fmt.mjs`.⑧不自寫已有之檢測:base64 判定經 wsemi `isb64`(R06),依埠找監聽行程經 `execProcessPortPids`(`useSync: true`)(R15).
- 盤點(命中須只剩下表所列):`grep -nE "\bfs\.[a-zA-Z]+\(" src/*.mjs`;`grep -nE "fsExists|fsIsFile|fsReadText|fsWriteTextAtomic|fsDeleteFileSafe" src/*.mjs`;`grep -nE "^const (ms|pad|padL|g) = " src/*.mjs`(須無);`grep -n "reasonOf" src/*.mjs`(須無).
- 站點全集與判準:

| 站點 | 作法 | 失敗之處置(同改前) | 判準 |
| --- | --- | --- | --- |
| `WScanStress.mjs` `k6Path` 存在 | `fsExists` | 不存在拋 `指定之 k6 不存在` | 已套 |
| `WScanStress.mjs` `.manifest.json`、`sys.json`、`report.txt` 寫入 | `fsWriteTextAtomic(…, { createParent: false })`+`writeError` | 拋(清單檔之失敗走 `finally` 釋放 session) | 已套 |
| `WScanStress.mjs` `meta.json` 兩次寫入、`sessions_pending.json`、`capture` 之 `fpOut` | `fsWriteTextAtomic`(R04、R19,先前已套) | 首次拋、更新記日誌;pending 逐候選路徑 | 已套 |
| `WScanStress.mjs` 清單檔刪除 | `fsDeleteFileSafe` | 記日誌續行,不阻斷釋放 | 已套 |
| `scenario.mjs` `maskFile` | `fsExists`+`fsReadText`+`fsWriteTextAtomic` | 讀、寫失敗皆拋(檔內可能仍含 session 之值,不靜默) | 已套 |
| `k6.mjs` `locateK6Script` | `fsIsFile(p, { followLink: true })` | 找不到拋 | 已套(同名資料夾不再誤當腳本;連結跟進與改前一致:以替身使 `lstat` 回報為連結而 `stat` 仍為檔案驗之,不依賴建立符號連結之權限;另有真實符號連結案,無權限之機器印說明後略過) |
| `report.mjs` `loadLevel`、`failStat`、`buildReport` 之 `meta.json` | `fsExists`;`failStat` 讀 `k6.log` 經 `fsReadText`+`readError` | `k6.log` 讀取失敗拋;`meta.json` 損毀加註記 | 已套 |
| `capture.mjs` `fpBase` | `fsExists` | 讀不到或損毀記日誌、不比對 | 已套(懸空連結由靜默略過改為記日誌) |
| `report.mjs` `buildReport` 之 `fs.statSync(fpIn)`、`fs.readdirSync` | 維持 | `statSync` 失敗包 `無法讀取 fpIn 指定之結果: <錯誤碼>`(須保留 errno) | 刻意不套(wsemi 之判斷只回布林,保不住錯誤碼) |
| `WScanStress.mjs` 之 `fs.mkdirSync`(結果夾原子保留、各級夾)、`fs.rmdirSync`(移除空夾) | 維持 | 見 R04 ① | 刻意不套(非遞迴 `mkdir` 即原子保留之手段) |
| `k6.mjs` `runK6` 之 `fs.createWriteStream(k6.log)` | 維持 | 串流 `error` reject(R05) | 刻意不套(串流逐列寫入,非整檔寫) |
| `capture.mjs` `waitBody` | 維持自寫 | 逾時不拋錯 | 刻意不套(語意為逾時不拋,wsemi 無對應) |

- 對應:`unit-WScanStressFake`(各站寫入/刪除失敗之流程與訊息、`sys.json` 內容與格式、`sys.json`/`report.txt`/清單檔寫入時上層資料夾被外力刪除而不重建、清單檔刪除失敗日誌指出路徑、`k6Path` 不存在之訊息、成功時結果夾無暫存與半份檔)、`unit-scenario`(`maskFile` 原子改寫與 BOM/換行保留、寫入失敗原檔不變、讀取失敗;`errReason`/`writeError`/`readError`)、`unit-report`(`k6.log` 為資料夾:`failStat` 與 `buildReport` 拋 `無法讀取 k6.log`,`loadLevel` 仍列路徑;`failStat` 之 `\r` 相接進度列;`loadLevel` 無 `metrics`;結果夾無 `meta.json` 不加註記)、`unit-k6`(`locateK6Script` 同名資料夾、連結)、`unit-fmt`(`g`、`ms`〔界線 999/1000〕、`pad`、`padL`)、`unit-report`/`unit-compare`(`fmt.mjs` 合併後輸出不變:既有案與 fixtures);對拍:改前改後成功路徑之輸出樹雜湊相同,失敗情境流程相同(報告記錄).

## 2. 規則 → 測試對照

| 規則 | 測試檔 | 案例 |
| --- | --- | --- |
| R01 | `unit-*.test.mjs` | 各模組之匯出被各檔直接引用 |
| R03 | `unit-WScanStress.test.mjs`、`unit-config.test.mjs`、`unit-WScanStressFake.test.mjs`、`unit-scenario`、`unit-capture`、`unit-report`、`unit-k6`、`unit-compare` | 〈參數檢查〉各案(接線:不取 session、不建資料夾);`normOpt` 之直接案例與〈嚴格鍵 × 輸入形態〉;〈嚴格讀取、平台與去值(假 k6)〉(副作用計次、訊息與主控台不帶值、非 Windows);函數鍵先於啟動瀏覽器;彙總與情境之物件判定 |
| R12 | `unit-docs.test.mjs` | opt 鍵與文件;範例三處一致 |
| R04 | `unit-WScanStress.test.mjs`、`unit-scenario.test.mjs`、`unit-WScanStressFake.test.mjs` | 〈實跑〉:smoke 之釋放與遮蔽、逐級之 pending、釋放拋錯、非陣列、情境產生失敗仍釋放、並行呼叫各自獨立、k6.log 遮蔽、getSessions 失敗移除空夾、fdOut 為檔案;`releaseAll`/`maskDeep`/`maskFile` 之直接案例;假 k6:`meta.json` 原子寫入、寫入失敗、更新時序列化拋錯(照常出報告、遮蔽)與不遮蓋原始錯誤 |
| R05 | `unit-k6.test.mjs`、`unit-procStat.test.mjs` | spawn 失敗 reject(含日誌不可寫);`gateTriggered`;`pidOfPort`/`procStat`/取樣器 |
| R06 | `unit-scenario.test.mjs` | `validateScenario` 各案(型別、equals、稀疏陣列、原型名稱、base64);〈各欄無效〉逐站釘住全部拒絕訊息(`invalid <位置>: must …`) |
| R13 | `unit-report.test.mjs`、`unit-compare.test.mjs` | fixtures 在 `test/fixtures/run`(唯讀,有雜湊快照);級距不完整/損毀/排序/零門檻/邊界 |
| 擷取 | `unit-capture.test.mjs` | 實擷需受管之 headless shell(`await wpw.ensureChromium()` 取得);事件處理用假瀏覽器(階段歸屬、事件錯誤、排空、fpBase);各鍵之嚴格讀取(先於啟動瀏覽器、起子行程與寫檔);瀏覽器介面之錯誤(固定文字加錯誤碼、`cause`) |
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
