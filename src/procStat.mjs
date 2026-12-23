// 資源記錄:各服務(依埠找監聽之行程)之累計處理器時間與記憶體, 以及整機之處理器使用率與記憶體(含 k6 本身)
// 僅支援 Windows(監聽者之查詢經 wsemi 之 execProcessPortPids: netstat 與 Get-NetTCPConnection; 行程資源經 wsemi 之 execProcessList; 皆以 useSync 同步查詢)
import os from 'node:os'
import execProcessPortPids from 'wsemi/src/execProcessPortPids.mjs'
import execProcessList from 'wsemi/src/execProcessList.mjs'
import isPidAlive from 'wsemi/src/isPidAlive.mjs'
import iseint from 'wsemi/src/iseint.mjs'
import cint from 'wsemi/src/cint.mjs'


//sourceText, 整體查詢失敗時一個資料來源之結果: 已執行而查無者為 none(netstat 之查無不採信, 續以 powershell 確認), 失敗者為 wsemi 之固定詞彙(timeout、error、parse、exec, 或 code 附離開碼)
const sourceText = (s) => `${s.src} ${s.ok ? 'none' : s.reason}${s.reason === 'code' ? ` ${s.code}` : ''}`


/**
 * 查詢監聽指定埠之行程PID(經wsemi之execProcessPortPids: Windows先netstat，查無或失敗再以Get-NetTCPConnection確認；判定不依netstat之狀態欄，因本機OS之TCP狀態值有錯置、netstat亦會漏列新起之監聽)
 *
 * 空陣列只代表已確認無人監聽；查詢失敗(指令無法執行、逾時、輸出無法解析)與埠號不合法一律拋錯，不以空陣列代替
 *
 * @param {Number|String} port 輸入埠號，須為1~65535之整數(十進位數字字串亦可)
 * @param {Object} [opt={}] 輸入設定物件，供測試注入，僅轉傳exec(spawnSync形之執行函數)、platform給execProcessPortPids(格式見其說明)
 * @returns {Array} 回傳PID數字陣列(去重、由小到大)，空陣列代表無人監聽
 * @throws {Error} 埠號不合法或查詢失敗時拋錯；查詢失敗之訊息為「監聽查詢失敗(<各資料來源之結果>)」，例如「監聽查詢失敗(netstat none, powershell timeout)」，不帶wsemi之原文(可能含系統路徑，保留於cause)
 */
export function pidOfPort(port, opt = {}) {
    if (!iseint(port, { use: 'port' })) {
        throw new Error('invalid port: must be an integer from 1 to 65535')
    }
    const p = cint(port)
    //returnDetail: 回傳 { ok, pids, msg, sources }; useSync: 漏給即得 Promise, 其 ok 為 undefined 而一律視為失敗
    const r = execProcessPortPids(p, {
        exec: opt.exec,
        platform: opt.platform,
        returnDetail: true,
        useSync: true,
    })
    if (!r.ok) throw new Error(`監聽查詢失敗(${r.sources.map(sourceText).join(', ')})`, { cause: new Error(r.msg) })
    return r.pids
}


//listProcsDef, 取行程清單(wsemi 之 execProcessList, 同步); 查詢失敗(拋錯)回 null: 取樣為觀察用途, 不得使壓測中斷
const listProcsDef = () => {
    try {
        return execProcessList({ useSync: true })
    }
    catch {
        return null
    }
}


//statOf, 由行程清單之一列取記憶體(工作集, MB)與累計處理器時間(整秒); 清單查詢失敗(null)或清單內無此 PID 回 null
const statOf = (list, pid) => {
    const p = Array.isArray(list) ? list.find((x) => x.pid === Number(pid)) : undefined
    if (!p) return null
    return { pid, memMb: Math.round(p.memBytes / 1048576), cpuSec: Math.floor(p.cpuMs / 1000) }
}


