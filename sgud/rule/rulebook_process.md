# 規則帳本:子行程、外部執行檔與瀏覽器

本檔為 `rulebook.md` 之分冊(2026-12-26 起,只搬移),總說明與〈分冊索引〉見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依〈分冊索引〉找到所在之檔.

### R05 子行程與同步指令:失敗要收尾、輸出要夠大

- 內容:①每個 `spawn` 須掛 `error` 事件,spawn 失敗(ENOENT/EACCES/EPERM,Windows 對非執行檔為同步拋 `spawn UNKNOWN`)時關閉寫入串流並 reject 帶明確訊息,不得成為未捕捉例外;`k6.log` 之寫入串流 `error` 須**先於 spawn** 掛上,`end` 回呼帶出之錯誤亦 reject(不得誤 resolve).②呼叫端以 `try/finally` 停止取樣器(計時器不得留著);整機資源之取樣經 w-sysmonitor `startSysSampler()`(2027-01-02 起,自寫之 `startSampler` 移除),`sys.json` 之欄位與取整由 `procStat.mjs` 之 `toSysSample` 維持(`cpu` 整數百分比、`memGb` 一位小數).③子行程一律 `windowsHide: true`(2026-12-04,第 896 項).本套件直接起子行程者只剩 `runK6` 之 `spawn`;版本查詢經 wsemi `execCli`(逾時 30 秒並終止行程樹;失敗原因依回傳之 `failReason` 分類〔`k6FailText`:exit→離開碼 N、timeout 與 stuck→逾時、error→錯誤碼、其餘→啟動失敗〕,不以正規式比對訊息文字,2026-12-23 起),監聽者與行程清單經 wsemi(`execProcessPortPids`(`useSync: true`)、`execProcessList`(`useSync: true`)),其 `maxBuffer` 與隱藏視窗由 wsemi 擁有;不再執行 `tasklist`.④批次檔(`.cmd`/`.bat`)之 `k6Path` 拒收(`runK6` 之 `spawn` 無法啟動,須於取 session 前拋錯,不得因版本查詢能經 cmd 執行而放行).⑤`taskkill`/終止行程不在本套件範圍(k6 隨 stdio 結束,Ctrl+C 時同主控台一併中止).
- 盤點:`grep -nE "\b(spawn|spawnSync|execSync|execFile|execFileSync|exec)\(|execCli\(" src/*.mjs`(應只有 `k6.mjs` 之 `spawn` 一處與 `execCli` 一處;`windowsHide: true` 在 `spawn` 之選項).
- 站點全集與判準:`src/k6.mjs` 之 `runK6`(已套 ①③)、`k6Version`(`execCli`,已套 ③④);`src/procStat.mjs`(不直接起子行程,已套 ③);取樣器停止見 `WScanStress` 之 `finally`(已套 ②).
- 對應:`test/unit-k6.test.mjs`(spawn 失敗、批次檔、windowsHide、版本查詢之失敗分類)、`test/unit-procStat.test.mjs`(取樣所起子行程皆 windowsHide)、`test/unit-WScanStress.test.mjs`.

### R11 打包

- 內容:`toolg/gDistRollup.mjs` 之 `fns` 為 `WScanStress.mjs`;`globals` 與 `external` 須涵蓋主檔可達模組之全部內建模組:`node:path`、`node:url`、`node:os`、`node:fs`、`node:fs/promises`、`node:child_process`(本套件 src),以及 wsemi `fsEnsureBins` 使用之未加前綴者:`path`、`url`、`os`、`fs`、`child_process`、`crypto`、`stream`、`stream/promises`(外部執行檔規格 §9;wsemi 被打包進 UMD,內建模組須外部化);`w-playwright` 只被 `capture.mjs` 使用,該檔不在主檔可達範圍(`dist` 不含 playwright 或 w-playwright),故 `external` 不列入(2026-11-13 自 `playwright` 改 `w-playwright`,`toolg/gDistRollup.mjs` 無需改動).`dist` 可由發布流程重產,`docs` 不手動產.
- 盤點:`grep -hE "^import .* from '" src/WScanStress.mjs src/ensureBins.mjs src/config.mjs src/scenario.mjs src/k6.mjs src/procStat.mjs src/report.mjs | sed -E "s/.*from //" | sort -u` 與 `grep -hE "^import .* from '[a-z/]+'" node_modules/wsemi/src/fsEnsureBins.mjs`(與 gDistRollup 之 `external` 比對);打包驗證須另指定輸出夾至 `./tmp/`(見經驗),不覆寫 `dist/`:`require` 該 UMD 須得函數且 `.ensureBins` 為函數.

