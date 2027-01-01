# 規則帳本:參數、session、情境、報告與檔案

本檔為 `rulebook.md` 之分冊(2026-12-26 起,只搬移),總說明與〈分冊索引〉見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依〈分冊索引〉找到所在之檔.

### R03 參數檢核:先檢核再取資源,錯誤訊息指出欄位

- 內容:`WScanStress` 於取得 k6(`ensureBins`)、取 session、建立結果資料夾之前,先檢核全部 `opt`(取得 k6 失敗,如 `E_OFFLINE_MISSING`,亦在取 session 之前):非 Windows(`process.platform !== 'win32'`)於讀 `fdOut`、opt、下載、寫檔、取 session 之前以 `operating system is not windows` 拒絕(`import` 不拋錯);須給情境;固定之情境檢格式;`mode` 只收 `'level'`、`'smoke'`(未給取 `'level'`);`levels` 為正整數之非空陣列且不得重複(各級以人數命名輸出夾;`smoke` 時不使用,給了仍照同一規則檢核);`ramp`/`dur`/`gate.timeout` 為 k6 時間格式之原始字串(須帶單位;空字串不當未給,故用 `??` 而非 `||`);`gap` 為非負數(`gap×1000` 超過計時器上限 2147483647 者視為未給取預設 30,dspec K3);`batchPerHost` 為正整數(空字串、`0` 不當未給);`gate` 之門檻為非負數,未知之子鍵即拒(訊息列出可用鍵名;未知鍵名為識別字且不逾 32 字元者由 wsemi 附於尾端 `(unknown key: <鍵名>)`,2027-01-02 起,其餘不帶所給之鍵名);`procPorts` 之值為 1~65535 整數,鍵名不得為 `__proto__`;`meta` 直接給一般物件者須能轉為 JSON;`getSessions`/`releaseSessions`/`buildScenario` 給了則須為函數;`label` 併成 `<時間>_<label>` 後須為合法之單一資料夾名(wsemi `chkPath` segment)且 ≤ 100 字元(未給時由級距相接,逾 100 字元者改為「首級-末級-級數」,故預設值不會自己觸發此拒絕);`fpPending` 給了而無效即拒(非字串、空字串、純空白、含 NUL;`null`/`undefined` 視為未給,dspec §11〈寫入或刪除目標之路徑 opt 比照〉、R19);`k6Path` 給了須為字串、存在、非 `.cmd`/`.bat` 且可執行 `version`;`offline` 給了須為布林.訊息格式見下列〈訊息〉.
- **opt 之讀法**(2026-12-04,第 896 項;2026-12-22 改嚴格讀取):經 wsemi `getOptReader`(只讀自有屬性、每鍵一次、`undefined`/`null` 視為未給);`opt` 非一般物件或不可讀即拒(`invalid opt: must be a readable object`,由首個嚴格讀取拋出).決定施壓內容、寫入目標與執行方式之鍵一律嚴格(給了而無效或讀取拋錯即拒,不改用預設;規格 §11 K3 例外):
  - `rd.strict*` 讀取者:`buildScenario`、`scenario`、`getSessions`、`releaseSessions`、`k6Path`、`offline`、`mode`(`strictEnum`)、`levels`(`smoke` 時亦檢核,2026-12-29 起)、`ramp`、`dur`、`gap`(`strictNum`,超過計時器上限者維持「視為未給、取預設、`opt.debug` 時警告」)、`batchPerHost`(`strictInt`)、`gate`(一般物件;子鍵 `failRate`/`appErrRate`/`p95Ms`/`nameP95Ms`/`timeout` 以 `getOptReader(…, { name: 'opt.gate' })` 巢狀嚴格讀取,子鍵 `null`/`undefined` 取預設;未知子鍵以 `rejectUnknown` 拒絕,`invalid opt.gate: must only have keys …`,2026-12-29 起,原照原樣併入而寫進 `meta.json`)、`label`、`fpPending`(`strictPath`,`nonBlank`)、`procPorts`(一般物件,值 1~65535);`capture` 之全部鍵(2026-12-23 起;逐鍵判準見下列〈capture 逐鍵〉)與 `diffCapture` 之 `keyOf`、`skip`.
  - 〈capture 逐鍵〉(三問:是否決定執行方式?寫入目標?資料口徑?任一為是即嚴格):執行方式——`steps`、`interceptXhrBody`、`viewport`(版面決定發出哪些請求)、`headless`、`browserChannel`、`executablePath`、`prepare`、`launchBrowser`;資料口徑——`origins`、`fpBase`、`diff`、`classify`、`decode`、`maskUrl`;寫入目標只有位置參數 `fpOut`(R19).無一鍵三問皆否,故無寬鬆鍵.陣列鍵(含 `config.mjs` 之 `levels`)經 wsemi `rd.strictArr`(2027-01-02 起,原自寫 `strictArray` 移除)於檢核內複製一次(稀疏空位轉 `undefined` 逐索引檢核,檢核之值即使用之值);`steps` 之元素以 `getOptReader(…, { name: 'opt.steps[i]' })` 巢狀嚴格讀取.給了 `launchBrowser` 則不讀 `headless`、`browserChannel`、`executablePath`.
  - 非嚴格(非預期視為未給,`opt.debug` 時警告):`quiet`、`labels`(含無法轉為 JSON 者;個別之值非文字、數字者亦視為未給)、`meta`(例外:一般物件而無法轉為 JSON 者於入口即拒 `invalid opt.meta: must be an object that can be converted to JSON`,不等到取得 session 之後;由函數產生而無法轉換者,首次寫入時 reject 並釋放 session,更新時只記日誌).
  - 物件判定一律 wsemi `isPlainObj`(原型為 `Object.prototype` 或 `null`;類別實例、陣列、`Map` 不收),含讀自 JSON 檔之內容.例外:`getSessions` 回傳混有非一般物件時,釋放清單仍以 `isObj` 篩(已取得之物件照樣交 `releaseSessions`).`meta` 為函數時,其回傳值之判定同直接給值(`isPlainObj`,2026-12-23 起;非一般物件者不附加).
  - 數值類以 wsemi `iseint`/`isenum` 判定(布林、`'0x10'` 不收)後以 `cint`/`cdbl` 轉值使用.`buildScenario`/`getSessions`/`meta` 以 `opt` 為 `this` 呼叫(行為不變).
