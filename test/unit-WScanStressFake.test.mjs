//
// unit: 壓力測試之入口(src/WScanStress.mjs)之接線, 以假 k6(test/tools/fakeK6.mjs, 經攔截 spawn 代替 k6Path 指定之檔)走完流程, 不需真 k6、不發任何請求
//
// 對應規則(src/WScanStress.mjs 之 jsdoc, README 之〈Options〉〈session 與遮蔽〉, sgud/rule/rulebook.md 之 R03、R04、R18):
//   k6 之 stdout、stderr 印到主控台前遮蔽 session 之值; k6.log 與 report.txt 亦遮蔽;
//   k6 version 與 k6 run 皆不開視窗; 帶給 k6 之 OUT 路徑以 '/' 分隔;
//   opt 為 null 或 undefined 視為未給; opt 須為一般物件; session 須為物件(Map 等非物件拒收);
//   未能釋放之 session 以原子寫入存檔(不就地改寫既有目標); 指定之 k6Path、offline 給了而無效即拒絕
//
import { strict as assert } from 'assert'
import fs from 'fs'
import path from 'path'
import wss from '../src/WScanStress.mjs'
import { tapSpawn, captureConsole } from './tools/spawnTap.mjs'


let fd = path.resolve('./test/_tmp/WScanStressFake')
let fakeExe = path.join(fd, 'k6.exe')
let token = 'TOKEN-wire-0123456789abcdef'
let odd = 'pw"q\\z-wire-987654'
let scenario = { phases: [{ kind: 'sleep', sec: 1 }] }


