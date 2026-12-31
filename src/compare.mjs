// 對照:比較兩次 k6 之彙總(summary.json), 輸出前後對照之文字(改善倍數、門檻由 ✗ 轉 ✓ 之項目);
// 分組與計時皆取自兩次之彙總本身; 兩次須為相同參數(相同在線人數、持續時間、情境)才可直接對照
import getOptReader from 'wsemi/src/getOptReader.mjs'
import chkPath from 'wsemi/src/chkPath.mjs'
import chkValue from 'wsemi/src/chkValue.mjs'
import isPlainObj from 'wsemi/src/isPlainObj.mjs'
import { GATE_METRICS } from './config.mjs'
import { namesOf, timersOf, readSummary } from './report.mjs'
import { labelOf, thsOf, g, ms, pad, padL } from './fmt.mjs'


const uniq = (a, b) => [...new Set([...a, ...b])]

//keyOf、isSent, 請求分組之指標鍵與是否有發出(各分組 p95 與門檻兩段共用; 彙總對未發出之分組仍列有次數為 0 之統計與門檻結果)
const keyOf = (n) => `http_req_duration{name:${n}}`
const isSent = (m, n) => g(m, keyOf(n), 'count') > 0

//isNone, 沒有值
const isNone = (v) => v === undefined || v === null || v === ''

//mustNum, 給了而非有限數字(數字字串可)者拋錯
const mustNum = (v, name) => {
    const r = chkValue(v, 'N2', name)
    if (!r.ok) throw new Error(r.msg)
}


/**
 * 改善倍數之文字
 *
 * @param {Number} a 輸入前值，undefined、null、空字串為沒有值
 * @param {Number} b 輸入後值，同上
 * @param {Boolean} [lower=true] 輸入是否數值越小越好(延遲為true、吞吐為false)，預設true
 * @returns {String} 回傳改善、退步或持平之文字，任一值沒有值或為0則回傳-
 * @throws {Error} a或b給了而非有限數字(數字字串可)時拋錯(invalid a: must be a valid number)
 */
export function ratio(a, b, lower = true) {
    if (!isNone(a)) mustNum(a, 'a')
    if (!isNone(b)) mustNum(b, 'b')
    if (!Number(a) || !Number(b)) return '-'
    const r = lower ? a / b : b / a
    if (r >= 1.05) return `${r.toFixed(2)}x 改善`
    if (r <= 0.95) return `${(1 / r).toFixed(2)}x 退步`
    return '持平'
}


/**
 * 比較兩次結果
 *
 * @param {String} fpA 輸入前次summary.json路徑字串；非字串、空字串或含NUL者即拒(invalid fpA: …)；讀不到(保留系統錯誤碼code)、非合法JSON、非一般物件者以固定訊息拋錯(不帶路徑與檔案內容)；metrics非一般物件(含陣列)者拋「彙總內無 metrics…」
 * @param {String} fpB 輸入後次summary.json路徑字串；同上(訊息指名fpB)
 * @param {Object} [opt={}] 輸入設定物件，undefined、null或非一般物件視為未給
 * @param {String} [opt.labA='前'] 輸入前次之標籤字串
 * @param {String} [opt.labB='後'] 輸入後次之標籤字串
 * @param {Object} [opt.labels={}] 輸入請求分組與計時之顯示名稱物件
 * @returns {String} 回傳對照文字
 */
