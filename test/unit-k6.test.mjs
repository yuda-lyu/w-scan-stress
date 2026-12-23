//
// unit: k6 之執行與安全閘(src/k6.mjs), 不需真的 k6(正常執行見 unit-WScanStress.test.mjs)
//
// 對應規則(src/k6.mjs 之說明, README 之〈設計〉〈Options〉之安全閘):
//   locateK6Script: 回傳本套件 k6Scenario.js 之絕對路徑(src 內為同資料夾, 自 dist 執行時為 ../src)
//   k6Version: 回傳 k6 之版本字串; 不存在或不可執行即拋錯並指出路徑
//   runK6: k6 無法啟動(不存在或不可執行)時 reject 並帶明確訊息, 不成為未捕捉之例外, 且 k6.log 已關閉
//   gateTriggered: 該級無彙總(summary.json 不存在、內容損毀、無 metrics 或三項安全閘指標不齊)視為觸發; 連線失敗率、內容檢核失敗率、整體 p95 任一門檻未過即觸發;
//     各請求分組之 p95 門檻只供報告標示, 不觸發
//
import { strict as assert } from 'assert'
import fs from 'fs'
import path from 'path'
import { pathToFileURL } from 'url'
import { createRequire, syncBuiltinESMExports } from 'node:module'
import { EventEmitter } from 'node:events'
import { mock } from 'node:test'
import fsIsFile from 'wsemi/src/fsIsFile.mjs'
import { locateK6Script, k6Version, runK6, gateTriggered } from '../src/k6.mjs'
import { collectSecrets } from '../src/scenario.mjs'
import { tapSpawn, captureConsole } from './tools/spawnTap.mjs'


let fd = path.resolve('./test/_tmp/k6')


