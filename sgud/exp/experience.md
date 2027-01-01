# 累積經驗

本檔為執行工作時特有之累積經驗,留給後續之嘗試、執行與判斷,由agent自行編列、擴充與維護.

## 測試與執行

- **k6 腳本可不起 k6 而逐行測**(2026-12-29,sx1833):`test/tools/k6Stub.mjs` 以 `node:vm` 之 `compileFunction` 載入 `src/k6Scenario.js`(去除 `import`、`export`),`k6/http`、`k6/metrics` 等換成只記錄之替身,`Date.now` 與 `sleep` 換成同一虛擬時鐘——`stay` 之發送時刻可寫成確切毫秒數,不必真等.替身比真 k6 少者(指標彙總、`http_req_failed` 之實際計法、主控台固定輸出)各有一案走真 k6(1 位虛擬使用者 1 趟,每案不到 5 秒).
- **真 k6 2.4.0 之兩項事實**(2026-12-29 實測):①`http.expectedStatuses` 對 0、負數、999 等皆不拋錯,不能靠它檢出無效之狀態碼.②`run` 開頭固定印出 `script: <腳本之完整路徑>`;驗「主控台不帶路徑」時檢查完整輸出並只以該列之樣式例外,不可用「排除含某字樣之列」——本套件自己印出之路徑即藏在被排除之列而長期未被發現.
- **瀏覽器介面之 `request.headers()` 於重新導向(307)後之請求不含頁面以 `setRequestHeader` 所加之標頭**(只有非同步之 `allHeaders()` 才有;2026-12-29 實測,Chromium 161).以標頭作對應者,導向後之請求對不上;改前改後皆如此,不是修正造成.
- **量「等候之總數與請求數成正比」以 `async_hooks` 計 Promise 之建立數**(2026-12-29):以 n=100 與 400 之比值斷言(線性約 4 倍,重複等候全部者逾 10 倍),不量耗時,不受整機負載影響.夾具之假請求須在事件處理之內同步接續發出下一個,改用 `setImmediate` 時排空會提前結束而量不到.
- **同一資源有數條釋放路徑者,逐條各自驗,且驗的時點須在其他路徑之前**(2026-12-29):擷取之請求本體於請求失敗、頁面關閉、擷取結束各有釋放;初版測試在頁面關閉之後才以失敗請求之編號再取,移除「請求失敗即釋放」仍全綠(由頁面關閉之清除代勞),以機械變異才發現.
- **依裁定修正時,逐條以裁定之限定詞核對改動範圍**(2026-12-29):裁定寫「給有 `check.status` 者」,初版連未給者一併改變(回 204 而未寫檢核之端點會使施壓中止),全部測試仍綠,因為測試也照初版寫;寫文件時逐句對照裁定才發現.
- **「同步阻塞使閒置連線被對端關閉而得 ECONNRESET」只在伺服器屬另一行程時成立**(2026-12-29 查證):對照(伺服器在另一行程、擋住逾其閒置時限後讓出一輪)6/22 次;同一行程者 0/56 次,因其閒置計時與用戶端在同一事件迴圈.本套件之測試服務皆在同一行程,且 `src` 於同步之行程查詢後不沿用自己之連線,故未改.
- **改用 wsemi 之寫入/讀取/刪除函數時,失敗流程逐站以實跑證明不變**(2026-12-15,ws1221;規則 R20):①`fsWriteTextAtomic`、`fsDeleteFileSafe` 回 `{ success | error }`、不拋錯,`error` 為字串(固定說明,無 `code`)或 Error(保留 `code`);結果夾內之檔須 `createParent: false`,否則結果夾被外力刪除時會被默默重建,改前流程(上層不存在即拋)就變了.②注入寫入失敗:暫時替換 `fs.writeFileSync`,以 `path.basename(fp).startsWith(目標名)` 判斷(原子寫入之暫存檔名為 `<名>.<pid>-<時間>-<隨機>.tmp`,全名比對會漏),拋 `ENOSPC`;刪除失敗替換 `fs.unlinkSync`;「位置被資料夾占住」則先建同名資料夾(得 `invalid fp: must be a file or not exist`);「結果夾被刪」於 `meta` 回呼內刪除(得 `invalid fp: must be in an existing folder`).③他行程持檔占用:子行程以 `fs.openSync(fp, O_RDONLY | 0x10000000)`(`UV_FS_O_EXLOCK`)持有;一般 `openSync` 帶共享刪除,擋不住 `unlinkSync`.實測持有 200 毫秒時 `fs.rmSync` 立即 `EPERM`、`fsDeleteFileSafe` 重試約 324 毫秒後成功;持有 3 秒兩者皆失敗(`EPERM` 對 `EBUSY`).④原子寫入使 ENOSPC 注入後不再留半份檔(改前 `sys.json`、`report.txt` 會留半份),測試須斷言「結果夾只有預期之檔」.⑤本機(無權限)建不了符號連結(`EPERM`):真實連結案以 `try symlinkSync`,`EPERM` 時記一行說明並略過;另以替身驗「跟進連結」之接線——暫時替換 `fs.lstatSync`,對指定路徑回傳 `Proxy` 包裝之狀態(`isFile()` 為 false、`isSymbolicLink()` 為 true),`statSync` 仍為真檔案;先斷言夾具前提(`fsIsFile(fp)` 為 false、`fsIsFile(fp, { followLink: true })` 為 true),再驗 `locateK6Script` 照常採用.只有 `followLink` 之接線被驗,wsemi 對真連結之處置仍依其文件.
- **模擬「該級資料夾或結果夾被外力刪除」之鉤子要掛在讀取而非改名**(2026-12-15,mutcheck 補案):k6 輸出已於串流階段遮蔽,`maskFile` 於內容無需改寫時不寫檔,故掛在 `fs.renameSync`(原子寫入之改名)之鉤子永不觸發(夾具前提斷言即紅);改掛 `fs.readFileSync`:`sys.json` 案於「尚無 `sys.json` 之 `k6.log` 讀取」(即施壓後之遮蔽讀取)讀完後刪該級資料夾,`report.txt` 案於「已有 `sys.json` 之 `k6.log` 讀取」(即 `buildReport` 之失敗統計)讀完後刪結果夾,兩者皆以「鉤子曾觸發」斷言守住前提.另:報告之 `\r` 相接進度列、`meta.json` 不存在與損毀之區別、`loadLevel` 無 `metrics`,皆為既有行為而無案釘住,機械變異(`--rerun --ids` 以新輸出夾重跑)才逼出補案.
- **以鏡像根取「修前紅」,新測試之匯入須能在改前版載入**(2026-12-15):鏡像根放改前之 `src`、現行 `test`、`package.json`、`bin/manifest.json` 與 `node_modules` 之複本(不建連結),以鏡像根為工作目錄執行 mocha.新測試若具名匯入改前版沒有之匯出(如 `errReason`、`readError`),整檔載入失敗而非斷言失敗,分不出紅因——該測試檔改以 `import * as S` 命名空間取用,缺者為 `undefined`.mocha 離開碼為失敗案數(9 即 9 failing),不是工具錯誤.
- **對拍腳本之陷阱**(2026-12-15):①輸出含絕對路徑者(報告、日誌),改前改後須在**同一個路徑**依序執行(每次先重建夾具),否則路徑不同即全部假差異;時間戳另行正規化.②採信「0 處不同」前,先以三種變異驗工具本身(多一檔、少一檔、改一個數字),並在輸入含 `null`、`0`、小於與大於 1000 之值(`ms` 之三種分支)使輸出對各變體有別.③輸出樹(檔名清單與各檔雜湊)比對,不只比回傳值.
- **合併重複之小函數前先 Grep 字面**(2026-12-15):`report.mjs` 與 `compare.mjs` 之 `ms`、`pad`、`padL` 與 `g` 字面完全相同才合併至 `fmt.mjs`(各檔獨有之 `pct`、`uniq` 不動);合併後以 `report`、`compare` 兩函數對相同輸入逐字比對改前輸出.
- **Write/Edit 會把參數內之 `\uXXXX` 解碼成字元**(2026-12-15):測試或腳本需字面之 `﻿` 等時用 `\u{FEFF}`(ES6 字串),寫入後以 Grep 回驗.

