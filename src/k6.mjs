// k6 之執行:取得本套件之 k6 腳本路徑與 k6 版本, 執行一級 k6(輸出遮蔽 session 值後寫入 k6.log 與主控台), 判斷該級是否觸發安全閘
// 安全閘之判定只依 k6 腳本設定之三項中止門檻(見 config.mjs 之 GATE_METRICS), 各請求分組之 p95 門檻只供報告標示
import fs from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import execCli from 'wsemi/src/execCli.mjs'
import fsReadJson from 'wsemi/src/fsReadJson.mjs'
import fsIsFile from 'wsemi/src/fsIsFile.mjs'
import isPlainObj from 'wsemi/src/isPlainObj.mjs'
import iseobj from 'wsemi/src/iseobj.mjs'
import { GATE_METRICS } from './config.mjs'
import { genSessionMasker, writeError } from './scenario.mjs'


/**
 * 取本套件k6腳本之路徑(src內執行時為同資料夾，自dist執行時為../src)
 *
 * 只認檔案(連結跟進)，同名之資料夾不算
 *
 * @returns {String} 回傳k6腳本之絕對路徑字串，找不到則拋錯
 */
export function locateK6Script() {
    const here = dirname(fileURLToPath(import.meta.url))
    const cands = [join(here, 'k6Scenario.js'), join(here, '..', 'src', 'k6Scenario.js')]
    const fp = cands.find((p) => fsIsFile(p, { followLink: true }))
    if (!fp) throw new Error('找不到 k6 腳本(本套件之 src/k6Scenario.js), 請確認套件安裝完整')
    return fp
}


//k6FailText, 由 execCli 失敗結果之 failReason(固定詞彙)取原因: exit 為離開碼, timeout、stuck(逾時後子行程未結束)為逾時,
//error(未能啟動)為系統錯誤碼, 其餘(params 輸入無效、signal 被訊號終止等)與無錯誤碼者為啟動失敗; 不解析其 error 文字(含執行檔路徑)
const k6FailText = (r) => {
    if (r.failReason === 'exit') return `離開碼 ${r.code}`
    if (r.failReason === 'timeout' || r.failReason === 'stuck') return '逾時'
    return r.errorCode || '啟動失敗'
}


/**
 * 取k6之版本字串，k6不存在或不可執行即拋錯
 *
 * 批次檔(.cmd、.bat)拒收：施壓時以spawn啟動k6，批次檔無法啟動
 *
 * @param {String} exe 輸入k6執行檔路徑字串
 * @returns {Promise} 回傳Promise，resolve回傳k6之版本字串，reject回傳錯誤：批次檔為'invalid opt.k6Path: must be a k6 executable, not a .cmd or .bat file'(只有opt.k6Path可能指定批次檔)，其餘為「無法執行 k6(<離開碼、逾時、系統錯誤碼或啟動失敗>)」，不帶執行檔路徑
 */
export async function k6Version(exe) {
    if (/\.(cmd|bat)$/i.test(exe)) throw new Error('invalid opt.k6Path: must be a k6 executable, not a .cmd or .bat file')
    const r = await execCli(exe, ['version'], { timeoutMs: 30000 })
    if (!r.ok) throw new Error(`無法執行 k6(${k6FailText(r)})`)
    return (r.stdout || '').trim()
}


/**
 * 執行一級k6，輸出同時寫入k6.log，回傳k6之離開碼
 *
 * stdout、stderr各經串流遮罩器遮蔽session值後，以列為單位寫入k6.log與主控台(quiet為true者不寫主控台)：跨塊之值整段遮蔽，兩串流不互相插入列中；無換行之尾列於結束時交出
 *
 * @param {String} exe 輸入k6執行檔路徑字串
 * @param {String} fpScript 輸入k6腳本路徑字串
 * @param {Object} env 輸入帶入k6之環境變數物件
 * @param {String} fdLevel 輸入該級之輸出資料夾路徑字串
 * @param {Boolean} quiet 輸入是否不輸出至主控台布林值
 * @param {Array} [secrets=[]] 輸入collectSecrets之結果，寫入k6.log與主控台前遮蔽
 * @returns {Promise} 回傳Promise，resolve回傳離開碼，reject回傳錯誤訊息(k6無法啟動或k6.log無法寫入)
 */
export function runK6(exe, fpScript, env, fdLevel, quiet, secrets = []) {
    return new Promise((resolve, reject) => {
        let ch = null
        let settled = false
        const ws = fs.createWriteStream(join(fdLevel, 'k6.log'))
        //串流之 error 事件必須先掛上(含 spawn 同步失敗之路徑), 否則開檔失敗會成為未捕捉之例外
        ws.on('error', (err) => {
            if (ch) ch.kill()
            if (settled) return
            settled = true
            reject(writeError('k6.log', err))
        })
        //stdout、stderr 各一個遮罩器; emit 把交出之已遮蔽文字寫入 k6.log 與主控台
        const sinks = [
            { mask: genSessionMasker(secrets), con: process.stdout },
            { mask: genSessionMasker(secrets), con: process.stderr },
        ]
        const emit = (sink, t) => {
            if (!t) return
            if (!quiet) sink.con.write(t)
            ws.write(t)
        }
        //收尾: 交出無換行之尾列, 關閉 k6.log 後才完成; 關閉時帶出之錯誤(如延後發生之開檔失敗)亦視為失敗, 不誤 resolve
        const settle = (done) => {
            if (settled) return
            settled = true
            for (const sink of sinks) emit(sink, sink.mask.flush())
            ws.end((err) => {
                if (err) reject(writeError('k6.log', err))
                else done()
            })
        }
        try {
            ch = spawn(exe, ['run', fpScript], { env: { ...process.env, ...env }, windowsHide: true })
        }
        catch (err) {
            //Windows 對無法執行之檔案(如非執行檔)會同步拋錯(spawn UNKNOWN)
            settle(() => reject(new Error(`無法啟動 k6(${err.code || '未知原因'})`)))
            return
        }
        ch.stdout.on('data', (b) => emit(sinks[0], sinks[0].mask.push(b)))
        ch.stderr.on('data', (b) => emit(sinks[1], sinks[1].mask.push(b)))
        ch.on('error', (err) => {
            settle(() => reject(new Error(`無法啟動 k6(${err.code || '未知原因'})`)))
        })
        ch.on('close', (code) => {
            settle(() => resolve(code))
        })
    })
}


/**
 * 安全閘是否觸發(或無結果)
 *
 * 彙總不存在、內容無法解析(如k6被中斷而寫入不完整)、無metrics，或三項安全閘指標缺任一項之門檻結果，視為無結果，亦即觸發；
 * k6Scenario.js對三項指標皆設有門檻，k6完整結束時即使情境無任何請求(僅sleep)，彙總內仍有此三項
 *
 * @param {String} fpSummary 輸入該級summary.json路徑字串
 * @returns {Boolean} 回傳是否觸發布林值
 */
export function gateTriggered(fpSummary) {
    const r = fsReadJson(fpSummary)
    if (r.error) return true
    const m = isPlainObj(r.success) ? r.success.metrics : null
    if (!isPlainObj(m)) return true
    for (const k of GATE_METRICS) {
        const th = m[k] && m[k].thresholds
        if (!iseobj(th)) return true
        if (Object.values(th).some((t) => !t || !t.ok)) return true
    }
    return false
}
