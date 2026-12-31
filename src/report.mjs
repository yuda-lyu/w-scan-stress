// 文字報告:萃取 k6 之彙總(summary.json)與各級之資源記錄(sys.json), 整理為各級總覽、計時、各請求分組 p95 對照與各級明細;
// 分組、計時與行程皆取自結果本身, 顯示名稱取 meta.json 之 labels(使用方注入); 給 k6.log 會統計失敗請求(Request Failed)之型態與逐秒分佈
import fs from 'node:fs'
import path from 'node:path'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import fsReadJson from 'wsemi/src/fsReadJson.mjs'
import fsReadText from 'wsemi/src/fsReadText.mjs'
import fsExists from 'wsemi/src/fsExists.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import isPlainObj from 'wsemi/src/isPlainObj.mjs'
import chkPath from 'wsemi/src/chkPath.mjs'
import { GATE_METRICS } from './config.mjs'
import { readError } from './scenario.mjs'
import { listSnapErrors } from './procStat.mjs'
import { own, isNum, objOf, labelOf, thsOf, g, ms, pad, padL } from './fmt.mjs'


const pct = (v) => ((v || 0) * 100).toFixed(2) + '%'

//mustObj, 必須參數須為一般物件, 否則以固定訊息拋錯
const mustObj = (v, name) => {
    if (!isPlainObj(v)) throw new Error(`invalid ${name}: must be an object`)
}

//isNone, 沒有值
const isNone = (v) => v === undefined || v === null || v === ''

//arrOf, 陣列原樣回傳, 其餘(結果檔內容不符格式)回空陣列
const arrOf = (v) => Array.isArray(v) ? v : []

//isProcSnap, 是否為 snapProcs 之結果: 各行程為 null、{ error } 或帶數字之 memMb、cpuSec 者
const isProcSnap = (v) => isPlainObj(v) && Object.values(v).every((x) => x === null || (isPlainObj(x) && (typeof x.error === 'string' || (isNum(x.memMb) && isNum(x.cpuSec)))))

//isSys, 是否為合於格式之資源記錄(sys.json)
const isSys = (v) => isPlainObj(v) && isNum(v.sec) && Array.isArray(v.samples) && v.samples.every((s) => isPlainObj(s) && isNum(s.cpu)) && isProcSnap(v.procBefore) && isProcSnap(v.procAfter)

//isPhaseMeta, 是否為合於格式之階段摘要: kind 為非空文字, name、nReqs 可省略
const isPhaseMeta = (v) => isPlainObj(v) && isestr(v.kind) && (isNone(v.name) || typeof v.name === 'string') && (v.nReqs === undefined || v.nReqs === null || isNum(v.nReqs))

//isScenarioMeta, 是否為合於格式之情境摘要(meta.json 之 scenario)
const isScenarioMeta = (v) => isPlainObj(v) && Array.isArray(v.phases) && v.phases.every(isPhaseMeta) && Array.isArray(v.names) && v.names.every((n) => typeof n === 'string')


/**
 * 讀一份彙總(summary.json)並檢核內容
 *
 * 讀不到、非合法JSON、非一般物件各以固定訊息拋錯(指名參數名, 不帶路徑與檔案內容, 規範V20); 系統錯誤碼保留於錯誤物件之code
 *
 * @param {String} fp 輸入彙總檔之路徑字串
 * @param {String} name 輸入參數名稱字串(用於訊息, 如'fpIn'、'fpA')
 * @returns {Object} 回傳彙總內容物件
 */
export function readSummary(fp, name) {
    const msg = chkPath(fp, 'fp')
    if (msg) throw new Error(msg)
    if (typeof name !== 'string' || !name) throw new Error('invalid name: must be a non-empty string')
    const r = fsReadJson(fp)
    if (r.error) {
        if (r.error.name === 'SyntaxError') throw new Error(`無法解析 ${name} 指定之彙總: 非合法之 JSON`)
        const code = r.error.code
        throw Object.assign(new Error(`無法讀取 ${name} 指定之彙總: ${code || '讀取失敗'}`), code ? { code } : {})
    }
    if (!isPlainObj(r.success)) throw new Error(`${name} 指定之彙總內容非物件(非 k6 之 summary.json?)`)
    return r.success
}


