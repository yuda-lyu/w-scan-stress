/* global __ENV, open */
import http from 'k6/http'
import { check, sleep, group } from 'k6'
import exec from 'k6/execution'
import encoding from 'k6/encoding'
import { Rate, Trend } from 'k6/metrics'

//壓力測試之 k6 腳本(由 WScanStress 以 k6 執行): 解譯使用方注入之情境(scenario)與各虛擬使用者之 session, 本身不含任何特定系統之請求
//不引用網路上之函式庫, 可於無外網之環境執行
//
//清單檔(MANIFEST, 由 WScanStress 寫入, 結束即刪): { sessions: [{ <變數>: <值> }], scenario }
//  sessions: 每位虛擬使用者之變數(第 i 位取 sessions[(i - 1) % 長度]), 以 {{變數}} 代入請求之網址、標頭與文字本體;
//            變數名為大括號以外之任意字元(前後空白不修剪), 只認 session 之自有鍵, 無此鍵者維持原字面
//  scenario: {
//    bodies: { <鍵>: <base64> },                 共用之二進位本體
//    bodiesPerVu: { <鍵>: [<base64>, ...] },     各虛擬使用者各自之二進位本體(第 i 位取第 (i - 1) % 長度 個)
//    phases: [                                    每位虛擬使用者每趟依序執行
//      { kind: 'requests', name, timer, steps: [[req, ...], ...] },  steps 依序執行, 同一步之請求並行(http.batch); timer 給予時記錄本階段所需之時間(Trend)與是否全部成功(Rate <timer>_ok)
//      { kind: 'stay', name, sec, ticks: [{ every, reqs: [req, ...] }] },  停留 sec 秒(sec、every 為正整數), 於開始後第 t 秒發出 t 可被 every 整除之 ticks 之請求(以開始時刻加 t 秒為準, 不累加請求耗時);
//                                                                        輪到某秒時已超過該秒者, 該秒之請求略過不補發; 總時間為 sec 秒加最後一次請求之餘下時間
//      { kind: 'sleep', sec },
//    ],
//  }
//  req: { name, method, url, headers, body, check }
//    name: 分組名稱(k6 之 name 標籤, 報告依此分列)
//    body: 無 | { ref: <bodies 之鍵> } | { refPerVu: <bodiesPerVu 之鍵> } | { text: <文字, 可含 {{變數}}> }
//    check: { status: [200], header: { name, equals }, json: [{ path, equals }] }(equals 必須給)
//           k6 以狀態碼 200～399 及 check.status 所列者為成功, 其餘(含連線失敗)計入 http_req_failed(連線失敗);
//           狀態碼不符而未計入 http_req_failed 者(如預期 201 而得 200), 以及狀態碼符合而標頭或 JSON 內容不符者, 計入 app_errors(內容檢核失敗);
//           故給有 check.status 者, 每一筆不符之回應恰使兩比例之一增加; 未給 check.status 者以 [200] 檢核, 得其他 2xx、3xx 只計檢核失敗(checks), 不計入兩比例
//
//環境變數: MANIFEST(必填)、MODE(level|smoke)、VUS、RAMP、DUR、BATCH_PER_HOST、GATE_FAIL、GATE_APP、GATE_P95_MS、NAME_P95_MS、TIMEOUT、OUT(summary.json 之路徑)

let MODE = __ENV.MODE || 'level'
let VUS = Number(__ENV.VUS || 10)
let RAMP = __ENV.RAMP || '30s'
let DUR = __ENV.DUR || '3m'
let BATCH_PER_HOST = Number(__ENV.BATCH_PER_HOST || 6)
let GATE_FAIL = Number(__ENV.GATE_FAIL || 0.05)
let GATE_APP = Number(__ENV.GATE_APP || 0.05)
let GATE_P95_MS = Number(__ENV.GATE_P95_MS || 8000)
let NAME_P95_MS = Number(__ENV.NAME_P95_MS || 2000)
let TIMEOUT = __ENV.TIMEOUT || '60s'