export function buildCompare(fpA, fpB, opt = {}) {
    const rd = getOptReader('w-scan-stress buildCompare', opt)
    const labA = rd.read('labA') || '前'
    const labB = rd.read('labB') || '後'
    const labels = rd.read('labels') || {}
    const msgA = chkPath(fpA, 'fpA')
    if (msgA) throw new Error(msgA)
    const msgB = chkPath(fpB, 'fpB')
    if (msgB) throw new Error(msgB)
    const [A, B] = [[fpA, 'fpA'], [fpB, 'fpB']].map(([fp, name]) => {
        const m = readSummary(fp, name).metrics
        //metrics 須為一般物件(陣列亦拒, 與 k6.mjs 之 gateTriggered 同判準); 訊息只指名參數, 不帶路徑
        if (!isPlainObj(m)) throw new Error(`${name} 指定之彙總內無 metrics(非 k6 之 summary.json?)`)
        return m
    })
    const out = []
    const p = (s = '') => out.push(s)

    p(`${labA}: ${fpA}`)
    p(`${labB}: ${fpB}`)
    p()
    p('=== 整體 ===')
    p(pad('指標', 20) + padL(labA, 12) + padL(labB, 12) + '   對照')
    const rows = [
        ['請求數 req/s', 'http_reqs', 'rate', false, (v) => (v || 0).toFixed(1)],
        ['完成趟數 趟/秒', 'iterations', 'rate', false, (v) => (v || 0).toFixed(3)],
        ['失敗率 %', 'http_req_failed', 'rate', true, (v) => ((v || 0) * 100).toFixed(2)],
        ['內容檢核失敗 %', 'app_errors', 'rate', true, (v) => ((v || 0) * 100).toFixed(2)],
        ['最高同時VU', 'vus_max', 'max', true, (v) => String(v || 0)],
    ]
    for (const [name, k, s, lower, fmt] of rows) {
        const a = g(A, k, s)
        const b = g(B, k, s)
        p(pad(name, 20) + padL(fmt(a), 12) + padL(fmt(b), 12) + '   ' + ratio(a, b, lower))
    }
    for (const s of ['med', 'p(90)', 'p(95)', 'max']) {
        const a = g(A, 'http_req_duration', s)
        const b = g(B, 'http_req_duration', s)
        p(pad('整體延遲 ' + s, 20) + padL(ms(a), 12) + padL(ms(b), 12) + '   ' + ratio(a, b, true))
    }
    for (const t of uniq(timersOf(A), timersOf(B))) {
        for (const s of ['med', 'p(95)', 'max']) {
            const a = g(A, t, s)
            const b = g(B, t, s)
            p(pad(`${labelOf(labels, t) || t} ${s}`, 20) + padL(ms(a), 12) + padL(ms(b), 12) + '   ' + ratio(a, b, true))
        }
    }
    p()

    const names = uniq(namesOf(A), namesOf(B))
    p('=== 各分組 p95 ===')
    p(pad('分組', 20) + padL(labA, 12) + padL(labB, 12) + '   對照')
    for (const n of names) {
        const [av, bv] = [A, B].map((m) => isSent(m, n) ? { p95: g(m, keyOf(n), 'p(95)') } : null) //未發出者為 null
        if (!av && !bv) continue
        if (!av || !bv) {
            p(pad(n, 20) + padL(av ? ms(av.p95) : '(未發出)', 12) + padL(bv ? ms(bv.p95) : '(未發出)', 12) + '   (無法對照)')
            continue
        }
        p(pad(n, 20) + padL(ms(av.p95), 12) + padL(ms(bv.p95), 12) + '   ' + ratio(av.p95, bv.p95, true))
    }
    p()

    p('=== 門檻 ===')
    for (const n of names) {
        const [sa, sb] = [A, B].map((m) => {
            if (!isSent(m, n)) return '(未發出)'
            const th = thsOf(m, keyOf(n))[0]
            return th ? (th[1].ok ? '✓' : '✗') : ''
        })
        if (!sa || !sb || sa === sb) continue //任一方有發出而無門檻結果者, 與兩方狀態相同(含皆未發出)者不列
        let how = '(無法對照)' //任一方未發出者, 不判為改善或退步
        if (sa === '✗' && sb === '✓') how = '<= 已改善'
        if (sa === '✓' && sb === '✗') how = '<= 已退步'
        p(`  ${pad(n, 20)} ${labA}=${sa}  ${labB}=${sb}  ${how}`)
    }
    for (const k of GATE_METRICS) {
        const tb = new Map(thsOf(B, k))
        for (const [t, r] of thsOf(A, k)) {
            if (!tb.has(t)) continue
            p(`  安全閘 ${pad(k + ' ' + t, 34)} ${labA}=${r.ok ? '未觸發' : '觸發'}  ${labB}=${tb.get(t).ok ? '未觸發' : '觸發'}`)
        }
    }
    return out.join('\n')
}
