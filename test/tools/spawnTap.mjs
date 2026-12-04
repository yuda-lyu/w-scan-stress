// 攔截 child_process 之 spawn/spawnSync/execSync(含 ESM 具名匯入: syncBuiltinESMExports)供測試記錄啟動參數,
// 並可把指定之執行檔改由假 k6(test/tools/fakeK6.mjs, 以 node 執行)代替; 另提供主控台輸出之擷取
import path from 'node:path'
import { createRequire, syncBuiltinESMExports } from 'node:module'


const FAKE_K6 = path.resolve('test/tools/fakeK6.mjs')


/**
 * 攔截 spawn、spawnSync
 *
 * @param {Object} [opt={}] 輸入設定物件
 * @param {String} [opt.fakeExe=''] 輸入改以假 k6 代替之執行檔路徑字串
 * @returns {Object} 回傳{ calls, restore }, calls為[{ fn, cmd, args, opt }]
 */
export function tapSpawn(opt = {}) {
    const cp = createRequire(import.meta.url)('node:child_process')
    const orig = { spawn: cp.spawn, spawnSync: cp.spawnSync, execSync: cp.execSync }
    const calls = []
    const isFake = (cmd) => !!opt.fakeExe && path.resolve(String(cmd)) === path.resolve(opt.fakeExe)
    cp.spawn = (cmd, args, o) => {
        calls.push({ fn: 'spawn', cmd: String(cmd), args: [...(args || [])], opt: o || {}, t: Date.now() })
        if (isFake(cmd)) return orig.spawn(process.execPath, [FAKE_K6, ...args], { ...o, windowsHide: true })
        return orig.spawn(cmd, args, o)
    }
    cp.spawnSync = (cmd, args, o) => {
        calls.push({ fn: 'spawnSync', cmd: String(cmd), args: [...(args || [])], opt: o || {} })
        if (isFake(cmd)) return orig.spawnSync(process.execPath, [FAKE_K6, ...args], { ...o, windowsHide: true })
        return orig.spawnSync(cmd, args, o)
    }
    cp.execSync = (cmd, o) => {
        calls.push({ fn: 'execSync', cmd: String(cmd), args: [], opt: o || {} })
        return orig.execSync(cmd, o)
    }
    syncBuiltinESMExports()
    const restore = () => {
        cp.spawn = orig.spawn
        cp.spawnSync = orig.spawnSync
        cp.execSync = orig.execSync
        syncBuiltinESMExports()
    }
    return { calls, restore }
}


/**
 * 擷取 fun 執行期間寫到主控台(process.stdout、process.stderr)之文字, 照常轉寫原輸出
 *
 * @param {Function} fun 輸入非同步函數
 * @returns {Promise} 回傳Promise，resolve回傳{ r, out, err }
 */
export async function captureConsole(fun) {
    const oOut = process.stdout.write
    const oErr = process.stderr.write
    const out = []
    const err = []
    const tap = (store, orig, stream) => (b, ...rest) => {
        store.push(typeof b === 'string' ? b : Buffer.from(b).toString('utf8'))
        return orig.call(stream, b, ...rest)
    }
    process.stdout.write = tap(out, oOut, process.stdout)
    process.stderr.write = tap(err, oErr, process.stderr)
    let r
    try {
        r = await fun()
    }
    finally {
        process.stdout.write = oOut
        process.stderr.write = oErr
    }
    return { r, out: out.join(''), err: err.join('') }
}
