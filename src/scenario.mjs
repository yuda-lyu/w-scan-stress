// 情境(scenario)與 session:使用方傳入之請求動線, 格式見 k6Scenario.js 之說明; 本模組檢查其格式、摘要其內容,
// 並處理 session: 遮蔽日誌與 meta 中 session 之值、釋放 session(釋放失敗不遮蓋呼叫端之錯誤, 也不遺失 session)
import { basename } from 'node:path'
import isPlainObj from 'wsemi/src/isPlainObj.mjs'
import isb64 from 'wsemi/src/isb64.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import fsExists from 'wsemi/src/fsExists.mjs'
import fsReadText from 'wsemi/src/fsReadText.mjs'
import fsWriteTextAtomic from 'wsemi/src/fsWriteTextAtomic.mjs'
import genDiagStreamMasker from 'wsemi/src/genDiagStreamMasker.mjs'
import getErrorMessage from 'wsemi/src/getErrorMessage.mjs'
import { RESERVED_METRICS } from './config.mjs'


// k6 之 b64decode(標準編碼)接受之字串: 4 字元一組, 末組可為 2 字元加 == 或 3 字元加 =, 空字串亦可; 即 wsemi 之 isb64(v, { padded: true })(非字串回傳 false)
const isB64 = (v) => isb64(v, { padded: true })
const B64_DESC = 'a base64 string (standard alphabet with = padding)'
const isNum = (v, min) => typeof v === 'number' && Number.isFinite(v) && v >= min
const isPosInt = (v) => Number.isInteger(v) && v > 0

// 陣列之各索引皆須檢核: Array.from 將稀疏陣列之空位轉為 undefined, 避免 forEach、every 跳過空位而於序列化後變成 null
const dense = (a) => Array.from(a)

// equals 須可序列化且可用 === 比較: 字串、有限數字、布林或 null(undefined 於序列化時消失, 缺值會變成「缺少的欄位等於缺值」而通過)
const isEq = (v) => v === null || typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))


//codeOf, 錯誤物件(wsemi 檔案函數結果之 error、瀏覽器介面之錯誤等)所帶之錯誤碼(非空字串), 無則 ''; 只讀一次, 讀取即拋錯(存取器、已撤銷之 Proxy)亦為 '', 不使錯誤處理途中再拋錯
export const codeOf = (e) => {
    try {
        const code = e && typeof e === 'object' ? e.code : ''
        return isestr(code) ? code : ''
    }
    catch {
        return ''
    }
}


//fixedMsgOf, 錯誤物件之訊息為wsemi之固定說明(以「invalid <參數>: 」起首, 不含路徑)者回其訊息, 其餘(Node原生訊息含路徑)回''; 讀取即拋錯者亦為''
const fixedMsgOf = (e) => {
    try {
        const m = e.message
        return isestr(m) && /^invalid [^\s:]+: /.test(m) ? m : ''
    }
    catch {
        return ''
    }
}


/**
 * 由wsemi檔案函數(fsWriteTextAtomic、fsReadText、fsDeleteFileSafe)結果之error取失敗原因
 *
 * error為字串(wsemi之固定說明)時用其原文，為帶錯誤碼之Error時用其訊息(限wsemi之固定說明，如目標為資料夾)或其錯誤碼，無錯誤碼則用fallback；不帶路徑(規範V20)。寫入、讀取之錯誤訊息(writeError、readError)與刪除之記錄訊息共用
 *
 * @param {*} e 輸入wsemi結果之error(字串或Error)
 * @param {String} [fallback='寫入失敗'] 輸入無錯誤碼時之原因字串，預設'寫入失敗'
 * @returns {String} 回傳原因字串
 */
export function errReason(e, fallback = '寫入失敗') {
    if (typeof e === 'string') return e
    const code = codeOf(e)
    return (code && fixedMsgOf(e)) || code || fallback
}


/**
 * 由原子寫入(wsemi fsWriteTextAtomic)之失敗原因組出錯誤訊息
 *
 * 訊息為「無法寫入 <目標>: <原因>」, 不帶路徑(規範 V20); 原因依 errReason(字串原文、固定說明、錯誤碼, 皆無則「寫入失敗」); 錯誤碼保留於回傳錯誤之 code
 *
 * @param {String} what 輸入寫入目標之名稱字串(如'meta.json')
 * @param {*} e 輸入wsemi寫入結果之error(字串或Error)
 * @returns {Error} 回傳帶訊息與code(code有值時)之錯誤物件
 */