### R14 外部執行檔(k6.exe)之存放、下載、校驗與離線(摘要;制式規格全文見主控之跨套件規格〈外部執行檔之存放下載校驗與離線〉)

- 本套件為 **C 類、主幹模式**(登記於主控帳本 G10:壓測工具須保持新版,使用者 2026-10-28 選):唯一之外部執行檔為廠商檔 `k6.exe`(grafana/k6 Windows zip 內),**不鏡像入 repo**(S3).清單 `bin/manifest.json`(`mode: "floating"`,`manifestPath` 預設)記 k6 版本標籤之資產網址(`https://github.com/grafana/k6/releases/download/<tag>/k6-<tag>-windows-amd64.zip`,不得 `releases/latest`)、zip 與解出之 `k6.exe` 各一組 sha256/大小,`note` 載明核對依據(M2、M3).
- 套件端只做三件事(E2):①清單由 `toolg/genBinManifest.mjs` 產生(不手寫;查 k6 最新版 → 下載 zip 與 `k6-<tag>-checksums.txt` → 核對 checksums、API digest、大小 → 解出 `k6.exe` 自算 → 產清單 → 以 `fsEnsureBins` 做 schema 檢核;`--tag`、`--dry`;2027-01-02 起:版本資訊與 checksums 之連線中斷、逾時重試至多 3 次(HTTP 錯誤狀態不重試),訊息帶 `cause.code`,解壓以非同步 `execCli`(逾時 120 秒,不凍結事件迴圈),直接執行之判定經 wsemi `fsIsSameFile`(經目錄連結執行亦成立));②`src/ensureBins.mjs` 轉呼叫 wsemi `fsEnsureBins('bin/manifest.json', { pkgRoot, callerOpt: opt })`(2026-12-15 起一行版:`opt` 原樣交 `callerOpt`,由 wsemi 一處檢測與取鍵,存取器以原 `opt` 為 `this`;`pkgRoot`、`floatingManifestUrl`、`callerOpt`、`path`、`fs`、`crypto`、`Readable`、`pipeline`、`spawn` 九鍵不讀其值、不採用——信任錨與 Node 內建模組之注入鍵只由本套件決定;原自寫之複製與轉傳〈`NOT_FORWARDED`、`forwardOpt`、`errOpt`〉已移除,不另寫);改前改後對拍 36 情境,27 項相同、9 項為預期之差異:存取器拋錯之訊息由 `fsEnsureBins: invalid opt: …`〈帶 `cause`〉變 `invalid opt: must be a readable object`,同為 `E_ARG`、先於下載;`fs`、`path`、`crypto`、`spawn`、`Readable`、`pipeline` 給無效值與 `callerOpt` 給無效值,原轉傳而 `E_ARG`,現不採用而照常取得〈離線缺檔時為 `E_OFFLINE_MISSING`〉;`fs` 偵測用探針不再被呼叫);③`WScanStress` 未給 `k6Path` 時以 `ensureBins({ names: 'k6.exe' })` 取得路徑後才 `k6Version`/`runK6`(且在取 session 之前),並以靜態屬性 `WScanStress.ensureBins` 匯出.不得另寫下載、快取、校驗、解壓.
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
- 關閉(2027-01-02):⑤自行啟動之瀏覽器於啟動後隨即以 `wpw.getBrowserPid` 取主行程識別碼,關閉經 `wpw.closeBrowser(browser, { pid })`(限時;卡住者結束其行程);結果為 `closed`、`killed`、`gone` 者視為已關,不為 `closed` 者印一列訊息,其餘以「關閉瀏覽器失敗(未知原因)」拒絕.⑥注入之瀏覽器只呼叫其 `close()`,不取識別碼、不結束行程(可能在他機).
- 盤點(命中須為 0;於套件根執行):`rg -n --glob "*.{mjs,js}" --glob "!**/node_modules/**" --glob "!**/dist/**" "(from\s+|import\(\s*|require\(\s*)['\"\`]playwright(-core)?['\"\`/]" .`;`rg -n "\"playwright(-core)?\"\s*:" package.json`;啟動點全集:`rg -n "wpw\.(launchChromium|launchChromiumPersistent)\(" src`(應只有 `src/capture.mjs` 一處).
- 站點全集與判準:

