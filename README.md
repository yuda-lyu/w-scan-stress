# w-scan-stress
A stress tester with injectable scenarios and sessions, based on k6, in nodejs.

![language](https://img.shields.io/badge/language-JavaScript-orange.svg) 
[![npm version](http://img.shields.io/npm/v/w-scan-stress.svg?style=flat)](https://npmjs.org/package/w-scan-stress) 
[![license](https://img.shields.io/npm/l/w-scan-stress.svg?style=flat)](https://npmjs.org/package/w-scan-stress) 
[![npm download](https://img.shields.io/npm/dt/w-scan-stress.svg)](https://npmjs.org/package/w-scan-stress) 
[![npm download](https://img.shields.io/npm/dm/w-scan-stress.svg)](https://npmjs.org/package/w-scan-stress) 
[![jsdelivr download](https://img.shields.io/jsdelivr/npm/hm/w-scan-stress.svg)](https://www.jsdelivr.com/package/npm/w-scan-stress)

## 定位

基於k6且可注入情境與工作階段之壓力測試工具,僅支援 Windows

## 何時用 / 不適用

- 適用:對自己有權限測試之網站或 API 逐級增加同時在線人數施壓,超過安全閘即中止,產出文字報告
- 適用:受測系統需登入或請求本體需自行編碼:由使用方以 `getSessions`/`releaseSessions`、`buildScenario` 注入
- 適用:施壓時一併記錄整機與指定埠之服務行程資源;另以 `w-scan-stress/src/compare.mjs` 之 `buildCompare` 對照兩次之回應時間與失敗率(不含資源)
- 適用:以 `w-scan-stress/src/capture.mjs` 擷取網頁實際送出之請求,作為組成情境之依據
- 不適用:依賴套件或原始碼之弱點掃描,請用 w-scan-dep、w-scan-vulnerability
- 不適用:網頁功能之端到端測試與標準圖比對,請用 w-package-tools-e2e
- 不適用:Windows 以外之作業系統,或多台機器之分散式施壓

## API 一覽
<!-- wpt:api:start files=WScanStress.mjs,ensureBins.mjs,capture.mjs,report.mjs,compare.mjs -->

| 名稱 | 參數 | 說明 |
| --- | --- | --- |
| WScanStress | fdOut, opt, [opt.buildScenario], [opt.scenario], [opt.getSessions], [opt.releaseSessions], [opt.fpPending], [opt.mode], [opt.levels], [opt.ramp], [opt.dur], [opt.gap], [opt.batchPerHost], [opt.gate], [opt.label], [opt.k6Path], [opt.offline], [opt.fdTools], [opt.procPorts], [opt.labels], [opt.meta], [opt.quiet], [opt.debug], [opt.funLog] | 壓力測試 |
| ensureBins | [opt] | 取得本套件之外部執行檔k6.exe: 首次使用時自k6官方發布(版本標籤之資產網址，zip)下載(或自鏡像取得)並解出，以bin/manifest.json之SHA-256與大小校驗，之後自快取取得(亦校驗) |
| maskUrlDef | u | 預設之網址遮蔽：查詢參數名含token、key、secret、password、auth者改為&lt;masked> |
| diffCapture | reqsBase, reqs, [opt], [opt.keyOf], [opt.skip] | 比對兩次擷取之各階段請求，階段以序號(S1、S2…)比對，請求以opt.keyOf取鍵 |
| capture | fpOut, opt, opt.url, [opt.steps], [opt.prepare], [opt.origins], [opt.classify], [opt.decode], [opt.maskUrl], [opt.interceptXhrBody], [opt.fpBase], [opt.diff], [opt.headless], [opt.browserChannel], [opt.executablePath], [opt.launchBrowser], [opt.viewport] | 以瀏覽器擷取網頁操作時所發出之請求 |
| readSummary | fp, name | 讀一份彙總(summary.json)並檢核內容 |
| loadLevel | fd | 讀一級之結果(summary.json、sys.json、k6.log) |
| namesOf | m | 彙總中之請求分組名稱(http_req_duration{name:&lt;分組>}，依出現順序) |
| timersOf | m | 彙總中之計時名稱(有&lt;計時>_ok之Trend) |
| failedChecks | data | 彙總中失敗之檢核(遞迴走訪root_group之各group) |
| failStat | fpLog | 由k6.log統計失敗請求之筆數、型態與逐秒分佈 |
| cpuOf | sys, k | 行程於該級期間之平均處理器使用率(以單一核心為100%) |
| buildReport | fpIn, [opt], [opt.fpLog], [opt.labels] | 產製文字報告 |
| ratio | a, b, [lower] | 改善倍數之文字 |
| buildCompare | fpA, fpB, [opt], [opt.labA], [opt.labB], [opt.labels] | 比較兩次結果 |

<!-- wpt:api:end -->

## Installation

### Using npm(ES6 module):
```alias
npm i w-scan-stress
```

#### Example
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-scan-stress/blob/master/g.mjs)]
```alias
import wss from 'w-scan-stress'
import startDemoServer from './test/tools/demoServer.mjs' //示範用之服務, 實際使用時換成受測之系統


async function test() {

    let fdOut = './test/output'

    //示範服務: 帳號 demo 密碼 demo-pass 登入取得令牌, 其餘 API 須帶令牌
    let demo = await startDemoServer({ port: 8090 })
    let url = demo.url

    let r = await wss(fdOut, {

        //getSessions, 每位虛擬使用者各自登入, 回傳各自之變數(以 {{token}} 代入請求)
        getSessions: async (n) => {
            let ss = []
            for (let i = 0; i < n; i++) {
                let res = await fetch(`${url}/api/login`, { method: 'POST', body: JSON.stringify({ account: 'demo', password: 'demo-pass' }) })
                let j = await res.json()
                ss.push({ token: j.msg.token })
            }
            return ss
        },

        //releaseSessions, 結束時逐一登出, 回傳未能登出者
        releaseSessions: async (ss) => {
            let pending = []
            for (let s of ss) {
                let res = await fetch(`${url}/api/logout`, { method: 'POST', headers: { Authorization: `Bearer ${s.token}` } }).catch(() => null)
                if (!res || res.status !== 200) pending.push(s)
            }
            return pending
        },

        //buildScenario, 每位虛擬使用者每趟之動線
        buildScenario: () => {
            let auth = { Authorization: 'Bearer {{token}}' }
            let ok = { status: [200], json: [{ path: 'state', equals: 'success' }] }
            return {
                bodies: { q: Buffer.from('示範之二進位本體').toString('base64') },
                phases: [
                    {
                        //進入頁面: 先取登入者, 再並行取清單與查詢, 記錄所需之時間(enter_page)
                        kind: 'requests',
                        name: 'enter',
                        timer: 'enter_page',
                        steps: [
                            [{ name: 'profile', url: `${url}/api/profile`, headers: auth, check: ok }],
                            [
                                { name: 'list', url: `${url}/api/list`, headers: auth, check: ok },
                                { name: 'query', method: 'POST', url: `${url}/api/query`, headers: { ...auth, 'Content-Type': 'application/octet-stream' }, body: { ref: 'q' }, check: ok },
                            ],
                        ],
                    },
                    {
                        //停留: 10 秒, 每 2 秒輪詢
                        kind: 'stay',
                        name: 'stay',
                        sec: 10,
                        ticks: [{ every: 2, reqs: [{ name: 'poll', url: `${url}/api/poll`, headers: auth, check: ok }] }],
                    },
                ],
            }
        },

        //procPorts, 記錄資源之行程(依埠找監聽之行程)
        procPorts: { demo: 8090 },

        //labels, 報告中之顯示名稱
        labels: { enter_page: '進入頁面', profile: '取登入者', list: '取清單', query: '查詢', poll: '輪詢', demo: '示範服務' },

        //mode, 'smoke'為1位虛擬使用者走1趟, 先驗證情境與系統一致; 逐級施壓則改給 levels(如 [10, 25, 50])
        mode: 'smoke',

    }).finally(() => demo.close()) //結束(含失敗)皆關閉示範服務
    console.log(r.fdRun)
    // => 'D:\\...\\test\\output\\2026-10-18_1911_smoke'

    // 產出於fdRun:
    //   meta.json 本次參數、情境之摘要與測試機
    //   smoke/(逐級時為各級之vusNNN/) summary.json k6之彙總, sys.json 整機與各行程之資源, k6.log k6之輸出(session之值已遮蔽)
    //   report.txt 文字報告(各級總覽、計時、各分組p95對照與各級明細)
    // k6.exe不在fdOut: 首次使用時經ensureBins取得並校驗，存於套件根之bin-cache/(可由W_BIN_CACHE改位置)

}
test()
    .catch((err) => {
        console.log(err)
    })
```

> 僅支援 Windows：非 Windows 之平台呼叫 `WScanStress` 即以 `operating system is not windows` 拒絕（於任何下載、寫檔、取 session 之前；`import` 不拋錯）。k6 為 Windows 版；依埠找監聽之行程經 wsemi 之 `execProcessPortPids`（`netstat -ano`，查無或失敗再以 `Get-NetTCPConnection` 確認，判定不依 netstat 之狀態欄），各行程之資源經 wsemi 之 `execProcessList` 取得（PowerShell 一次列舉全部行程）。

#### 設計
本套件不含任何特定系統之請求、登入或編碼，由使用方以依賴注入提供：

| 注入 | 說明 |
| --- | --- |
| `buildScenario` 或 `scenario` | 情境：每位虛擬使用者每趟之請求動線（格式見下） |
| `getSessions`、`releaseSessions` | 為每位虛擬使用者取得登入狀態（如令牌），結束時釋放（如登出） |
| `procPorts`、`labels`、`meta` | 記錄資源之行程、報告之顯示名稱、附加於 meta.json 之使用方資訊 |

本套件負責 k6 之取得、逐級施壓（封閉模型）、安全閘、資源記錄、session 之代入與遮蔽、文字報告。

#### 情境（scenario）
```alias
{
    bodies: { <鍵>: <base64> }, //共用之二進位本體
    bodiesPerVu: { <鍵>: [<base64>, ...] }, //各虛擬使用者各自之二進位本體(第 i 位取第 (i - 1) % 長度 個)
    phases: [ //每位虛擬使用者每趟依序執行
        { kind: 'requests', name, timer, steps: [[req, ...], ...] }, //steps 依序執行, 同一步之請求並行; 給 timer 則記錄本階段所需之時間與是否全部成功(<timer>_ok)
        { kind: 'stay', name, sec, ticks: [{ every, reqs: [req, ...] }] }, //停留 sec 秒(sec、every 為正整數), 於開始後第 t 秒發出 t 可被 every 整除之 ticks 之請求(見下)
        { kind: 'sleep', sec },
    ],
}
```

- `stay` 之發送時刻以開始時刻加 t 秒為準，不累加請求之耗時；輪到某秒時已超過該秒者（前面之請求尚未回應），該秒之請求略過，不補發。總時間為 `sec` 秒加最後一次請求之餘下時間。

| 請求（req）之欄位 | 說明 |
| --- | --- |
| `name` | 分組名稱（報告依此分列），英數字、底線、點、冒號或連字號 |
| `method`、`url`、`headers` | 預設 `GET`；網址與標頭之 `{{鍵}}` 以該虛擬使用者之 session 代入（見〈session 與遮蔽〉） |
| `body` | 無、`{ ref }`（`bodies` 之鍵）、`{ refPerVu }`（`bodiesPerVu` 之鍵）或 `{ text }`（文字，可含 `{{鍵}}`） |
| `check` | `{ status: [200], header: { name, equals }, json: [{ path, equals }] }`，`equals` 必須給（標頭為字串；JSON 欄位為字串、有限數字、布林或 `null`）。任一項不符即計入檢核失敗（報告〈失敗之檢核〉）；計入安全閘之哪一個比例見〈Options〉之安全閘。未給 `status` 者以 `[200]` 檢核 |

#### Options
| 參數 | 說明 |
| --- | --- |
| `buildScenario` | 產生情境之函數，傳入 `{ sessions, nVus }`，與 `scenario` 擇一 |
| `scenario` | 情境物件，與 `buildScenario` 擇一（施壓前即檢查格式） |
| `getSessions` | 取得 session 之函數，傳入虛擬使用者數 `n`，回傳 `n` 個 session 物件之陣列；預設不使用 session |
| `releaseSessions` | 釋放 session 之函數，傳入 session 陣列，回傳未能釋放者之陣列（存於 `fpPending`）；拋錯或回傳非陣列時視為全部未能釋放 |
| `fpPending` | 未能釋放之 session 之存檔路徑（含 session 之值，宜置於不入版控之處），預設結果資料夾之 `sessions_pending.json`；非字串、空字串、純空白或含 NUL 者即拒絕。該檔已存在且內容為 JSON 陣列者，新內容接於其後；內容不合格或讀不到者不覆寫，改存同夾加序號之新檔（`<檔名>_2<副檔名>` 起）；無法寫入時改存結果資料夾內。實際寫入之位置印於日誌。多個行程同時寫入同一檔者不保證皆保留，請各給不同路徑 |
| `mode` | `level`（預設，逐級）或 `smoke`（1 位虛擬使用者走 1 趟）；其他值（含大小寫不同、前後空白、空字串）即拒絕，不施壓 |
| `levels` | 逐級之同時在線人數（正整數，不得重複），預設 `[10, 25, 50, 75, 100, 150, 200]`；`mode` 為 `smoke` 時不使用，但給了仍照同一規則檢核，無效即拒絕 |
| `ramp`、`dur`、`gap` | 每級之爬升時間（預設 `30s`）、持續時間（預設 `3m`），皆為 k6 之時間格式，須帶單位（如 `30s`、`3m`、`1m30s`、`500ms`；k6 將裸數字視為毫秒，故不接受）；級間休息秒數（非負數，預設 `30`；`gap × 1000` 超過計時器上限 `2147483647` 者視為未給而取 `30`） |
| `batchPerHost` | 同一步之請求對同一主機之並行連線數，預設 `6`（同瀏覽器） |
| `gate` | 安全閘與門檻之覆寫，鍵為 `failRate`、`appErrRate`、`p95Ms`、`timeout`、`nameP95Ms`（預設見 `src/config.mjs` 之 `GATE`）；給了其他鍵即拒絕 |
| `label` | 結果資料夾之標籤，不得含路徑分隔、檔名禁用字元或控制字元，尾端不得為點或空白，至多 100 字元；預設為 `smoke` 或各級人數以 `-` 相接（如 `10-25-50`），相接逾 100 字元者為 `<首級>-<末級>-<級數>` |
| `k6Path` | 指定之 k6 執行檔（`.cmd`、`.bat` 不收），給予則不經 `ensureBins` 取得（不下載、不校驗）；非字串即拒絕 |
| `offline` | 不連網，只用快取與 `W_BIN_MIRROR` 鏡像內已備之 k6，預設 `false`（`true` 等同環境變數 `W_BIN_OFFLINE=1`）；非布林值即拒絕 |
| `procPorts` | 記錄資源之行程鍵名對埠號，例如 `{ api: 8000 }`；依埠找監聽之行程（同一埠有多個行程監聽時取 PID 最小者），於每級施壓前、後各取樣一次（本機 OS 上 netstat 漏列新起之監聽，改以 `Get-NetTCPConnection` 確認，每埠每次約 1 秒）。無人監聽該埠者，`sys.json` 為 `null`、報告資源欄為 `-`；查詢本身失敗者，`sys.json` 為 `{ "error": "<原因>" }`（如 `監聽查詢失敗(netstat none, powershell timeout)`，只含固定詞彙與離開碼），並印於日誌、列於報告該級明細（壓測照常完成）。鍵名不得為 `__proto__`（即拒絕） |
| `labels` | 請求分組、計時與行程之顯示名稱（文字或數字，數字 `0` 顯示為 `0`；空文字與其他型別之值視為未給） |
| `meta` | 附加於 meta.json 之使用方資訊物件，或於取得 session 與情境後產生之函數（傳入 `{ sessions, scenario }`；回傳值之判定同直接給值：非一般物件者不附加）；不得含 session 之值。以其 JSON 表示寫入（`Date` 為 ISO 字串，帶 `toJSON` 者依其結果）；直接給物件而無法轉為 JSON（循環參照、`BigInt`）者，於取得 k6 與 session 之前拒絕。帶 `toJSON` 而其結果非物件（字串、數字、陣列、`null`）者：直接給值時同樣於施壓前拒絕；由函數回傳時不附加、照常施壓 |
| `quiet` | 不將 k6 之輸出顯示於主控台（一律寫入 k6.log），預設 `false`；顯示時 session 之值遮蔽為 `<鍵>` |
| `debug`、`funLog` | `debug: true` 時，可省略之鍵（`gap` 超過上限、`quiet`、`labels`、`meta`）非預期而改用預設即輸出警告（交 `funLog(msg, { fn, reason, key })`，未給則 `console.warn`），預設 `false` |

- `opt` 須為一般物件（只讀其自有屬性，每鍵只讀一次）；`undefined`、`null` 之鍵視為未給。決定施壓內容、寫入目標與執行方式之鍵（`mode`、`levels`、`ramp`、`dur`、`gap`、`batchPerHost`、`gate` 及其子鍵、`label`、`fpPending`、`procPorts`、`k6Path`、`offline`、情境與 session 之函數）給了而無效或讀取拋錯即拒絕；`quiet`、`labels`、`meta` 非預期者視為未給（`meta` 為一般物件而無法轉為 JSON 者即拒絕）。`levels`、`gap`、`batchPerHost`、`gate` 之門檻與 `procPorts` 之值收數字與十進位數字字串（轉為數字使用），不收布林、`'0x10'` 等寫法。`gate`、`procPorts`、情境內之物件欄位與 session 須為一般物件（類別實例、`Map` 等不收）。
- 拒絕訊息與主控台輸出不帶傳入之值與使用者之路徑：`opt` 之鍵格式為 `invalid opt.<鍵>: must …`（陣列帶索引，如 `invalid opt.levels[1]: …`），情境為 `invalid <位置>: must …`（位置以索引與鍵名指出，如 `invalid phases[0].steps[0][1].url: must be a non-empty string`）。主控台上之報告副本，其首列之結果資料夾路徑改為提示（`report.txt` 與回傳之 `report` 不變）。k6 自己之輸出不在此限：`quiet: false` 時，k6 固定印出之執行資訊含其腳本之完整路徑（`script: …`）；不要印出者給 `quiet: true`。例外：`gate` 之未知子鍵，鍵名為識別字且不逾 32 字元者附於訊息尾（`(unknown key: <鍵名>)`）。
- 路徑：`fdOut`、`fpPending`、`k6Path`（及 `capture` 之 `fpOut`、`fpBase`、`executablePath`）之相對路徑以呼叫當時之工作目錄為準，其後切換工作目錄不影響；回傳值與訊息仍用所給之字串。`fdOut` 任一段以點或空白結尾、或為不帶副檔名之 Windows 保留名（`CON`、`nul` 等）者，於取得 k6 與 session 之前拒絕。

- 安全閘：連線失敗比例超過 5%、內容檢核失敗比例超過 5%，或全部請求 95% 之回應時間超過 8 秒（恰等於上限不算超過；上限設為 `0` 即零容忍），即中止該級（20 秒後開始判斷）且不再加壓；該級無有效彙總（k6 未完整結束）亦視為觸發；單一請求逾 60 秒未回應視為連線失敗。各分組 95% 之回應時間超過 2 秒者於報告標示，不中止。
- 兩個失敗比例之計法：狀態碼為 200～399 或列於該請求之 `check.status` 者為成功，其餘（含未取得回應）計入連線失敗，故預期之 4xx、5xx 列於 `check.status` 即不計為連線失敗。給有 `check.status` 而狀態碼不符、又未計入連線失敗者（如預期 201 而得 200），以及狀態碼符合而標頭或 JSON 內容不符者，計入內容檢核失敗；每一筆不符之回應只計入其中一個比例。未給 `check.status` 者得 200 以外之 2xx、3xx，只列於報告〈失敗之檢核〉，不計入兩個比例。
- 回傳 `{ fdRun, report, levels, pending }`：`levels` 為各級之 `{ vus, code, gate }`，`pending` 為未能釋放之 session。
- 結果資料夾名 `<時間>_<標籤>`（同名已存在者再加 `_2` 等序號）之 `<時間>` 為本機時間 `YYYY-MM-DD_HHmm`（經 wsemi 之 `date2str` 取得；偏移含秒之歷史地方平時，偏移取最接近之整分後換算，時間可能與主機時鐘差 1 分鐘）；`meta.json` 之 `time` 預設為同一時刻之 UTC（ISO 8601，如 `2026-10-18T11:11:00.000Z`）。系統時間無效、或換算後之本機年份超出 0000～9999（系統時鐘異常）時，於取得 k6、取 session、建立結果資料夾之前拒絕。
- 參數與固定之情境於下載 k6、取 session 之前即檢查，格式有誤直接拋錯並指出欄位（含 `ramp`／`dur` 之時間格式、`procPorts` 之埠號、情境中 `check` 等欄位之型別），不會等到施壓開始才失敗。

#### session 與遮蔽
各 session 為一個物件，其值以 `{{鍵}}` 代入請求之網址、標頭與文字本體；第 i 位虛擬使用者取第 `(i - 1) % 長度` 個。可代入之值為字串與數值（含 `BigInt`，以十進位數字代入）；鍵名可為大括號以外之任意字元（前後空白不修剪），只認 session 之自有鍵。情境所引用而 session 沒有之鍵維持原字面送出，並於日誌提示一次（只列鍵名之個數）。含 session 之清單檔於結束時刪除；字串形式長度 8 以上之 session 值（字串與數值；含寫入清單檔、即 k6 實際讀到之值，及其 JSON 一、兩層跳脫形，如 k6 失敗請求日誌中之網址）遮蔽為 `<鍵>`：k6 之 stdout／stderr 各經 wsemi 之 `genDiagStreamMasker` 逐列遮蔽後寫入 k6.log 與主控台（跨塊之值整段遮蔽，兩串流不互相插入列中），meta.json 與 report.txt 亦遮蔽（鍵名超過 62 字元或含控制字元者以 `***` 取代）；meta.json 內以數字寫入之值以其文字形式比對，含 session 之值者改為遮蔽後之文字。只遮 session 之值，不依樣式另遮其他文字。summary.json 與 sys.json 為 k6 與取樣之原始結果，不另遮蔽。

取得 session 後任何失敗（情境格式有誤、k6 執行失敗等）皆會呼叫 `releaseSessions`，其拋錯不會遮蓋原本的錯誤；`getSessions` 回傳之陣列混有非物件者時，其中之 session 物件先釋放再拒絕。執行中以 Ctrl+C 等方式強制終止行程時則無法釋放，且結果資料夾內的 `.manifest.json`（含 session 之值；恰於寫入途中被終止者為 `.manifest.json.<編號>.tmp`）會留存，須自行處理。

#### 外部執行檔
本套件執行時需要下列外部執行檔，不含於 npm 包（npm 包內只有清單 `bin/manifest.json`）：

| 檔名 | 用途 | 來源 |
| --- | --- | --- |
| `k6.exe` | 施壓（k6 官方 Windows 版） | k6 官方發布（`https://github.com/grafana/k6/releases/download/<版本標籤>/k6-<版本標籤>-windows-amd64.zip`，不鏡像於本套件 repo） |

k6 為單一執行檔，不需安裝；k6 腳本（`src/k6Scenario.js`）不引用網路上之函式庫，施壓期間不需外網。

- 首次使用（不給 `k6Path` 而執行 `WScanStress`，或呼叫 `WScanStress.ensureBins()` 或 `w-scan-stress/src/ensureBins.mjs`）時才取得：依 `bin/manifest.json` 所載之 SHA-256 與大小校驗 zip 與解出之 `k6.exe`，存於 `<套件根>/bin-cache/<sha256>/k6.exe`；之後自快取取得（亦校驗）。安裝時不下載。取得失敗（含校驗不符）以帶 `code` 之 Error 拒絕（`E_OFFLINE_MISSING`、`E_HASH_MISMATCH`、`E_SIZE_MISMATCH`、`E_HTTP`、`E_EXTRACT` 等），並於取 session、建立結果資料夾之前。
- 本套件採**主幹模式**（壓測工具須保持新版）：連網時先取 GitHub 主幹 `bin/manifest.json` 之最新清單（版本標籤之資產網址與雜湊），取不到或不合格式時用 npm 包內之基準清單；因此更新 k6 版本只須更新並推送主幹之清單，不須重新發布套件。清單之信任錨為 GitHub 主幹，`ensureBins` 不接受使用者傳入的清單網址。離線（`W_BIN_OFFLINE=1` 或 `offline: true`）時不取主幹清單，直接用包內基準清單。
- `ensureBins(opt)` 之 `opt` 原樣交 wsemi `fsEnsureBins` 之 `callerOpt`，由其一處完成檢測與取鍵（`names`、`cacheDir`、`mirror`、`offline`、`fetch` 等給了而無效即 reject `E_ARG`，先於任何下載）。`pkgRoot`、`floatingManifestUrl`（改變套件根與清單之信任錨）、`callerOpt`，以及 Node 內建模組之注入鍵（`path`、`fs`、`crypto`、`Readable`、`pipeline`、`spawn`）共九個鍵不讀其值、不採用，由本套件決定。
- 環境變數：
  - `W_BIN_CACHE=<資料夾>`：快取改放 `<資料夾>/w-scan-stress/`（套件所在之 `node_modules` 唯讀時使用，多套件可共用同一資料夾）。
  - `W_BIN_MIRROR=<資料夾或 http(s) 網址>`：內網鏡像，先找鏡像再連 GitHub；結構為 `<鏡像>/w-scan-stress/<sha256>/<檔名>`（最終檔 `k6.exe` 或 zip）。鏡像之檔同樣以清單校驗，不符即不用。
  - `W_BIN_OFFLINE=1`：不連 GitHub，只用快取與鏡像（鏡像為網址時仍會連到該鏡像）；缺檔時拋出 `E_OFFLINE_MISSING`，錯誤訊息只列缺哪些檔之檔名與準備方法（不帶 sha256 與路徑），缺檔之 sha256、大小與應放之位置（`cachePath` 為快取內之路徑、設了鏡像時 `mirrorPath` 為鏡像內之路徑）、來源網址在錯誤物件之 `err.missing[]`，讀取方式見下。`WScanStress` 之 `offline: true` 與之等效。
- 離線缺檔時之放置位置：自 `err.missing[]` 讀取（每項有 `name`、`sha256`、`size`、`cachePath`、`mirrorPath`、`url`；自 zip 解出者另有 `member` 與 `archive`），把該檔放到 `cachePath` 或 `mirrorPath` 即可：

```alias
try {
    await WScanStress.ensureBins()
}
catch (err) {
    if (err.code === 'E_OFFLINE_MISSING') {
        console.log(err.missing) //[ { name, sha256, size, cachePath, mirrorPath, url, member, archive, ... } ]
    }
}
```

- 離線（內網）部署：
  1. 在可連網之電腦設 `W_BIN_CACHE=<空資料夾>`，呼叫 `WScanStress.ensureBins()` 一次（`node -e "import('w-scan-stress/src/ensureBins.mjs').then((m) => m.default())"`）。
  2. 把該資料夾整個帶到內網電腦，設 `W_BIN_MIRROR=<該資料夾>`（全離線時另設 `W_BIN_OFFLINE=1`）。
  3. 亦可自 k6 官方取得 Windows 版自行置入鏡像（`<鏡像>/w-scan-stress/<sha256>/k6.exe`，須為清單所載版本之位元組），或以 `k6Path` 指定本機已有之 k6（不校驗）。
- 更新 k6（維護者）：`node toolg/genBinManifest.mjs`（查 k6 官方最新版 → 下載 Windows zip 與廠商公告之 checksums 檔 → 核對 sha256、大小 → 自算解出之 `k6.exe` 之校驗值 → 寫入 `bin/manifest.json`）；`--tag v2.3.0` 指定版本，`--dry` 乾跑（不寫檔，只印結果與相對現行清單之差異）。產生後跑測試，再推 GitHub 主幹即生效；包內基準清單於下次發布時更新。

#### Breaking changes
- **Paths and early checks** (versions later than 1.0.85):
  - `fdOut` with a part that ends with a dot or a space, or that is a reserved device name without an extension (`CON`, `nul`, …), is refused before k6 and the sessions are obtained (`invalid fdOut: must not contain a name …`). Before: the sessions were obtained, writing then failed and an empty folder was left. What to do: use another name.
  - `capture`: an `fpOut` that cannot be written (a folder, a read-only file, a path under a file, a reserved name) is refused before the browser starts (`invalid fpOut: …`). Before: the page was operated first and writing failed afterwards (`無法寫入 擷取結果(fpOut): …`).
  - Relative paths are resolved against the working directory at the time of the call. Before: `capture` (`fpOut`, `opt.fpBase`) and `opt.fpPending` were resolved after waiting, so changing the working directory during a run wrote to, or read from, another folder. What to do: nothing, unless that behaviour was used on purpose.
  - A path separator at the end of `opt.fpPending` or `opt.k6Path` is no longer ignored: such an `fpPending` cannot be written, so the sessions go to `sessions_pending.json` in the result folder, and such a `k6Path` cannot be started. Before: it was dropped. What to do: remove the separator.
  - `capture`: closing the browser that it started has a time limit of about 10 seconds; a browser that does not close is ended and the result is still written. Before: `capture` never returned. A browser given by `launchBrowser` is closed as before. What to do: nothing.
  - `invalid opt.gate: must only have keys …` ends with ` (unknown key: <name>)` when the unknown key is an identifier of at most 32 characters (wsemi 1.9.134 or later).
- **Report, comparison and capture** (versions later than 1.0.84):
  - `meta.json`: a session value written as a number (for example `meta: { id: 9988776655 }`) is masked as text (`"<id>"`). Before: only text was masked. What to do: do not read such a value back from `meta.json`; numbers that do not contain a session value are not changed.
  - `buildCompare`: a group that was not sent in one of the two runs is listed in the threshold section as `(未發出)` and `(無法對照)`, the same as in the p95 section. Before: a group with a count of 0 was reported as improved or worse, and a group missing from one of the runs was not listed there. What to do: nothing, unless the text is parsed.
  - `capture`: a `fpBase` file whose `reqs` is missing or `null` is reported in the log and the comparison is skipped (`diff` is `null`). Before: it was compared as an empty result. What to do: give the file written by `capture`.
  - `failedChecks`, `failStat`, `cpuOf` and `ratio` throw `invalid <name>: must …` for an invalid argument; `undefined`, `null` and `''` still mean that there is no value. Before: an empty result, `null` or a wrong text was returned. What to do: pass the documented type.
  - `buildReport`: when a phase in the `scenario` of `meta.json` has no `kind`, or has a `name` or `nReqs` of the wrong type, the scenario is left out and a note is added. Before: `undefined` or `[object Object]` was printed.
  - `labels`: the number `0` is shown as `0`. Before: it was ignored.
- **Load and safety gate** (versions later than 1.0.83; results are not directly comparable with results of earlier versions when one of these applies):
  - `stay`: a request is sent t seconds after the start of the phase; the time spent waiting for responses is no longer added to the wait. When a second has already passed because a response was slow, the requests of that second are skipped. Before: each second waited one more second after the previous responses, so slow responses made the stay longer and the number of requests per minute lower. What to do: nothing in the scenario; run the baseline again before comparing.
  - A status code listed in `check.status` is no longer counted as a failed connection, even when it is 4xx or 5xx. Before: an expected 403 counted as a failure and could trigger the safety gate. What to do: remove any `gate.failRate` that was raised to work around this.
  - A response whose status code is 200 to 399 but not in the given `check.status` (for example 200 when 201 is expected) now counts in `app_errors` and can trigger the safety gate. Before: it only appeared in the list of failed checks and the load kept increasing. What to do: list every status code that is acceptable. Requests without `check.status` are not affected.
- **Options and results** (versions later than 1.0.83):
  - `gate` with a key other than `failRate`, `appErrRate`, `p95Ms`, `timeout` and `nameP95Ms` is rejected (`invalid opt.gate: must only have keys …`). Before: the key was copied to `meta.json` and had no effect, so a misspelled threshold was not noticed. What to do: correct or remove the key; put your own information in `meta`.
  - `levels` is checked in `smoke` mode as well. Before: it was not read. What to do: correct or remove it.
  - `procPorts` with a key named `__proto__` is rejected. Before: the process was missing from the results. What to do: use another key.
  - `meta` given as an object that cannot be converted to JSON (circular reference, `BigInt`) is rejected with `invalid opt.meta: must be an object that can be converted to JSON` before k6 and the sessions are obtained. Before: the run failed after the sessions had been obtained. What to do: convert the values to text first.
  - `meta`: a `Date`, a `Buffer` or an object with `toJSON` is written to `meta.json` in its JSON form. Before: a `Date` was written as `{}`. What to do: nothing, unless a reader depends on the old form.
  - `labels`: a value that is neither text nor a number is ignored. Before: it was shown as `[object Object]`. What to do: give text.
  - Default folder name: when the joined `levels` are longer than 100 characters, the name is `<first>-<last>-<count>`. Before: such a run was rejected unless `label` was given.
  - `fpPending`: when the file already exists and holds a JSON array, the new sessions are added after the existing ones; when its content is something else or cannot be read, a new file with a number (`<name>_2<ext>`) is written next to it. Before: the file was overwritten and the earlier sessions were lost. What to do: delete the file after releasing the sessions in it, and read the path from the log when a number was added.
  - `{{key}}` accepts any characters except braces, including spaces, dashes and non-Latin letters, and only the session's own keys. Before: only letters, digits and underscores were replaced. What to do: rename the key if a request must contain such text literally.
  - Session values that are numbers (including `BigInt`) and have 8 or more characters are masked in `k6.log`, `meta.json` and the report. Before: only text values were masked. `BigInt` values are accepted; before, the run failed.
  - Console: the line printed by the k6 script of this package when a level ends shows `summary.json` without its folder.
- **Capture and report functions** (versions later than 1.0.83; not exported by the main function):
  - `capture`: the binary body of a request is matched to that request only. Before: with more than one document or frame, a request could be recorded with the body of another one. What to do: capture again if a page was reloaded or used frames with binary bodies.
  - `maskUrlDef` changes only the masked values; the path and the rest of the query string are kept as they are. Before: when a value was masked, the whole query string was encoded again (`%20` became `+`) and only one of several parameters with the same name was kept. What to do: capture the baseline again if `diff` shows only such differences.
  - `maskUrlDef`, `diffCapture`, `loadLevel`, `readSummary`, `namesOf` and `timersOf` throw `invalid <name>: must …` for an invalid required argument. Before: a native `TypeError`, or a wrong result.
  - `fpBase` whose content is not a capture result is reported in the log and the comparison is skipped. Before: `capture` failed after the result had been written.
  - `loadLevel` returns `sys: null` when the content of `sys.json` does not have the expected form. Before: the report failed.
- **File errors** (versions later than 1.0.81, with wsemi 1.9.128):
  - An error for a result file that cannot be written because of what is at its path now has a `code`, for example `EISDIR` when a folder is there. The message is the same. Before: there was no `code`. What to do: read `err.code` for the reason.
  - A `fdOut`, `opt.fpPending` or `fpOut` with a part that ends with a dot or a space, or that is a reserved device name without an extension (`CON`, `NUL`, …), is refused when the first file is written: `… invalid fp: must not contain a name that is reserved on Windows or ends with a dot or space`. Before: the files were written, but most other programs could not open or delete them. What to do: use another name.
- **Error codes** (versions later than 1.0.80): the `code` of a thrown error is always a non-empty string. An original error whose `code` is not a non-empty string (for example the numeric `code` of a `DOMException`) or cannot be read now counts as having no code. Before, such a value was copied as is, or a new error was thrown while the message was being built.
- **Stricter option checks and value-free messages** (versions later than 1.0.79):
  - `mode` must be `'level'` or `'smoke'`; anything else (`'Smoke'`, `'smoke '`, `''`, `true`, …) is now rejected. Previously it silently ran the full level-by-level load test.
  - Options that decide what load is applied, where results are written or how it runs are read strictly (absent → default; invalid or unreadable → rejected). Error messages are reformatted to `invalid opt.<key>: must …` and no longer echo the input values or user paths; anything that matched the old text must be updated. Console output likewise names the option instead of printing paths.
  - `gate` and `procPorts`, scenario objects (`headers`, `body`, `check`, phases, …) and session objects returned by `getSessions` must be plain objects — class instances (including ones with `toJSON`) are rejected. `labels` and `meta` given as class instances are ignored.
  - `gate` sub-keys set to `null` or `undefined` now mean "use the default" (previously rejected).
  - Scenario errors are now English fixed text in the form `invalid <position>: must …` (e.g. `invalid phases[0].steps[0][1].url: must be a non-empty string`, `invalid bodies.k: must be a base64 string (standard alphabet with = padding)`); previously Chinese text in the form `<position>: …須…`. What is accepted has not changed. The log line for a `releaseSessions` that does not return an array changes to `invalid opt.releaseSessions: must return an array …` as well.
  - `k6Path` pointing to a `.cmd` or `.bat` file is rejected with `invalid opt.k6Path: must be a k6 executable, not a .cmd or .bat file` (previously a Chinese message saying that k6 could not be run).
  - `meta` given as a function: the returned value is judged like a directly given value, so a class instance, array or string is ignored (previously the own properties of any object were merged into `meta.json`).
  - `capture`: every option is read strictly, before a browser is launched and before anything is written (absent, `undefined` or `null` → default; invalid or unreadable → rejected with `invalid opt.<key>: must …`). Newly rejected:
    - `maskUrl`, `classify`, `prepare`, `decode`, `launchBrowser` that are not functions (previously ignored or failing later).
    - `steps` that is not an array, a step that is not a plain object, `run` that is not a function, `name` that is neither a string nor a number, `waitMs` that is not a number of milliseconds from 0 to 2147483647 (previously falsy values meant the default step, and a wrong `run` or `waitMs` was skipped silently). The steps are copied when read, so changing the array while capturing has no effect. An empty array still means no steps.
    - `origins` that is not an array, or whose elements are not written as an origin (`https://example.com:8080`: no path, no trailing slash, no upper case, no default port). Such elements never matched any request, and a plain string was matched by substring.
    - `interceptXhrBody` and `headless` that are not booleans (previously anything but `false` meant `true`, including `'false'` and `0`).
    - `viewport` whose `width` and `height` are not positive integers; `fpBase` and `executablePath` that are not path strings; `diff` that is not a plain object, or whose `keyOf` or `skip` is not a function (`diffCapture` likewise); `browserChannel` not supported by `w-playwright` (previously ignored silently, launching the managed browser instead).
    - `url` that is not an absolute URL (`invalid opt.url: must be an absolute URL`; previously Node's `Invalid URL`).
    - `headless`, `browserChannel` and `executablePath` are not read when `launchBrowser` is given.
  - `capture`: errors raised by the browser (launching, preparing the page, handling a finished request, waiting, closing) are reported as `<action>失敗(<code>)` — e.g. `啟動瀏覽器失敗(E_BROWSER_MISSING): 未安裝受管瀏覽器, …`, or `(未知原因)` when there is no code — instead of the native message, which may contain local paths. `code` is preserved and the original error is in `cause`; code that inspects `err.message` must use `err.code` or `err.cause`. Errors thrown by your own functions are passed on unchanged.
  - A failed lookup of a listening process (`procPorts`) is reported as `監聽查詢失敗(netstat <reason>, powershell <reason>)` in the log, in `sys.json` (`error`) and in the report, where the reason is a fixed word or an exit code (previously the native English message, which may contain system paths). `pidOfPort` keeps the original message in `cause`.
  - On platforms other than Windows, `WScanStress` rejects with `operating system is not windows` before downloading or writing anything.
  - Failures to create the result folders (and to list a result folder in `buildReport`) are reported as fixed text plus the error code (`code` is preserved), not as Node's native message, which contains the path.
- `WScanStress` 之 `fdOut` 非字串、空字串、純空白或含 NUL 者，於讀 `opt`、取得 k6、取 session、建立資料夾之前拒絕 `invalid fdOut: …`（原 `''` 寫入目前工作目錄、非字串拋 Node `TypeError`）；要寫目前工作目錄須明給 `'.'`。
- `opt.fpPending` 給了而非有效路徑（含 `''`、純空白、NUL）即拒絕 `invalid opt.fpPending: …`（原 `''` 取預設、純空白與 NUL 接受）；非字串之訊息同改（不帶值）。
- `capture` 之 `fpOut` 同上之拒絕，先於啟動瀏覽器；擷取結果改原子寫入（寫入失敗保留舊檔、不留暫存檔；`fpOut` 為連結者改為拒絕，原經連結寫入）。
- `meta.json` 改原子寫入：寫入失敗時保留舊內容（中途中止不留半份）；首次寫入失敗以 `無法寫入 meta.json: <錯誤碼>` 拒絕，更新失敗只記「無法更新 meta.json」。
- 內部模組（不經主函數匯出）`buildReport`、`buildCompare`：路徑參數無效拋 `invalid …`；`fpIn` 不存在時 `buildReport` 拋 `無法讀取 fpIn 指定之結果: <錯誤碼>`；彙總讀不到、非 JSON 或非物件者拋固定訊息（不含路徑與檔案內容；讀檔失敗者保留系統錯誤碼 `code`）；結果夾之 `meta.json` 損毀不再拋錯，改於報告加註記列；`metrics` 非一般物件（含陣列）拒絕。
- 主控台輸出遮蔽：`quiet: false`（預設）時 k6 之 stdout／stderr 印出前先遮蔽 session 之值（原樣印出改為以列為單位遮蔽後印出）。
- k6.log 改為寫入時即遮蔽（原寫 k6 之原始分塊、該級結束後才遮蔽）：各串流以列為單位寫入，兩串流不再於列中交錯；原作法中 stderr 插在 stdout 跨塊之值中間時，該值會被切開而留在 k6.log。report.txt 與回傳之 `report` 亦經遮蔽。
- session 遮蔽改經 wsemi 之串流遮罩器：值之 JSON 一、兩層跳脫形亦遮蔽（原只遮原文，含引號或反斜線之值會以跳脫形留在 k6.log 與報告；遮蔽後失敗請求之型態彙整可能合併）；部分重疊之兩值整段改為 `***`；鍵名超過 62 字元或含控制字元者以 `***` 取代（原為 `<鍵>`）。遮蔽清單併入清單檔內之值（經 `toJSON`、取值函數者）。
- `ramp`、`dur` 須為原始字串（原有 `toString` 之物件亦收）；`procPorts` 給 `false`、`0`、`''` 改為拒絕（原視為未給）；`fdTools: null` 改視為未給；`capture` 之 `maskUrl` 讀取拋錯即拒絕。
- `opt` 之檢核改依一般物件之讀法：非一般物件（類別實例、字串等）之 `opt` 拒絕；繼承而來之屬性不讀；`getSessions`、`releaseSessions`、`buildScenario` 給 `null` 視為未給（原拋「須為函數」）。
- 數值類參數不再收布林、`'0x10'`、`'0b11'` 等寫法（原 `levels: [true]` 當 1、`['0x10']` 當 16）；`gate` 之門檻與 `procPorts` 之值改收數字字串；`gap` 超過計時器上限改取預設 30 秒（原立即結束休息）。
- `label` 尾端為點或空白、`'.'`、`'..'` 者改為拒絕（Windows 會自資料夾名去除尾端之點與空白）。
- `k6Path` 非字串、`offline` 非布林值改為拒絕（原 `k6Path: 0` 等忽略、`offline: 'true'` 照常連網）；`k6Path` 為 `.cmd`、`.bat` 者於取 session 前拒絕。
- `headers`、`body`、`check`、`bodies` 等情境欄位、`gate`、`procPorts` 與 session 元素給 `Map`、`Set` 等非物件者拒絕（原靜默當成空物件）；`labels`、`meta` 給非物件者視為未給（原字串逐字展開入 meta.json）。
- `capture`：`url` 非字串且非 URL 物件即拒絕；`maskUrl` 給了而非函數即拒絕；`decodeError` 與步驟失敗訊息以 wsemi 之 `getErrorMessage` 取之（`undefined`、`null`、空訊息之錯誤記為空字串，一般物件記其 JSON）；基準檔損毀之訊息不帶檔案內容。
- `ensureBins(opt)`：`opt` 非一般物件改 reject `E_ARG`（原字串被逐字展開後照常下載）。
- `ensureBins(opt)` 改為原樣交 wsemi `fsEnsureBins` 之 `callerOpt`（原自行逐鍵複製後轉傳）：`pkgRoot`、`floatingManifestUrl`、`callerOpt` 與 Node 內建模組之注入鍵（`path`、`fs`、`crypto`、`Readable`、`pipeline`、`spawn`）不讀其值、不採用——原對 `fs`、`path`、`crypto`、`Readable`、`pipeline`、`spawn` 給了無效值即 reject `E_ARG`（`invalid opt.<鍵>`），現不採用而照常取得（`callerOpt` 亦同）；`opt` 之存取器拋錯時 reject 之 `E_ARG` 訊息為 `invalid opt: must be a readable object`（原帶 `fsEnsureBins:` 前綴與 `cause`），仍先於任何下載。其餘情境（有效與無效之 `names`、`cacheDir`、`mirror`、`offline`、`fetch` 等）改前改後之結果相同。
- 內部模組（不經主函數匯出）：`k6Version` 改為非同步（回傳 Promise）；`procStat`、`snapProcs` 之行程資源改經 wsemi 之 `execProcessListSync`（不再執行 `tasklist`）；`pidOfPort` 收數字字串。
- 相依 `wsemi` 升至 `^1.9.102`。
- k6 之取得改經 `ensureBins`（wsemi `fsEnsureBins`）：依 `bin/manifest.json` 以版本標籤之資產網址下載並校驗 SHA-256 與大小；不再查詢 GitHub API 之 `releases/latest`，下載結果也不再免校驗。
- 移除 `src/download.mjs`（`ensureTool`、`ensureAllTools`、`findLatestCached`、`installVerDir`、`cmpVerDesc`）與 `config.mjs` 之 `TOOLS`；k6 之版本不再由執行當下的 latest release 決定，而由清單決定。
- 移除選項 `fdTools`（k6 存放資料夾，原預設 `fdOut/tools`，內容為 `k6/<版本>/…`）：改為快取 `<套件根>/bin-cache/<sha256>/k6.exe`，位置由環境變數 `W_BIN_CACHE`（或 `ensureBins({ cacheDir })`）決定；`fdOut` 不再存放 k6。給了 `fdTools` 即拒絕（錯誤訊息指向 `W_BIN_CACHE` 與 `k6Path`）。原放在 `fdTools/k6/<版本>/` 之 k6 不會被沿用；內網部署請改依上節以鏡像備檔。
- `offline: true` 之語意為「只用快取與 `W_BIN_MIRROR` 鏡像」；無法連網時不再「自動沿用快取中最新版本」，快取或鏡像沒有清單所載版本之 k6 時改為拒絕（`E_OFFLINE_MISSING`）。
- 新增 `WScanStress.ensureBins` 與 `w-scan-stress/src/ensureBins.mjs`；新增環境變數 `W_BIN_CACHE`、`W_BIN_MIRROR`、`W_BIN_OFFLINE`；新增相依 `wsemi`。
- 受影響之下游：以 `fdTools` 預放 k6 之使用方（含內網部署腳本），以及自行讀取 `fdOut/tools/k6/` 之程式。
- 結果資料夾內之 `.manifest.json`、`sys.json`、`report.txt` 與 `k6.log` 之遮蔽改寫（`maskFile`）改經 wsemi 之 `fsWriteTextAtomic` 原子寫入（同夾暫存檔後改名；失敗時不留半份檔，暫存檔一併清除，`.manifest.json` 之暫存檔清不掉者記日誌並列出路徑；`k6.log` 失敗時原檔維持原內容；原作法於寫入中途失敗會留下半份檔）。寫入失敗之流程不變（reject，已取得之 session 照常釋放；`.manifest.json` 之寫入在取 session 之後，結果資料夾於其寫入前被刪者不重建），訊息由 Node 原生訊息（含路徑，如 `ENOSPC: no space left on device, write`、`EISDIR: illegal operation on a directory, open '<路徑>'`）改為 `無法寫入 <檔名>: <原因>`（不帶路徑；原因為錯誤碼者，如 `ENOSPC`，並保留 `code`；寫入位置已是資料夾者為 `invalid fp: must be a file or not exist`，結果資料夾已被刪者為 `invalid fp: must be in an existing folder`，二者無 `code`）。
- `k6.log` 讀取失敗（如該位置為資料夾）時，`maskFile` 與報告之失敗請求統計改拋 `無法讀取 k6.log: <錯誤碼>`（不帶路徑，保留 `code`；原為 Node 原生訊息，如 `EISDIR: illegal operation on a directory, read`）。
- 清單檔（`.manifest.json`）之刪除改經 wsemi 之 `fsDeleteFileSafe`：被他行程暫時持有時重試（原 `fs.rmSync` 立即失敗）；仍失敗只記日誌（不阻斷釋放與報告），日誌之原因由 Node 原生訊息（含路徑）改為 `請手動刪除: <錯誤碼或固定說明>`。
- 檔案是否存在之判斷改經 wsemi 之 `fsExists`、`fsIsFile`（含 `k6Path`、`k6Scenario.js` 之位置、`capture` 之 `fpBase`、報告之 `k6.log` 與 `meta.json`）：同名資料夾不再被當成 `k6Scenario.js`；為懸空連結者，`k6Path` 之拒絕訊息由「不存在」改為無法執行 k6，`fpBase` 由靜默略過改為記「無法讀取上次之擷取結果」日誌，`k6.log` 由略過改為報告拒絕（`無法讀取 k6.log: ENOENT`），`meta.json` 由視為不存在改為於報告註記無法讀取。`buildReport` 之 `fpIn` 仍以 `fs.statSync` 判斷（須保留系統錯誤碼）。
- 內部：`src/fmt.mjs`（報告與對照共用之 `g`、`ms`、`pad`、`padL`）自 `report.mjs`、`compare.mjs` 之重複定義合併，不對外匯出，報告與對照之輸出不變。相依 `wsemi` 升至 `^1.9.115`。
- 依埠找監聽之行程（`procPorts`）改經 wsemi 1.9.32 之 `execProcessPortPidsSync`（相依 `wsemi` 升至 `^1.9.32`）：原只認 `netstat -ano` 中狀態為 `LISTENING` 之列，在本機 OS（Windows 11 26300 ＋ KB5127936）上 TCP 狀態值錯置、新起之監聽不被 netstat 列出，會把存活之服務判為無人監聽（資源欄全為 `-`）；現不依狀態欄，netstat 查無或失敗時以 `Get-NetTCPConnection` 確認。
- `src/procStat.mjs`（內部模組，不經主函數匯出）介面改變：`pidOfPort(port)` 由回傳 PID 字串（找不到與查詢失敗皆為 `''`）改為回傳 PID 數字陣列（由小到大，`[]` 為已確認無人監聽），查詢失敗與埠號不合法改為拋錯；`snapProcs` 於查詢失敗者記為 `{ error }`（`sys.json` 之 `procBefore`、`procAfter` 新增此形，舊形 `{pid,memMb,cpuSec}`、`null` 不變；`pid` 仍為字串），新增 `listSnapErrors`。直接 import `w-scan-stress/src/procStat.mjs` 之使用方須改。
- `src/capture.mjs` 改經自有套件 `w-playwright` 啟動瀏覽器（移除相依 `playwright`，新增 `w-playwright ^1.0.1`；本套件不再帶入 `playwright`，改經 `w-playwright` 帶入 `playwright-core` 精確版 1.64.1）：①預設啟動之命令列一律含守門參數（見〈擷取〉）；②啟動失敗之 reject 由 Playwright 原錯誤改為 `w-playwright` 之固定詞彙錯誤（帶 `code`，如 `E_BROWSER_MISSING`、`E_ENV`、`E_LAUNCH`；不再有 `Executable doesn't exist … npx playwright install` 之訊息）；③`PWDEBUG`（inspector 值）與 `SELENIUM_REMOTE_URL` 有值即拒絕（`E_ENV`）；④`launchBrowser` 之注入者須注入 `wpw.launchChromium`。受影響之下游：以錯誤訊息字串判斷「缺瀏覽器」者（改判 `err.code`），以及依賴本套件帶入 `playwright`（自行 `import 'playwright'`）者（須自行宣告）。
- 結果資料夾名之時間改經 wsemi 之 `date2str` 取得（相依 `wsemi` 升至 `^1.9.98`；`src/` 與 `dist` 不再引用或內嵌 `dayjs`）。現今時刻（偏移皆為整分）之夾名與原本相同；不同者：①系統時間無效、或換算後之本機年份超出 0000～9999 時改為於取得 k6 與 session 之前拒絕（原建立 `00-1-12-31_2359_…`、`10000-01-01_0000_…` 等夾名照常執行；時間無效則取得 k6 與 session 後才以 `RangeError` 失敗，並留下 `Invalid Date_<標籤>` 夾）；②偏移含秒之歷史地方平時（約 1972 年以前），偏移取最接近之整分後換算，夾名時間可能與原本差 1 分鐘（跨時、跨日、跨年時年月日時隨之進退位；年份界線依換算後之年份判定）。

#### 擷取（`src/capture.mjs`）
以瀏覽器依注入之步驟操作網頁，記錄網頁送往各服務之請求，作為組成情境之依據；網頁改版後重新擷取並與上次比對。登入狀態由 `prepare` 或步驟注入，請求本體由 `decode` 解讀，瀏覽器亦可由 `launchBrowser` 注入（注入者須經 `w-playwright` 之 `launchChromium` 啟動，例如 `launchBrowser: () => wpw.launchChromium({ headless: true })`，否則瀏覽器不含下述守門參數）。

瀏覽器之啟動與安裝一律經自有套件 [w-playwright](https://github.com/yuda-lyu/w-playwright)：
- 本套件不直接依賴 `playwright`／`playwright-core`；安裝本套件即經 `w-playwright` 帶入其指定之 `playwright-core` 精確版，不需另裝。
- 預設使用 Playwright 受管之 headless shell。未安裝時先執行 `await wpw.ensureChromium()`（`import wpw from 'w-playwright'`）；**不要用 `npx playwright install`**（依賴樹中他版被提升時會下載到不同版本之瀏覽器）。擷取不自動下載：缺檔時 `capture` reject 帶 `code: 'E_BROWSER_MISSING'` 之錯誤。
- 離線：於可連網之電腦以同版 `w-playwright` 執行 `ensureChromium()`，把 Playwright 之瀏覽器資料夾（Windows 預設 `%LOCALAPPDATA%\ms-playwright`）複製到目標機，並設環境變數 `PLAYWRIGHT_BROWSERS_PATH` 指向該資料夾（須在載入本套件前設定）。
- 內網或無法下載受管瀏覽器時，以 `browserChannel: 'chrome'`（或 `'msedge'`）使用本機已安裝之瀏覽器，**須自行安裝 Google Chrome／Microsoft Edge**（`wpw.findSystemChrome()` 或 `wpw.findSystemChrome({ channel: 'msedge' })` 以檔案存在判定位置，不啟動、不代表可啟動）。驗證狀態依 `w-playwright`（2026-11-13，Windows 11，無頭）：Chrome 157.0.8103.78 與 Edge 157.0.4341.46 已驗；有頭、beta／dev／canary 通道與其他版本未驗，不視為已證。本套件之測試不啟動真 Chrome、Edge 或完整 Chromium。
- 擷取結束時關閉瀏覽器有時限（約 10 秒）：逾時即結束該瀏覽器之行程，擷取結果照常寫出；連行程也無從結束時，以 `關閉瀏覽器失敗(未知原因)` 拒絕而不無限等待。注入之瀏覽器（`launchBrowser`）只呼叫其 `close()`，不限時亦不結束行程，因其可能在他機。
- **守門參數**：Windows 上 Chromium 153 起，每啟動一個新的瀏覽器根行程，即以無效密碼替目前使用者呼叫一次 `LogonUser`（錯誤密碼次數加 1；本機原則下 10 分鐘內 10 次即鎖定帳號）。經 `w-playwright` 啟動時，命令列一律只含一個 `--disable-features`（Playwright 預設清單＋`AutofillAiWalletPrivatePasses`），停用該功能即不再發生；本套件不提供停用此守門之選項。
- 不支援環境變數 `PWDEBUG`（inspector 值）與 `SELENIUM_REMOTE_URL`（會使守門失效）：有值即 reject `E_ENV`。

```alias
import capture from 'w-scan-stress/src/capture.mjs'

let r = await capture('./test/capture.json', {
    url: 'http://localhost:8080', //網頁網址
    prepare: async ({ page, url }) => { //寫入登入狀態(如 localStorage 之令牌)
        await page.goto(`${url}/favicon.ico`).catch(() => {})
        await page.evaluate((t) => localStorage.setItem('<site>:token', t), '<令牌>')
    },
    steps: [
        { name: '進入首頁', run: ({ page, url }) => page.goto(url), waitMs: 12000 },
        { name: '系統A', run: ({ page }) => page.locator('div', { hasText: '系統A' }).last().click(), waitMs: 8000 },
    ],
    classify: ({ url, resourceType }) => url.pathname.startsWith('/api/') ? 'api' : 'static', //服務之分類
    decode: ({ reqBody, resBody }) => ({}), //解讀請求本體, 回傳併入紀錄之欄位
    fpBase: './test/capture_last.json', //上次之擷取結果, 給予則比對
    browserChannel: 'chrome',
})
// => { fpOut, nReqs, nStatic, failedSteps, diff: { nBase, nNow, added, removed } }
```

步驟執行失敗時印出訊息並繼續後續步驟，失敗之階段記於 `failedSteps`（亦存於擷取結果），可據以判斷擷取是否完整。

- `opt` 各鍵一律嚴格讀取：未給（`undefined`、`null`）取預設，給了而無效或讀取拋錯即以 `invalid opt.<鍵>: must …` 拒絕（如 `invalid opt.steps[0].run: must be a function`；不帶傳入之值），先於啟動瀏覽器與寫檔。`origins` 之元素須為來源之標準寫法（`https://example.com:8080`，不帶路徑與尾斜線）；給了 `launchBrowser` 則不讀 `headless`、`browserChannel`、`executablePath`。
- 網頁以 `XMLHttpRequest` 送出之二進位本體，以整次擷取內唯一之編號與請求對應（多個文件、框架各自之請求不互相混用），取用後即釋放；瀏覽器介面不提供重新導向（307、308）後之請求編號，該請求之本體可能為空。
- 未給 `maskUrl` 時，網址之查詢參數名含 `token`、`key`、`secret`、`password`、`auth` 者，其值改為 `<masked>`（同名多個全部遮蔽），路徑與其餘查詢字串逐字保留。直接呼叫 `maskUrlDef(u)` 時，`u` 以其 `href` 可解析為絕對網址判定（其他執行環境所建之網址物件亦收），其餘以 `invalid u: must be a URL object` 拋錯。
- 瀏覽器之錯誤以 `<動作>失敗(<錯誤碼>)` 拒絕（如 `啟動瀏覽器失敗(E_LAUNCH)`；無錯誤碼者為 `未知原因`），不帶原文（可能含本機路徑）；錯誤碼在 `err.code`，原始錯誤在 `err.cause`（可能含本機路徑，記錄時自行斟酌）。使用方注入之函數自拋之錯誤原樣拋出。

#### 報告與對照
```alias
import { buildReport } from 'w-scan-stress/src/report.mjs'
import { buildCompare } from 'w-scan-stress/src/compare.mjs'

console.log(buildReport('./test/output/<結果資料夾>')) //各級總覽、計時、各分組p95對照與各級明細
console.log(buildCompare('<前>/vus050/summary.json', '<後>/vus050/summary.json', { labA: '改善前', labB: '改善後' })) //相同參數之兩次結果對照
```

- 結果資料夾內之檔案損毀或內容不合格式時，只有該部分從缺，其餘照常：`meta.json`（或僅其 `scenario`）於報告加一列註記，`sys.json` 視為無資源記錄，`summary.json` 則列出該級並指向其 `k6.log`。
- 兩次結果中只有一次發出之分組，於對照之〈各分組 p95〉與〈門檻〉兩段皆標示 `(無法對照)`，不判為改善或退步；兩次皆未發出者不列。
- 兩個模組所匯出之函數，必須參數無效時以 `invalid <參數>: must …` 拋錯。`failedChecks`、`failStat`、`cpuOf` 與 `ratio` 之 `undefined`、`null`、空字串為沒有值，依序回傳 `[]`、`null`、`null`、`-`。

#### Notes
- 施壓期間勿進行其他測試或重啟受測之服務，否則結果失真。
- 測試工具與受測之服務同在一台主機時，k6 本身亦佔用處理器；報告列出整機之處理器使用率供判斷。
- 受測系統若對每個登入狀態限制呼叫次數，應以 `getSessions` 為每位虛擬使用者各自登入，勿共用。
- 連網取得 k6 時，主幹模式每次呼叫先取一次 GitHub 主幹之清單（`raw.githubusercontent.com`，不受 GitHub API 每小時 60 次之限制）；快取命中時不再下載 zip。

## 用法


前置條件:Windows;首次執行會取得 `k6.exe`(見〈外部執行檔〉).只對自己有權限測試之系統施壓.下例自建本機服務,以 `smoke` 模式(1 位虛擬使用者走 1 趟)跑一次:

```js
import http from 'http'
import wss from 'w-scan-stress'

async function test() {

    //受測服務: 本範例自建於本機, 實際使用時換成受測之系統
    let server = http.createServer((req, res) => res.end('ok'))
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    let url = `http://127.0.0.1:${server.address().port}`

    try {
        let r = await wss('./test/output', {
            scenario: {
                phases: [
                    { kind: 'requests', name: 'enter', steps: [[{ name: 'home', url: `${url}/`, check: { status: [200] } }]] },
                ],
            },
            mode: 'smoke', //逐級施壓則改給 levels, 如 [10, 25, 50]
            quiet: true,
        })
        console.log(r.levels) //各級之 { vus, code, gate }
        console.log(r.report)
    }
    finally {
        server.close()
    }

}
test()
    .catch((err) => {
        console.log(err)
    })
```

## Documentation
To view documentation or get support, visit [docs](https://yuda-lyu.github.io/w-scan-stress/WScanStress.html).