export function writeError(what, e) {
    const err = new Error(`無法寫入 ${what}: ${errReason(e)}`)
    const code = typeof e === 'string' ? '' : codeOf(e)
    if (code) err.code = code
    return err
}


/**
 * 由讀檔(wsemi fsReadText)之失敗原因組出錯誤訊息
 *
 * 訊息為「無法讀取 <目標>: <原因>」, 不帶路徑(規範 V20); 原因依 errReason(字串原文、固定說明、錯誤碼, 皆無則「讀取失敗」); 錯誤碼保留於回傳錯誤之 code
 *
 * @param {String} what 輸入讀取目標之名稱字串(如'k6.log')
 * @param {*} e 輸入wsemi讀取結果之error(字串或Error)
 * @returns {Error} 回傳帶訊息與code(code有值時)之錯誤物件
 */
export function readError(what, e) {
    const err = new Error(`無法讀取 ${what}: ${errReason(e, '讀取失敗')}`)
    const code = typeof e === 'string' ? '' : codeOf(e)
    if (code) err.code = code
    return err
}


/**
 * 檢查情境之格式，有誤即拋錯(於施壓前檢查，不做白工)
 *
 * 凡k6Scenario.js讀取之欄位皆須檢查，否則錯誤只會在施壓開始後於k6內以執行期例外出現；
 * 訊息為'invalid <位置>: must …'(規範V19)，位置以索引與鍵名指出，例如'invalid phases[0].steps[0][1].url: must be a non-empty string'，不帶傳入之值
 *
 * @param {Object} sc 輸入情境物件{bodies,bodiesPerVu,phases}
 * @returns {Object} 回傳原情境物件
 */