- **`finally` 內改用「回結果物件」之寫入器時,不可因它不拋錯而拿掉 `try/catch`**(2026-12-05):引數位置之 `JSON.stringify(maskDeep(…))` 仍同步拋錯(使用方之 `meta` 值含 BigInt、`toJSON` 拋錯,或於 `releaseSessions` 內才改變),拋出 `finally` 即整輪壓測結果遺失並蓋掉原始錯誤;全套與寫入失敗之測試皆綠(測不到).驗法:`unit-WScanStressFake` 之「更新時序列化拋錯」「不遮蓋原始錯誤」兩案.
- **參數檢查類測試須帶「不存在之 k6Path」**(2026-10-18;2026-10-29 起不再下載,但仍有效):`WScanStress` 在參數檢核通過後會取得 k6 並真的施壓.第一版〈其餘參數格式有誤〉測試未帶 `k6Path`,`batchPerHost: 0` 被 `||` 當成未給而放行,於是測試下載 k6 並以預設級距(10 人,爬升 30s＋持續 3m)跑了 3.5 分鐘(情境僅 sleep,無任何網路流量).現所有〈拒收〉案皆帶 `k6Path: <不存在>`,漏檢核時以 `invalid opt.k6Path: must be an existing file` 立即失敗.預設值判斷須用 `??` 而非 `||`,否則 0 被吞成預設而逃過檢核(`src/config.mjs` 之 `batchPerHost`、`gap`).
- **k6 取得(2026-10-29 改)**:測試不再下載 k6(測試不得連外網).`unit-WScanStress` 之實跑所需之 k6 依序取 `K6_PATH` → `PATH` 內之 `k6.exe` → 清單所載者已在快取/`W_BIN_MIRROR` 者(`test/tools/findK6.mjs`,經 `ensureBins({ offline: true })` 校驗);皆無則實跑略過並印提示.新複製之 repo 或換了 k6 版本後(`bin/manifest.json` 更新),須於可連網環境執行一次 `ensureBins()`(例:寫 `tmp/warm.mjs` import `src/ensureBins.mjs` 呼叫)暖快取 `bin-cache/`(不入 git/npm 包).2026-10-29 實測首次使用 4.7 秒(主幹清單 404 → 退基準清單 → 下載 30MB zip → 解出 → 校驗).
- `quiet-run` 以 cmd 執行指令,`node_modules/.bin/mocha` 這類路徑會被 cmd 當成內部指令而失敗,改用 `npx mocha …`(或 `node node_modules/mocha/bin/mocha.js …`).單檔跑法:`npx mocha --no-parallel test/unit-k6.test.mjs --timeout 180000`.eslint 同理用 `npx eslint src test g.mjs --ext .mjs`.
- `unit-WScanStress` 之實跑 `before` 會整個刪除 `test/_tmp/WScanStress`,故單獨重跑某個 `it` 時要連同 `before`(勿只 `--grep` 內層).k6 不再放在該夾(在 `bin-cache/` 或使用者指定處).
- **變異驗證放副本、不建連結、不動 repo**(2026-10-30):副本置 `./tmp/<夾>/mut/<id>/`(複製 `src`、`test`〔不含 `_tmp`〕、`package.json`、`bin/manifest.json`),`node_modules` 由上層 repo 逐層向上解析(不建 junction,清理免拆連結);測試用 cwd 相對路徑(`./test/fixtures`、`./test/_tmp`),故以副本為 cwd 執行 `node <repo>/node_modules/mocha/bin/mocha.js`;實跑 k6 之測試設環境變數 `K6_PATH=<bin-cache 內之 k6.exe>`(副本無 `bin-cache`,否則實跑略過而變異假存活);全部變異放同一個腳本、一次 `quiet-run --lock` 取放.
- **取修改前之檔**:`git archive HEAD <路徑> --output=./tmp/<夾>/old.tar` 後 `tar -C ./tmp/<夾>/old -xf ./tmp/<夾>/old.tar`(Git Bash 的 GNU tar 把 `C:` 當主機名,須用相對路徑);勿用 `git show … > 檔`(寫檔重導向被守門擋下).
- 驗證「修前紅」可用修改前打包之 `dist`(發布流程產的 `dist` 即舊碼)寫 `tmp/` 腳本重現,免 git stash/checkout(本專案禁用).例:`k6Path` 給 `process.execPath`(修改前不檢查 k6 可否執行),使流程走到 `finally`,可重現「`releaseSessions` 拋錯遮蓋原始錯誤且遺失 session」.

