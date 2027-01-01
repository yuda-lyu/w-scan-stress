//cwdChild: 於資料夾 A 呼叫受測函數後立即切到資料夾 B(只在本子行程內切換), 供驗相對路徑於呼叫當時定案
//用法: node test/tools/cwdChild.mjs <capture|stress> <A> <B> <結果檔>
//  capture: 瀏覽器以 w-playwright 之 setBrowserTypeForTest 替身代替(不啟動瀏覽器); stress: k6 以假 k6 代替 A/k6.exe(不需真 k6、不發請求)
import fs from 'node:fs'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import wpw from 'w-playwright'
import capture from '../../src/capture.mjs'
import wss from '../../src/WScanStress.mjs'
import { tapSpawn } from './spawnTap.mjs'

const [mode, fdA, fdB, fpRes] = process.argv.slice(2)
const a = path.resolve(fdA)
const b = path.resolve(fdB)
const res = path.resolve(fpRes)

//call, 於 A 呼叫 fn, 在其第一個等待點即切到 B, 回傳 fn 之結果
const call = async (fn) => {
    process.chdir(a)
    const p = fn()
    process.chdir(b)
    return await p
}

let out = null
if (mode === 'capture') {
    const fakeBrowser = () => {
        const page = new EventEmitter()
        page.exposeFunction = async () => {}
        page.addInitScript = async () => {}
        page.waitForTimeout = async () => {}
        return { newContext: async () => ({ newPage: async () => page }), close: async () => {} }
    }
    let exe = null
    const restore = wpw.setBrowserTypeForTest({
        launch: async (o) => {
            exe = o.executablePath
            return fakeBrowser()
        },
    })
    const r = await call(() => capture('out.json', { url: 'http://127.0.0.1:8099', steps: [], fpBase: 'base.json', executablePath: 'browser.exe' }))
    restore()
    out = { fpOut: r.fpOut, diff: r.diff, exe }
}
else {
    const tap = tapSpawn({ fakeExe: path.join(a, 'k6.exe') })
    globalThis.fetch = (url) => {
        throw new Error(`network access is forbidden in tests: ${url}`)
    }
    const r = await call(() => wss('out', {
        scenario: { phases: [{ kind: 'sleep', sec: 1 }] },
        mode: 'smoke',
        quiet: true,
        k6Path: 'k6.exe',
        fpPending: 'pending.json',
        getSessions: async () => [{ token: 'TOKEN-cwd-0123456789' }],
        releaseSessions: async (ss) => ss,
    }))
    tap.restore()
    out = { fdRun: r.fdRun, nPending: r.pending.length }
}
fs.writeFileSync(res, JSON.stringify(out), 'utf8')