export function validateScenario(sc) {
    if (!isPlainObj(sc)) throw new Error('invalid scenario: must be an object')
    if (!Array.isArray(sc.phases) || sc.phases.length === 0) throw new Error('invalid phases: must be a non-empty array')
    if (sc.bodies !== undefined && !isPlainObj(sc.bodies)) throw new Error('invalid bodies: must be an object')
    if (sc.bodiesPerVu !== undefined && !isPlainObj(sc.bodiesPerVu)) throw new Error('invalid bodiesPerVu: must be an object')
    const bodies = sc.bodies || {}
    const bodiesPerVu = sc.bodiesPerVu || {}
    for (const k of Object.keys(bodies)) {
        if (!isB64(bodies[k])) throw new Error(`invalid bodies.${k}: must be ${B64_DESC}`)
    }
    for (const k of Object.keys(bodiesPerVu)) {
        if (!Array.isArray(bodiesPerVu[k]) || bodiesPerVu[k].length === 0) throw new Error(`invalid bodiesPerVu.${k}: must be a non-empty array`)
        dense(bodiesPerVu[k]).forEach((b, i) => {
            if (!isB64(b)) throw new Error(`invalid bodiesPerVu.${k}[${i}]: must be ${B64_DESC}`)
        })
    }
    const ckReq = (r, where) => {
        if (!isPlainObj(r)) throw new Error(`invalid ${where}: must be a request object`)
        if (typeof r.name !== 'string' || !/^[\w.:-]+$/.test(r.name) || r.name === '__proto__') throw new Error(`invalid ${where}.name: must be a non-empty string of letters, digits, underscores, dots, colons or hyphens other than '__proto__'`)
        if (typeof r.url !== 'string' || !r.url) throw new Error(`invalid ${where}.url: must be a non-empty string`)
        if (r.method !== undefined && !(typeof r.method === 'string' && /^[A-Za-z][\w-]*$/.test(r.method))) throw new Error(`invalid ${where}.method: must be a string of letters, digits, underscores or hyphens starting with a letter`)
        if (r.headers !== undefined && !isPlainObj(r.headers)) throw new Error(`invalid ${where}.headers: must be an object`)
        if (r.body !== undefined && r.body !== null) {
            if (!isPlainObj(r.body)) throw new Error(`invalid ${where}.body: must be an object with ref, refPerVu or text`)
            if (r.body.ref !== undefined && !Object.hasOwn(bodies, r.body.ref)) throw new Error(`invalid ${where}.body.ref: must be a key of bodies`)
            if (r.body.refPerVu !== undefined && !Object.hasOwn(bodiesPerVu, r.body.refPerVu)) throw new Error(`invalid ${where}.body.refPerVu: must be a key of bodiesPerVu`)
            if (r.body.text !== undefined && typeof r.body.text !== 'string') throw new Error(`invalid ${where}.body.text: must be a string`)
        }
        const c = r.check
        if (c !== undefined && c !== null) {
            if (!isPlainObj(c)) throw new Error(`invalid ${where}.check: must be an object`)
            if (c.status !== undefined && !(Array.isArray(c.status) && c.status.length > 0 && dense(c.status).every(Number.isInteger))) throw new Error(`invalid ${where}.check.status: must be a non-empty array of integers`)
            if (c.header !== undefined) {
                if (!(isPlainObj(c.header) && typeof c.header.name === 'string' && c.header.name)) throw new Error(`invalid ${where}.check.header: must be an object whose name is a non-empty string`)
                if (typeof c.header.equals !== 'string') throw new Error(`invalid ${where}.check.header.equals: must be a string`)
            }
            if (c.json !== undefined) {
                if (!Array.isArray(c.json)) throw new Error(`invalid ${where}.check.json: must be an array`)
                dense(c.json).forEach((q, i) => {
                    if (!isPlainObj(q) || typeof q.path !== 'string' || !q.path) throw new Error(`invalid ${where}.check.json[${i}]: must be an object whose path is a non-empty string`)
                    if (!isEq(q.equals)) throw new Error(`invalid ${where}.check.json[${i}].equals: must be a string, a finite number, a boolean or null`)
                })
            }
        }
    }
    dense(sc.phases).forEach((ph, i) => {
        const where = `phases[${i}]`
        if (!isPlainObj(ph)) throw new Error(`invalid ${where}: must be an object`)
        if (ph.name !== undefined && typeof ph.name !== 'string') throw new Error(`invalid ${where}.name: must be a string`)
        if (ph.kind === 'requests') {
            if (!Array.isArray(ph.steps) || ph.steps.length === 0) throw new Error(`invalid ${where}.steps: must be a non-empty array`)
            if (ph.timer !== undefined) {
                if (typeof ph.timer !== 'string' || !/^[a-zA-Z_]\w*$/.test(ph.timer)) throw new Error(`invalid ${where}.timer: must be a string of letters, digits or underscores not starting with a digit`)
                if (RESERVED_METRICS.includes(ph.timer) || ph.timer === '__proto__') throw new Error(`invalid ${where}.timer: must not be a k6 built-in metric name, 'app_errors' or '__proto__'`)
                if (/_ok$/.test(ph.timer)) throw new Error(`invalid ${where}.timer: must not end with '_ok'`)
            }
            dense(ph.steps).forEach((st, j) => {
                if (!Array.isArray(st)) throw new Error(`invalid ${where}.steps[${j}]: must be an array of requests`)
                dense(st).forEach((r, k) => ckReq(r, `${where}.steps[${j}][${k}]`))
            })
        }
        else if (ph.kind === 'stay') {
            if (!isPosInt(ph.sec)) throw new Error(`invalid ${where}.sec: must be a positive integer (seconds)`)
            if (!Array.isArray(ph.ticks)) throw new Error(`invalid ${where}.ticks: must be an array`)
            dense(ph.ticks).forEach((tk, j) => {
                if (!isPlainObj(tk)) throw new Error(`invalid ${where}.ticks[${j}]: must be an object`)
                if (!isPosInt(tk.every)) throw new Error(`invalid ${where}.ticks[${j}].every: must be a positive integer (seconds)`)
                if (!Array.isArray(tk.reqs)) throw new Error(`invalid ${where}.ticks[${j}].reqs: must be an array of requests`)
                dense(tk.reqs).forEach((r, k) => ckReq(r, `${where}.ticks[${j}].reqs[${k}]`))
            })
        }
        else if (ph.kind === 'sleep') {
            if (!isNum(ph.sec, 0)) throw new Error(`invalid ${where}.sec: must be a non-negative number (seconds)`)
        }
        else {
            throw new Error(`invalid ${where}.kind: must be one of 'requests', 'stay', 'sleep'`)
        }
    })
    return sc
}


