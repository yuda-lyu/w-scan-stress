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

})