describe('k6: locateK6Script、k6Version', function () {

    before(function () {
        fs.rmSync(fd, { recursive: true, force: true })
        fs.mkdirSync(fd, { recursive: true })
    })

    after(function () {
        fs.rmSync(fd, { recursive: true, force: true })
        assert.ok(!fs.existsSync(fd))
    })

    it('locateK6Script: 回傳存在之 k6Scenario.js', function () {
        let fp = locateK6Script()
        //規則: 回傳本套件k6腳本之絕對路徑
        assert.equal(path.basename(fp), 'k6Scenario.js')
        assert.ok(path.isAbsolute(fp))
        assert.ok(fs.existsSync(fp))
    })

    //於指定資料夾放 src 內 k6.mjs 與其相對匯入之副本並載入, 使 locateK6Script 以該資料夾為「本檔位置」
    const loadAt = async (dir) => {
        fs.mkdirSync(dir, { recursive: true })
        for (const n of ['k6.mjs', 'config.mjs', 'scenario.mjs']) {
            fs.copyFileSync(path.resolve('./src', n), path.join(dir, n))
        }
        return import(pathToFileURL(path.join(dir, 'k6.mjs')).href)
    }

    it('locateK6Script: 只認檔案, 同名資料夾不當成腳本(src 內與 dist 內兩種位置)', async function () {
        //對照: src 內有真檔案時回傳之
        let d1 = path.join(fd, 'loc1', 'src')
        fs.mkdirSync(d1, { recursive: true })
        fs.copyFileSync(path.resolve('./src/k6Scenario.js'), path.join(d1, 'k6Scenario.js'))
        assert.equal(path.resolve((await loadAt(d1)).locateK6Script()), path.join(d1, 'k6Scenario.js'))

        //規則: src 內之 k6Scenario.js 為資料夾(非檔案)時不採用, 兩個候選皆非檔案即拋「找不到 k6 腳本」
        let d2 = path.join(fd, 'loc2', 'src')
        fs.mkdirSync(path.join(d2, 'k6Scenario.js'), { recursive: true })
        let m2 = await loadAt(d2)
        assert.throws(() => m2.locateK6Script(), /找不到 k6 腳本/)

        //規則: 自 dist 執行時, dist 內同名資料夾不採用, 改取 ../src 之檔案
        let d3 = path.join(fd, 'loc3', 'dist')
        fs.mkdirSync(path.join(d3, 'k6Scenario.js'), { recursive: true })
        fs.mkdirSync(path.join(fd, 'loc3', 'src'), { recursive: true })
        fs.copyFileSync(path.resolve('./src/k6Scenario.js'), path.join(fd, 'loc3', 'src', 'k6Scenario.js'))
        let m3 = await loadAt(d3)
        assert.equal(path.resolve(m3.locateK6Script()), path.join(fd, 'loc3', 'src', 'k6Scenario.js'))
    })

    it('locateK6Script: k6Scenario.js 為檔案之連結時照常採用(此機無建立符號連結之權限時不驗此項)', async function () {
        let d4 = path.join(fd, 'loc4', 'src')
        fs.mkdirSync(d4, { recursive: true })
        let real = path.join(fd, 'loc4', 'real.js')
        fs.copyFileSync(path.resolve('./src/k6Scenario.js'), real)
        try {
            fs.symlinkSync(real, path.join(d4, 'k6Scenario.js'), 'file')
        }
        catch (err) {
            if (err.code === 'EPERM' || err.code === 'EACCES') {
                console.log('      (此機無建立符號連結之權限, 略過連結部分之驗證)')
                return
            }
            throw err
        }
        //規則: 連結(含指向檔案者)跟進判定, 與原 fs.existsSync 一致
        assert.equal(path.resolve((await loadAt(d4)).locateK6Script()), path.join(d4, 'k6Scenario.js'))
    })

    it('locateK6Script: 以替身使 lstat 回報該檔為連結(statSync 仍指向檔案)時仍採用(不依賴建立符號連結之權限)', async function () {
        let d5 = path.join(fd, 'loc5', 'src')
        fs.mkdirSync(d5, { recursive: true })
        let fp = path.join(d5, 'k6Scenario.js')
        fs.copyFileSync(path.resolve('./src/k6Scenario.js'), fp)
        let m5 = await loadAt(d5)
        let origL = fs.lstatSync
        //替身: 對該路徑之 lstat 回報為符號連結(不是一般檔案), 其餘照舊; stat(跟進連結)仍為真檔案之狀態
        fs.lstatSync = function (p, ...rest) {
            let s = origL.call(fs, p, ...rest)
            if (s && typeof p === 'string' && path.resolve(p) === fp) {
                return new Proxy(s, {
                    get: (t, k) => {
                        if (k === 'isFile') return () => false
                        if (k === 'isSymbolicLink') return () => true
                        let v = Reflect.get(t, k, t)
                        return typeof v === 'function' ? v.bind(t) : v
                    },
                })
            }
            return s
        }
        try {
            //夾具前提: 不跟進連結時此檔不被認作一般檔案, 跟進連結時是
            assert.equal(fsIsFile(fp), false)
            assert.equal(fsIsFile(fp, { followLink: true }), true)
            //規則: 腳本為連結(所指為檔案)時照常採用, 與原 fs.existsSync 一致(fsIsFile 須帶 followLink)
            assert.equal(path.resolve(m5.locateK6Script()), fp)
        }
        finally {
            fs.lstatSync = origL
        }
    })

    it('k6Version: 不存在或不可執行即拋錯並指出路徑', async function () {
        let fpFake = path.join(fd, 'k6.exe')
        fs.writeFileSync(fpFake, 'not an executable', 'utf8')
        //規則: 不可執行即拋錯並指出路徑
        await assert.rejects(async () => k6Version(fpFake), (err) => /^無法執行 k6\([A-Z_]+\)$/.test(err.message) && !err.message.includes(fpFake))
        await assert.rejects(async () => k6Version(path.join(fd, 'none.exe')), /無法執行 k6/)
    })

    it('k6Version: 批次檔(.cmd、.bat)拒收(施壓時以 spawn 啟動, 批次檔無法啟動, 須於取 session 前拋錯)', async function () {
        for (let ext of ['.cmd', '.bat']) {
            let fp = path.join(fd, `k6${ext}`)
            fs.writeFileSync(fp, '@echo k6 v9.9.9\r\n', 'utf8')
            //規則: k6 須可由 runK6 啟動, 否則於取 session 前拋錯; 屬輸入無效, 訊息以參數名定位(dspec V19), 不帶路徑
            await assert.rejects(async () => k6Version(fp), { message: 'invalid opt.k6Path: must be a k6 executable, not a .cmd or .bat file' }, ext)
        }
    })

})