- **訊息**(規格 V19、V20):`invalid opt.<鍵>: must be <描述>`(陣列帶索引,如 `opt.levels[1]`;物件帶鍵名,如 `opt.procPorts.web`);情境欄位為 `invalid <位置>: must be <描述>`(2026-12-23 起;位置以索引與鍵名指出,如 `phases[0].steps[0][1].check.json[2]`,鍵名為使用方自訂之 `bodies`、`bodiesPerVu` 之鍵者照列),描述一律英文固定文字.「輸入無效」以外之執行期失敗維持繁體中文固定文字加錯誤碼(`k6Version` 以 wsemi `execCli` 之 `failReason` 分類,不比對訊息文字;`capture` 之瀏覽器介面錯誤一律經 `browserError` 包成 `<動作>失敗(<錯誤碼>)`,原始錯誤以 `cause` 保留;`pidOfPort` 之查詢失敗見 R15).任何拋錯與主控台輸出皆不含輸入值與使用者路徑(子行程、檔案系統之失敗只帶錯誤碼;Node 原生之 `mkdirSync`/`readdirSync` 等錯誤訊息含路徑,一律經 `mkdirIn`/`readDirNames` 或 `writeError` 包成固定詞彙加 `code`);主控台印出之報告,首行結果資料夾路徑代以 `(路徑見回傳值之 fdRun)`(`report.txt` 與回傳之 `report` 不變).
- 盤點:`grep -ohE "rd(\.strict(Int|Num|Enum|Path)?)?\('[A-Za-z0-9]+'" src/WScanStress.mjs src/config.mjs src/capture.mjs`(32 行:`WScanStress.mjs` 9〔含非嚴格之 `quiet`、`labels`、`meta`〕、`config.mjs` 9、`capture.mjs` 14〔含 `diffCapture` 之 `keyOf`、`skip`〕);`grep -ohE "rd\.strictArr\('[a-z]+'" src/capture.mjs src/config.mjs`(3 行:`origins`、`steps`、`levels`);`grep -oE "rs\.strict(Num)?\('[A-Za-z]+'" src/capture.mjs`(3 行:`run`、`name`、`waitMs`);`grep -nE "rd\.read\(" src/capture.mjs`(1 行:`url`,其後自行檢核);`grep -ohE "rg\.strict(Num)?\([^,]+" src/config.mjs`(gate 子鍵 2 行:迴圈之 4 鍵與 `timeout`);`grep -nE "opt\.[A-Za-z]" src/*.mjs`(程式碼行應無直讀 opt 鍵,只剩 `procStat.mjs` 之測試注入與 jsdoc/註解/訊息字串);`grep -nE "throw |reject\(|console\." src/*.mjs`(逐站核對訊息不帶值與路徑).
- 站點全集(opt 鍵 → 檢核/預設):`buildScenario`/`scenario`(須擇一;scenario 先 validate)、`getSessions`(函數;預設 `[{}]`)、`releaseSessions`(函數)、`fpPending`(給了而非字串、空字串、純空白或含 NUL 即拒;預設結果資料夾內)、`mode`(`'level'` 或 `'smoke'`,預設 `'level'`,其他值拒)、`levels`、`ramp`、`dur`、`gap`、`batchPerHost`、`gate`(一般物件覆寫 `GATE`;各值檢核)、`label`、`k6Path`(字串)、`offline`(布林)、`procPorts`、`labels`(一般物件,否則 `{}`)、`meta`(一般物件或函數,否則 `{}`)、`quiet`(布林,否則 `false`)、`debug`/`funLog`(警告出口).`capture`(皆先於啟動瀏覽器與寫檔):`url`(絕對網址字串或 URL,必填)、`maskUrl`/`classify`/`prepare`/`decode`/`launchBrowser`(函數)、`steps`(一般物件之陣列,`run` 函數、`name` 字串或數字、`waitMs` 0~2147483647;空陣列為不執行)、`origins`(來源之標準寫法之陣列)、`interceptXhrBody`/`headless`(布林)、`viewport`(`width`、`height` 為正整數)、`fpBase`/`executablePath`(路徑字串,`''` 為未給)、`diff`(一般物件,`keyOf`、`skip` 為函數)、`browserChannel`(w-playwright 支援者,`''` 為未給).`buildReport`/`buildCompare`:非一般物件視為未給.`diffCapture`:非一般物件即拒.`ensureBins`:`opt` 原樣交 `fsEnsureBins` 之 `callerOpt`(由 wsemi 一處完成檢測與取鍵;非一般物件或不可讀 reject `E_ARG`,存取器以原 opt 為 this、每鍵讀一次);`pkgRoot`、`floatingManifestUrl`、`callerOpt` 與 Node 內建模組之注入鍵(`path`、`fs`、`crypto`、`Readable`、`pipeline`、`spawn`)九鍵不讀不採用(R14).2026-10-29 起無 `fdTools`(見 §3 第 2 次).
- 已知範圍外:~~`fdOut`(位置參數)未檢(`''` 即目前工作目錄)~~(2026-12-05 第 909 項改為必檢,見 R19);`procStat.mjs` 之 `opt`(測試注入)直讀.
- 對應:`test/unit-WScanStress.test.mjs` 之〈參數檢查〉、`unit-WScanStressFake.test.mjs`、`unit-config`、`unit-capture`、`unit-compare`、`unit-report`、`api-ensureBins`.

