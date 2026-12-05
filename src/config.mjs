// 全域設定:預設參數與安全閘
// 壓測工具 k6 之取得(下載、校驗、快取)不在此:見 src/ensureBins.mjs 與 bin/manifest.json。
import getOptReader from 'wsemi/src/getOptReader.mjs'
import isobj from 'wsemi/src/isobj.mjs'
import isenum from 'wsemi/src/isenum.mjs'
import iseint from 'wsemi/src/iseint.mjs'
import cdbl from 'wsemi/src/cdbl.mjs'
import cint from 'wsemi/src/cint.mjs'
import chkPath from 'wsemi/src/chkPath.mjs'


/**
 * 預設參數
 *
 * levels為逐級之同時在線人數(虛擬使用者數)，ramp為每級之爬升時間，dur為每級之持續時間(皆為k6之時間格式)，gap為級間休息秒數，batchPerHost為同一批請求對同一主機之並行連線數(同瀏覽器)
 *
 * @type {Object}
 */
export const DEFAULTS = {
    levels: [10, 25, 50, 75, 100, 150, 200],
    ramp: '30s',
    dur: '3m',
    gap: 30,
    batchPerHost: 6,
}


/**
 * 情境之計時(timer)不得使用之名稱，為k6內建指標與k6Scenario.js另建之app_errors，同名時k6建立指標即失敗
 *
 * @type {Array}
 */
export const RESERVED_METRICS = [
    'vus', 'vus_max', 'iterations', 'iteration_duration', 'dropped_iterations', 'data_received', 'data_sent', 'checks', 'group_duration',
    'http_reqs', 'http_req_blocked', 'http_req_connecting', 'http_req_tls_handshaking', 'http_req_sending', 'http_req_waiting',
    'http_req_receiving', 'http_req_duration', 'http_req_failed',
    'app_errors',
]


/**
 * 安全閘所依據之k6指標：連線失敗比例、內容檢核失敗比例、全部請求之回應時間，k6腳本對此三項設有中止門檻(abortOnFail)
 *
 * @type {Array}
 */
export const GATE_METRICS = ['http_req_failed', 'app_errors', 'http_req_duration']


/**
 * 安全閘與門檻(以環境變數帶入k6腳本)
 *
 * failRate為連線失敗之比例上限，appErrRate為內容檢核失敗(狀態碼符合但標頭或內容不符)之比例上限，p95Ms為全部請求95%之回應時間上限(毫秒)，
 * 任一超過即中止該級(delayAbortEval 20秒)且不再加壓；timeout為單一請求之逾時；nameP95Ms為各請求分組95%回應時間之門檻(只供報告標示，不中止)
 *
 * @type {Object}
 */
export const GATE = {
    failRate: 0.05,
    appErrRate: 0.05,
    p95Ms: 8000,
    timeout: '60s',
    nameP95Ms: 2000,
}


// k6 之時間格式: 數字加單位 ns、us、µs、ms、s、m、h、d, 可連寫, 如 30s、3m、1m30s、.5s、1d(2026-10-18 以 k6 v2.3.0 之 inspect 實測: 接受 1d、.5s、100us,
// 不接受 1w、3x)。裸數字 k6 視為毫秒, 易誤把秒當毫秒, 故本套件要求帶單位; 整數部分限 9 位以內(超大值 k6 於初始化失敗)
const DURATION_RE = /^(?:(?:\d{1,9}(?:\.\d+)?|\.\d+)(?:ns|us|µs|ms|s|m|h|d))+$/

// 結果資料夾名之時間段樣本: label 以「<時間>_<label>」成為一個資料夾名, 以此樣本併上 label 檢查組成之名
const LABEL_PREFIX = '2000-01-01_0000_'


/**
 * 讀取決定施壓內容、寫入目標或執行方式之opt鍵(只讀opt之自有屬性，每鍵只讀一次)；讀取拋錯即拋錯，不改用預設
 *
 * @param {Function} rd 輸入opt之讀取函數(wsemi之getOptReader之回傳)
 * @param {String} key 輸入鍵名字串
 * @returns {*} 回傳該鍵之值，未給為undefined或null
 */
export function readKey(rd, key) {
    if (rd.status(key) === 'unreadable') throw new Error(`opt.${key} 讀取失敗`)
    return rd.read(key)
}


/**
 * 檢核並整理opt之數值類參數(於下載k6、取session之前呼叫)，有誤即拋錯並指出欄位
 *
 * levels、gap、batchPerHost、gate之門檻與procPorts之值收數字與十進位數字字串並轉為數字(布林、'0x10'等不收)；gap超過計時器上限(秒×1000>2147483647)者視為未給而取預設
 *
 * @param {Object} opt 輸入WScanStress之設定物件
 * @param {Function} [rd] 輸入opt之讀取函數(wsemi之getOptReader之回傳)，供呼叫端與本函數共用同一次讀取，預設以opt建立
 * @returns {Object} 回傳{mode,levels,ramp,dur,gap,batchPerHost,gate,label,procPorts}，gate為覆寫後之安全閘與門檻
 */