describe('k6: runK6 之主控台遮蔽與子行程設定(假 k6, 不發請求)', function () {

    let fdM = path.resolve('./test/_tmp/k6mask')
    let fakeExe = path.join(fdM, 'k6.exe')
    let fpMf = path.join(fdM, 'mf.json')
    let token = 'TOKEN-unit-0123456789abcdef'
    let odd = 'pw"q\\z-unit-987654'
    let tap = null

    before(function () {
        fs.rmSync(fdM, { recursive: true, force: true })
        fs.mkdirSync(fdM, { recursive: true })
        fs.writeFileSync(fakeExe, 'fake', 'utf8')
        fs.writeFileSync(fpMf, JSON.stringify({ sessions: [{ token, odd }] }), 'utf8')
        tap = tapSpawn({ fakeExe })
    })

    after(function () {
        tap.restore()
        fs.rmSync(fdM, { recursive: true, force: true })
        assert.ok(!fs.existsSync(fdM))
    })

    let run = async (name, quiet) => {
        let fdLevel = path.join(fdM, name)
        fs.mkdirSync(fdLevel, { recursive: true })
        return captureConsole(() => runK6(fakeExe, 'x.js', { MANIFEST: fpMf }, fdLevel, quiet, collectSecrets([{ token, odd }])))
    }

    it('quiet=false: stdout、stderr 印出前遮蔽為 <鍵>(跨塊之值、兩層跳脫形、無換行之尾列)', async function () {
        let { r, out, err } = await run('loud', false)
        assert.equal(r, 0)
        //規則: 印到主控台之 k6 輸出不含 session 之值(含跳脫形)
        assert.ok(!out.includes(token) && !err.includes(token), out + err)
        assert.ok(!(out + err).includes('z-unit-987654'), out + err)
        //規則: 輸出內容照印(值改為 <鍵>), 跨塊之值整段遮蔽, 無換行之尾列於結束時交出
        assert.ok(out.includes('fake url ?token=<token>&odd=<odd> end\n'), out)
        assert.ok(out.includes('tail <token> <odd>'), out)
        assert.ok(err.includes('?token=<token>&odd=<odd>'), err)
    })

    it('quiet=true: k6 之輸出不印到主控台', async function () {
        let { out, err } = await run('quiet', true)
        //規則: quiet 為 true 者不將 k6 之輸出顯示於主控台
        assert.ok(!out.includes('fake url') && !err.includes('Request Failed'), out + err)
        assert.ok(fs.readFileSync(path.join(fdM, 'quiet', 'k6.log'), 'utf8').includes('fake url'))
    })

    it('k6.log 於寫入時即遮蔽: stderr 插在 stdout 跨塊之值中間時, 值不被切開而漏遮', async function () {
        for (let quiet of [true, false]) {
            await run(`log-${quiet}`, quiet)
            let log = fs.readFileSync(path.join(fdM, `log-${quiet}`, 'k6.log'), 'utf8')
            //規則: k6.log 內之 session 值遮蔽為 <鍵>, 各串流以列為單位寫入
            assert.ok(log.includes('fake url ?token=<token>&odd=<odd> end\n'), log)
            assert.ok(log.includes('?token=<token>&odd=<odd>'), log)
            assert.ok(log.includes('tail <token> <odd>'), log)
            assert.ok(!log.includes(token.slice(0, 12)) && !log.includes(token.slice(-12)), log)
        }
    })

    it('k6 version 與 k6 run 之子行程皆 windowsHide', async function () {
        tap.calls.length = 0
        let ver = await k6Version(fakeExe)
        await run('hide', true)
        let mine = tap.calls.filter((c) => path.resolve(c.cmd) === fakeExe)
        //規則: 版本字串
        assert.equal(ver, 'k6 v0.0.0 (fake)')
        //規則: 子行程不開可見視窗
        assert.deepStrictEqual(mine.map((c) => [c.args[0], c.opt.windowsHide]), [['version', true], ['run', true]])
    })

})


