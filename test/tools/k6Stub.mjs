// 以替身模組與虛擬時鐘執行 k6 腳本(src/k6Scenario.js), 不需 k6、不發任何請求、不等待真實時間
// 腳本為 ES 模組且匯入 k6 之內建模組, node 無法直接載入: 讀入原始碼, 把 import、export 改寫為由替身提供與回傳, 其餘逐字執行
// 與真 k6 之差別: 一次只跑 1 位虛擬使用者之 1 趟; http_req_failed 依 responseCallback(未給者為 200～399)計算; 不計門檻
import fs from 'node:fs'
import path from 'node:path'
import { compileFunction } from 'node:vm'


const FP = path.resolve('src/k6Scenario.js')


/**
 * 執行k6腳本一趟
 *
 * @param {Object} opt 輸入設定物件
 * @param {Object} opt.manifest 輸入清單檔之內容{sessions,scenario}
 * @param {Function} [opt.respond] 輸入回應函數，傳入{t,method,url,body,params}(t為距開始之毫秒數)，回傳{status,headers,body,ms}，皆可省略，ms為請求耗時
 * @param {Object} [opt.env={}] 輸入環境變數物件
 * @param {Number} [opt.vu=1] 輸入虛擬使用者之編號
 * @returns {Object} 回傳{sent,elapsed,sleeps,rates,checks,options,summary}，sent為送出之請求[{t,method,url,body,params}]，rates為各Rate指標(含http_req_failed)之布林值陣列
 */
export default function runK6Stub(opt) {
    const { manifest, respond = () => ({}), env = {}, vu = 1 } = opt
    const T0 = 1700000000000
    let now = T0
    const sent = []
    const sleeps = []
    const checks = []
    const rates = { http_req_failed: [] }

    class Metric {
        constructor(name) {
            this.name = name
            rates[name] = []
        }

        add(v) {
            rates[this.name].push(v)
        }
    }
    const expectedStatuses = (...list) => (s) => list.some((v) => typeof v === 'number' ? v === s : s >= v.min && s <= v.max)
    const okDef = expectedStatuses({ min: 200, max: 399 })
    const mods = {
        'k6/http': {
            expectedStatuses,
            batch: (list) => {
                const t = now - T0
                const rs = list.map(([method, url, body, params]) => {
                    const q = { t, method, url, body, params }
                    sent.push(q)
                    const r = { status: 200, headers: {}, body: '', ms: 0, ...respond(q) }
                    rates.http_req_failed.push(!(params.responseCallback || okDef)(r.status))
                    return r
                })
                now += Math.max(...rs.map((r) => r.ms))
                return rs
            },
        },
        'k6': {
            check: (r, kp) => Object.entries(kp).map(([name, f]) => {
                const ok = !!f(r)
                checks.push([name, ok])
                return ok
            }).every(Boolean),
            sleep: (sec) => {
                sleeps.push(sec)
                now += sec * 1000
            },
            group: (name, f) => f(),
        },
        'k6/execution': { vu: { idInTest: vu } },
        'k6/encoding': { b64decode: (s) => Buffer.from(s, 'base64') },
        'k6/metrics': { Rate: Metric, Trend: Metric },
    }

    const src = fs.readFileSync(FP, 'utf8')
        .replace(/^import (.+) from '(.+)'$/gm, 'const $1 = __mods[\'$2\']')
        .replace(/^export default function \(\)/m, 'const __main = function ()')
        .replace(/^export /gm, '')
    const load = compileFunction(`${src}\nreturn { main: __main, options, handleSummary }`, ['__mods', '__ENV', 'open', 'Date'], { filename: FP })
    const r = load(mods, { MANIFEST: 'mf', OUT: 'C:/ZZMARKER/summary.json', ...env }, () => JSON.stringify(manifest), { now: () => now })
    r.main()
    return { sent, elapsed: now - T0, sleeps, rates, checks, options: r.options, summary: r.handleSummary({ metrics: {} }) }
}