### R04 session 之生命週期:取得即釋放,釋放失敗不遮蓋原錯誤、不遺失 session

- 內容:①結果資料夾於取 session **之前**以非遞迴 `mkdir` 原子保留(同標籤加序號;並行呼叫不共用);`getSessions` 失敗(拋錯、空、元素非物件)時移除該空夾;回傳之陣列混有非物件者,其中之 session 物件先經 `releaseAndSave`(釋放、未能釋放者存檔,與 `finally` 同一函數)再 reject(2026-12-16;原未釋放即 reject).`getSessions` 回傳後,其後任何失敗(情境產生/格式、meta、k6 執行)皆經 `finally` 呼叫 `releaseSessions`(`try` 之前只有 `collectSecrets` 純運算);報告產製在 `finally` 之後,不影響釋放.②`releaseSessions` **須回傳陣列**;拋錯或回傳非陣列(含 `undefined`、`false`、`0`、`''`)時,視為全部未能釋放(`pending` = 全部 session),記錄訊息(其中 session 之值已遮蔽),仍存檔,**不**遮蓋 try 區塊之原始錯誤.③`finally` 內各項(刪清單檔、釋放、存 pending、更新 meta)各自 `try/catch`,互不阻斷;存 pending 依序嘗試 `opt.fpPending`、結果資料夾內 `sessions_pending.json`,以 wsemi `fsWriteTextAtomic` 寫入(以寫入結果判成敗,不以錯誤訊息空否);**既有檔之內容不得遺失**(2026-12-29 起,`planPending`):先以 `fsReadJson` 讀既有檔,為 JSON 陣列者新內容接於其後,內容不合格或讀不到者不覆寫而改存同夾 `<檔名>_2<副檔名>` 起第一個不存在者;日誌指出實際寫入之位置(不帶路徑,只述序號),跨行程同時寫入同一檔不保證(README 已載).④`.manifest.json`(含 session 之值)於 `finally` 第一步即刪.⑤遮蔽見 R18.遮蔽清單於 `try` 內取得(session 取值拋錯亦釋放).⑥`fpPending` 之內容含 session 之值,README 提醒置於不入版控處;`.gitignore` 含 `sessions_pending*.json`、`.manifest.json` 為最後防線.⑦流程被強制終止(Ctrl+C)時 `finally` 不執行,為已知限制(見 §0).⑧`meta.json` 兩次寫入(首次於取 session 後、第二次於 `finally` 補 `nReleased`)皆經 wsemi `fsWriteTextAtomic`(同夾暫存檔後改名取代,不就地改寫):首次失敗於 `try` 內拋 `無法寫入 meta.json: <錯誤碼>`(帶 `code`,不帶路徑;走 `finally` 釋放 session 後 reject);第二次失敗只記「無法更新 meta.json」,舊檔完整保留,流程照常出報告;失敗路徑清除暫存檔.第二次之 `try/catch` 不可省:寫入器之結果物件只涵蓋寫入失敗,引數位置之 `JSON.stringify(maskDeep(meta, secrets))`(含使用方之 `meta` 值)仍可能同步拋錯,拋出 `finally` 即整輪結果遺失、原始錯誤被蓋掉;該例外之訊息記錄前先遮蔽 session 之值.⑨(2026-12-15,ws1221)結果夾內其餘寫檔與清單檔之刪除亦經 wsemi,失敗政策逐站不變(見 R20):`.manifest.json`、`sys.json`、`report.txt` 以 `fsWriteTextAtomic(…, { createParent: false })` 寫入(上層資料夾不存在即失敗,維持改前「不重建結果夾」之流程;`.manifest.json` 之暫存檔清不掉者〔`leftovers`〕記日誌並列出路徑,因其含 session 之值),失敗拋 `writeError(<檔名>, 原因)`(`無法寫入 <檔名>: <原因>`,不帶路徑;`.manifest.json` 之失敗走 `finally` 釋放 session;`sys.json`、`report.txt` 之失敗同為 reject);清單檔之刪除以 `fsDeleteFileSafe`(他行程暫時持有時重試,不存在視為成功),失敗只記日誌 `無法刪除清單檔 …, 請手動刪除: <原因>`(不阻斷釋放,不留 `try/catch`——wsemi 契約為不拋錯);`k6.log` 遮蔽改寫(`maskFile`)亦原子寫入,失敗拋 `writeError`、原檔維持原內容.
- 盤點:`grep -n "releaseSessions\|\.manifest\|maskSecrets\|fpPending" src/WScanStress.mjs`;`git check-ignore -v sessions_pending.json .manifest.json`;`grep -nE "writeFileSync|rmSync|unlinkSync|existsSync" src/*.mjs`(須只剩 R20 站點表所列之「刻意不套」者).
- 對應:`test/unit-WScanStress.test.mjs` 〈實跑〉之各案(釋放、遮蔽、pending、releaseSessions 拋錯);`test/unit-WScanStressFake.test.mjs`〈接線(假 k6)〉內之寫入/刪除失敗各案(`.manifest.json`、`sys.json`、`report.txt` 各兩案:磁碟已滿注入、位置被資料夾占住;結果夾被外力刪除;清單檔刪除失敗有碼/無碼;成功時結果夾只有預期之檔).