/**
 * 讀一級之結果(summary.json、sys.json、k6.log)
 *
 * @param {String} fd 輸入該級之資料夾路徑字串
 * @returns {Object|null} 回傳{fd,data,m,sys,fpLog}，無summary.json或其內容損毀(如k6被中斷而寫入不完整)則回傳null；metrics非一般物件者m為空物件；sys.json損毀或內容不合格式(samples非陣列、元素非物件、必要欄位非數值等)視為無資源記錄(sys為null)
 */
export function loadLevel(fd) {
    const msg = chkPath(fd, 'fd')
    if (msg) throw new Error(msg)
    const data = fsReadJson(path.join(fd, 'summary.json')).success //讀不到或無法解析者無 success
    if (!isPlainObj(data)) return null //陣列、null、字串、數值皆非彙總
    const sys = fsReadJson(path.join(fd, 'sys.json')).success
    const fpLog = path.join(fd, 'k6.log')
    return { fd, data, m: objOf(data.metrics), sys: isSys(sys) ? sys : null, fpLog: fsExists(fpLog) ? fpLog : '' }
}


/**
 * 彙總中之請求分組名稱(http_req_duration{name:<分組>}，依出現順序)
 *
 * @param {Object} m 輸入彙總之metrics物件
 * @returns {Array} 回傳分組名稱陣列
 */
export function namesOf(m) {
    mustObj(m, 'm')
    return Object.keys(m).map((k) => /^http_req_duration\{name:(.+)\}$/.exec(k)).filter(Boolean).map((r) => r[1])
}


/**
 * 彙總中之計時名稱(有<計時>_ok之Trend)
 *
 * @param {Object} m 輸入彙總之metrics物件
 * @returns {Array} 回傳計時名稱陣列
 */
export function timersOf(m) {
    mustObj(m, 'm')
    return Object.keys(m).filter((k) => isPlainObj(own(m, `${k}_ok`)) && g(m, k, 'count') !== null)
}


/**
 * 彙總中失敗之檢核(遞迴走訪root_group之各group)
 *
 * @param {Object} data 輸入彙總物件，undefined、null、空字串為沒有彙總
 * @returns {Array} 回傳[{group,name,passes,fails}]，只列fails大於0者，沒有彙總則回傳空陣列
 * @throws {Error} data給了而非一般物件時拋錯(invalid data: must be an object)
 */
export function failedChecks(data) {
    if (isNone(data)) return []
    mustObj(data, 'data')
    const out = []
    const walk = (grp, prefix) => {
        if (!isPlainObj(grp)) return
        const gname = grp.name ? (prefix ? `${prefix}/${grp.name}` : grp.name) : prefix
        for (const c of arrOf(grp.checks)) {
            if (isPlainObj(c) && c.fails > 0) out.push({ group: gname, name: c.name, passes: c.passes, fails: c.fails })
        }
        for (const sub of arrOf(grp.groups)) walk(sub, gname)
    }
    walk(data.root_group, '')
    return out
}


/**
 * 由k6.log統計失敗請求之筆數、型態與逐秒分佈
 *
 * @param {String} fpLog 輸入k6.log路徑字串，undefined、null、空字串為沒有檔案；給了而非字串或含NUL者拋錯(invalid fpLog: …)
 * @returns {Object|null} 回傳{n,first,kp,kinds}，無檔案則回傳null；有項目而讀取失敗(如為資料夾、無權限)者拋「無法讀取 k6.log: <錯誤碼>」(不帶路徑，保留code)
 */