let mf = JSON.parse(open(__ENV.MANIFEST))
let SESSIONS = mf.sessions || [{}]
let SC = mf.scenario
let BODIES = Object.create(null)
for (let k in (SC.bodies || {})) {
    BODIES[k] = encoding.b64decode(SC.bodies[k], 'std')
}
let BODIES_PER_VU = Object.create(null)
for (let k in (SC.bodiesPerVu || {})) {
    BODIES_PER_VU[k] = SC.bodiesPerVu[k].map((b) => encoding.b64decode(b, 'std'))
}

//names, timers: 情境中之全部分組名稱與計時名稱(供門檻, 使其列於彙總)
let names = {}
let timers = {}
let addReq = (r) => {
    names[r.name] = true
}
for (let ph of SC.phases) {
    if (ph.kind === 'requests') {
        ph.steps.forEach((st) => st.forEach(addReq))
        if (ph.timer) timers[ph.timer] = true
    }
    if (ph.kind === 'stay') {
        ph.ticks.forEach((tk) => tk.reqs.forEach(addReq))
    }
}

let scenario = {
    executor: 'ramping-vus',
    startVUs: 0,
    stages: [{ target: VUS, duration: RAMP }, { target: VUS, duration: DUR }],
    gracefulRampDown: '10s',
    gracefulStop: '30s',
}
if (MODE === 'smoke') {
    scenario = { executor: 'per-vu-iterations', vus: 1, iterations: 1, maxDuration: '10m' }
}

let thresholds = {
    //安全閘: 連線失敗比例、內容檢核失敗比例或全部請求 p95 任一超過即中止
    //門檻為通過條件(≤ 上限), 超過上限才算未過: 上限為 0(零容忍)時, 零失敗須為通過, 恰等於上限亦不算超過
    http_req_failed: [{ threshold: `rate<=${GATE_FAIL}`, abortOnFail: true, delayAbortEval: '20s' }],
    app_errors: [{ threshold: `rate<=${GATE_APP}`, abortOnFail: true, delayAbortEval: '20s' }],
    http_req_duration: [{ threshold: `p(95)<=${GATE_P95_MS}`, abortOnFail: true, delayAbortEval: '20s' }],
}
for (let n in names) {
    thresholds[`http_req_duration{name:${n}}`] = [`p(95)<=${NAME_P95_MS}`] //分組之門檻, 只供報告標示
}

export let options = {
    scenarios: { users: scenario },
    batchPerHost: BATCH_PER_HOST,
    thresholds,
    summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'max', 'count'],
}

let appErrors = new Rate('app_errors')
let kpTimer = {}
let kpTimerOk = {}
for (let t in timers) {
    kpTimer[t] = new Trend(t, true)
    kpTimerOk[t] = new Rate(`${t}_ok`)
}

//vuIndex, 本虛擬使用者之序(自 0 起)
let vuIndex = () => exec.vu.idInTest - 1

//hasOwn, 物件是否有該自有鍵(以外來文字為鍵查表者須先確認, 否則會讀到 constructor 等繼承之成員)
let hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k)

//fill, 以本虛擬使用者之 session 代入 {{變數}}(寫法須與 scenario.mjs 之 VAR_RE 一致)
let fill = (s) => {
    if (typeof s !== 'string') return s
    let ss = SESSIONS[vuIndex() % SESSIONS.length]
    return s.replace(/\{\{([^{}]+)\}\}/g, (m, k) => (hasOwn(ss, k) ? String(ss[k]) : m))
}

//isOkStatus, k6 預設視為成功之狀態碼
let isOkStatus = (v) => v >= 200 && v <= 399

//callbackOf, 有給 check.status 且含 200～399 以外者, 使 k6 把所列之狀態碼亦視為成功(只放寬不收緊), 不計入 http_req_failed
let callbacks = {}
let callbackOf = (r) => {
    let sts = ((r.check && r.check.status) || []).filter((v) => !isOkStatus(v))
    if (sts.length === 0) return {}
    let k = sts.join(',')
    if (!callbacks[k]) callbacks[k] = http.expectedStatuses({ min: 200, max: 399 }, ...sts)
    return { responseCallback: callbacks[k] }
}

//needBody, 檢核需讀回應本體者(JSON 內容)
let needBody = (r) => !!(r.check && r.check.json && r.check.json.length > 0)