### R06 情境格式:檢核端須涵蓋 k6 腳本讀取之每個欄位

- **執行語意**(2026-12-29 起,sx1833):
  - `stay`:每秒以[開始時刻加 t 秒]為準等候,不累加請求耗時;輪到某秒時已超過該秒者,該秒之請求略過不補發(恰到者照送);總時間為 `sec` 秒加最後一次請求之餘下時間.
  - 失敗之計法:`check.status` 列有 200～399 以外者,以 `http.expectedStatuses({ min: 200, max: 399 }, …所列者)` 作該請求之 `responseCallback`(只放寬不收緊;全在 200～399 內者不給,用 k6 預設).給有 `check.status` 而狀態碼不符且未被 k6 計為失敗者計入 `app_errors`,已計為失敗者不重複:每一筆不符之回應恰使 `http_req_failed`、`app_errors` 之一增加.未給 `check.status` 者以 `[200]` 檢核,得其他 2xx、3xx 只計 `checks` 失敗(刻意維持:使用方未表明預期之狀態碼,不使安全閘因此中止).
  - `{{鍵}}`:鍵名為大括號以外之任意字元(前後空白不修剪),只取 session 之自有鍵;缺者維持原字面,並於取得 session 後以日誌提示一次(`countMissingKeys`,只列個數).可代入之值為字串與數值(`BigInt` 以 `stringifySessions` 寫為十進位字串).
  - 本腳本印到主控台之文字不帶路徑(只印檔名);k6 自己固定印出之 `script: <腳本路徑>` 不在本套件控制之內,README 已載.
- 內容:`src/k6Scenario.js` 讀取之欄位,`validateScenario` 須事先檢核,否則錯誤只在施壓開始後於 k6 內以執行期例外出現(迭代中止、無明確訊息).欄位表(讀取端 → 檢核端):

| 欄位 | k6Scenario.js 讀取處 | validateScenario 檢核 |
| --- | --- | --- |
| `bodies[k]` | `b64decode(…, 'std')` | 合法之標準 base64 字串(含補齊 `=`,空字串可);判定經 wsemi `isb64(v, { padded: true })`(2026-12-15 起,不自寫正規式;與原正規式逐筆對拍 3649 筆 0 差異) |
| `bodiesPerVu[k]` | `.map(b64decode)` | 非空陣列,各項同上 |
| `phases[].kind` | 分支 | `requests`/`stay`/`sleep` |
| `phases[].name` | `group(name)` | 給了則須為字串 |
| `requests.steps` | `st.forEach`/`runBatch` | 非空陣列,每步為請求陣列 |
| `requests.timer` | `new Trend(timer)`、`new Rate(timer_ok)`、物件鍵 | 識別字;不得為 k6 內建/本套件指標名或 `__proto__`,不得以 `_ok` 結尾 |
| `stay.sec`/`ticks[].every`/`ticks[].reqs` | 逐秒迴圈 `t <= sec`(等候至 `t0 + t 秒`)、`t % every`、`reqs.push(...)` | 正整數/正整數/陣列(小數之 sec 會被截斷、小數之 every 無法整除) |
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
- 對應:`test/unit-scenario.test.mjs`、`test/unit-k6Scenario.test.mjs`(替身模組與虛擬時鐘)、`test/unit-WScanStress.test.mjs` 之〈真 k6: …〉4 案.

### R07 路徑與出檔位置

- 內容:輸出一律在呼叫端指定之 `fdOut`/`fpPending`(場景 A,用 `resolve`);以 `import.meta.url` 取檔案位置者為 `locateK6Script`(場景 B:自帶之 `k6Scenario.js`,src 內同層、`dist` 內為 `../src`)與 `ensureBins.mjs` 之 `pkgRoot`(套件根,`src/`、`dist/` 皆在其下一層,與工作目錄無關;k6 快取預設 `<套件根>/bin-cache/`),使用 `fileURLToPath`;不用 `new URL(import.meta.url).pathname`.測試之臨時檔在 `test/_tmp/<案名>/`,測完即刪.
- 盤點:`grep -n "import.meta" src/*.mjs`;`grep -n "\.pathname" src/*.mjs`(只許 `capture.mjs`/測試中對網址物件之 `url.pathname`,不得用於檔案路徑).

### R08 測試目標只能是本機自建之服務