/**
 * 摘要情境：各階段之種類、名稱、計時與請求數，以及全部分組名稱與計時名稱
 *
 * @param {Object} sc 輸入情境物件
 * @returns {Object} 回傳{phases:[{kind,name,timer,nReqs}],names,timers}
 */
export function summarizeScenario(sc) {
    const names = new Set()
    const timers = []
    const phases = sc.phases.map((ph) => {
        let reqs = []
        if (ph.kind === 'requests') reqs = ph.steps.flat()
        if (ph.kind === 'stay') reqs = ph.ticks.flatMap((tk) => tk.reqs)
        reqs.forEach((r) => names.add(r.name))
        if (ph.timer) timers.push(ph.timer)
        return { kind: ph.kind, name: ph.name || '', timer: ph.timer || '', nReqs: reqs.length }
    })
    return { phases, names: [...names], timers }
}


// {{鍵}} 之寫法: 鍵名為大括號以外之任意字元(前後空白不修剪); 須與 k6Scenario.js 之 fill 一致
const VAR_RE = /\{\{([^{}]+)\}\}/g


/**
 * 計算情境所引用({{鍵}})而有session未提供之鍵名個數(只認session之自有鍵)，此類引用於請求中維持原字面
 *
 * 只看會代入之處：各請求之url、headers之值與body.text
 *
 * @param {Array} sessions 輸入session物件陣列
 * @param {Object} sc 輸入情境物件(已由validateScenario檢查)
 * @returns {Number} 回傳不重複之鍵名個數
 */
export function countMissingKeys(sessions, sc) {
    const keys = new Set()
    const reqs = sc.phases.flatMap((ph) => ph.kind === 'requests' ? ph.steps.flat() : (ph.kind === 'stay' ? ph.ticks.flatMap((tk) => tk.reqs) : []))
    for (const r of reqs) {
        for (const s of [r.url, ...Object.values(r.headers || {}), r.body ? r.body.text : undefined]) {
            if (typeof s === 'string') for (const m of s.matchAll(VAR_RE)) keys.add(m[1])
        }
    }
    return [...keys].filter((k) => !sessions.every((ss) => Object.hasOwn(ss, k))).length
}


/**
 * session之序列化：同JSON.stringify，惟BigInt以十進位數字之字串寫出(JSON無BigInt；代入請求時與String(值)相同)
 *
 * @param {*} v 輸入任意值
 * @returns {String} 回傳JSON字串
 */
export function stringifySessions(v) {
    return JSON.stringify(v, (k, x) => typeof x === 'bigint' ? String(x) : x)
}


/**
 * 由各session取出須遮蔽之值與其變數名：字串，以及數值(含BigInt)代入請求時之字串形式，長度8以上者；物件、陣列、布林不列入
 *
 * @param {Array} sessions 輸入session物件陣列
 * @returns {Array} 回傳[{key,value}]，依值之長度由長至短
 */
export function collectSecrets(sessions) {
    const out = []
    const seen = new Set()
    for (const ss of sessions || []) {
        for (const [k, x] of Object.entries(ss || {})) {
            const v = typeof x === 'number' || typeof x === 'bigint' ? String(x) : x
            if (typeof v === 'string' && v.length >= 8 && !seen.has(v)) {
                seen.add(v)
                out.push({ key: k, value: v })
            }
        }
    }
    return out.sort((a, b) => b.value.length - a.value.length)
}


/**
 * 建立session值之串流遮罩器(wsemi之genDiagStreamMasker)：值(含JSON一、兩層跳脫形)改為<變數名>
 *
 * 只遮已登錄之session值(credPatterns為false，不依憑證樣式另遮其他文字)；變數名超過62字元或含控制字元者，該值改為***
 *
 * @param {Array} secrets 輸入collectSecrets之結果
 * @returns {Object} 回傳{push,flush}，push(chunk)回傳此時可交出之已遮蔽文字，flush()回傳其餘
 */
export function genSessionMasker(secrets) {
    return genDiagStreamMasker(secrets.map(({ key, value }) => ({ value, label: `<${key}>` })), { credPatterns: false })
}


// 以同一遮罩器逐段遮蔽整段文字(push 加 flush; flush 後重設, 可重複使用)
const maskBy = (sm, text) => sm.push(String(text)) + sm.flush()