| 站點 | 作法 | 判準 |
| --- | --- | --- |
| `src/capture.mjs` 預設啟動(未給 `launchBrowser`) | `wpw.launchChromium(lo)` | 已套 |
| `src/capture.mjs` `opt.launchBrowser`(注入) | 由注入者負責;jsdoc、README 要求注入 `wpw.launchChromium` | 已套(文件)；本套件不啟動 |
| `test/unit-capture.test.mjs`〈實擷〉第 3 案之注入 | `() => wpw.launchChromium()` | 已套 |
| `test/` 其餘、`toolg/`、`g.mjs` | 無瀏覽器啟動 | 不涉及 |

- 對應測試(關閉):`unit-capture.test.mjs`「自行啟動之瀏覽器卡住而關不掉…」「…關不掉又無從結束其行程者…」「使用方注入之瀏覽器: 只呼叫其 close()…」(第 1 案以真的子行程扮演瀏覽器主行程,斷言其被結束).
- 對應測試:`unit-pwOnly.test.mjs`(盤點正則之正反例與範圍非空、無直接匯入、`package.json` 之宣告)、`unit-capture.test.mjs`〈啟動經 w-playwright(接線)〉(預設啟動點之選項含守門、通道與執行檔轉傳、注入者不經 capture 啟動且注入 `wpw.launchChromium` 者含守門、缺檔之 `E_BROWSER_MISSING`);變異(2026-11-13):改回直接引用 `playwright-core` 啟動、移除 `executablePath` 轉傳、移除 `channel` 轉傳,皆有測試轉紅.

### R22 擷取之請求本體:編號於整次擷取內唯一,用完即刪,排空線性(2026-12-29,sx1833)

- 內容:①頁面內攔截 `XMLHttpRequest` 之二進位本體(`capBody.mjs` 之 `initCapBody`,每份文件各執行一次,含導覽後之新文件與各框架)所加之編號 `X-Cap-Id` 為該文件之隨機前綴加序號,不得只用文件內之序號(各文件皆由 1 起算,會對到他文件之本體).②暫存表(`genCapBodies`)之本體於請求處理完(含不記錄、失敗)即刪;頁面關閉時刪除無人認領者,擷取結束即清空且不再接收;釋放後才到之本體直接丟棄.③收尾排空事件工作時依序各等一次,等候之總數與請求數成正比,不得每輪重新等候全部.④重新導向(307、308)後之請求,瀏覽器介面不提供該標頭,其本體取不到(已知限制,README 已載).⑤`initCapBody` 以原始碼送入頁面,不得引用外部變數.
- 盤點:`grep -nE "X-Cap-Id|x-cap-id|__capBody|genCapBodies|initCapBody" src/*.mjs`(只在 `capBody.mjs`、`capture.mjs`);`grep -n "Promise.all(pending" src/*.mjs`(須無).
- 站點全集與判準:`capture.mjs` 之 `withBody`(認領、取用、釋放)、`requestfailed`(釋放)、頁面 `close`(`prune`)、收尾(`close`)皆已套;擷取只開一個頁面,彈出之新分頁不在記錄範圍.
- 對應:`unit-capBody.test.mjs`、`unit-capture.test.mjs`(兩份文件與框架之實擷、釋放後無殘留、排空之等候數).