//toK6, 請求轉為 http.batch 之格式
let toK6 = (r) => {
    let headers = {}
    for (let k in (r.headers || {})) {
        headers[k] = fill(r.headers[k])
    }
    let body = null
    if (r.body && r.body.ref !== undefined) body = BODIES[r.body.ref]
    if (r.body && r.body.refPerVu !== undefined) {
        let arr = BODIES_PER_VU[r.body.refPerVu]
        body = arr[vuIndex() % arr.length]
    }
    if (r.body && r.body.text !== undefined) body = fill(r.body.text)
    return [r.method || 'GET', fill(r.url), body, { headers, tags: { name: r.name }, responseType: needBody(r) ? 'text' : 'none', timeout: TIMEOUT, ...callbackOf(r) }]
}

//getPath, 取 JSON 之欄位(以 . 分隔)
let getPath = (o, p) => String(p).split('.').reduce((a, k) => (a !== null && a !== undefined && hasOwn(a, k) ? a[k] : undefined), o)

//ckRes, 檢核回應: 狀態碼符合後再檢核標頭與 JSON 內容, 後者不符計入 app_errors; 給有 check.status 而狀態碼不符且 k6 未計入 http_req_failed 者亦計入 app_errors
let ckRes = (r, res) => {
    let c = r.check || {}
    let sts = c.status || [200]
    if (!sts.includes(res.status)) {
        //所列以外之狀態碼, k6 只以 200～399 為成功; 已計入 http_req_failed 者不重複計為內容檢核失敗(分母仍計入, 使比例以全部回應為準);
        //未給 check.status 者(以 [200] 檢核)得其他 2xx、3xx 只計檢核失敗, 不計入兩比例
        appErrors.add(c.status !== undefined && isOkStatus(res.status))
        return false
    }
    let ok = true
    if (c.header) {
        let keys = Object.keys(res.headers)
        let k = keys.includes(c.header.name) ? c.header.name : keys.find((x) => x.toLowerCase() === c.header.name.toLowerCase())
        ok = ok && k !== undefined && res.headers[k] === c.header.equals
    }
    if (c.json && c.json.length > 0) {
        let j = null
        try {
            j = JSON.parse(res.body)
        }
        catch (err) {
            j = null
        }
        ok = ok && j !== null && c.json.every((q) => getPath(j, q.path) === q.equals)
    }
    appErrors.add(!ok)
    return ok
}

//runBatch, 送出一批請求並逐一檢核, 回是否全部成功
let runBatch = (reqs) => {
    if (reqs.length === 0) return true
    let rs = http.batch(reqs.map(toK6))
    let allOk = true
    for (let i = 0; i < rs.length; i++) {
        let r = reqs[i]
        let ok = check(rs[i], { [`${r.name} 成功`]: (res) => ckRes(r, res) })
        allOk = allOk && ok
    }
    return allOk
}

export default function () {
    for (let ph of SC.phases) {
        if (ph.kind === 'requests') {
            group(ph.name || 'requests', function () {
                let t0 = Date.now()
                let ok = true
                for (let st of ph.steps) {
                    ok = runBatch(st) && ok
                }
                if (ph.timer) {
                    kpTimer[ph.timer].add(Date.now() - t0)
                    kpTimerOk[ph.timer].add(ok)
                }
            })
        }
        else if (ph.kind === 'stay') {
            group(ph.name || 'stay', function () {
                let t0 = Date.now()
                for (let t = 1; t <= ph.sec; t++) {
                    //以開始時刻加 t 秒為準等候; 前面之請求耗時使此刻已超過該秒者, 該秒之請求略過不補發
                    let wait = t0 + t * 1000 - Date.now()
                    if (wait < 0) continue
                    sleep(wait / 1000)
                    let reqs = []
                    for (let tk of ph.ticks) {
                        if (t % tk.every === 0) reqs.push(...tk.reqs)
                    }
                    runBatch(reqs)
                }
            })
        }
        else if (ph.kind === 'sleep') {
            sleep(ph.sec)
        }
    }
}

export function handleSummary(data) {
    //彙總只存 JSON(OUT 為該級 summary.json 之路徑), 文字報告由 WScanStress 產製; 印出者只帶檔名, 不帶路徑
    return {
        stdout: 'summary => summary.json\n',
        [__ENV.OUT || './summary.json']: JSON.stringify(data, null, 1),
    }
}