export function normOpt(opt, rd = getOptReader('w-scan-stress', opt)) {
    const mode = readKey(rd, 'mode') === 'smoke' ? 'smoke' : 'level'

    let levels = [1]
    if (mode !== 'smoke') {
        const lvIn = readKey(rd, 'levels')
        const lv = lvIn === undefined || lvIn === null ? DEFAULTS.levels : lvIn
        //Array.from 將稀疏陣列之空位轉為 undefined 而被拒; 各元素只讀一次, 檢核之值即使用之值
        const arr = Array.isArray(lv) ? Array.from(lv) : []
        if (arr.length === 0 || !arr.every((v) => iseint(v, { min: 1 }))) throw new Error(`opt.levels 須為正整數之非空陣列:${JSON.stringify(lvIn)}`)
        levels = arr.map((v) => cint(v))
        if (new Set(levels).size !== levels.length) throw new Error(`opt.levels 不得重複(各級以人數命名輸出資料夾, 重複者會互相覆寫):${JSON.stringify(lvIn)}`)
    }

    const ramp = readKey(rd, 'ramp') ?? DEFAULTS.ramp
    if (typeof ramp !== 'string' || !DURATION_RE.test(ramp)) throw new Error(`opt.ramp 須為 k6 之時間格式(如 30s、3m、1m30s):${ramp}`)
    const dur = readKey(rd, 'dur') ?? DEFAULTS.dur
    if (typeof dur !== 'string' || !DURATION_RE.test(dur)) throw new Error(`opt.dur 須為 k6 之時間格式(如 30s、3m、1m30s):${dur}`)

    const gapIn = readKey(rd, 'gap') ?? DEFAULTS.gap
    if (!isenum(gapIn, { min: 0 })) throw new Error(`opt.gap 須為非負數:${gapIn}`)
    let gap = cdbl(gapIn)
    if (!isenum(gap * 1000, { use: 'timer' })) {
        //超過計時器上限者視為未給(交給計時器會變成極短之等待)
        rd.warn('gap', 'seconds within the timer limit (gap * 1000 <= 2147483647)', `${DEFAULTS.gap}`)
        gap = DEFAULTS.gap
    }

    const bphIn = readKey(rd, 'batchPerHost') ?? DEFAULTS.batchPerHost
    if (!iseint(bphIn, { min: 1 })) throw new Error(`opt.batchPerHost 須為正整數:${bphIn}`)
    const batchPerHost = cint(bphIn)

    const gateIn = readKey(rd, 'gate')
    if (gateIn !== undefined && gateIn !== null && !isobj(gateIn)) throw new Error('opt.gate 須為物件')
    const gate = { ...GATE, ...(gateIn || {}) }
    for (const k of ['failRate', 'appErrRate', 'p95Ms', 'nameP95Ms']) {
        if (!isenum(gate[k], { min: 0 })) throw new Error(`opt.gate.${k} 須為非負數:${gate[k]}`)
        gate[k] = cdbl(gate[k])
    }
    if (typeof gate.timeout !== 'string' || !DURATION_RE.test(gate.timeout)) throw new Error(`opt.gate.timeout 須為 k6 之時間格式(如 60s):${gate.timeout}`)

    const labelIn = readKey(rd, 'label')
    const label = labelIn === undefined || labelIn === null || labelIn === '' ? (mode === 'smoke' ? 'smoke' : levels.join('-')) : labelIn
    if (typeof label !== 'string' || chkPath(`${LABEL_PREFIX}${label}`, 'opt.label', { segment: true }) !== '') throw new Error(`opt.label 須為字串且不得含路徑分隔或檔名禁用字元(\\ / : * ? " < > |)與控制字元, 尾端不得為點或空白:${label}`)
    if (label.length > 100) throw new Error(`opt.label 不得超過 100 字元(結果資料夾之路徑長度有上限):${label.length} 字元`)

    const fpPending = readKey(rd, 'fpPending')
    if (fpPending !== undefined && fpPending !== null) {
        //寫入目標: 非字串、空字串、純空白、含 NUL 即拒(wsemi chkPath, 訊息不帶值; dspec §11)
        const msgFpPending = chkPath(fpPending, 'opt.fpPending', { nonBlank: true })
        if (msgFpPending) throw new Error(msgFpPending)
    }

    const procIn = readKey(rd, 'procPorts') ?? {}
    if (!isobj(procIn)) throw new Error('opt.procPorts 須為物件(行程鍵名對埠號)')
    const procPorts = Object.fromEntries(Object.entries(procIn).map(([k, v]) => {
        if (!iseint(v, { use: 'port' })) throw new Error(`opt.procPorts.${k} 須為 1~65535 之整數埠號:${v}`)
        return [k, cint(v)]
    }))

    return { mode, levels, ramp, dur, gap, batchPerHost, gate, label, procPorts }
}