/**
 * 取行程之記憶體(工作集，MB)與累計處理器時間(秒)：PID存在者(wsemi之isPidAlive)自行程清單(wsemi之execProcessList)取之
 *
 * @param {String} pid 輸入PID字串
 * @param {Object} [opt={}] 輸入設定物件，供測試注入
 * @param {Function} [opt.listProcs] 輸入取行程清單之函數(回傳wsemi之execProcessList形之陣列，查詢失敗回null)，預設以wsemi之execProcessList同步查詢
 * @returns {Object|null} 回傳{pid,memMb,cpuSec}，取不到則回傳null
 */
export function procStat(pid, opt = {}) {
    if (!/^\d+$/.test(String(pid)) || !isPidAlive(String(pid))) return null
    const listProcs = opt.listProcs || listProcsDef
    return statOf(listProcs(), pid)
}


/**
 * 依行程之埠取各行程之資源
 *
 * 同一埠有多個行程監聽時取PID最小者(pidOfPort之結果已排序，前後兩次取樣取同一個)；本機OS上新起之監聽或無人之埠，每埠查詢約1秒(netstat漏列而改以Get-NetTCPConnection確認)；一次取樣只列舉一次行程清單
 *
 * @param {Object} kpSvcPort 輸入行程鍵名對埠號之物件，例如{api:8000,auth:8001}
 * @param {Object} [opt={}] 輸入設定物件，供測試注入，轉傳給pidOfPort；opt.listProcs同procStat
 * @returns {Object} 回傳行程鍵名對{pid,memMb,cpuSec}之物件；無人監聽該埠或行程清單取不到者為null；查詢監聽者失敗者為{error}，error為pidOfPort之錯誤訊息(固定文字加各資料來源之結果，不與無人監聽混淆)
 */
export function snapProcs(kpSvcPort, opt = {}) {
    const r = {}
    const found = []
    for (const k of Object.keys(kpSvcPort)) {
        r[k] = null
        try {
            const pids = pidOfPort(kpSvcPort[k], opt)
            if (pids.length > 0) found.push([k, String(pids[0])])
        }
        catch (err) {
            r[k] = { error: err.message }
        }
    }
    const alive = found.filter(([, pid]) => isPidAlive(pid))
    if (alive.length > 0) {
        const listProcs = opt.listProcs || listProcsDef
        const list = listProcs()
        for (const [k, pid] of alive) r[k] = statOf(list, pid)
    }
    return r
}


/**
 * 列出一次資源取樣中查詢監聽者失敗之行程
 *
 * @param {Object} snap 輸入snapProcs之回傳物件(或sys.json之procBefore、procAfter)
 * @returns {Array} 回傳字串陣列，每項為「行程鍵名: 失敗原因」，無則為空陣列
 */
export function listSnapErrors(snap) {
    if (!snap || typeof snap !== 'object') return []
    return Object.keys(snap).filter((k) => snap[k] && typeof snap[k].error === 'string').map((k) => `${k}: ${snap[k].error}`)
}


/**
 * 開始每秒取樣整機之處理器使用率(%)與記憶體使用量(GB)，回傳停止函數，呼叫後回傳取樣陣列[{t,cpu,memGb}]
 *
 * @returns {Function} 回傳停止取樣之函數
 */
export function startSampler() {
    const cpuTimes = () => os.cpus().reduce((a, c) => {
        const t = c.times
        a.idle += t.idle
        a.total += t.user + t.nice + t.sys + t.idle + t.irq
        return a
    }, { idle: 0, total: 0 })
    const samples = []
    let prev = cpuTimes()
    const tm = setInterval(() => {
        const cur = cpuTimes()
        const dt = cur.total - prev.total
        const cpu = dt > 0 ? (1 - (cur.idle - prev.idle) / dt) * 100 : 0
        prev = cur
        samples.push({ t: Date.now(), cpu: Math.round(cpu), memGb: Math.round((os.totalmem() - os.freemem()) / 1024 / 1024 / 102.4) / 10 })
    }, 1000)
    return () => {
        clearInterval(tm)
        return samples
    }
}