- 內容:壓力測試之流量只送往測試自建之 `127.0.0.1` 服務(`test/tools/demoServer.mjs`);測試、範例、README 中的網址只許為 `127.0.0.1`/`localhost`/`example.invalid`/`api.github.com`、`github.com`、`raw.githubusercontent.com`(僅作為 k6 取得與清單產生之「原網址」,測試以注入之 `fetch` 改指本機伺服器,斷言網址形式,不連外網;全域 `fetch` 於主函數入口測試中攔截禁用)及文件連結.
- 盤點:`grep -nE "https?://" g.mjs test/*.mjs test/tools/*.mjs README.md | grep -vE "127\.0\.0\.1|localhost|example\.invalid|api\.github\.com|shields\.io|npmjs\.org|github\.com|raw\.githubusercontent\.com|jsdelivr|github\.io|http://a"`(僅允許 `test/tools/demoServer.mjs:55` 一行:以請求標頭組成之樣板字串供解析路徑,非固定網址;`evil.invalid` 一行為不轉傳 `floatingManifestUrl` 之探針網址).
- 埠(≥ 8000,不隨機,各檔唯一):`g.mjs` 8090、`unit-WScanStress` 8091、`unit-capture` 8092、`unit-procStat` 8093、`api-ensureBins` 8094、`unit-genBinManifest` 8095;新增測試服務依序取 8096 起.盤點:`grep -nE "port: ?[0-9]+|PORT = [0-9]+" g.mjs test/*.mjs`.

### R13 報告與對照:缺值、損毀與邊界

- 內容:①某級 `summary.json` 不存在、損毀或內容非一般物件(陣列、`null`、字串、數值)時,`loadLevel` 回傳 `null`(不拋 SyntaxError),`buildReport` 仍列出該級並指向其 `k6.log`,不得把失敗的最後一級隱去;`sys.json` 損毀視為無資源記錄.②級距依人數數值排序(非字串序).③門檻值 `0` 為有效值,以型別判斷而非 truthy;「超過」門檻才標 ✗(恰等於不標),與 k6 腳本之 `<=` 門檻一致.④數值欄位無值時以 `0` 列(`|| 0`),不得印出 `null`/`undefined`/`Infinity`/`NaN`;`cpuOf` 於秒數非正時回 `null`.⑤`buildCompare` 遇彙總內無 `metrics` 拋明確錯誤;門檻段只在兩方皆有發出、皆有門檻結果且 ✓/✗ 改變時判改善或退步;是否發出與各分組 p95 段用同一判定(`compare.mjs` 之 `isSent`:次數大於 0;k6 之彙總對未發出之分組仍列次數 0 與門檻結果),任一方未發出而另一方有門檻結果者兩段皆標「無法對照」,兩方皆未發出者不列.⑥`failStat` 之逐秒分佈取最近一次進度行之測試時間,屬約略值,報告已註明.⑦讀 JSON 經 wsemi `fsReadJson` 與 `readSummary`(`report.mjs` 單一擁有):讀不到或非合法 JSON 拋固定訊息(指名參數名 `fpIn`/`fpA`/`fpB`,不帶路徑與檔案內容,V20),系統錯誤碼保留於 `code`;內容非一般物件(含 `null`)同以固定訊息拒;`buildCompare` 之 `metrics` 非一般物件(含陣列)亦拒,既有 `彙總內無 metrics(…)` 只指名參數(`fpA`/`fpB`),不帶路徑.⑧結果夾之 `meta.json` 損毀或非物件時不拋,改為報告加一列註記(參數、情境、測試機、各行程欄從缺,分組 p95 之 ✗ 以預設門檻 2.00s 標示),各級照列;只有其 `scenario` 不合格式者(如被 `opt.meta` 之同名鍵覆寫;含任一階段之 `kind` 非非空文字,或 `name`、`nReqs` 給了而型別不符)亦加一列註記而整個情境從缺,其餘照常.`sys.json` 不合格式(`samples` 非陣列、元素非物件、必要欄位非數值)者同損毀.逐層之取值見 R21.⑨`buildReport` 之 `fpIn` 以 `chkPath` 檢(空字串、含 NUL 等即拒),`fs.statSync` 失敗包為 `無法讀取 fpIn 指定之結果: <錯誤碼>`(保留 `code`,不帶路徑).⑩(2026-12-15,ws1221)`loadLevel`、`failStat`、`buildReport` 之「檔案是否存在」判斷經 wsemi `fsExists`,`failStat` 之讀 `k6.log` 經 `fsReadText`:有項目而讀取失敗(如該位置為資料夾)拋 `readError('k6.log', 原因)`(`無法讀取 k6.log: <錯誤碼>`,不帶路徑,保留 `code`;原為 Node 原生訊息,流程同為拋錯);`loadLevel(lv).fpLog` 於該位置為資料夾時仍為其路徑(存在即列);BOM 不處理(`fsReadText` 等同 `readFileSync(fp, 'utf8')`,與改前解析結果相同).`buildReport` 之 `fpIn` 判斷維持 `fs.statSync`(須保留系統錯誤碼,wsemi 之判斷只回布林;R20 刻意不套).
- 盤點:`grep -n "|| 0\|?? " src/report.mjs`;`node node_modules/mocha/bin/mocha.js --no-parallel test/unit-report.test.mjs test/unit-compare.test.mjs`.
- 對應:`unit-report.test.mjs`(〈無請求或無結果〉〈級距不完整、損毀與排序〉)、`unit-compare.test.mjs`.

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