describe('k6: runK6', function () {

    before(function () {
        fs.rmSync(fd, { recursive: true, force: true })
        fs.mkdirSync(fd, { recursive: true })
    })

    after(function () {
        fs.rmSync(fd, { recursive: true, force: true })
    })

    it('k6 不存在或不可執行: reject 並帶明確訊息, k6.log 已關閉', async function () {
        let fpFake = path.join(fd, 'k6.exe')
        fs.writeFileSync(fpFake, 'not an executable', 'utf8')
        for (let exe of [path.join(fd, 'none.exe'), fpFake]) {
            let fdLevel = path.join(fd, exe === fpFake ? 'lv2' : 'lv1')
            fs.mkdirSync(fdLevel, { recursive: true })
            //規則: k6 無法啟動時 reject(帶路徑), 不得成為未捕捉之例外
            await assert.rejects(runK6(exe, 'x.js', {}, fdLevel, true), (err) => /^無法啟動 k6\([A-Z_]+\)$/.test(err.message) && !err.message.includes(exe))
            //規則: 寫入k6.log之串流已關閉(檔案存在且可刪除)
            assert.ok(fs.existsSync(path.join(fdLevel, 'k6.log')))
            fs.rmSync(fdLevel, { recursive: true, force: false })
        }
    })

    it('k6.log 無法寫入(資料夾不存在): reject, 不成為未捕捉之例外', async function () {
        //規則: 寫入k6.log之串流error事件先掛上; k6無法啟動與日誌無法寫入同時發生時, 以其中之一reject(不得有未捕捉之例外)
        let fpFake = path.join(fd, 'k6.exe')
        fs.writeFileSync(fpFake, 'not an executable', 'utf8')
        for (let exe of [path.join(fd, 'none.exe'), fpFake]) {
            await assert.rejects(runK6(exe, 'x.js', {}, path.join(fd, 'nodir'), true), /無法(寫入 k6\.log|啟動 k6)/)
        }
        //讓延後發生之串流錯誤有機會浮現
        await new Promise((resolve) => setTimeout(resolve, 100))
    })

})


describe('k6: gateTriggered', function () {

    before(function () {
        fs.rmSync(fd, { recursive: true, force: true })
        fs.mkdirSync(fd, { recursive: true })
    })

    after(function () {
        fs.rmSync(fd, { recursive: true, force: true })
    })

    //put, 寫出彙總並回傳路徑; ok 為各安全閘門檻是否通過
    let put = (name, obj) => {
        let fp = path.join(fd, `${name}.json`)
        fs.writeFileSync(fp, typeof obj === 'string' ? obj : JSON.stringify(obj), 'utf8')
        return fp
    }
    let th = (ok) => ({ thresholds: { x: { ok } } })
    let summary = (f, a, d, extra = {}) => ({ metrics: { http_req_failed: th(f), app_errors: th(a), http_req_duration: th(d), ...extra } })

    it('無彙總(不存在、內容損毀、無 metrics 或安全閘指標不齊): 視為觸發', function () {
        //規則: 該級無結果視為觸發
        assert.equal(gateTriggered(path.join(fd, 'none.json')), true)
        assert.equal(gateTriggered(put('broken', '{"metrics": {')), true)
        assert.equal(gateTriggered(put('nometrics', {})), true)
        //規則: 空或陣列之metrics、缺任一項安全閘指標、門檻結果為空者, 皆非完整結果而視為觸發(不得因「沒有未過者」而判為通過)
        assert.equal(gateTriggered(put('emptymetrics', { metrics: {} })), true)
        assert.equal(gateTriggered(put('arraymetrics', { metrics: [] })), true)
        assert.equal(gateTriggered(put('partial', { metrics: { http_req_failed: th(true) } })), true)
        assert.equal(gateTriggered(put('nothresholds', { metrics: { http_req_failed: th(true), app_errors: { thresholds: {} }, http_req_duration: th(true) } })), true)
    })

    it('三項安全閘皆通過: 不觸發; 任一未過: 觸發', function () {
        //規則: 連線失敗率、內容檢核失敗率、整體p95皆通過者不觸發
        assert.equal(gateTriggered(put('ok', summary(true, true, true))), false)
        //規則: 任一門檻未過即觸發
        assert.equal(gateTriggered(put('f', summary(false, true, true))), true)
        assert.equal(gateTriggered(put('a', summary(true, false, true))), true)
        assert.equal(gateTriggered(put('d', summary(true, true, false))), true)
    })

    it('各請求分組之 p95 門檻未過: 只供報告標示, 不觸發', function () {
        //規則: 分組之門檻只供報告標示, 不中止
        let s = summary(true, true, true, { 'http_req_duration{name:list}': th(false) })
        assert.equal(gateTriggered(put('name', s)), false)
    })

})


