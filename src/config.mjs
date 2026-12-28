// 全域設定:預設參數與安全閘
// 壓測工具 k6 之取得(下載、校驗、快取)不在此:見 src/ensureBins.mjs 與 bin/manifest.json。
import getOptReader from 'wsemi/src/getOptReader.mjs'
import isPlainObj from 'wsemi/src/isPlainObj.mjs'
import isenum from 'wsemi/src/isenum.mjs'
import iseint from 'wsemi/src/iseint.mjs'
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
const DURATION_DESC = 'a k6 duration string such as \'30s\', \'3m\' or \'1m30s\''
const isDuration = (v) => typeof v === 'string' && DURATION_RE.test(v)

// 結果資料夾名之時間段樣本: label 以「<時間>_<label>」成為一個資料夾名, 以此樣本併上 label 檢查組成之名
const LABEL_PREFIX = '2000-01-01_0000_'

// label 之長度上限(字元): 結果資料夾之路徑長度有上限
const LABEL_MAX = 100


/**
 * 檢核並整理opt之數值類參數(於下載k6、取session之前呼叫)，有誤即拋錯並指出鍵名(訊息為'invalid opt.<鍵>: must be <描述>'，不帶傳入之值)
 *
 * 本函數讀取之鍵皆決定施壓內容、寫入目標或執行方式，一律嚴格讀取：未給(undefined、null)取預設，給了而無效或讀取拋錯即拋錯；opt非一般物件拋'invalid opt: must be a readable object'
 * mode只收'level'、'smoke'；levels、gap、batchPerHost、gate之門檻與procPorts之值收數字與十進位數字字串並轉為數字(布林、'0x10'等不收)；gap超過計時器上限(秒×1000>2147483647)者視為未給而取預設
 *
 * @param {Object} opt 輸入WScanStress之設定物件
 * @param {Function} [rd] 輸入opt之讀取函數(wsemi之getOptReader之回傳)，供呼叫端與本函數共用同一次讀取，預設以opt建立
 * @returns {Object} 回傳{mode,levels,ramp,dur,gap,batchPerHost,gate,label,procPorts}，gate為覆寫後之安全閘與門檻
 */
export function normOpt(opt, rd = getOptReader('w-scan-stress', opt)) {
    const mode = rd.strictEnum('mode', 'level', ['level', 'smoke'])

    //於 check 內複製一次: Array.from 將稀疏陣列之空位轉為 undefined 而被拒, 各元素只讀一次, 檢核之值即使用之值
    let lv = DEFAULTS.levels
    rd.strict('levels', DEFAULTS.levels, (v) => {
        if (!Array.isArray(v)) return false
        lv = Array.from(v)
        return lv.length > 0
    }, 'a non-empty array of positive integers')
    const lvs = lv.map((v, i) => {
        if (!iseint(v, { min: 1 })) throw new Error(`invalid opt.levels[${i}]: must be a positive integer`)
        return cint(v)
    })
    //各級以人數命名輸出資料夾, 重複者會互相覆寫
    const iDup = lvs.findIndex((v, i) => lvs.indexOf(v) !== i)
    if (iDup >= 0) throw new Error(`invalid opt.levels[${iDup}]: must not duplicate an earlier level`)
    //smoke 固定 1 位虛擬使用者: 給了之 levels 照樣檢核(免改回逐級時才發現有誤), 合格者不使用
    const levels = mode === 'smoke' ? [1] : lvs

    const ramp = rd.strict('ramp', DEFAULTS.ramp, isDuration, DURATION_DESC)
    const dur = rd.strict('dur', DEFAULTS.dur, isDuration, DURATION_DESC)

    let gap = rd.strictNum('gap', DEFAULTS.gap, { min: 0 }, 'a non-negative number')
    //超過計時器上限者視為未給(交給計時器會變成極短之等待)
    if (!isenum(gap * 1000, { use: 'timer' })) {
        rd.warn('gap', 'seconds within the timer limit (gap * 1000 <= 2147483647)', `${DEFAULTS.gap}`)
        gap = DEFAULTS.gap
    }

    const batchPerHost = rd.strictInt('batchPerHost', DEFAULTS.batchPerHost, { min: 1 }, 'a positive integer')

    //gate 之子鍵以巢狀讀取; 未知之子鍵即拒(拼錯之門檻若靜默略過, 會以預設門檻施壓而不自知), 訊息只列可用之鍵名
    const gateIn = rd.strict('gate', undefined, isPlainObj, 'a readable object')
    const rg = getOptReader('w-scan-stress', gateIn, { name: 'opt.gate', known: Object.keys(GATE), rejectUnknown: true, nested: true })
    const gate = { ...GATE }
    for (const k of ['failRate', 'appErrRate', 'p95Ms', 'nameP95Ms']) {
        gate[k] = rg.strictNum(k, GATE[k], { min: 0 }, 'a non-negative number')
    }
    gate.timeout = rg.strict('timeout', GATE.timeout, isDuration, DURATION_DESC)

    //label: 未給或空字串取預設(級距相接; 逾長度上限者改為「首級-末級-級數」)
    const labelIn = rd.strict('label', '', (v) => typeof v === 'string', 'a string')
    const labelLv = levels.join('-')
    const labelDef = labelLv.length > LABEL_MAX ? `${levels[0]}-${levels[levels.length - 1]}-${levels.length}` : labelLv
    const label = labelIn === '' ? (mode === 'smoke' ? 'smoke' : labelDef) : labelIn
    if (chkPath(`${LABEL_PREFIX}${label}`, 'opt.label', { segment: true }) !== '') throw new Error('invalid opt.label: must be a single folder name without path separators, reserved characters, control characters or a trailing dot or space')
    //結果資料夾之路徑長度有上限
    if (label.length > LABEL_MAX) throw new Error(`invalid opt.label: must be at most ${LABEL_MAX} characters`)

    //寫入目標: 非字串、空字串、純空白、含 NUL 即拒(wsemi chkPath, 訊息不帶值; dspec §11)
    rd.strictPath('fpPending', undefined, { nonBlank: true })

    const procIn = rd.strict('procPorts', {}, isPlainObj, 'a readable object')
    let procEntries = []
    try {
        procEntries = Object.entries(procIn)
    }
    catch {
        throw new Error('invalid opt.procPorts: must be a readable object')
    }
    //鍵 __proto__ 於其後以鍵名存取之處為原型而非資料, 不收; 其他鍵名(含 constructor 等)皆可
    if (procEntries.some(([k]) => k === '__proto__')) throw new Error('invalid opt.procPorts: must not have a key named __proto__')
    const procPorts = Object.fromEntries(procEntries.map(([k, v]) => {
        if (!iseint(v, { use: 'port' })) throw new Error(`invalid opt.procPorts.${k}: must be an integer from 1 to 65535`)
        return [k, cint(v)]
    }))

    return { mode, levels, ramp, dur, gap, batchPerHost, gate, label, procPorts }
}