- 內容:①遮蔽規則只由 wsemi `genDiagStreamMasker` 擁有:`scenario.mjs` 之 `genSessionMasker(secrets)`(秘密項 `{ value, label: '<鍵>' }`,`credPatterns: false`——只遮 session 值,不依憑證樣式另遮),`maskSecrets`/`maskDeep`/`maskFile`/`releaseAll` 與 `runK6` 皆經它;不得另寫字串替換.②**k6 之輸出寫入 `k6.log` 與印到主控台之前遮蔽**:`runK6` 對 stdout、stderr 各用一個遮罩器,以列為單位寫入(跨塊之值整段遮蔽,兩串流不插入彼此之列中),結束時 flush 尾列;`WScanStress` 之 `finally` 內 `maskFile` 為第二道.③遮蔽清單須涵蓋 k6 讀到之值:併入 `JSON.parse(清單檔)` 之 sessions(`toJSON`、取值函數);於 `try` 內取得(取值拋錯亦釋放).④`meta.json`(`maskDeep`,先遮蔽再序列化)與 `report.txt`/回傳之 `report`(`maskSecrets`)亦遮蔽;`maskDeep` 對字串(含鍵名)、數值、`BigInt` 皆以文字形式過同一遮罩器,結果有變者寫入遮蔽後之文字,沒變者維持原值(晚於 1.0.84;不含 session 值之 `BigInt` 仍拋錯);先取 JSON 表示再走訪(`Date` 為 ISO 字串、帶 `toJSON` 者依其結果;直接走訪會把 `Date` 寫成 `{}`);`summary.json`、`sys.json` 為原始結果,不遮蔽(已知範圍).遮蔽對象為字串與數值(含 `BigInt`)代入時之字串形式、長度 8 以上者;物件、陣列、布林不列入(2026-12-29 起含數值).⑤超過 20000 字元之文字完整保留(串流遮罩器分段,不用截斷之 `maskDiagText`).⑥錯誤訊息先遮蔽再取首列(多列之值不露首列).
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

- 內容:①`WScanStress(fdOut)` 之 `fdOut` 為**必須路徑參數**:非字串、空字串、純空白(含全形空白等 `trim` 後為空者)、含 NUL 即拒,先於讀 `opt`、取得 k6、取 session、建立資料夾(dspec K2、§3.4 S4、V17、V19、V20);經 wsemi `chkPath(fdOut, 'fdOut', { nonBlank: true, winName: true })`,訊息為其原文(`invalid fdOut: must be a non-empty string`／`must not contain a NUL character`／`must be a non-blank string`／`must not contain a name that is reserved on Windows or ends with a dot or space`,末者 2027-01-02 起:該類名稱 `mkdir` 建得成而寫檔函數拒收),不帶值.`'.'` 與相對路徑照常.②寫入目標之 `opt.fpPending`、`capture(fpOut)` 比照 dspec §11〈寫入或刪除目標之路徑 opt 比照〉:給而無效即拒(非字串、空字串、純空白、NUL),`null`/`undefined` 視為未給;`fpOut` 先於啟動瀏覽器,且另以 wsemi `fsChkFileTarget(fpOut, 'fpOut', { atomic: true })` 驗可寫(資料夾、唯讀檔、上層為檔案、保留名者拒;上層不存在者可;2027-01-02 起).⑤**相對路徑於呼叫當下固定**(2027-01-02 起):凡呼叫端給之路徑於首次 `await` 之前以 wsemi `fsGetAbsPath` 轉為絕對路徑,其後之存在檢查、讀、寫、起子行程皆用轉換後之值;回傳值與訊息仍用原字串(站點見下列〈相對路徑之固定點〉).③唯讀路徑 `buildReport(fpIn)`、`buildCompare(fpA,fpB)` 以 `chkPath` 檢基本(非空字串、不含 NUL),讀檔失敗時以固定訊息加錯誤碼(不帶路徑與檔案內容,V20).④不以自寫 `trim()` 等判定,用 wsemi `chkPath`(R15 同原則:不自寫已有之檢測).
- 盤點:`grep -n "chkPath" src/*.mjs`;`grep -nE "fdOut|fpPending|fpOut" src/WScanStress.mjs src/config.mjs src/capture.mjs`(各站點須在 `chkPath` 或 `readSummary`/`statSync` 包裝之內).
- 站點全集與判準:

| 站點 | 作法 | 判準 |
| --- | --- | --- |
| `src/WScanStress.mjs` 入口 `fdOut` | `chkPath(…, { nonBlank: true, winName: true })`,先於讀 opt | 已套 |
| `src/config.mjs` `normOpt` 之 `opt.fpPending` | 給而無效即拒(`chkPath` `nonBlank`),`null`/`undefined` 未給 | 已套 |
| `src/capture.mjs` 入口 `fpOut` | `chkPath` `nonBlank` 後 `fsChkFileTarget`(`atomic`),先於啟動瀏覽器 | 已套 |
| `src/report.mjs` `buildReport(fpIn)` | `chkPath` + `statSync` 之 try/catch(固定訊息加 `code`) | 已套 |
| `src/compare.mjs` `buildCompare(fpA,fpB)` | `chkPath` + `readSummary` | 已套 |
| `src/capture.mjs` 之 `opt.fpBase`、`opt.executablePath` | `isPathOrEmpty`(`''` 為未給,其餘以 `chkPath` `nonBlank` 判;2026-12-23 起),先於啟動瀏覽器 | 已套 |
| `ensureBins` 之 `cacheDir` | 不改 | 刻意不套(由下游 wsemi 檢) |
| `src/WScanStress.mjs` 之 `opt.k6Path` | 不改 | 刻意不套(`''`＝未給為文件載明之預設;純空白先於 session 與建夾失敗) |