export function failStat(fpLog) {
    if (isNone(fpLog)) return null
    const msg = chkPath(fpLog, 'fpLog')
    if (msg) throw new Error(msg)
    if (!fsExists(fpLog)) return null
    const rLog = fsReadText(fpLog)
    if (rLog.error) throw readError('k6.log', rLog.error)
    const lines = rLog.success.replace(/\r/g, '\n').split('\n')
    let cur = ''
    let curVu = ''
    const kp = new Map() //以日誌內之文字為鍵, 不用一般物件(會讀到 constructor 等繼承之成員)
    let n = 0
    let first = ''
    const kinds = new Map()
    for (const ln of lines) {
        const mp = /users\s+\[.*?\]\s+(\d+\/\d+) VUs\s+(\S+)\//.exec(ln)
        if (mp) {
            curVu = mp[1]
            cur = mp[2]
            continue
        }
        if (ln.indexOf('Request Failed') >= 0) {
            n++
            if (!first) first = cur ? cur + ' (' + curVu + ' VUs)' : '(進度行之前)'
            kp.set(cur, (kp.get(cur) || 0) + 1)
            //型態: 取 error="…"(內含跳脫之引號), 網址與位址歸一, 只留錯誤本身
            const mk = /error="((?:[^"\\]|\\.)*)"/.exec(ln)
            const kind = mk ? mk[1].replace(/\\"[^"\\]*\\"/g, '<網址>').replace(/\d+\.\d+\.\d+\.\d+:\d+/g, '<位址>').slice(0, 140) : '(未知)'
            kinds.set(kind, (kinds.get(kind) || 0) + 1)
        }
    }
    return { n, first, kp: Object.fromEntries(kp), kinds: Object.fromEntries(kinds) }
}


/**
 * 行程於該級期間之平均處理器使用率(以單一核心為100%)
 *
 * @param {Object} sys 輸入該級之資源記錄，undefined、null、空字串為沒有記錄
 * @param {String} k 輸入行程鍵名，undefined、null、空字串為沒有鍵名
 * @returns {Number|null} 回傳使用率(%)，取不到則回傳null
 * @throws {Error} sys給了而非一般物件，或k給了而非字串時拋錯(invalid sys: must be an object、invalid k: must be a string)
 */
export function cpuOf(sys, k) {
    if (!isNone(sys)) mustObj(sys, 'sys')
    if (!isNone(k) && typeof k !== 'string') throw new Error('invalid k: must be a string')
    if (isNone(sys)) return null
    const a = own(sys.procBefore, k)
    const b = own(sys.procAfter, k)
    if (!a || !b || a.error || b.error || a.pid !== b.pid) return null
    if (!(sys.sec > 0)) return null
    return Math.round((b.cpuSec - a.cpuSec) / sys.sec * 100)
}


const cpuTxt = (sys, k) => {
    const v = cpuOf(sys, k)
    return v === null ? '-' : `${v}%`
}
const memTxt = (sys, k) => {
    const a = own(sys.procBefore, k)
    const b = own(sys.procAfter, k)
    if (!a || !b || a.error || b.error) return '-'
    return `${a.memMb}→${b.memMb}`
}
const sysCpuTxt = (sys) => {
    if (!sys || sys.samples.length === 0) return '-'
    const cs = sys.samples.map((s) => s.cpu)
    const avg = Math.round(cs.reduce((a, b) => a + b, 0) / cs.length)
    return `${avg}%/${Math.max(...cs)}%`
}


/**
 * 產製文字報告
 *
 * @param {String} fpIn 輸入結果資料夾(含smoke或vusNNN子資料夾，即WScanStress之fdRun)或單一summary.json之路徑字串；非字串、空字串或含NUL者即拒(invalid fpIn: …)；取不到狀態(如不存在)者拋「無法讀取 fpIn 指定之結果: <錯誤碼>」(保留code)；單一summary.json讀不到、非合法JSON、非一般物件者以固定訊息拋錯(不帶路徑與檔案內容)；結果資料夾之meta.json損毀或非物件時不拋錯，於報告加一列註記(參數、情境、測試機與各行程欄從缺，✗以預設門檻標示)；僅其scenario不合格式者加註而只有情境從缺
 * @param {Object} [opt={}] 輸入設定物件，undefined、null或非一般物件視為未給
 * @param {String} [opt.fpLog=''] 輸入fpIn為單一summary.json時之k6.log路徑字串
 * @param {Object} [opt.labels] 輸入顯示名稱物件，預設取meta.json之labels
 * @returns {String} 回傳報告文字
 */