/**
 * 遮蔽文字中之session值為<變數名>
 *
 * @param {String} text 輸入文字
 * @param {Array} secrets 輸入collectSecrets之結果
 * @returns {String} 回傳遮蔽後之文字
 */
export function maskSecrets(text, secrets) {
    return maskBy(genSessionMasker(secrets), text)
}


/**
 * 取值之JSON表示(Date為ISO字串，Buffer與帶toJSON者依其結果)並遞迴遮蔽其中各字串(含鍵名)、數值與BigInt之session值，供序列化前使用
 *
 * 先遮蔽再序列化，使佔位符與原值中需跳脫之字元(引號、反斜線)由JSON.stringify統一處理；對已序列化之JSON字串做字串替換，則會漏掉已跳脫之值，也可能寫出非法JSON
 *
 * 數值與BigInt以其文字形式比對，含session值者改為遮蔽後之文字，不含者維持原值
 *
 * @param {*} v 輸入任意值
 * @param {Array} secrets 輸入collectSecrets之結果
 * @returns {*} 回傳遮蔽後之複本，無JSON表示者(如undefined、函數)回傳undefined
 * @throws {Error} 無法轉為JSON者(循環參照、不含session值之BigInt、toJSON或取值拋錯)拋原錯誤
 */
export function maskDeep(v, secrets) {
    const sm = genSessionMasker(secrets)
    const maskNum = (x) => {
        const t = String(x)
        const m = maskBy(sm, t)
        return m === t ? x : m
    }
    const walk = (x) => {
        if (typeof x === 'string') return maskBy(sm, x)
        if (typeof x === 'number') return maskNum(x)
        if (Array.isArray(x)) return x.map(walk)
        if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, y]) => [maskBy(sm, k), walk(y)]))
        return x
    }
    const s = JSON.stringify(v, (k, x) => typeof x === 'bigint' ? maskNum(x) : x) //BigInt 無 JSON 表示, 於序列化時遮蔽
    return s === undefined ? undefined : walk(JSON.parse(s))
}


/**
 * 遮蔽檔案內容中之session值(原子改寫: 先寫同夾暫存檔再改名取代，不就地改寫)，檔案不存在則略過
 *
 * 無須遮蔽者不改寫；讀取或寫入失敗即拋錯(不靜默：檔案內容可能仍含session之值)，訊息為「無法讀取(寫入) <檔名>: <原因>」，不帶路徑，錯誤碼保留於code；寫入失敗時原檔維持原內容、不留暫存檔
 *
 * @param {String} fp 輸入檔案路徑字串
 * @param {Array} secrets 輸入collectSecrets之結果
 * @returns {Boolean} 回傳是否有改寫布林值
 */
export function maskFile(fp, secrets) {
    if (!fsExists(fp)) return false
    const r = fsReadText(fp)
    if (r.error) throw readError(basename(fp), r.error)
    const m = maskSecrets(r.success, secrets)
    if (m === r.success) return false
    const w = fsWriteTextAtomic(fp, m)
    if (w.error) throw writeError(basename(fp), w.error)
    return true
}


/**
 * 釋放session，回傳未能釋放者
 *
 * releaseFn須回傳未能釋放者之陣列(全部釋放則為空陣列)；拋錯或回傳非陣列(含未回傳值)時，視為全部未能釋放：不遮蓋呼叫端之原始錯誤，也不遺失session，使其留於pending檔供另行處理
 *
 * @param {Function} releaseFn 輸入釋放session之函數，即opt.releaseSessions
 * @param {Array} sessions 輸入session物件陣列
 * @param {Array} secrets 輸入collectSecrets之結果，用於遮蔽訊息中session之值
 * @param {Function} log 輸入訊息輸出函數
 * @returns {Promise} 回傳Promise，resolve回傳未能釋放之session陣列，不會reject
 */
export async function releaseAll(releaseFn, sessions, secrets, log) {
    try {
        const r = await releaseFn(sessions)
        if (Array.isArray(r)) return r
        log('invalid opt.releaseSessions: must return an array of the sessions not released (empty if all released), treating all as not released')
    }
    catch (err) {
        //先遮蔽再取首列: 含換行之 session 值若先取首列會露出其首列
        log(`opt.releaseSessions 拋錯, 視為全部未能釋放: ${maskSecrets(getErrorMessage(err), secrets).split('\n')[0]}`)
    }
    return sessions
}