- 〈相對路徑之固定點〉(盤點:`grep -nE "resolve\(|fsGetAbsPath\(" src/*.mjs`,`resolve(` 只剩 `ensureBins.mjs` 之套件根與 `k6.mjs` 之 Promise):

| 呼叫端給之路徑 | 固定點 | 判準 |
| --- | --- | --- |
| `fdOut`、`opt.fpPending`、`opt.k6Path` | `WScanStress.mjs` 之 `outDir`、`fpPendingAbs`、`k6Exe` | 已套 |
| `capture` 之 `fpOut`、`opt.fpBase`、`opt.executablePath` | `capture.mjs` 之 `fpOutAbs`、`fpBaseAbs`、`lo.executablePath` | 已套 |
| `buildReport(fpIn, { fpLog })`、`buildCompare(fpA,fpB)` | — | 刻意不套(函數全程同步,呼叫端無從於途中切換工作目錄) |
| `ensureBins` 之 `cacheDir` | — | 刻意不套(由下游 wsemi 處理) |

- 對應:`unit-cwdPaths`(子行程呼叫後立即切換工作目錄,兩夾同名檔;工具 `test/tools/cwdChild.mjs`)、`unit-WScanStressFake`(fdOut 無效、保留名與 `'.'`)、`unit-WScanStress`(fpPending)、`unit-capture`(fpOut 不可寫之拒絕)、`unit-compare`(路徑與讀檔)、`unit-report`(單檔讀檔、`fpIn` 不存在、meta 損毀)、`unit-config`(fpPending).

### R20 檔案之存在、讀取、寫入與刪除經 wsemi,失敗政策逐站不變;取原因與格式輔助各只一份(2026-12-15,ws1221)

- 內容:①檔案存在判斷用 wsemi `fsExists`(`lstat`,連結本身算有,懸空連結亦為真)或 `fsIsFile`(預設不跟進連結;須與 `fs.existsSync` 同樣跟進連結者給 `{ followLink: true }`);判斷結果須含系統錯誤碼者不用只回布林之函數.②讀文字經 `fsReadText`(等同 `readFileSync(fp, 'utf8')`,不處理 BOM,故解析結果與改前相同;回 `{ success | error }`,Error 保留 `code`).③寫文字經 `fsWriteTextAtomic`(同夾暫存檔後改名,回 `{ success | error }`、不拋錯;結果夾內之檔一律 `createParent: false`,維持「上層資料夾不存在即失敗、不重建」之改前流程).④刪檔經 `fsDeleteFileSafe`(不存在視為成功,占用類錯誤重試,資料夾或連結回 error).⑤**失敗之處置逐站維持改前**:改前拋錯者仍拋、改前記日誌續行者仍續行;訊息由 Node 原生(含路徑)改為 `writeError`/`readError` 之 `無法寫入|讀取 <檔名>: <原因>` 與日誌之 `<原因>`,不帶路徑(V20);原子寫入使失敗不再留下半份檔.⑥取原因只有 `scenario.mjs` 之 `errReason(e, fallback)`(字串→原文;Error 有 `code` 且 `message` 以 `invalid <參數>: ` 起首〔wsemi 之固定說明,1.9.128 起狀態不合者帶 `code`〕→`message`;其餘 Error→`code`〔Node 原生訊息含路徑,不取〕;否則 fallback),`writeError`、`readError`、`無法刪除清單檔`、`無法更新 meta.json` 之日誌共用,不另寫(原 `WScanStress.mjs` 之 `reasonOf` 已併入).⑦報告與對照共用之 `g`、`ms`、`pad`、`padL` 只在 `fmt.mjs`.⑧不自寫已有之檢測:base64 判定經 wsemi `isb64`(R06),依埠找監聽行程經 `execProcessPortPids`(`useSync: true`)(R15).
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
| `WScanStress.mjs` `planPending` 讀既有之未釋放清單 | `fsReadJson`、`fsExists` | 讀不到或非陣列者改存新檔,不覆寫 | 已套(2026-12-29) |
| `capture.mjs` `fpBase` | `fsReadJson` | 讀不到、損毀或內容不合格式者(根須為一般物件,`reqs` 須為物件之陣列,缺少或 `null` 亦不合)記日誌、不比對 | 已套(懸空連結由靜默略過改為記日誌) |
| `report.mjs` `buildReport` 之 `fs.statSync(fpIn)`、`fs.readdirSync` | 維持 | `statSync` 失敗包 `無法讀取 fpIn 指定之結果: <錯誤碼>`(須保留 errno) | 刻意不套(wsemi 之判斷只回布林,保不住錯誤碼) |
| `WScanStress.mjs` 之 `fs.mkdirSync`(結果夾原子保留、各級夾)、`fs.rmdirSync`(移除空夾) | 維持 | 見 R04 ① | 刻意不套(非遞迴 `mkdir` 即原子保留之手段) |
| `k6.mjs` `runK6` 之 `fs.createWriteStream(k6.log)` | 維持 | 串流 `error` reject(R05) | 刻意不套(串流逐列寫入,非整檔寫) |
| `capture.mjs` `waitBody` | 維持自寫 | 逾時不拋錯 | 刻意不套(語意為逾時不拋,wsemi 無對應) |