describe('WScanStress: 接線(假 k6)', function () {
    this.timeout(60000)

    let tap = null
    let envOffline
    let fetchBak = null

    before(function () {
        fs.rmSync(fd, { recursive: true, force: true })
        fs.mkdirSync(fd, { recursive: true })
        fs.writeFileSync(fakeExe, 'fake', 'utf8')
        tap = tapSpawn({ fakeExe })
        //不連網之守門: 受測碼若未用 k6Path 而取得 k6, 只用快取(離線)且全域 fetch 一律拒絕
        envOffline = process.env.W_BIN_OFFLINE
        process.env.W_BIN_OFFLINE = '1'
        fetchBak = globalThis.fetch
        globalThis.fetch = (url) => {
            throw new Error(`network access is forbidden in tests: ${url}`)
        }
    })

    after(function () {
        tap.restore()
        globalThis.fetch = fetchBak
        if (envOffline === undefined) delete process.env.W_BIN_OFFLINE
        else process.env.W_BIN_OFFLINE = envOffline
        fs.rmSync(fd, { recursive: true, force: true })
        assert.ok(!fs.existsSync(fd))
    })

    it('主控台、k6.log、report.txt 皆不含 session 之值; k6 子行程 windowsHide; OUT 以 / 分隔', async function () {
        tap.calls.length = 0
        let { r, out, err } = await captureConsole(() => wss(path.join(fd, 'o1'), {
            scenario,
            mode: 'smoke',
            k6Path: fakeExe,
            getSessions: async () => [{ token, odd }],
            releaseSessions: async () => [],
        }))
        let log = fs.readFileSync(path.join(r.fdRun, 'smoke', 'k6.log'), 'utf8')
        let rep = fs.readFileSync(path.join(r.fdRun, 'report.txt'), 'utf8')
        for (let [name, t] of [['console', out + err], ['k6.log', log], ['report', rep]]) {
            //規則: session 之值(含跳脫形)不出現於主控台、k6.log 與報告(跨塊被另一串流切開亦不露出片段)
            assert.ok(!t.includes(token) && !t.includes(token.slice(0, 12)), name)
            assert.ok(!t.includes('z-wire-987654'), name)
        }
        //規則: 印出之 k6 輸出值改為 <鍵>
        assert.ok(out.includes('fake url ?token=<token>&odd=<odd> end'), out)
        assert.ok(err.includes('?token=<token>&odd=<odd>'), err)
        assert.ok(log.includes('fake url ?token=<token>&odd=<odd> end'), log)
        let mine = tap.calls.filter((c) => path.resolve(c.cmd) === fakeExe)
        //規則: k6 version 與 k6 run 皆不開視窗
        assert.deepStrictEqual(mine.map((c) => [c.args[0], c.opt.windowsHide]), [['version', true], ['run', true]])
        //規則: 帶給 k6 之 OUT 為以 / 分隔之 summary.json 路徑
        let outEnv = mine[1].opt.env.OUT
        assert.equal(outEnv, path.join(r.fdRun, 'smoke', 'summary.json').split(path.sep).join('/'))
        assert.ok(!outEnv.includes('\\'), outEnv)
    })

    it('逐級: 級間依 gap 休息後再加壓', async function () {
        tap.calls.length = 0
        let r = await wss(path.join(fd, 'o2'), { scenario, levels: [1, 2], gap: '1.5', quiet: true, k6Path: fakeExe, getSessions: async (n) => Array.from({ length: n }, () => ({ token })) })
        //規則: gap 為級間休息秒數(數字字串亦可): 兩級之 k6 run 啟動時刻至少相隔 gap(假 k6 一次不到 1 秒)
        assert.deepStrictEqual(r.levels.map((l) => l.vus), [1, 2])
        let runs = tap.calls.filter((c) => path.resolve(c.cmd) === fakeExe && c.args[0] === 'run')
        assert.equal(runs.length, 2)
        assert.ok(runs[1].t - runs[0].t >= 1500, `${runs[1].t - runs[0].t}`)
    })

    it('opt 為 null 視為未給; opt 非一般物件拒收', async function () {
        //規則: opt 本身為 null 視為未給
        await assert.rejects(wss(path.join(fd, 'o3'), null), /須給情境/)
        class O {
            constructor() {
                Object.assign(this, { scenario, mode: 'smoke', quiet: true, k6Path: fakeExe })
            }
        }
        //規則: opt 須為一般物件
        await assert.rejects(wss(path.join(fd, 'o3'), new O()), /opt 須為一般物件/)
        await assert.rejects(wss(path.join(fd, 'o3'), 'x'), /opt 須為一般物件/)
        assert.ok(!fs.existsSync(path.join(fd, 'o3')))
    })

    it('k6Path、offline 給了而無效即拒絕, 不取 session、不建夾', async function () {
        let called = false
        let getSessions = async () => {
            called = true
            return [{}]
        }
        //規則: 決定執行檔與是否連網之選項, 給了而無效即拒絕(不改用預設)
        await assert.rejects(wss(path.join(fd, 'o4'), { scenario, mode: 'smoke', quiet: true, k6Path: 0, getSessions }), /opt\.k6Path 須為字串/)
        await assert.rejects(wss(path.join(fd, 'o4'), { scenario, mode: 'smoke', quiet: true, k6Path: fakeExe, offline: 'true', getSessions }), /opt\.offline 須為布林值/)
        assert.equal(called, false)
        assert.ok(!fs.existsSync(path.join(fd, 'o4')))
    })

    it('getSessions 回傳 Map 等非物件元素: 拒收並移除空結果夾', async function () {
        let fdo = path.join(fd, 'o5')
        //規則: opt.getSessions 須回傳 session 物件之陣列(Map 之值序列化後遺失)
        await assert.rejects(wss(fdo, { scenario, mode: 'smoke', k6Path: fakeExe, quiet: true, getSessions: async () => [new Map([['token', token]])] }), /須回傳 session 物件之陣列/)
        assert.deepStrictEqual(fs.readdirSync(fdo), [])
    })

    it('getSessions 回傳之陣列混有非物件者: 其中之 session 物件先釋放再拒絕, 不遮蓋原始錯誤; 未能釋放者存檔', async function () {
        //規則: 取得 session 後任何失敗皆會呼叫 releaseSessions(只傳 session 物件), 結果夾無存檔者移除
        let fdo = path.join(fd, 'o5b')
        let bad = [{ token }, null, 'x', { odd }]
        let got = []
        let base = { scenario, mode: 'smoke', k6Path: fakeExe, quiet: true, getSessions: async () => bad }
        await assert.rejects(wss(fdo, {
            ...base,
            releaseSessions: async (ss) => {
                got.push(ss)
                return []
            }
        }), /須回傳 session 物件之陣列/)
        assert.deepStrictEqual(got, [[{ token }, { odd }]])
        assert.deepStrictEqual(fs.readdirSync(fdo), [])
        //規則: releaseSessions 拋錯不遮蓋原始錯誤, 未能釋放者存於結果資料夾
        await assert.rejects(wss(fdo, {
            ...base,
            releaseSessions: async () => {
                throw new Error('release-failed')
            }
        }), /須回傳 session 物件之陣列/)
        let dirs = fs.readdirSync(fdo)
        assert.equal(dirs.length, 1)
        assert.deepStrictEqual(fs.readdirSync(path.join(fdo, dirs[0])), ['sessions_pending.json'])
        assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(fdo, dirs[0], 'sessions_pending.json'), 'utf8')), [{ token }, { odd }])
        //規則: 無一為物件、空陣列、非陣列者不呼叫 releaseSessions; 未給 releaseSessions 者照常拒絕
        let n = 0
        for (let v of [[null, 'x'], [], null, { token }]) {
            await assert.rejects(wss(path.join(fd, 'o5c'), {
                ...base,
                getSessions: async () => v,
                releaseSessions: async () => {
                    n++
                    return []
                }
            }), /opt\.getSessions 須回傳/)
        }
        assert.equal(n, 0)
        await assert.rejects(wss(path.join(fd, 'o5c'), base), /須回傳 session 物件之陣列/)
        assert.deepStrictEqual(fs.readdirSync(path.join(fd, 'o5c')), [])
    })

    it('清單檔內之值(經 toJSON 者)亦遮蔽: 遮蔽清單取自實際交給 k6 之值', async function () {
        class S {
            #t = token
            toJSON() {
                return { token: this.#t }
            }
        }
        let { r, out, err } = await captureConsole(() => wss(path.join(fd, 'o9'), { scenario, mode: 'smoke', k6Path: fakeExe, getSessions: async () => [new S()] }))
        let log = fs.readFileSync(path.join(r.fdRun, 'smoke', 'k6.log'), 'utf8')
        //規則: k6 讀到之 session 值於主控台與 k6.log 皆遮蔽
        assert.ok(!(out + err).includes(token) && !log.includes(token), out)
        assert.ok(log.includes('?token=<token> end'), log)
    })

    it('報告內之 session 值(如以之為請求名稱)亦遮蔽', async function () {
        process.env.FAKE_K6_NAME = '1'
        let r
        try {
            r = await wss(path.join(fd, 'o10'), { scenario, mode: 'smoke', quiet: true, k6Path: fakeExe, getSessions: async () => [{ token }] })
        }
        finally {
            delete process.env.FAKE_K6_NAME
        }
        let rep = fs.readFileSync(path.join(r.fdRun, 'report.txt'), 'utf8')
        //規則: report.txt 與回傳之 report 不含 session 之值
        assert.ok(rep.includes('<token>'), rep)
        assert.ok(!rep.includes(token) && !r.report.includes(token), rep)
    })

    it('session 取值拋錯: 仍釋放 session, 原錯誤保留', async function () {
        let released = 0
        let s = {}
        Object.defineProperty(s, 'token', {
            enumerable: true,
            get() {
                throw new Error('讀取 session 失敗')
            },
        })
        //規則: 取得 session 後任何失敗皆釋放
        await assert.rejects(wss(path.join(fd, 'o11'), {
            scenario,
            mode: 'smoke',
            quiet: true,
            k6Path: fakeExe,
            getSessions: async () => [s],
            releaseSessions: async () => {
                released++
                return []
            },
        }), /讀取 session 失敗/)
        assert.equal(released, 1)
    })

    it('未能釋放者無法序列化(錯誤訊息為空)時不得記為已存檔', async function () {
        let logs = []
        let orig = console.log
        console.log = (m) => logs.push(String(m))
        let r
        try {
            r = await wss(path.join(fd, 'o12'), {
                scenario,
                mode: 'smoke',
                quiet: true,
                k6Path: fakeExe,
                getSessions: async () => [{ token }],
                releaseSessions: async () => Object.assign([{ a: 1 }], {
                    toJSON() {
                        throw new Error('')
                    },
                }),
            })
        }
        finally {
            console.log = orig
        }
        //規則: 無法寫入者記訊息, 全部失敗時提示由回傳值取得
        assert.ok(!logs.some((m) => m.includes('已存')), logs.join('\n'))
        assert.ok(logs.some((m) => m.includes('皆無法存檔')), logs.join('\n'))
        assert.equal(r.pending.length, 1)
        assert.ok(!fs.existsSync(path.join(r.fdRun, 'sessions_pending.json')))
    })

    it('已移除之 fdTools 給 null 視為未給', async function () {
        //規則: 值為 undefined、null 之鍵視為未給
        await assert.rejects(wss(path.join(fd, 'o13'), { fdTools: null }), /須給情境/)
    })

    it('getSessions 以 opt 為 this 呼叫(行為不變); labels 非物件者視為未給', async function () {
        let opt = {
            scenario,
            mode: 'smoke',
            quiet: true,
            k6Path: fakeExe,
            labels: 'abc',
            meta: 'xyz',
            list: [{ token }],
            getSessions(n) {
                return this.list
            },
        }
        let r = await wss(path.join(fd, 'o6'), opt)
        let meta = JSON.parse(fs.readFileSync(path.join(r.fdRun, 'meta.json'), 'utf8'))
        //規則: 非預期之 labels、meta 視為未給(不逐字展開字串)
        assert.deepStrictEqual(meta.labels, {})
        assert.ok(!Object.hasOwn(meta, '0'))
        assert.equal(meta.nSessions, 1)
    })

    it('未能釋放之 session 以原子寫入存於 fpPending: 不就地改寫既有目標(硬連結之另一名維持原內容)', async function () {
        let fdp = path.join(fd, 'o7')
        fs.mkdirSync(fdp, { recursive: true })
        let other = path.join(fdp, 'other.json')
        let fpPending = path.join(fdp, 'pending.json')
        fs.writeFileSync(other, 'ORIGINAL', 'utf8')
        fs.linkSync(other, fpPending)
        let r = await wss(path.join(fdp, 'out'), { scenario, mode: 'smoke', quiet: true, k6Path: fakeExe, fpPending, getSessions: async () => [{ token }], releaseSessions: async (ss) => ss })
        //規則: 未能釋放者存於 fpPending(原子寫入: 先寫暫存檔再取代目標)
        assert.deepStrictEqual(JSON.parse(fs.readFileSync(fpPending, 'utf8')), [{ token }])
        assert.equal(fs.readFileSync(other, 'utf8'), 'ORIGINAL')
        assert.deepStrictEqual(r.pending, [{ token }])
        assert.deepStrictEqual(fs.readdirSync(fdp).sort(), ['other.json', 'out', 'pending.json'])
    })

    it('fpPending 無法寫入(為資料夾): 改存結果資料夾', async function () {
        let fdp = path.join(fd, 'o8')
        let fpPending = path.join(fdp, 'dir')
        fs.mkdirSync(fpPending, { recursive: true })
        let r = await wss(path.join(fdp, 'out'), { scenario, mode: 'smoke', quiet: true, k6Path: fakeExe, fpPending, getSessions: async () => [{ token }], releaseSessions: async (ss) => ss })
        //規則: 指定之路徑無法寫入時改存結果資料夾之 sessions_pending.json
        assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(r.fdRun, 'sessions_pending.json'), 'utf8')), [{ token }])
    })

    it('fdOut 無效: 任何副作用前拒絕(逐值一案)', async function () {
        let sb = path.join(fd, 'cwd-fdout')
        fs.rmSync(sb, { recursive: true, force: true })
        fs.mkdirSync(sb, { recursive: true })
        let cwdBak = process.cwd()
        let called = 0
        let getSessions = async () => {
            called++
            return [{}]
        }
        let cases = [
            ['', /invalid fdOut: must be a non-empty string/],
            ['   ', /invalid fdOut: must be a non-blank string/],
            ['　', /invalid fdOut: must be a non-blank string/],
            [undefined, /invalid fdOut: must be a non-empty string/],
            [null, /invalid fdOut: must be a non-empty string/],
            [123, /invalid fdOut: must be a non-empty string/],
            [{}, /invalid fdOut: must be a non-empty string/],
            [['x'], /invalid fdOut: must be a non-empty string/],
            ['a\0b', /invalid fdOut: must not contain a NUL character/],
        ]
        try {
            process.chdir(sb)
            for (let [v, re] of cases) {
                tap.calls.length = 0
                called = 0
                //規則: fdOut 非字串、空字串、純空白、含 NUL 即拒, 先於讀 opt、取得 k6、取 session、建立資料夾(dspec K2、V17、V19、V20)
                await assert.rejects(wss(v, { scenario, mode: 'smoke', quiet: true, k6Path: fakeExe, getSessions }), re, JSON.stringify(v))
                //規則: 無效時不起 k6、不取 session、不在工作目錄留下任何檔案
                assert.equal(tap.calls.length, 0, JSON.stringify(v))
                assert.equal(called, 0, JSON.stringify(v))
                assert.deepStrictEqual(fs.readdirSync(sb), [], JSON.stringify(v))
            }
            //規則: fdOut 之檢查先於讀 opt: opt 亦無效時回報者為 fdOut
            await assert.rejects(wss('', 'x'), /invalid fdOut: must be a non-empty string/)
        }
        finally {
            process.chdir(cwdBak)
            fs.rmSync(sb, { recursive: true, force: true })
        }
    })

    it('fdOut 明給 \'.\': 照常(相對路徑可)', async function () {
        let sb = path.join(fd, 'cwd-dot')
        fs.rmSync(sb, { recursive: true, force: true })
        fs.mkdirSync(sb, { recursive: true })
        let cwdBak = process.cwd()
        let r
        try {
            process.chdir(sb)
            //規則: '.' 與相對路徑照常接受(要寫目前工作目錄須明給 '.'), resolve 後據以建立結果夾
            r = await wss('.', { scenario, mode: 'smoke', quiet: true, k6Path: fakeExe, getSessions: async () => [{}] })
        }
        finally {
            process.chdir(cwdBak)
        }
        try {
            assert.ok(r && r.fdRun, String(r))
            //規則: 結果夾落在指定之資料夾(偵測之值即使用之值)
            assert.equal(path.dirname(path.resolve(r.fdRun)), path.resolve(sb))
            assert.ok(fs.existsSync(path.join(r.fdRun, 'meta.json')))
        }
        finally {
            fs.rmSync(sb, { recursive: true, force: true })
        }
    })

    it('meta.json 第二次寫入不就地改寫(硬連結之另一名維持首次內容)', async function () {
        let fdo = path.join(fd, 'o-meta-link')
        fs.rmSync(fdo, { recursive: true, force: true })
        let other = ''
        let r = await wss(fdo, {
            scenario,
            mode: 'smoke',
            quiet: true,
            k6Path: fakeExe,
            getSessions: async () => [{}],
            releaseSessions: async () => {
                let ent = fs.readdirSync(fdo, { withFileTypes: true }).find((e) => e.isDirectory())
                let fpMeta = path.join(fdo, ent.name, 'meta.json')
                other = path.join(fdo, 'meta.link.json')
                fs.linkSync(fpMeta, other)
                return []
            },
        })
        //規則: meta.json 以原子寫入(暫存檔後改名取代), 不就地改寫(硬連結之另一名不受第二次寫入影響)
        assert.ok(!JSON.parse(fs.readFileSync(other, 'utf8')).nReleased, other)
        assert.equal(JSON.parse(fs.readFileSync(path.join(r.fdRun, 'meta.json'), 'utf8')).nReleased, 1)
        //規則: 成功後不留暫存檔
        assert.deepStrictEqual(fs.readdirSync(r.fdRun).filter((x) => x.endsWith('.tmp')), [])
    })

    it('meta.json 更新寫到一半失敗: resolve, 舊 meta 完整, 有報告, 記日誌', async function () {
        let fdo = path.join(fd, 'o-meta-enospc')
        fs.rmSync(fdo, { recursive: true, force: true })
        let logs = []
        let origLog = console.log
        let origW = fs.writeFileSync
        fs.writeFileSync = function (fp, data, o) {
            let bn = path.basename(String(fp))
            if (bn.startsWith('meta.json') && String(data).includes('nReleased')) {
                origW.call(fs, fp, String(data).slice(0, 20), (o && typeof o === 'object') ? { ...o } : o)
                throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' })
            }
            return origW.call(fs, fp, data, o)
        }
        console.log = (m) => logs.push(String(m))
        let r = null
        let rej = null
        try {
            //規則: 第二次(更新)寫入失敗只記日誌, 舊 meta.json 完整保留, 流程照常出報告
            r = await wss(fdo, { scenario, mode: 'smoke', quiet: true, k6Path: fakeExe, getSessions: async () => [{}] }).catch((e) => {
                rej = e
                return null
            })
        }
        finally {
            fs.writeFileSync = origW
            console.log = origLog
        }
        assert.ok(!rej, rej && rej.message)
        let meta = JSON.parse(fs.readFileSync(path.join(r.fdRun, 'meta.json'), 'utf8'))
        assert.ok(!('nReleased' in meta), JSON.stringify(meta))
        assert.ok(fs.existsSync(path.join(r.fdRun, 'report.txt')))
        //規則: 日誌只指名檔名與錯誤碼, 不帶路徑(V20)
        assert.ok(logs.includes('無法更新 meta.json: ENOSPC'), logs.join('\n'))
        assert.deepStrictEqual(fs.readdirSync(r.fdRun).filter((x) => x.endsWith('.tmp')), [])
    })

    it('meta.json 首次寫入失敗: reject 帶 code, 已釋放, 不留檔與暫存', async function () {
        let fdo = path.join(fd, 'o-meta-first')
        fs.rmSync(fdo, { recursive: true, force: true })
        let released = 0
        let origW = fs.writeFileSync
        fs.writeFileSync = function (fp, data, o) {
            let bn = path.basename(String(fp))
            if (bn.startsWith('meta.json')) {
                origW.call(fs, fp, String(data).slice(0, 20), (o && typeof o === 'object') ? { ...o } : o)
                throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' })
            }
            return origW.call(fs, fp, data, o)
        }
        let err = null
        try {
            //規則: 首次寫入失敗於 try 內抛錯(帶 code), 仍經 finally 釋放 session 後 reject
            err = await wss(fdo, {
                scenario,
                mode: 'smoke',
                quiet: true,
                k6Path: fakeExe,
                getSessions: async () => [{}],
                releaseSessions: async () => {
                    released++
                    return []
                },
            }).then(() => null, (e) => e)
        }
        finally {
            fs.writeFileSync = origW
        }
        assert.ok(err, 'should reject')
        //規則: 訊息只指名寫入目標與錯誤碼, 不帶路徑(V20)
        assert.equal(err.message, '無法寫入 meta.json: ENOSPC')
        assert.equal(err.code, 'ENOSPC')
        assert.equal(released, 1)
        let dir = fs.readdirSync(fdo, { withFileTypes: true }).find((e) => e.isDirectory())
        assert.ok(!fs.existsSync(path.join(fdo, dir.name, 'meta.json')))
        assert.deepStrictEqual(fs.readdirSync(path.join(fdo, dir.name)).filter((x) => x.endsWith('.tmp')), [])
    })

    it('meta.json 更新時序列化拋錯(使用方之值於施壓後改變): resolve, 有報告, 日誌遮蔽 session 之值', async function () {
        let fdo = path.join(fd, 'o-meta-throw')
        fs.rmSync(fdo, { recursive: true, force: true })
        let broken = false
        let extra = {
            toJSON: () => {
                if (broken) throw new Error(`boom ${token}`)
                return {}
            },
        }
        let logs = []
        let origLog = console.log
        console.log = (m) => logs.push(String(m))
        let r = null
        let rej = null
        try {
            //規則: 結尾之 meta.json 更新與其他收尾項目各自獨立, 序列化拋錯只記日誌, 不使整輪結果遺失(R04③)
            r = await wss(fdo, {
                scenario,
                mode: 'smoke',
                quiet: true,
                k6Path: fakeExe,
                meta: () => ({ extra }),
                getSessions: async () => [{ token }],
                releaseSessions: async () => {
                    broken = true
                    return []
                },
            }).catch((e) => {
                rej = e
                return null
            })
        }
        finally {
            console.log = origLog
        }
        assert.ok(!rej, rej && rej.message)
        assert.ok(fs.existsSync(path.join(r.fdRun, 'report.txt')))
        //規則: 舊(首次寫入之)meta.json 完整保留
        assert.ok(!('nReleased' in JSON.parse(fs.readFileSync(path.join(r.fdRun, 'meta.json'), 'utf8'))))
        let all = logs.join('\n')
        assert.ok(all.includes('無法更新 meta.json: boom <token>'), all)
        //規則: 記錄之訊息中 session 之值已遮蔽(R04②、R18)
        assert.ok(!all.includes(token), all)
    })

    it('meta.json 更新拋錯不遮蓋原始錯誤: reject 者為施壓流程之錯誤, 且已釋放', async function () {
        let fdo = path.join(fd, 'o-meta-mask')
        fs.rmSync(fdo, { recursive: true, force: true })
        let extra = {}
        let released = 0
        let err = await wss(fdo, {
            scenario,
            mode: 'smoke',
            quiet: true,
            k6Path: fakeExe,
            meta: () => {
                //使該級之輸出資料夾名被一般檔案占住: 首次寫入 meta.json 之後之 mkdir 拋 EEXIST
                let ent = fs.readdirSync(fdo, { withFileTypes: true }).find((e) => e.isDirectory())
                fs.writeFileSync(path.join(fdo, ent.name, 'smoke'), 'x', 'utf8')
                return { extra }
            },
            getSessions: async () => [{}],
            releaseSessions: async () => {
                released++
                extra.n = 1n //更新 meta.json 時 JSON.stringify 拋 TypeError
                return []
            },
        }).then(() => null, (e) => e)
        //規則: 收尾之任一項失敗只記錄, 不遮蓋 try 區塊之原始錯誤(R04③)
        assert.ok(err, 'should reject')
        assert.equal(err.code, 'EEXIST', err.message)
        assert.equal(released, 1)
    })


    //清單檔(.manifest.json)、sys.json、report.txt 之寫入與清單檔之刪除(R04③、R19): 流程維持(寫入失敗 reject 且已釋放, 刪除失敗只記日誌), 訊息不帶路徑, 不留半份與暫存檔
    let listAll = (dir) => {
        let out = []
        let walk = (d) => {
            for (let e of fs.readdirSync(d, { withFileTypes: true })) {
                let fp = path.join(d, e.name)
                out.push(fp)
                if (e.isDirectory()) walk(fp)
            }
        }
        if (fs.existsSync(dir)) walk(dir)
        return out
    }
    let runOf = (fdo) => path.join(fdo, fs.readdirSync(fdo, { withFileTypes: true }).find((e) => e.isDirectory()).name)
    //runIt, 跑一輪並回傳 { err, released, logs }(日誌以 console.log 擷取); extra 為增補之 opt
    let runIt = async (fdo, extra = {}) => {
        fs.rmSync(fdo, { recursive: true, force: true })
        let released = 0
        let logs = []
        let origLog = console.log
        console.log = (m) => logs.push(String(m))
        let err = null
        let r = null
        try {
            r = await wss(fdo, {
                scenario,
                mode: 'smoke',
                quiet: true,
                k6Path: fakeExe,
                getSessions: async () => [{ token }],
                releaseSessions: async () => {
                    released++
                    return []
                },
                ...extra,
            }).then((x) => x, (e) => {
                err = e
                return null
            })
        }
        finally {
            console.log = origLog
        }
        return { err, r, released, logs }
    }

    it('成功時: 清單檔已刪, 結果夾只有預期之檔(無暫存檔、無半份)', async function () {
        let { err, r, released } = await runIt(path.join(fd, 'o-w-ok'))
        assert.ok(!err, err && err.message)
        //規則: 清單檔於結束時刪除; 各檔原子寫入, 成功後不留暫存檔
        let rel = listAll(r.fdRun).map((x) => path.relative(r.fdRun, x).split(path.sep).join('/')).sort()
        assert.deepStrictEqual(rel, ['meta.json', 'report.txt', 'smoke', 'smoke/k6.log', 'smoke/summary.json', 'smoke/sys.json'])
        assert.equal(released, 1)
    })

    for (let target of ['.manifest.json', 'sys.json', 'report.txt']) {
        it(`${target} 寫入失敗(磁碟已滿): reject 帶 code, 訊息不帶路徑, 已釋放, 不留半份與暫存`, async function () {
            let fdo = path.join(fd, `o-wf-${target.replace(/\W/g, '')}`)
            let origW = fs.writeFileSync
            fs.writeFileSync = function (fp, data, o) {
                if (path.basename(String(fp)).startsWith(target)) {
                    origW.call(fs, fp, String(data).slice(0, 5), (o && typeof o === 'object') ? { ...o } : o)
                    throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' })
                }
                return origW.call(fs, fp, data, o)
            }
            let res = null
            try {
                res = await runIt(fdo)
            }
            finally {
                fs.writeFileSync = origW
            }
            //規則: 寫入失敗仍拋錯(帶 code, 不變成靜默), 取得 session 後之失敗皆經 finally 釋放; 訊息只指名寫入目標與錯誤碼, 不帶路徑(V20)
            assert.ok(res.err, 'should reject')
            assert.equal(res.err.message, `無法寫入 ${target}: ENOSPC`)
            assert.equal(res.err.code, 'ENOSPC')
            assert.equal(res.released, 1)
            //規則: 原子寫入, 失敗不留半份檔與暫存檔(結果夾內無以該檔名起首之項目)
            assert.deepStrictEqual(listAll(fdo).filter((x) => path.basename(x).startsWith(target)), [])
        })

        it(`${target} 之位置被資料夾占住: reject(原因為固定說明, 不帶路徑), 已釋放, 不刪除該資料夾`, async function () {
            let fdo = path.join(fd, `o-wd-${target.replace(/\W/g, '')}`)
            //使目標之位置於寫入前已是資料夾(.manifest.json 於情境產生時、其餘於 meta 回呼時, 皆在該檔寫入之前)
            let mk = () => {
                let dir = target === 'sys.json' ? path.join(runOf(fdo), 'smoke', target) : path.join(runOf(fdo), target)
                fs.mkdirSync(dir, { recursive: true })
            }
            let extra = {
                meta: () => {
                    mk()
                    return {}
                },
            }
            if (target === '.manifest.json') {
                extra = {
                    buildScenario: async () => {
                        mk()
                        return scenario
                    },
                }
            }
            let res = await runIt(fdo, extra)
            //規則: 目標位置不是一般檔案時仍拋錯(不變成靜默), 已釋放; 訊息不帶路徑
            assert.ok(res.err, 'should reject')
            assert.equal(res.err.message, `無法寫入 ${target}: invalid fp: must be a file or not exist`)
            assert.equal(res.err.code, undefined)
            assert.equal(res.released, 1)
            let dir = target === 'sys.json' ? path.join(runOf(fdo), 'smoke', target) : path.join(runOf(fdo), target)
            assert.ok(fs.statSync(dir).isDirectory(), '不得刪除或取代該資料夾')
            //規則: 清單檔之位置為資料夾者, 刪除失敗只記日誌(含原因, 不阻斷釋放)
            if (target === '.manifest.json') assert.ok(res.logs.some((m) => m.includes('無法刪除清單檔') && m.endsWith('請手動刪除: invalid fp: must be a file or not exist')), res.logs.join('\n'))
        })
    }

    it('清單檔寫入失敗而其暫存檔亦清不掉: 日誌列出該暫存檔之路徑(內容含 session 之值), reject 與釋放不變', async function () {
        let fdo = path.join(fd, 'o-wf-leftover')
        let isTmp = (fp) => /^\.manifest\.json\..+\.tmp$/.test(path.basename(String(fp)))
        let origW = fs.writeFileSync
        let origU = fs.unlinkSync
        fs.writeFileSync = function (fp, data, o) {
            let out = origW.call(fs, fp, data, (o && typeof o === 'object') ? { ...o } : o)
            if (isTmp(fp)) throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' })
            return out
        }
        fs.unlinkSync = function (fp) {
            if (isTmp(fp)) throw Object.assign(new Error('EIO: i/o error, unlink'), { code: 'EIO' })
            return origU.call(fs, fp)
        }
        let res = null
        try {
            res = await runIt(fdo)
        }
        finally {
            fs.writeFileSync = origW
            fs.unlinkSync = origU
        }
        assert.equal(res.err && res.err.message, '無法寫入 .manifest.json: ENOSPC')
        assert.equal(res.released, 1)
        let left = listAll(fdo).filter(isTmp)
        assert.equal(left.length, 1, '夾具前提: 暫存檔確實殘留')
        assert.ok(fs.readFileSync(left[0], 'utf8').includes(token), '夾具前提: 殘留者含 session 之值')
        //規則: 殘留之暫存檔含 session 之值, 須告知使用者其路徑
        assert.ok(res.logs.includes(`無法刪除清單檔之暫存檔 ${left[0]}(含 session 之值), 請手動刪除: EIO`), res.logs.join('\n'))
        assert.ok(!res.logs.join('\n').includes(token))
    })

    it('清單檔寫入時結果夾已被外力刪除: reject(不重建結果夾), 已釋放', async function () {
        let fdo = path.join(fd, 'o-wf-parent')
        let res = await runIt(fdo, {
            buildScenario: async () => {
                fs.rmSync(runOf(fdo), { recursive: true, force: true })
                return scenario
            },
        })
        //規則: 上層資料夾不存在時拒絕寫入, 不自動重建(與改前之 ENOENT 同為拋錯); 訊息不帶路徑
        assert.ok(res.err, 'should reject')
        assert.equal(res.err.message, '無法寫入 .manifest.json: invalid fp: must be in an existing folder')
        assert.equal(res.released, 1)
        assert.deepStrictEqual(listAll(fdo), [])
    })

    for (let [name, mkErr, reason] of [
        ['有錯誤碼', () => Object.assign(new Error('EIO: i/o error, unlink'), { code: 'EIO' }), 'EIO'],
        ['無錯誤碼', () => new Error('boom'), '刪除失敗'],
    ]) {
        it(`清單檔刪除失敗(${name}): 只記日誌(含原因, 不帶 Node 原生訊息), 不阻斷釋放與報告, 結果 resolve`, async function () {
            let fdo = path.join(fd, `o-del-${reason === 'EIO' ? 'code' : 'nocode'}`)
            let origU = fs.unlinkSync
            fs.unlinkSync = function (fp) {
                if (path.basename(String(fp)) === '.manifest.json') throw mkErr()
                return origU.call(fs, fp)
            }
            let res = null
            try {
                res = await runIt(fdo)
            }
            finally {
                fs.unlinkSync = origU
            }
            //規則: 清單檔刪除失敗不阻斷其餘收尾(釋放 session、meta、報告), 不遮蓋結果; 日誌提示手動刪除並附原因(錯誤碼, 無則「刪除失敗」)
            assert.ok(!res.err, res.err && res.err.message)
            assert.equal(res.released, 1)
            assert.ok(fs.existsSync(path.join(res.r.fdRun, 'report.txt')))
            let line = res.logs.find((m) => m.startsWith('無法刪除清單檔 '))
            assert.ok(line, res.logs.join('\n'))
            //規則: 日誌指出該清單檔之路徑(使用者據以手動刪除), 並註明含 session 之值
            assert.equal(line, `無法刪除清單檔 ${path.join(res.r.fdRun, '.manifest.json')}(含 session 之值), 請手動刪除: ${reason}`)
            assert.ok(fs.existsSync(path.join(res.r.fdRun, '.manifest.json')), '刪除失敗時檔案仍在(日誌已提示)')
        })
    }

    it('sys.json 之內容與格式: 固定四鍵、縮排 1 空白之 JSON', async function () {
        let { err, r } = await runIt(path.join(fd, 'o-sys-fmt'))
        assert.ok(!err, err && err.message)
        let text = fs.readFileSync(path.join(r.fdRun, 'smoke', 'sys.json'), 'utf8')
        let o = JSON.parse(text)
        //規則: sys.json 記錄該級之歷時(sec)、取樣(samples)與施壓前後各行程之資源(procBefore、procAfter), 報告與對照由此讀取
        assert.deepStrictEqual(Object.keys(o).sort(), ['procAfter', 'procBefore', 'samples', 'sec'])
        assert.equal(typeof o.sec, 'number')
        assert.ok(Number.isFinite(o.sec) && o.sec >= 0, String(o.sec))
        assert.ok(Array.isArray(o.samples))
        assert.equal(typeof o.procBefore, 'object')
        assert.equal(typeof o.procAfter, 'object')
        //規則: 以 JSON.stringify(…, null, 1) 序列化(縮排 1 空白), 讀回再序列化逐字相同
        assert.ok(text.includes('\n "sec": '), text.slice(0, 80))
        assert.equal(text, JSON.stringify(o, null, 1))
    })

    it('sys.json 寫入時該級資料夾已被外力刪除: reject(不重建該級資料夾), 已釋放', async function () {
        let fdo = path.join(fd, 'o-sys-gone')
        let origR = fs.readFileSync
        let lvDir = ''
        fs.readFileSync = function (fp, ...rest) {
            let out = origR.call(fs, fp, ...rest)
            //sys.json 尚未寫入時之 k6.log 讀取, 只有施壓後之遮蔽(maskFile; k6 輸出已於串流遮蔽, 故讀後不改寫): 讀完即移除該級資料夾
            if (typeof fp === 'string' && path.basename(fp) === 'k6.log' && !fs.existsSync(path.join(path.dirname(fp), 'sys.json'))) {
                lvDir = path.dirname(fp)
                fs.rmSync(lvDir, { recursive: true, force: true })
            }
            return out
        }
        let res = null
        try {
            res = await runIt(fdo)
        }
        finally {
            fs.readFileSync = origR
        }
        assert.ok(lvDir, '應曾進入施壓後 k6.log 之遮蔽讀取(夾具前提)')
        //規則: sys.json 只寫入既有之該級資料夾(createParent:false), 資料夾不存在即拒絕、不重建; 訊息不帶路徑; 取得 session 後之失敗皆釋放
        assert.ok(res.err, 'should reject')
        assert.equal(res.err.message, '無法寫入 sys.json: invalid fp: must be in an existing folder')
        assert.equal(res.released, 1)
        assert.ok(!fs.existsSync(lvDir), '不得重建該級資料夾')
    })

    it('report.txt 寫入時結果夾已被外力刪除: reject(不重建結果夾), 已釋放', async function () {
        let fdo = path.join(fd, 'o-rep-gone')
        let origR = fs.readFileSync
        let runDir = ''
        fs.readFileSync = function (fp, ...rest) {
            let out = origR.call(fs, fp, ...rest)
            //sys.json 已寫入後之 k6.log 讀取, 只有 buildReport 之失敗統計: 讀完即移除整個結果夾
            if (typeof fp === 'string' && path.basename(fp) === 'k6.log' && fs.existsSync(path.join(path.dirname(fp), 'sys.json'))) {
                runDir = path.dirname(path.dirname(fp))
                fs.rmSync(runDir, { recursive: true, force: true })
            }
            return out
        }
        let res = null
        try {
            res = await runIt(fdo)
        }
        finally {
            fs.readFileSync = origR
        }
        assert.ok(runDir, '應曾進入 buildReport 之 k6.log 讀取(夾具前提)')
        //規則: report.txt 只寫入既有之結果夾(createParent:false), 結果夾不存在即拒絕、不重建; 訊息不帶路徑; session 已於其前釋放
        assert.ok(res.err, 'should reject')
        assert.equal(res.err.message, '無法寫入 report.txt: invalid fp: must be in an existing folder')
        assert.equal(res.released, 1)
        assert.ok(!fs.existsSync(runDir), '不得重建結果夾')
    })

    it('k6Path 指向不存在之檔: 於取 session 前 reject, 訊息指出該檔之絕對路徑', async function () {
        let miss = path.join(fd, 'nope', 'k6.exe')
        let called = false
        //規則: 指定之 k6 不存在即拋錯(不改用預設), 訊息帶該檔之路徑; 不取 session
        await assert.rejects(wss(path.join(fd, 'o-k6-miss'), {
            scenario,
            mode: 'smoke',
            quiet: true,
            k6Path: miss,
            getSessions: async () => {
                called = true
                return [{}]
            },
        }), (e) => e.message === `指定之 k6 不存在:${path.resolve(miss)}`)
        assert.equal(called, false)
    })

})