- **外審有價值且要看實跑**(2026-10-18 第 1 次對齊):sol(`gpt-6.1-sol`/max,約 21 分鐘)30 條中 26 條屬實、0 誤報,多為併發、`finally` 清理順序、遮蔽失敗路徑、gate 空 metrics、capture 競態這類「自審一定漏」的格;beam(`opencode/beam-free`,2 分鐘)抓到除零、缺值、對稱性等邊界.派工時給「失敗點 × 須收拾項目」輸入空間表要審查者挑戰,效果好.審查者之建議須自行驗證:sol 暗示時間格式採 Go `ParseDuration` 全集,實測 k6 拒收 `1w` 卻接受 `1d`、`.5s`、`100us`.
- **驗證 k6 接受之格式用 `k6 inspect <腳本>`**(不真的跑):`export let options = { scenarios: { a: { executor: 'ramping-vus', stages: [{ target: 1, duration: '<值>' }] } } }`,能印出 options 即接受,拋 `could not initialize` 即拒收.裸數字(如 `'30'`)k6 視為毫秒.
- **假瀏覽器測 capture 之事件處理**:以 `EventEmitter` 當 `page`(`emit('requestfinished', 假 req)`),經 `launchBrowser` 注入,即可確定性地測階段歸屬、事件錯誤、排空、`fpBase` 等競態,免真瀏覽器;還原修正後測試會轉紅(已做變異驗證).
- 工具輸出的反斜線:以 shell heredoc 寫入含 `\\` 的程式碼時反斜線可能被折半(曾使測試字串少一個 `\`);含跳脫字元的程式碼一律用 Write/Edit 工具,寫後 Grep 回驗.
- **瀏覽器啟動改經 w-playwright 之遷移(2026-11-13,排程第 442 項;規則 R16)**:①**接線測試的「修前紅」不必啟動任何瀏覽器**:修前 `capture` 仍直接用 Playwright,若照常跑會真的起 headless shell;改為先裝好 `w-playwright`(與舊 `playwright` 並存)、寫測試後,以環境變數 `PLAYWRIGHT_BROWSERS_PATH=<空資料夾>` 跑 `--grep 接線`——直接引用 Playwright 者找不到執行檔而失敗(`Executable doesn't exist`,紅),已改經 w-playwright 者走 `setBrowserTypeForTest` 替身而不受影響.該變數在 Playwright 載入時讀取,須於行程啟動前設(`PLAYWRIGHT_BROWSERS_PATH=… node quiet-run.mjs …`,子行程繼承).②測試用之 `executablePath` 一律指向不存在之檔案(通道 `msedge` 的轉傳案也如此):接線失效時 Playwright 以執行檔優先、因缺檔而失敗,不會起真 Edge;這使得「通道轉傳」可在不安裝、不啟動 Edge 下測.③變異驗證不必起瀏覽器:把 `capture` 改回直接引用 `playwright-core`(R-PW-ONLY 掃描與接線案轉紅)、刪除 `executablePath`/`channel` 轉傳行(通道案轉紅),皆在空瀏覽器路徑下跑,三項皆被抓到.④`import wpw from 'w-playwright'` 於 mocha ESM 可用(主檔為 UMD,default 互通);`setBrowserTypeForTest` 之替身不呼叫 `next` 即不會啟動瀏覽器.⑤`W_PLAYWRIGHT_LOGON_GUARD=1` 時,有頭/通道的替身案每案多約 70 毫秒(守門在呼叫替身前先讀一次錯誤次數,讀取為唯讀),headless shell 路徑不讀.⑥盤點正則本身寫在測試原始碼中時,正例字串須拆開組成(如以 `${q('playwright')}` 拼),否則盤點會命中測試檔自己.

## 日期與時間(2026-12-04,改用 wsemi,規則 R17)

- **不要用「現在」函數之字串再解析回時刻**(第一版即如此,15 案全綠仍有錯,由外審抓出;該版 `nowms2str()` 之偏移經 dayjs 捨入至 15 分,歷史時區解析回來偏離,使用端改 dayjs 全域語系時輸出非 ASCII 數字、解析拋 `RangeError`).要同一時刻之本機字串與 UTC 戳記,取一次 `Date`:本機字串用 wsemi `date2str(d)`(1.9.98 起;偏移含秒者取整分,年份超出 0000～9999 或無效回 `''`——**須判空字串**,直接 `slice` 會組出空的夾名),UTC 用 `d.toISOString()`.
- **Git Bash 之 `TZ=<時區> node …` 前綴不會傳進 Windows 版 node**(實測 `process.env.TZ` 為 `null`,時區照主機),以此方式做多時區驗證會空轉而照樣通過.改於腳本內設 `process.env.TZ`,或以 `spawn`／`execFile` 之 `env` 傳入(本套件測試即後者),並一律先斷言 `getTimezoneOffset()` 已生效.
- **升 wsemi 可能讓既有假時鐘失效**(第 866 項,升 1.9.98 後未改碼即紅 4 案):`now*2str` 系改以 `Date.now()` 取「現在」,只換 `new Date()` 建構子之假時鐘對其無作用.固定「現在」之測試工具兩者皆換;升依賴後先於未改碼狀態跑一次全套,分得出紅是升版所致還是自己所改.
- **全域語系之探測**:`dayjs.extend(preParsePostFormat)` 加 `dayjs.locale('ar')` 後數字變阿拉伯文數字(只設語系、不掛外掛時不變);`.locale('en')` 之實例不受影響.測試先斷言語系確已生效(同一 dayjs 之年份非 ASCII),否則假綠.
- **固定「現在」且指定時區之測試**:子行程以 `env.TZ` 指定時區,於載入被測模組前把 `globalThis.Date` 換成只改「無參數建構」與 `Date.now()` 之子類別(`test/tools/dateChild.mjs`);有參數之建構不動,計時器(libuv)照常,以 `Date.now()` 量之期間會是假值(本工具之案不讀).子行程回報 `getTimezoneOffset()`,父行程先斷言時區已生效.要抓「呼叫兩次現在」,讓假時鐘每次呼叫前進 1 小時.
- **不需真 k6 即可走完主函數 smoke**:`k6Path: process.execPath`,子行程之工作目錄放 `version`(印版本)與 `run`(`process.exit(0)`)兩個無副檔名腳本;彙總不存在視為安全閘觸發,仍會產出結果資料夾、`meta.json` 與報告.
- **在 `npm pack` 解開之目錄跑全套**:包內沒有 `.gitignore`/`.npmignore`,`unit-binManifest` 之 npm 包案會把誘餌檔算進包而紅;沒有 `bin-cache/` 則實跑 12 案略過(以環境變數 `W_BIN_CACHE` 經 `quiet-run` 指向原快取未生效,原因未查).把兩個忽略檔與 `bin-cache/` 複製進去後 182 全過(2026-12-04).

## 遮蔽與改用 wsemi(2026-12-04,第 896 項)

- **子行程兩個串流寫同一檔時,事後遮蔽不可靠**:stderr 插在 stdout 跨塊之值中間,值被切開後字串比對找不到(舊版既有;假 k6 以兩段 100ms 間隔可確定性重現).遮蔽要放在寫入之前、每個串流各一個行遮罩器.測「檔案不含秘密」時只斷言全值會假綠,要斷言「完整之遮蔽列存在」或比對值之片段.
- **遮蔽清單要取自實際交給子行程之值**:`Object.entries(session)` 與 `JSON.stringify(session)` 對有 `toJSON` 之類別實例不同,前者可能一個值都收不到.
- **`getErrorMessage` 對空訊息回 `''`**:不可用「錯誤字串空否」判成敗(本輪一度把序列化失敗記為已存檔,外審抓出).
- **wsemi 判型函數之效能足夠**:`genDiagStreamMasker` 200 個秘密、3.5 MB 日誌約 65 ms,比逐值 `split/join` 快.
- **`execCli` 取代 `spawnSync` 會多收 `.cmd`/`.bat`**(經 cmd 或 shim 執行),而 `spawn` 起不來:先驗版本、後以 `spawn` 啟動者,須自行拒收批次檔,否則取 session 後才失敗.
- **假 k6 測接線**:`test/tools/spawnTap.mjs` 以 `createRequire`＋`syncBuiltinESMExports` 攔 `spawn`,把指定之 `k6Path` 改以 node 執行 `test/tools/fakeK6.mjs`;不需真 k6 即可走完主函數.此類測試對舊版跑修前紅時,每案都要帶 `mode: 'smoke'` 與 `k6Path`,並設 `W_BIN_OFFLINE=1`、禁用全域 `fetch`(舊版忽略無效值時會改走下載或預設級距長跑).

## 嚴格讀取與訊息去值(2026-12-22,ss1441)

- **「打錯字即改變行為」之鍵要嚴格拒絕**:`mode` 原以 `=== 'smoke'` 二分,`'Smoke'`、`'smoke '` 靜默走最高 200 人之逐級施壓.凡以字串比對分流、而另一分支較危險者,用 `rd.strictEnum`.
- **主控台印出之報告也是訊息**:`WScanStress` 原把整份 `report` 印到主控台,首行 `資料夾: <fdRun>` 含使用者之路徑(使用者名稱);只查 `throw` 訊息會漏.查 V20 以帶標記字樣之輸入與路徑,同時比對錯誤訊息與全部主控台輸出.
- **標記字樣要選不被合法語法接受者**:`method` 之合法樣式接受 `ZZMARKER`(字母開頭之 token),夾具要用 `'ZZMARKER bad'` 才會被拒;`strictPath` 之 NUL 訊息為 `must not contain a NUL character`(其他情形另有 `must be a non-empty string`、`must be a non-blank string`),斷言前先探一次.
- **`isobj` 換 `isPlainObj` 會改到原本支援之用法**:以 `toJSON` 序列化之類別實例 session(見上〈遮蔽〉段)自本版起被 `getSessions` 之檢核拒收;測試改用帶 `toJSON` 之一般物件.
- **非 Windows 之驗法**:測試內以 `Object.defineProperty(process, 'platform', …)` 暫換為 `linux`,以 `?platform=linux` 之查詢字串重新動態匯入(驗 `import` 不拋),並以替身計 `spawn`、`fetch`、`getSessions`、建夾之次數皆 0.
- **原生錯誤也是拋錯站點**:只盤 `throw`/`reject` 會漏掉 `fs.mkdirSync`/`readdirSync` 直接拋出之 Node 錯誤(訊息含完整路徑);盤 V20 時另盤全部原生 `fs` 呼叫.
- **主函數之變異檢查不要直接掛含真 k6 實跑之測試**:每個存活變異跑滿整套約 47 秒、153 個需 2 小時;先只用替身測試檔(約 12 秒/個),存活者補案後 `--rerun`(改碼只在原行內換呼叫、輔助函式加在檔尾,行號不變才對得上 `--rerun`).

## 訊息格式、`capture` 嚴格讀取與原生錯誤之包裝(2026-12-23,ss1441b)

- **大量訊息改格式時,測試之斷言改為完整訊息之逐字比對**(`{ message: '…' }`),不用含關鍵字之正規式:舊式 `/phases\[0\]\.name/` 對新舊訊息皆綠,分不出格式有沒有改;另以一張表逐站列全部拒絕訊息,使每個站點各有一列.
- **陣列與物件鍵之嚴格讀取要「檢核之值即使用之值」**:先檢核再重讀(`opt.steps[i].run` 讀兩次)時,存取器或 Proxy 可在第二次回別的值;在 `rd.strict` 之檢核回呼內複製一次(`Array.from` 同時把稀疏空位轉為 `undefined`),其後只用副本.
- **`Array.prototype.includes` 與 `String.prototype.includes` 同名**:寬鬆讀取時 `origins` 給字串會走子字串比對而「看似有效」.凡以 `.includes` 使用之選項,先判 `Array.isArray`.
- **依賴套件對無效值「視為未給」者,呼叫端要自己先拒**:w-playwright 對不支援之 `channel`、非布林之 `headless`、空白之 `executablePath` 皆靜默改用受管瀏覽器;以其自己之公開函數(`getChromiumLaunchOptions({ channel })` 之回傳)判定是否支援,不自抄清單.
- **包裝原生錯誤時要分辨是誰拋的**:事件處理內同時呼叫瀏覽器介面與使用方注入之函數(`classify`、`maskUrl`);後者自拋之錯誤包成「瀏覽器錯誤」會誤導.以旗標記下當時是否在使用方之函數內,只包裝前者.
- **wsemi `execCli` 之 `failReason` 為 `error` 時才有 `errorCode`**;逾時分 `timeout` 與 `stuck`(終止後 3 秒內子行程未結束)兩種,只判 `timeout` 會把後者報成「啟動失敗」.以假計時器推進測 `stuck`,不必真等.
- **機械變異起跑前,逐一想「夾具被改失效時會真的做什麼」並在測試內加守門**:①快取 `bin-cache/` 內有真 k6,丟掉 `k6Path` 之變異會走取得流程而執行真 k6——假 k6 之測試組一律 `W_BIN_OFFLINE=1` 且 `W_BIN_CACHE` 指空夾;②本機另裝有完整 Chromium 時,`headless` 預設由 `true` 改 `false` 之變異會開出可見視窗——實擷組以 `wpw.setBrowserTypeForTest({ launch: (o, next) => … })` 只放行無頭且未指定通道與執行檔者,假瀏覽器組一律拋錯.
- **「不須等滿」一類之斷言不用牆鐘上限**:原以「整趟 `capture` 耗時 < 900 毫秒」證「本體到達即繼續」,整機滿載時全套測試量得 1291 毫秒而假紅(產品未變).改以假計時器(`mock.timers` 之 `setTimeout`、`setInterval`,連同 `performance.now`,因 wsemi `waitFun` 另以單調時鐘比對期限)推進,只量等待本身之起訖(前一句與後一句各記一次假時刻),期望值可寫成確切數字(200、1900、2000 毫秒),同時驗到輪詢間隔與時限.啟用假計時器前先確認夾具自己不用計時器(假請求之回應若以 `sleep(0)` 延遲即被凍住而懸置),等待用之空轉迴圈須有次數上限.

## 外部執行檔(k6;2026-10-29 改造,規格見主控之跨套件規格〈外部執行檔之存放下載校驗與離線〉)

- **主幹模式的每次呼叫都會先取一次主幹清單**:不論快取是否命中,連網模式(未離線)`fsEnsureBins` 先請求 `raw.githubusercontent.com/yuda-lyu/w-scan-stress/master/bin/manifest.json`(上限 1MB,逾時 `stallMs` 30 秒);推 GitHub 前主幹尚無該檔(404)時退回包內基準清單.測試中第二次呼叫「不重新下載」的斷言是 zip 請求數不變,而非零請求;零請求要 `offline: true`.
- **測試主幹清單的陷阱**:基準清單與測試伺服器回的主幹清單相同時,改基準清單(如竄改 `extract` 校驗值)不會生效——主幹清單會取代它.要測基準清單的行為,伺服器須回 500/無效(`trunk: '500'`),否則測的是主幹清單(曾因此誤判為「extract 不符仍成功」).
- **k6 真檔不在 repo,下載路徑以「與真清單同形之合成清單」測**:取真清單,只把 zip、解出檔的 sha256/大小換成合成 zip(`tar.exe -a -cf`)內容的值;網址、成員路徑(`k6-<tag>-windows-amd64/k6.exe`)沿用.假套件根(`test/_tmp/…/root/src/ensureBins.mjs` 副本＋合成 `bin/manifest.json`)使 `pkgRoot` 落在暫存夾.主函數接線測試複製整個 `src/` 到假套件根.
- **攔截 `child_process`**:`createRequire(import.meta.url)('node:child_process')` 取得 CJS 物件,改寫其 `spawn`/`spawnSync` 後呼叫 `syncBuiltinESMExports()`,已 `import { spawn } from 'node:child_process'` 之模組即看到新函數;只對 `k6.exe` 回假結果,其餘(如 wsemi 的 tar 解壓)照常呼叫原函數;`after` 必須還原並再同步.
- **`genBinManifest` 取 zip 之核對**:sha256 取自廠商 `k6-<tag>-checksums.txt`,大小取自 GitHub API 之資產 `size`,API 另附 `digest`(`sha256:…`)時須一致;三者交 `fsDownloadFileVerify` 下載校驗;解出的 `k6.exe` 先 `tar -tf` 列成員(須恰有一個檔名為 `k6.exe`)再 `tar -xf -- <成員>`.k6 v2.3.0 的 zip 成員為 `k6-v2.3.0-windows-amd64/k6.exe`(解出 67116752 位元組).
- **npm 包檢查只擋外部執行檔類,不擋開發檔**(2026-11-02,dspec〈自有套件之npm發布範圍〉原則 2):`npm pack --dry-run --json` 之斷言「不得入包」只列 exe/dll/node/msi/zip/7z/gz/tgz、`bin/` 除 `manifest.json`、`CLAUDE*.md`、`tmp/`、`test/_tmp/`、`.env`;`sgud/`、`docs/`、`test/`、`toolg/` 隨包,不得斷言其不在(舊斷言 `sgud/` 不在包內即因此紅).大小上限若有,只計 `src/`+`dist/`+`bin/`.變異驗證要在會入包之位置(`src/`、`dist/`)放假 `.dll`/`.exe`,而非 `bin/`(`bin/` 本就被 `/bin/*` 擋);還原 `.npmignore` 後以 `git status` 確認回到原狀.
- **wsemi 1.9.64 起 `E_OFFLINE_MISSING` 訊息不帶值(V20)**(2026-11-18):離線缺檔之 sha256、大小、`cachePath`/`mirrorPath`、來源網址只在 `err.missing[]`(zip 內解出者另有 `member`、`archive`);`api-ensureBins` 之 T6 與環境變數、主函數接線案改以 `deepStrictEqual` 比對 `missing` 全欄位,訊息改驗「含檔名、不含任何 64 位十六進位字串與路徑」;變異(大小加 1、`cachePath` 改用 zip 之 sha256)使三案轉紅.套件端無字串包裝(`src/ensureBins.mjs` 原樣轉呼叫),故不改 `src/`.
- **UMD 打包驗證不可覆寫 `dist/`**:`toolg/gDistRollup.mjs` 輸出固定 `./dist`;驗證時於 `tmp/` 放一份以 `fdTar` 改指 `./tmp/…` 的副本執行,並以 `require` 該檔檢查預設匯出與 `.ensureBins`.

## Windows 行為

- `child_process.spawn` 對「存在但非可執行檔」(如文字檔命名為 `k6.exe`)**同步拋錯** `spawn UNKNOWN`,不走 `error` 事件;對不存在的檔則走 `error` 事件(ENOENT).`runK6` 兩者皆處理.`spawnSync` 則回傳 `error`.
- `netstat -ano` 於施壓時輸出可達數 MB(大量連線與 TIME_WAIT),`execSync` 預設 `maxBuffer` 1MB 會 ENOBUFS,若被 `catch` 吞掉就變成「資源欄位全是 -」.已放大 `maxBuffer` 並讓 stderr 不外洩(2026-10-30 起 netstat 改由 wsemi 的 `execProcessPortPidsSync` 執行,其自設 `maxBuffer` 64MB、逾量視為失敗;本套件之 `EXEC_OPT` 只剩 `tasklist` 用).
- `where k6.exe` 的錯誤訊息為系統語系(Big5)編碼,只看離開碼,不要解讀其文字.
- **本機 OS(Windows 11 26300＋KB5127936)上 netstat 不可信**(2026-10-30,主控經驗第三十七節;本套件實測):本程序在 `127.0.0.1`、`0.0.0.0`、`::` 各監聽 5 次,`netstat -ano` 列出 0/15,舊 `pidOfPort`(只認 `LISTENING` 列)查得 0/15 而回 `''`,於是 `procPorts` 之資源欄全為 `-`(誤判無人監聽,且與「查詢失敗」同形).對外連線反列 `LISTENING`、狀態值亂(`FIN_WAIT_1`/`CLOSED`)亦見.已改經 wsemi 1.9.32 之 `execProcessPortPidsSync`(不依狀態欄;netstat 查無再以 `Get-NetTCPConnection` 確認),見 R15.代價:新起之監聽與無人之埠每次約 0.8~1.2 秒(PowerShell 冷啟動),`snapProcs` 每級施壓前後各一次.不要再在本套件自行解析 netstat.
- **查詢結果三態不可併成空值**:無人監聽(`[]`/`null`)、查詢失敗(`{ error }`)、tasklist 取不到(`null`)在 `sys.json` 與報告須可分辨;`report.mjs` 遇 `{ error }` 時 `pid` 皆為 `undefined`,`a.pid !== b.pid` 判不出差異,若不另判 `error` 會算出 `NaN%`(`cpuOf` 已加守衛並有測試).
- **做「真實的查詢失敗」之槓桿是 `process.env.SystemRoot`**:wsemi 以入口時之 `%SystemRoot%` 組 `netstat.exe`、`powershell.exe` 路徑,指向不存在的夾即兩者皆 ENOENT(`withEnv({ SystemRoot: 'Z:\\…' }, …)`,測完還原).實測 k6 在此環境變數下仍能啟動並完成 smoke,故可在 `unit-WScanStress` 以此驗證呼叫鏈(日誌、`sys.json`、報告)而不必為測試在主函數開注入口;`console.log` 暫時攔截後須在 `finally` 還原.

## 工具與編輯

- Edit 工具會裁掉 `new_string` 結尾的空白:若 `old_string` 以空白結尾(如 `const ms = `),替換後會缺空格而被 eslint `space-infix-ops` 抓到.改寫時把結尾空白一併涵蓋進後續的字元,並以 eslint 回驗.
- 參考套件自身 eslint 並非 0 error(w-scan-vulnerability 6、w-scan-dep 30),本套件以 `src test g.mjs --ext .mjs` 為 0 error 為準;`toolg/gDistRollup.mjs` 之未使用 `getFiles` 沿用範本,不在範圍.
- `dist`(UMD)內 `import.meta.url` 經 rollup 轉為以 `__filename` 為基準,故 `locateK6Script` 在 dist 內找到的是 `../src/k6Scenario.js`;改變發布內容(例如排除 `src/`)前須先處理此依賴.

## 公開函數之參數與未發出之分組(2026-12-31,fe1940)

- **k6 之彙總對未發出之分組仍列門檻結果**:腳本宣告之門檻一律出現於 `summary.json`,次數為 0 而 `ok: true`.以「有無門檻結果」判斷是否發出會把未發出當成通過;須看次數.測試若以刪除整個指標模擬未發出,測不到此形.
- **「無效」與「沒有值」要分開檢核**:只寫 `if (!v) return null` 時,`0`、`false` 也被當成沒有值;先判 `undefined`、`null`、空字串,其餘再檢型別.
- **嚴格化公開函數前先查套件內部之呼叫**:`failStat` 改為拒絕無效路徑後,`buildReport` 之 `opt.fpLog` 給無效值會由「視為未給」變成拋錯;選項須在交出前先判定.
- **以 JSON 表示走訪時,數值與 `BigInt` 之遮蔽時點不同**:`BigInt` 於 `JSON.stringify` 即拋錯,須在其轉換函數內處理;數值則於走訪時處理.

## 相對路徑、取樣器改用共用套件(2027-01-02,sd2013)

- **「呼叫後再切換工作目錄」之測試須在子行程做**:mocha 行程內 `chdir` 會影響同檔其他案;兩個資料夾放同名檔,斷言讀寫皆落在呼叫當時之夾(`test/tools/cwdChild.mjs`).
- **只有非同步函數需要固定相對路徑**:全程同步之函數,呼叫端無從於途中切換;盤點時先分同步、非同步再決定要不要改.
- **Windows 上 `fsExists`(`lstat`)對「檔案路徑加尾端分隔字元」回真,`spawn` 與寫檔函數則失敗**:拿存在檢查當「可執行、可寫」之前置判斷會漏;以實際操作之結果為準.