- 對應:`unit-WScanStressFake`(各站寫入/刪除失敗之流程與訊息、`sys.json` 內容與格式、`sys.json`/`report.txt`/清單檔寫入時上層資料夾被外力刪除而不重建、清單檔刪除失敗日誌指出路徑、`k6Path` 不存在之訊息、成功時結果夾無暫存與半份檔)、`unit-scenario`(`maskFile` 原子改寫與 BOM/換行保留、寫入失敗原檔不變、讀取失敗;`errReason`/`writeError`/`readError`)、`unit-report`(`k6.log` 為資料夾:`failStat` 與 `buildReport` 拋 `無法讀取 k6.log`,`loadLevel` 仍列路徑;`failStat` 之 `\r` 相接進度列;`loadLevel` 無 `metrics`;結果夾無 `meta.json` 不加註記)、`unit-k6`(`locateK6Script` 同名資料夾、連結)、`unit-fmt`(`g`、`ms`〔界線 999/1000〕、`pad`、`padL`)、`unit-report`/`unit-compare`(`fmt.mjs` 合併後輸出不變:既有案與 fixtures);對拍:改前改後成功路徑之輸出樹雜湊相同,失敗情境流程相同(報告記錄).

### R21 外來之鍵與外來之內容:只取自有鍵,逐層檢形狀(2026-12-29,sx1833)

- 內容:①以使用方或結果檔所給之文字為鍵查表者(`labels`、`procPorts`、計時與分組名、session 之鍵、回應之標頭與 JSON 路徑、日誌文字),只取自有鍵:Node 端經 `fmt.mjs` 之 `own`(或 `Object.hasOwn`),k6 腳本經其 `hasOwn`;累計次數者用 `Map`,不以一般物件累計.名為 `constructor`、`toString` 之分組、計時、行程照常寫入與顯示;`procPorts` 之 `__proto__` 於入口即拒(R03).②報告與對照讀自檔案之內容(`meta.json`、`sys.json`、`summary.json`)逐層檢形狀,不合者該項從缺或為 0,不拋錯:數值經 `g`(只回有限數字)、門檻經 `thsOf`、物件經 `objOf`、顯示名稱經 `labelOf`(只收文字與數字;數字 0 為 `0`,空文字視為未給).③`report.mjs`、`compare.mjs`、`capture.mjs` 具名匯出之輔助函數為公開可引用者,必須參數無效以 `invalid <參數>: must …` 拋 `Error`(V19),不得出現 Node 原生之 `TypeError` 或 `undefined` 之參數名,亦不得靜默回傳無結果.沒有值與無效須分開:下表註明「可無值」者,`undefined`、`null`、空字串為沒有值而回傳無結果.④`buildReport` 之 `opt.fpLog` 為選項,無效者視為未給(不使 `failStat` 拋錯).
- 盤點:`grep -nE "\[(k|t|n|name|key|cur|kind)\]" src/*.mjs src/k6Scenario.js`(逐一確認鍵之來源:固定常數、已檢核之自有鍵,或經 `own`/`hasOwn`);`grep -nE "labels\[|procBefore\[|procAfter\[" src/*.mjs`(須無);`grep -nE "^export (const|function)" src/report.mjs src/capture.mjs src/compare.mjs`(逐一確認必須參數之檢核).
- 站點全集與判準:

| 站點 | 作法 | 判準 |
| --- | --- | --- |
| `fmt.mjs` `own`、`g`、`thsOf`、`labelOf` | 自有鍵與形狀檢核之單一擁有者 | 已套 |
| `report.mjs` 之 `labels`、`procBefore`/`procAfter`、`meta.gate`、各指標 | `labelOf`、`own`、`g`、`thsOf` | 已套 |
| `report.mjs` `failStat` 之型態與逐秒累計 | `Map` | 已套 |
| `report.mjs` `loadLevel`(`sys.json`)、`buildReport`(`meta.json`) | `isSys`、`isScenarioMeta`、`objOf` | 已套 |
| `compare.mjs` 之 `labels`、各指標、門檻 | `labelOf`、`g`、`thsOf` | 已套 |
| `k6Scenario.js` `fill`、`getPath`、標頭比對 | `hasOwn`、`Object.keys` | 已套 |
| `k6Scenario.js` 之 `BODIES`、`BODIES_PER_VU` | 無原型之物件,鍵已由 `validateScenario` 以 `Object.hasOwn` 檢核 | 已套 |
| `report.mjs` `readSummary`、`loadLevel`、`namesOf`、`timersOf`、`buildReport`;`compare.mjs` `buildCompare`;`capture.mjs` `maskUrlDef`、`diffCapture` | 必須參數之檢核(不可無值;`maskUrlDef` 以 `href` 可解析為絕對網址判定,他執行環境之網址物件亦收) | 已套 |
| `report.mjs` `failedChecks`(`data`)、`failStat`(`fpLog`)、`cpuOf`(`sys`、`k`);`compare.mjs` `ratio`(`a`、`b`,數字或數字字串) | 必須參數之檢核(可無值) | 已套(晚於 1.0.84) |
| `k6.mjs` `gateTriggered` 之 `m[k]` | 鍵為三個固定之指標名 | 不涉及 |
| `procStat.mjs` `snapProcs`、`listSnapErrors` | 鍵來自已檢核之 `procPorts`(無 `__proto__`),以自有鍵寫入後才讀 | 不涉及 |

- 對應:`unit-fmt`、`unit-report`〈各層形狀不合〉與〈名為 constructor …〉各案、`unit-compare`、`unit-k6Scenario`、`unit-config`(`__proto__`)、`unit-procStat`、`unit-WScanStressFake`(整輪).