export function buildReport(fpIn, opt = {}) {
    const rd = getOptReader('w-scan-stress buildReport', opt)
    const msgFpIn = chkPath(fpIn, 'fpIn')
    if (msgFpIn) throw new Error(msgFpIn)
    const out = []
    const p = (s = '') => out.push(s)
    //statSync 之失敗(如路徑不存在)包為固定訊息並保留code, 不帶Node原生訊息之路徑(規範V20)
    let isFile = false
    try {
        isFile = fs.statSync(fpIn).isFile()
    }
    catch (err) {
        const code = err && err.code ? err.code : ''
        throw Object.assign(new Error(`無法讀取 fpIn 指定之結果: ${code || '讀取失敗'}`), code ? { code } : {})
    }
    const fpMeta = isFile ? '' : path.join(fpIn, 'meta.json')
    let meta = {}
    let metaBad = false
    if (fpMeta && fsExists(fpMeta)) {
        const r = fsReadJson(fpMeta)
        if (!r.error && isPlainObj(r.success)) meta = r.success
        else metaBad = true
    }
    const labels = rd.read('labels') || objOf(meta.labels)
    const lbOf = (k) => labelOf(labels, k)
    const lb = (k) => lbOf(k) ? `${k}(${lbOf(k)})` : k
    const procs = Object.keys(objOf(meta.procPorts))
    //scenario 不合格式者(如被 opt.meta 之同名鍵覆寫)視同損毀: 加註, 其餘照常
    const hasSc = meta.scenario !== undefined && meta.scenario !== null
    const sc = isScenarioMeta(meta.scenario) ? meta.scenario : null
    const order = sc ? sc.names : []
    const sortNames = (ns) => [...new Set([...order.filter((n) => ns.includes(n)), ...ns])] //依情境之順序, 其後為彙總中另有者

    //detail, 一級之明細
    const detail = (L, title) => {
        const m = L.m
        p(`--- ${title} ---`)
        p('  請求總數      : ' + (g(m, 'http_reqs', 'count') || 0) + '  ( ' + (g(m, 'http_reqs', 'rate') || 0).toFixed(1) + ' req/s )')
        p('  完成趟數      : ' + (g(m, 'iterations', 'count') || 0) + '  ( ' + (g(m, 'iterations', 'rate') || 0).toFixed(3) + ' 趟/秒 )')
        p('  失敗率        : ' + pct(g(m, 'http_req_failed', 'rate')) + '   內容檢核失敗: ' + pct(g(m, 'app_errors', 'rate')))
        p('  checks 通過率 : ' + pct(g(m, 'checks', 'rate')) + ' ( ' + (g(m, 'checks', 'passes') || 0) + ' / ' + ((g(m, 'checks', 'passes') || 0) + (g(m, 'checks', 'fails') || 0)) + ' )')
        p('  最高同時VU    : ' + (g(m, 'vus_max', 'max') || g(m, 'vus', 'max') || 0))
        p('  收到資料      : ' + ((g(m, 'data_received', 'count') || 0) / 1024 / 1024).toFixed(1) + ' MB')
        p('  整體延遲      : med ' + ms(g(m, 'http_req_duration', 'med')) + '  p90 ' + ms(g(m, 'http_req_duration', 'p(90)')) + '  p95 ' + ms(g(m, 'http_req_duration', 'p(95)')) + '  max ' + ms(g(m, 'http_req_duration', 'max')))
        for (const t of timersOf(m)) {
            p(`  計時 ${pad(lb(t), 10)}: ` + g(m, t, 'count') + ' 次, 全部成功 ' + pct(g(m, `${t}_ok`, 'rate')) + '; med ' + ms(g(m, t, 'med')) + '  p90 ' + ms(g(m, t, 'p(90)')) + '  p95 ' + ms(g(m, t, 'p(95)')) + '  max ' + ms(g(m, t, 'max')))
        }
        if (L.sys) {
            p('  整機CPU 平均/最高: ' + sysCpuTxt(L.sys) + (procs.length ? '   各行程CPU(單核%): ' + procs.map((k) => `${lb(k)} ${cpuTxt(L.sys, k)}`).join('、') : ''))
            if (procs.length) p('  各行程記憶體(MB, 前→後): ' + procs.map((k) => `${lb(k)} ${memTxt(L.sys, k)}`).join('、'))
            //查詢監聽行程失敗者(與無人監聽之 - 不同, 須列出原因)
            for (const [ph, snap] of [['施壓前', L.sys.procBefore], ['施壓後', L.sys.procAfter]]) {
                for (const s of listSnapErrors(snap)) p(`  ${ph}查詢監聽行程失敗(資源欄為 -) ${s}`)
            }
        }
        p('')
        p('  ' + pad('分組', 18) + padL('次數', 8) + padL('avg', 9) + padL('med', 9) + padL('p90', 9) + padL('p95', 9) + padL('max', 9) + '   門檻')
        for (const n of sortNames(namesOf(m))) {
            const k = `http_req_duration{name:${n}}`
            if (!g(m, k, 'count')) {
                p('  ' + pad(n, 18) + padL('(本次未發出)', 30))
                continue
            }
            const th = thsOf(m, k)[0]
            const ok = th ? `${th[0]} ${th[1].ok ? '✓' : '✗ 超標'}` : ''
            p('  ' + pad(n, 18) + padL(g(m, k, 'count'), 8) + ['avg', 'med', 'p(90)', 'p(95)', 'max'].map((s) => padL(ms(g(m, k, s)), 9)).join('') + '   ' + ok + (lbOf(n) ? `  ${lbOf(n)}` : ''))
        }
        p('')
        p('  安全閘:')
        for (const k of GATE_METRICS) {
            for (const [t, r] of thsOf(m, k)) {
                p('    ' + pad(k, 20) + pad(t, 14) + (r.ok ? '✓ 未觸發' : '✗ 觸發(該級已中止)'))
            }
        }
        const fcs = failedChecks(L.data)
        if (fcs.length) {
            p('  失敗之檢核:')
            for (const c of fcs) {
                p(`    ${c.group ? c.group + ' / ' : ''}${c.name}: 失敗 ${c.fails}、成功 ${c.passes}`)
            }
        }
        const fs1 = failStat(L.fpLog)
        if (fs1) {
            p('  失敗請求(k6 log): ' + fs1.n + (fs1.n > 0 ? '  首次於 ' + fs1.first : ''))
            if (fs1.n > 0) {
                for (const [k, v] of Object.entries(fs1.kinds)) {
                    p('    型態 ' + pad(v + ' 筆', 8) + k)
                }
                p('    逐秒分佈(有失敗之秒; 時點取最近一次進度行之測試時間, 為約略值):')
                for (const [k, v] of Object.entries(fs1.kp)) {
                    p('      ' + pad(k, 12) + padL(v, 5) + ' 筆')
                }
            }
        }
        p('')
    }

    if (isFile) {
        //單一 summary.json
        const data = readSummary(fpIn, 'fpIn')
        p('檔案: ' + fpIn)
        p()
        const fpLogIn = rd.read('fpLog')
        detail({ data, m: objOf(data.metrics), sys: null, fpLog: chkPath(fpLogIn, 'fpLog') === '' ? fpLogIn : '' }, '結果') //opt.fpLog 無效者視為未給
        return out.join('\n')
    }

    //結果資料夾
    const lvNum = (name) => name === 'smoke' ? 0 : Number(name.slice(3))
    const subs = readDirNames(fpIn).filter((x) => /^(smoke|vus\d+)$/.test(x)).sort((a, b) => lvNum(a) - lvNum(b)) //依人數(數值)排序, 非字串順序(vus1000 在 vus200 之後)
    const all = subs.map((s) => ({ name: s, L: loadLevel(path.join(fpIn, s)) }))
    const Ls = all.filter((x) => x.L)
    const lab = (x) => x.name === 'smoke' ? 'smoke' : `${Number(x.name.slice(3))}人`

    p('資料夾: ' + fpIn)
    if (hasSc && !sc) p('(meta.json 之 scenario 內容損毀: 情境從缺, 各分組依彙總內之順序列出)')
    if (metaBad) p('(meta.json 無法讀取或內容損毀: 參數、情境、測試機與各行程欄從缺, 各分組 p95 之 ✗ 以預設門檻 2.00s 標示)')
    if (meta.time) {
        p(meta.mode === 'smoke' ? `參數: mode=smoke 1 位虛擬使用者走 1 趟; k6 ${meta.k6}` : `參數: mode=${meta.mode} 每級爬升 ${meta.ramp} + 持續 ${meta.dur}; 級間休息 ${meta.gap}s; k6 ${meta.k6}`)
        if (sc) p(`情境: ${sc.phases.map((ph) => `${ph.kind}${ph.name ? `(${ph.name})` : ''}${ph.nReqs ? ` ${ph.nReqs} 個請求` : ''}`).join(' → ')}`)
        const mc = objOf(meta.machine)
        p(`測試機: ${mc.cpu ?? '-'}, ${mc.cores ?? '-'} 執行緒, ${mc.memGb ?? '-'} GB, ${mc.os ?? '-'}`)
    }
    p()
    for (const x of all.filter((y) => !y.L)) {
        p(`(${lab(x)} 無有效之彙總(summary.json 不存在或損毀), 未列入下列各表, 請查看 ${x.name}/k6.log)`)
    }
    if (Ls.length === 0) {
        p('(此資料夾內無任何一級之彙總(summary.json), 請查看各級資料夾內之 k6.log)')
        p()
    }

    p('=== 各級總覽 ===')
    p(pad('在線', 7) + padL('req/s', 8) + padL('完成趟', 8) + padL('失敗率', 9) + padL('內容錯', 9) + padL('checks', 9) + padL('整體p95', 9) + padL('max', 9) + padL('整機CPU均/高', 14) + procs.map((k) => padL(k, 10)).join(''))
    for (const x of Ls) {
        const m = x.L.m
        p(pad(lab(x), 7) + padL((g(m, 'http_reqs', 'rate') || 0).toFixed(1), 8) + padL(g(m, 'iterations', 'count') || 0, 8) + padL(pct(g(m, 'http_req_failed', 'rate')), 9) + padL(pct(g(m, 'app_errors', 'rate')), 9) + padL(pct(g(m, 'checks', 'rate')), 9) + padL(ms(g(m, 'http_req_duration', 'p(95)')), 9) + padL(ms(g(m, 'http_req_duration', 'max')), 9) + padL(sysCpuTxt(x.L.sys), 14) + procs.map((k) => padL(cpuTxt(x.L.sys, k), 10)).join(''))
    }
    if (procs.length) p('(各行程 CPU 為該級期間之平均, 以單核為 100%)')
    p()

    const timers = [...new Set(Ls.flatMap((x) => timersOf(x.L.m)))]
    for (const t of timers) {
        p(`=== 計時 ${lb(t)} ===`)
        p(pad('在線', 7) + padL('次數', 8) + padL('全部成功', 10) + padL('med', 9) + padL('p90', 9) + padL('p95', 9) + padL('max', 9))
        for (const x of Ls) {
            const m = x.L.m
            if (!timersOf(m).includes(t)) continue
            p(pad(lab(x), 7) + padL(g(m, t, 'count'), 8) + padL(pct(g(m, `${t}_ok`, 'rate')), 10) + padL(ms(g(m, t, 'med')), 9) + padL(ms(g(m, t, 'p(90)')), 9) + padL(ms(g(m, t, 'p(95)')), 9) + padL(ms(g(m, t, 'max')), 9))
        }
        p()
    }

    const names = sortNames([...new Set(Ls.flatMap((x) => namesOf(x.L.m)))])
    const nameP95 = isNum(own(meta.gate, 'nameP95Ms')) ? meta.gate.nameP95Ms : 2000 //0 為有效門檻, 不得當成缺值
    p(`=== 各分組 p95(各級; ✗ 為超過 ${ms(nameP95)}) ===`)
    p(pad('分組', 18) + Ls.map((x) => padL(lab(x), 10)).join(''))
    for (const n of names) {
        const k = `http_req_duration{name:${n}}`
        const cells = Ls.map((x) => {
            if (!g(x.L.m, k, 'count')) return padL('-', 10)
            const v = g(x.L.m, k, 'p(95)')
            return padL(ms(v) + (v > nameP95 ? '✗' : ''), 10)
        })
        p(pad(n, 18) + cells.join('') + (lbOf(n) ? `   ${lbOf(n)}` : ''))
    }
    p()

    p('=== 各級明細 ===')
    for (const x of Ls) {
        detail(x.L, lab(x))
    }
    return out.join('\n')
}


//列舉結果資料夾; 失敗時以固定詞彙加錯誤碼拋出, code 保留(Node 原生訊息含路徑, 規範 V20)
function readDirNames(fpIn) {
    try {
        return fs.readdirSync(fpIn)
    }
    catch (err) {
        const code = err && err.code ? err.code : ''
        throw Object.assign(new Error(`無法讀取 fpIn 指定之結果: ${code || '讀取失敗'}`), code ? { code } : {})
    }
}