describe('k6: 訊息不帶執行檔路徑', function () {

    it('執行檔不存在或不是可執行檔: 只帶錯誤碼, 不帶路徑', async function () {
        let exe = path.resolve('./test/_tmp/ZZMARKER/k6.exe')
        let err = await k6Version(exe).then(() => null, (e) => e)
        //規則: 無法執行 k6 之訊息不帶路徑(dspec V20)
        assert.match(err.message, /^無法執行 k6\([A-Za-z0-9_]+\)$/)
        assert.ok(!err.message.includes('ZZMARKER'))
    })

})


describe('k6: 版本查詢之失敗原因與 runK6 之啟動、日誌寫入失敗(訊息只帶原因)', function () {

    let fdF = path.resolve('./test/_tmp/k6fail')
    let cwdBak = process.cwd()

    before(function () {
        fs.rmSync(fdF, { recursive: true, force: true })
        fs.mkdirSync(fdF, { recursive: true })
    })

    after(function () {
        process.chdir(cwdBak)
        //runK6 於日誌開檔失敗時即 reject(子行程已送終止但可能尚未結束, 仍占用其工作目錄), 故重試
        fs.rmSync(fdF, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
        assert.ok(!fs.existsSync(fdF))
    })

    //以 node 充當 k6: 子行程之工作目錄放無副檔名之腳本 version、run, 其內容決定行為
    let inDir = async (name, script, src, fun) => {
        let d = path.join(fdF, name)
        fs.mkdirSync(d, { recursive: true })
        fs.writeFileSync(path.join(d, script), src, 'utf8')
        process.chdir(d)
        try {
            return await fun(d)
        }
        finally {
            process.chdir(cwdBak)
        }
    }

    it('version 以非零離開碼結束: 原因為離開碼', async function () {
        await inDir('exit', 'version', 'process.exit(3)', async () => {
            //規則: 無法執行 k6 之原因為離開碼
            await assert.rejects(k6Version(process.execPath), { message: '無法執行 k6(離開碼 3)' })
        })
    })

    it('version 逾時(假計時器推進 30 秒): 原因為逾時', async function () {
        await inDir('timeout', 'version', 'setTimeout(() => {}, 40000)', async () => {
            mock.timers.enable({ apis: ['setTimeout'] })
            let p = null
            try {
                let st = { done: false }
                p = k6Version(process.execPath).then(() => null, (e) => e).finally(() => {
                    st.done = true
                })
                let t0 = Date.now()
                while (!st.done && Date.now() - t0 < 20000) {
                    mock.timers.tick(30000)
                    await new Promise((resolve) => setImmediate(resolve))
                }
            }
            finally {
                mock.timers.reset()
            }
            //規則: 無法執行 k6 之原因為逾時
            assert.equal((await p)?.message, '無法執行 k6(逾時)')
        })
    })

    it('無離開碼、錯誤碼且非逾時(路徑含 NUL 字元而未啟動): 原因為啟動失敗', async function () {
        //規則: 取不到原因碼者以固定詞彙表示
        await assert.rejects(k6Version(path.join(fdF, `a${String.fromCharCode(0)}b.exe`)), { message: '無法執行 k6(啟動失敗)' })
    })

    //以 wrap(orig, args) 之回傳代替 child_process.spawn 執行 fun, 結束即還原
    let withSpawn = async (wrap, fun) => {
        const cp = createRequire(import.meta.url)('node:child_process')
        const orig = cp.spawn
        cp.spawn = (...a) => wrap(orig, a)
        syncBuiltinESMExports()
        try {
            return await fun()
        }
        finally {
            cp.spawn = orig
            syncBuiltinESMExports()
        }
    }

    it('version 之失敗依固定詞彙(failReason)分類: 系統錯誤碼、無錯誤碼、輸入無效、被訊號終止', async function () {
        let throwing = (props) => () => {
            throw Object.assign(new Error('spawn C:\\ZZMARKER\\k6.exe'), props)
        }
        let cases = [
            //規則: 未能啟動(error)且帶系統錯誤碼者為該錯誤碼
            ['EACCES', throwing({ code: 'EACCES' }), 'EACCES'],
            //規則: 未能啟動而無錯誤碼、輸入無效(params)者為「啟動失敗」
            ['無錯誤碼', throwing({}), '啟動失敗'],
            ['輸入無效', throwing({ code: 'ERR_INVALID_ARG_VALUE' }), '啟動失敗'],
            //規則: 分類不看訊息文字: 文字形似離開碼、逾時之啟動錯誤仍為「啟動失敗」
            ['形似離開碼', throwing({ code: 'Exit code 5' }), '啟動失敗'],
            ['形似逾時', throwing({ code: 'TIMEOUT after 1s' }), '啟動失敗'],
        ]
        for (let [label, wrap, why] of cases) {
            await assert.rejects(withSpawn(wrap, () => k6Version(process.execPath)), { message: `無法執行 k6(${why})` }, label)
        }
        //規則: 被訊號終止(signal)者為「啟動失敗」
        await inDir('signal', 'version', 'setTimeout(() => {}, 40000)', async () => {
            let killed = (orig, a) => {
                let ch = orig(...a)
                ch.once('spawn', () => ch.kill())
                return ch
            }
            await assert.rejects(withSpawn(killed, () => k6Version(process.execPath)), { message: '無法執行 k6(啟動失敗)' })
        })
    })

    it('version 逾時而子行程未結束(stuck; 假計時器推進): 原因為逾時', async function () {
        let hang = () => {
            let ch = new EventEmitter()
            ch.stdout = new EventEmitter()
            ch.stderr = new EventEmitter()
            ch.stdin = Object.assign(new EventEmitter(), { write: () => {}, end: () => {} })
            ch.kill = () => {}
            return ch
        }
        let err
        mock.timers.enable({ apis: ['setTimeout'] })
        try {
            err = await withSpawn(hang, async () => {
                let st = { done: false }
                let p = k6Version(process.execPath).then(() => null, (e) => e).finally(() => {
                    st.done = true
                })
                let t0 = Date.now()
                while (!st.done && Date.now() - t0 < 20000) {
                    mock.timers.tick(30000)
                    await new Promise((resolve) => setImmediate(resolve))
                }
                return p
            })
        }
        finally {
            mock.timers.reset()
        }
        //規則: 逾時後子行程未能結束(stuck)者亦為逾時
        assert.equal(err?.message, '無法執行 k6(逾時)')
    })

    it('spawn 同步拋錯或 error 事件之錯誤無錯誤碼: 原因為未知原因', async function () {
        const cp = createRequire(import.meta.url)('node:child_process')
        const orig = cp.spawn
        let mode = 'throw'
        cp.spawn = () => {
            if (mode === 'throw') throw new Error('boom')
            const ch = new EventEmitter()
            ch.stdout = new EventEmitter()
            ch.stderr = new EventEmitter()
            ch.kill = () => {}
            setImmediate(() => ch.emit('error', new Error('boom')))
            return ch
        }
        syncBuiltinESMExports()
        try {
            for (mode of ['throw', 'event']) {
                let d = path.join(fdF, `nocode-${mode}`)
                fs.mkdirSync(d, { recursive: true })
                //規則: 無法啟動 k6 之訊息只帶原因
                await assert.rejects(runK6('k6.exe', 'x.js', {}, d, true), { message: '無法啟動 k6(未知原因)' }, mode)
            }
        }
        finally {
            cp.spawn = orig
            syncBuiltinESMExports()
        }
    })

    it('k6.log 之位置為資料夾(k6 已啟動、或啟動即失敗): 以無法寫入 k6.log 拒絕, 帶錯誤碼', async function () {
        let notExe = path.join(fdF, 'not-exe.exe')
        fs.writeFileSync(notExe, 'not an executable', 'utf8')
        await inDir('logdir', 'run', 'setTimeout(() => {}, 20000)', async (d) => {
            fs.mkdirSync(path.join(d, 'k6.log'))
            for (let exe of [process.execPath, notExe]) {
                //規則: k6.log 無法寫入時 reject, 訊息只帶錯誤碼、不帶路徑, 錯誤碼保留於 code
                await assert.rejects(runK6(exe, 'x.js', {}, d, true), { message: '無法寫入 k6.log: EISDIR', code: 'EISDIR' }, exe)
            }
        })
    })

})
