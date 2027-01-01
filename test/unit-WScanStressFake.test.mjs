//
// unit: 壓力測試之入口(src/WScanStress.mjs)之接線, 以假 k6(test/tools/fakeK6.mjs, 經攔截 spawn 代替 k6Path 指定之檔)走完流程, 不需真 k6、不發任何請求
//
// 對應規則(src/WScanStress.mjs 之 jsdoc, README 之〈Options〉〈session 與遮蔽〉, sgud/rule/rulebook.md 之 R03、R04、R18):
//   k6 之 stdout、stderr 印到主控台前遮蔽 session 之值; k6.log 與 report.txt 亦遮蔽;
//   k6 version 與 k6 run 皆不開視窗; 帶給 k6 之 OUT 路徑以 '/' 分隔;
//   opt 為 null 或 undefined 視為未給; opt 須為一般物件; session 須為物件(Map 等非物件拒收);
//   未能釋放之 session 以原子寫入存檔(不就地改寫既有目標): 既有檔為 JSON 陣列者接續其後, 其餘既有檔不覆寫而改存同夾加序號之新檔;
//   可代入 {{鍵}} 之數值(含 BigInt)亦遮蔽; 情境引用而 session 沒有之鍵只提示個數; meta 以其 JSON 表示遮蔽後寫入;
//   指定之 k6Path、offline 給了而無效即拒絕
//
import { strict as assert } from 'assert'
import fs from 'fs'
import os from 'os'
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
    let envBak = {}
    let fetchBak = null

    before(function () {
        fs.rmSync(fd, { recursive: true, force: true })
        fs.mkdirSync(fd, { recursive: true })
        fs.writeFileSync(fakeExe, 'fake', 'utf8')
        tap = tapSpawn({ fakeExe })
        //不連網、不跑真 k6 之守門: 受測碼若未用 k6Path 而改取得 k6, 快取指向空夾、無鏡像、離線, 即以離線缺檔拒絕; 全域 fetch 一律拒絕
        for (let k of ['W_BIN_OFFLINE', 'W_BIN_CACHE', 'W_BIN_MIRROR']) envBak[k] = process.env[k]
        process.env.W_BIN_OFFLINE = '1'
        process.env.W_BIN_CACHE = path.join(fd, 'empty-cache')
        delete process.env.W_BIN_MIRROR
        fetchBak = globalThis.fetch
        globalThis.fetch = (url) => {
            throw new Error(`network access is forbidden in tests: ${url}`)
        }
    })

    after(function () {
        tap.restore()
        globalThis.fetch = fetchBak
        for (let k of Object.keys(envBak)) {
            if (envBak[k] === undefined) delete process.env[k]
            else process.env[k] = envBak[k]
        }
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
        await assert.rejects(wss(path.join(fd, 'o3'), null), /invalid opt\.scenario: must be an object when opt\.buildScenario is not given/)
        class O {
            constructor() {
                Object.assign(this, { scenario, mode: 'smoke', quiet: true, k6Path: fakeExe })
            }
        }
        //規則: opt 須為一般物件
        await assert.rejects(wss(path.join(fd, 'o3'), new O()), /^Error: invalid opt: must be a readable object$/)
        await assert.rejects(wss(path.join(fd, 'o3'), 'x'), /^Error: invalid opt: must be a readable object$/)
        assert.ok(!fs.existsSync(path.join(fd, 'o3')))
    })

    it('k6Path、offline 給了而無效即拒絕, 不取 session、不建夾', async function () {
        let called = false
        let getSessions = async () => {
            called = true
            return [{}]
        }
        //規則: 決定執行檔與是否連網之選項, 給了而無效即拒絕(不改用預設)
        await assert.rejects(wss(path.join(fd, 'o4'), { scenario, mode: 'smoke', quiet: true, k6Path: 0, getSessions }), /^Error: invalid opt\.k6Path: must be a string$/)
        await assert.rejects(wss(path.join(fd, 'o4'), { scenario, mode: 'smoke', quiet: true, k6Path: fakeExe, offline: 'true', getSessions }), /^Error: invalid opt\.offline: must be a boolean$/)
        assert.equal(called, false)
        assert.ok(!fs.existsSync(path.join(fd, 'o4')))
    })

    it('getSessions 回傳 Map 等非物件元素: 拒收並移除空結果夾', async function () {
        let fdo = path.join(fd, 'o5')
        //規則: opt.getSessions 須回傳 session 物件之陣列(Map 之值序列化後遺失)
        await assert.rejects(wss(fdo, { scenario, mode: 'smoke', k6Path: fakeExe, quiet: true, getSessions: async () => [new Map([['token', token]])] }), /invalid opt\.getSessions: must return an array of plain objects/)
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
        }), /invalid opt\.getSessions: must return an array of plain objects/)
        assert.deepStrictEqual(got, [[{ token }, { odd }]])
        assert.deepStrictEqual(fs.readdirSync(fdo), [])
        //規則: releaseSessions 拋錯不遮蓋原始錯誤, 未能釋放者存於結果資料夾
        await assert.rejects(wss(fdo, {
            ...base,
            releaseSessions: async () => {
                throw new Error('release-failed')
            }
        }), /invalid opt\.getSessions: must return an array of plain objects/)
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
            }), /invalid opt\.getSessions: must return/)
        }
        assert.equal(n, 0)
        await assert.rejects(wss(path.join(fd, 'o5c'), base), /invalid opt\.getSessions: must return an array of plain objects/)
        assert.deepStrictEqual(fs.readdirSync(path.join(fd, 'o5c')), [])
    })

    it('清單檔內之值(經 toJSON 者)亦遮蔽: 遮蔽清單取自實際交給 k6 之值', async function () {
        //session 本身為一般物件, 其值只經 toJSON 交給 k6(Object.entries 只見到函數)
        let s = {
            toJSON() {
                return { token }
            },
        }
        let { r, out, err } = await captureConsole(() => wss(path.join(fd, 'o9'), { scenario, mode: 'smoke', k6Path: fakeExe, getSessions: async () => [s] }))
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
        await assert.rejects(wss(path.join(fd, 'o13'), { fdTools: null }), /invalid opt\.scenario: must be an object when opt\.buildScenario is not given/)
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

    it('labels 無法轉為 JSON(循環參照、BigInt): 視為未給, 照常施壓', async function () {
        let loop = { smoke: 'ZZLB' }
        loop.self = loop
        for (let [label, labels] of [['loop', loop], ['big', { smoke: 'ZZLB', n: 1n }]]) {
            let r = await wss(path.join(fd, `o-lbbad-${label}`), { scenario, mode: 'smoke', quiet: true, k6Path: fakeExe, procPorts: { smoke: 1 }, labels })
            //規則: labels 非預期者視為未給: meta.json 之 labels 為空物件, 報告不附顯示名稱
            assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(r.fdRun, 'meta.json'), 'utf8')).labels, {}, label)
            assert.ok(!r.report.includes('ZZLB'), r.report)
        }
    })

    //pendIt, 以 fpPending 跑一輪而全部 session 皆未能釋放, 回傳{ r, out }
    let pendIt = async (fdp, fpPending, over = {}) => {
        return await captureConsole(() => wss(path.join(fdp, 'out'), { scenario, mode: 'smoke', quiet: true, k6Path: fakeExe, fpPending, getSessions: async () => [{ token }], releaseSessions: async (ss) => ss, ...over }))
    }

    it('fpPending 之既有內容為 JSON 陣列: 本次未能釋放者接於其後; 原子寫入, 不就地改寫(硬連結之另一名維持原內容)', async function () {
        let fdp = path.join(fd, 'o7')
        fs.mkdirSync(fdp, { recursive: true })
        let other = path.join(fdp, 'other.json')
        let fpPending = path.join(fdp, 'pending.json')
        let old = JSON.stringify([{ token: 'earlier-1' }, { token: 'earlier-2' }])
        fs.writeFileSync(other, old, 'utf8')
        fs.linkSync(other, fpPending)
        let { r, out } = await pendIt(fdp, fpPending)
        //規則: 既有檔為合法之 JSON 陣列者, 新內容接於其後一併原子寫回; 前次未處理者不遺失
        assert.deepStrictEqual(JSON.parse(fs.readFileSync(fpPending, 'utf8')), [{ token: 'earlier-1' }, { token: 'earlier-2' }, { token }])
        assert.equal(fs.readFileSync(other, 'utf8'), old)
        //規則: 回傳之 pending 只含本次未能釋放者
        assert.deepStrictEqual(r.pending, [{ token }])
        assert.deepStrictEqual(fs.readdirSync(fdp).sort(), ['other.json', 'out', 'pending.json'])
        //規則: 訊息指出實際寫入之處與接續之事
        assert.ok(out.split('\n').includes('未能釋放 1 個, 已存於 opt.fpPending 指定之檔(接於檔內原有之 2 個之後), 請另行處理後刪除'), out)
        //同一檔再跑一輪: 續接
        await pendIt(fdp, fpPending, { getSessions: async () => [{ token: 'later-3' }] })
        assert.deepStrictEqual(JSON.parse(fs.readFileSync(fpPending, 'utf8')).map((s) => s.token), ['earlier-1', 'earlier-2', token, 'later-3'])
    })

    it('fpPending 之既有內容不是 JSON 陣列: 不覆寫, 改存同夾加序號之新檔, 訊息指出實際寫入者', async function () {
        for (let [i, old] of ['ORIGINAL', '{"a":1}', 'null', '5', '', '[{"token":"cut'].entries()) {
            let fdp = path.join(fd, `o7x${i}`)
            fs.mkdirSync(fdp, { recursive: true })
            let fpPending = path.join(fdp, 'pending.v1.json')
            fs.writeFileSync(fpPending, old, 'utf8')
            let { r, out } = await pendIt(fdp, fpPending)
            //規則: 內容不合格者不得覆寫, 改存同夾加序號之新檔
            assert.equal(fs.readFileSync(fpPending, 'utf8'), old)
            assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(fdp, 'pending.v1_2.json'), 'utf8')), [{ token }])
            assert.deepStrictEqual(r.pending, [{ token }])
            //規則: 訊息所指為實際寫入者, 不帶路徑(V20)
            assert.ok(out.split('\n').includes('未能釋放 1 個, 已存於 opt.fpPending 指定之檔之同夾新檔(檔名加 _2; 原檔內容非 JSON 陣列或無法讀取, 未覆寫), 請另行處理後刪除'), out)
            //規則: 該序號已有檔者取下一個, 亦不覆寫
            await pendIt(fdp, fpPending, { getSessions: async () => [{ token: 'later' }] })
            assert.deepStrictEqual(fs.readdirSync(fdp).sort(), ['out', 'pending.v1.json', 'pending.v1_2.json', 'pending.v1_3.json'])
            assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(fdp, 'pending.v1_2.json'), 'utf8')), [{ token }])
            assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(fdp, 'pending.v1_3.json'), 'utf8')), [{ token: 'later' }])
        }
    })

    it('fpPending 之既有檔讀不到(被占用): 不覆寫, 改存同夾加序號之新檔', async function () {
        let fdp = path.join(fd, 'o7busy')
        fs.mkdirSync(fdp, { recursive: true })
        let fpPending = path.join(fdp, 'pending.json')
        let old = JSON.stringify([{ token: 'earlier-1' }])
        fs.writeFileSync(fpPending, old, 'utf8')
        let origRead = fs.readFileSync
        let origOpen = fs.openSync
        let n = 0
        let busy = (orig) => function (fp, ...args) {
            if (typeof fp === 'string' && path.basename(fp) === 'pending.json') {
                n++
                throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' })
            }
            return orig.call(fs, fp, ...args)
        }
        fs.readFileSync = busy(origRead)
        fs.openSync = busy(origOpen)
        try {
            await pendIt(fdp, fpPending)
        }
        finally {
            fs.readFileSync = origRead
            fs.openSync = origOpen
        }
        assert.ok(n > 0, '讀檔之注入未生效')
        //規則: 讀不到者不得覆寫(內容可能為前次未處理之 session)
        assert.equal(fs.readFileSync(fpPending, 'utf8'), old)
        assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(fdp, 'pending_2.json'), 'utf8')), [{ token }])
    })

    it('session 之數值(含 BigInt): 主控台、k6.log、meta.json 皆遮蔽; 未能釋放者照常存檔', async function () {
        let fdp = path.join(fd, 'o7num')
        let fpPending = path.join(fdp, 'pending.json')
        let id = 9988776655
        let big = 987654321098765432n
        let { r, out, err } = await pendIt(fdp, fpPending, { quiet: false, getSessions: async () => [{ id, big, n: 1234567 }], meta: () => ({ note: `user ${id} / ${big} / 1234567`, id, list: [{ big }], n: 1234567 }) })
        let log = fs.readFileSync(path.join(r.fdRun, 'smoke', 'k6.log'), 'utf8')
        let meta = fs.readFileSync(path.join(r.fdRun, 'meta.json'), 'utf8')
        for (let [name, t] of [['console', out + err], ['k6.log', log], ['meta.json', meta], ['report', r.report]]) {
            //規則: 會被代入之數值(含 BigInt)以字串形式、長度 8 以上者亦列入遮蔽
            assert.ok(!t.includes(String(id)) && !t.includes(String(big)), `${name}: ${t}`)
        }
        assert.ok(log.includes('id=<id>&big=<big>&n=1234567 end'), log)
        //規則: 長度不足 8 者不遮蔽
        assert.equal(JSON.parse(meta).note, 'user <id> / <big> / 1234567')
        //規則: 以數字(含 BigInt)寫入 meta 者亦遮蔽
        assert.deepStrictEqual([JSON.parse(meta).id, JSON.parse(meta).list, JSON.parse(meta).n], ['<id>', [{ big: '<big>' }], 1234567])
        //規則: 含 BigInt 之 session 照常交給 k6 與存檔(以字串形式)
        assert.deepStrictEqual(JSON.parse(fs.readFileSync(fpPending, 'utf8')), [{ id, big: String(big), n: 1234567 }])
    })

    it('情境引用而 session 沒有之 {{鍵}}: 提示一次, 只列個數, 不列鍵名與值', async function () {
        let q = (url, o = {}) => ({ name: 'q', url: `http://127.0.0.1:1/${url}`, ...o })
        let sc = {
            phases: [
                { kind: 'requests', steps: [[q('{{token}}'), q('{{ZZNONE a}}', { headers: { h: '{{ZZNONE-b}}' } })], [q('{{ZZNONE a}}')]] },
                { kind: 'stay', sec: 1, ticks: [{ every: 1, reqs: [q('x', { body: { text: '{{ZZNONE.c}}{{constructor}}' } })] }] },
            ],
        }
        let a = await captureConsole(() => wss(path.join(fd, 'o-miss'), { scenario: sc, mode: 'smoke', quiet: true, k6Path: fakeExe, getSessions: async () => [{ token }] }))
        //規則: session 沒有之鍵維持原字面送出, 另以提示列出不重複之個數(只看自有鍵)
        assert.deepStrictEqual(a.out.split('\n').filter((s) => s.includes('{{')), ['情境引用而 session 未提供之 {{鍵}} 共 4 個, 該處以原字面送出'])
        assert.ok(!a.out.includes('ZZNONE'), a.out)
        //規則: 只缺 1 個亦提示
        let c = await captureConsole(() => wss(path.join(fd, 'o-miss1'), { scenario: { phases: [{ kind: 'requests', steps: [[q('{{ZZNONE}}')]] }] }, mode: 'smoke', quiet: true, k6Path: fakeExe, getSessions: async () => [{ token }] }))
        assert.deepStrictEqual(c.out.split('\n').filter((s) => s.includes('{{')), ['情境引用而 session 未提供之 {{鍵}} 共 1 個, 該處以原字面送出'])
        //規則: 全部都有者不提示
        let b = await captureConsole(() => wss(path.join(fd, 'o-miss2'), { scenario: { phases: [{ kind: 'requests', steps: [[q('{{token}}')]] }] }, mode: 'smoke', quiet: true, k6Path: fakeExe, getSessions: async () => [{ token }] }))
        assert.ok(!b.out.includes('{{'), b.out)
    })

    it('meta: Date、Buffer 與帶 toJSON 者以其 JSON 表示寫入, 其中之 session 值照樣遮蔽', async function () {
        let at = new Date(1700000000000)
        class V {
            toJSON() {
                return { v: `x ${token}` }
            }
        }
        let give = { at, buf: Buffer.from([1, 2]), v: new V(), list: [at], [`k ${token}`]: 1, u: undefined }
        for (let [label, meta] of [['obj', give], ['fun', () => give], ['self', { toJSON: () => give }]]) {
            let r = await wss(path.join(fd, `o-mj-${label}`), { scenario, mode: 'smoke', quiet: true, k6Path: fakeExe, getSessions: async () => [{ token }], meta })
            let m = JSON.parse(fs.readFileSync(path.join(r.fdRun, 'meta.json'), 'utf8'))
            //規則: 先取 meta 之 JSON 表示再遮蔽: 日期為 ISO 字串, 帶 toJSON 者依其結果, 鍵與字串值皆遮蔽
            assert.equal(m.at, at.toISOString(), label)
            assert.deepStrictEqual(m.buf, { type: 'Buffer', data: [1, 2] })
            assert.deepStrictEqual(m.v, { v: 'x <token>' })
            assert.deepStrictEqual(m.list, [at.toISOString()])
            assert.equal(m['k <token>'], 1)
            //規則: 本套件自己之欄位仍在
            assert.equal(m.nSessions, 1)
            assert.deepStrictEqual(m.levels, [1])
        }
    })

    it('meta 函數之回傳值無法轉為 JSON: 於施壓前 reject, session 已釋放, 清單檔已刪', async function () {
        let loop = {}
        loop.self = loop
        for (let [label, v] of [['loop', loop], ['big', { a: 1n }]]) {
            let released = 0
            tap.calls.length = 0
            let fdo = path.join(fd, `o-mbad-${label}`)
            let err = await wss(fdo, {
                scenario,
                mode: 'smoke',
                quiet: true,
                k6Path: fakeExe,
                getSessions: async () => [{ token }],
                releaseSessions: async () => {
                    released++
                    return []
                },
                meta: () => v,
            }).then(() => null, (e) => e)
            //規則: 由函數產生者依取得 session 後之失敗處置: reject 且已釋放, 尚未施壓
            assert.ok(err instanceof Error, label)
            assert.equal(released, 1)
            assert.ok(!tap.calls.some((c) => c.args[0] === 'run'), label)
            assert.ok(!fs.existsSync(path.join(fdo, fs.readdirSync(fdo)[0], '.manifest.json')))
        }
    })

    it('procPorts、labels 之鍵為 constructor 等內建屬性名: 照常記錄與顯示', async function () {
        let r = await wss(path.join(fd, 'o-ctor'), { scenario, mode: 'smoke', quiet: true, k6Path: fakeExe, procPorts: { constructor: 1, toString: 1 }, labels: { toString: '服務乙' } })
        let sys = JSON.parse(fs.readFileSync(path.join(r.fdRun, 'smoke', 'sys.json'), 'utf8'))
        //規則: 該鍵寫入 sys.json(查無監聽者為 null)與 meta.json
        assert.deepStrictEqual(Object.entries(sys.procBefore), [['constructor', null], ['toString', null]])
        assert.deepStrictEqual(Object.entries(sys.procAfter), [['constructor', null], ['toString', null]])
        assert.deepStrictEqual(Object.entries(JSON.parse(fs.readFileSync(path.join(r.fdRun, 'meta.json'), 'utf8')).procPorts), [['constructor', 1], ['toString', 1]])
        //規則: 顯示名稱只取 labels 之自有鍵, 未給者以鍵名列出
        assert.ok(!/native code|\[object/.test(r.report), r.report)
        assert.ok(r.report.includes('constructor') && r.report.includes('服務乙'), r.report)
    })

    it('未給 label 而級數很多: 結果資料夾名改用「首級-末級-級數」, 不因名稱過長而失敗', async function () {
        let fdo = path.join(fd, 'o-longlb')
        let names = []
        let levels = [...new Array(120)].map((_, i) => i + 1)
        await assert.rejects(wss(fdo, {
            scenario,
            levels,
            quiet: true,
            k6Path: fakeExe,
            getSessions: async () => {
                names = fs.readdirSync(fdo)
                throw new Error('stop here')
            },
        }), /stop here/)
        //規則: 級距相接逾 100 字元者, 標籤改用「首級-末級-級數」
        assert.equal(names.length, 1)
        assert.match(names[0], /^\d{4}-\d{2}-\d{2}_\d{4}_1-120-120$/)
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
        //規則: Node 原生錯誤之訊息(含路徑)改以固定詞彙加錯誤碼呈現(dspec V20)
        assert.equal(err.message, '無法寫入 第 1 級之輸出資料夾: EEXIST')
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
            assert.equal(res.err.code, 'EISDIR') //wsemi 1.9.128 起, 目標為資料夾之固定說明帶 code
            assert.equal(res.released, 1)
            let dir = target === 'sys.json' ? path.join(runOf(fdo), 'smoke', target) : path.join(runOf(fdo), target)
            assert.ok(fs.statSync(dir).isDirectory(), '不得刪除或取代該資料夾')
            //規則: 清單檔之位置為資料夾者, 刪除失敗只記日誌(含原因, 不阻斷釋放)
            if (target === '.manifest.json') assert.ok(res.logs.some((m) => m.includes('無法刪除清單檔 .manifest.json') && m.endsWith('請手動刪除: invalid fp: must be a file or not exist')), res.logs.join('\n'))
        })
    }

    it('清單檔寫入失敗而其暫存檔亦清不掉: 日誌列出該暫存檔之檔名(內容含 session 之值), reject 與釋放不變', async function () {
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
        //無錯誤碼之刪除失敗: 原因用固定詞「刪除失敗」
        let fdo2 = path.join(fd, 'o-wf-leftover-nocode')
        fs.writeFileSync = function (fp, data, o) {
            let out = origW.call(fs, fp, data, (o && typeof o === 'object') ? { ...o } : o)
            if (isTmp(fp)) throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' })
            return out
        }
        fs.unlinkSync = function (fp) {
            if (isTmp(fp)) throw new Error('boom')
            return origU.call(fs, fp)
        }
        let res2 = null
        try {
            res2 = await runIt(fdo2)
        }
        finally {
            fs.writeFileSync = origW
            fs.unlinkSync = origU
        }
        let left2 = listAll(fdo2).filter(isTmp)
        assert.equal(left2.length, 1, '夾具前提: 暫存檔確實殘留')
        assert.ok(res2.logs.includes(`無法刪除清單檔之暫存檔 ${path.basename(left2[0])}(結果資料夾內, 含 session 之值), 請手動刪除: 刪除失敗`), res2.logs.join('\n'))
        assert.equal(res.err && res.err.message, '無法寫入 .manifest.json: ENOSPC')
        assert.equal(res.released, 1)
        let left = listAll(fdo).filter(isTmp)
        assert.equal(left.length, 1, '夾具前提: 暫存檔確實殘留')
        assert.ok(fs.readFileSync(left[0], 'utf8').includes(token), '夾具前提: 殘留者含 session 之值')
        //規則: 殘留之暫存檔含 session 之值, 須告知使用者其檔名與所在(結果資料夾內; V20 不帶路徑)
        assert.ok(res.logs.includes(`無法刪除清單檔之暫存檔 ${path.basename(left[0])}(結果資料夾內, 含 session 之值), 請手動刪除: EIO`), res.logs.join('\n'))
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
            //規則: 日誌指出清單檔之檔名與所在(結果資料夾內, 完整路徑為回傳值之 fdRun; V20 不帶路徑), 並註明含 session 之值
            assert.equal(line, `無法刪除清單檔 .manifest.json(結果資料夾內, 含 session 之值), 請手動刪除: ${reason}`)
            assert.ok(fs.existsSync(path.join(res.r.fdRun, '.manifest.json')), '刪除失敗時檔案仍在(日誌已提示)')
        })
    }

    it('sys.json 之取樣: 該級進行中每秒一筆整機用量 {t,cpu,memGb}', async function () {
        process.env.FAKE_K6_SLEEP_MS = '2300'
        let r
        try {
            let x = await runIt(path.join(fd, 'o-sys-samples'))
            assert.ok(!x.err, x.err && x.err.message)
            r = x.r
        }
        finally {
            delete process.env.FAKE_K6_SLEEP_MS
        }
        let { sec, samples } = JSON.parse(fs.readFileSync(path.join(r.fdRun, 'smoke', 'sys.json'), 'utf8'))
        //規則: 每秒取樣(事件迴圈繁忙時可能合併, 故至少 1 筆, 且不多於歷時秒數)
        assert.ok(samples.length >= 1 && samples.length <= Math.ceil(sec), `${samples.length} samples in ${sec}s`)
        for (let s of samples) {
            //規則: 欄位與單位: t 為毫秒時刻, cpu 為 0~100 之整數, memGb 為一位小數之 GB
            assert.deepStrictEqual(Object.keys(s), ['t', 'cpu', 'memGb'])
            assert.ok(s.t > 1700000000000 && Number.isInteger(s.cpu) && s.cpu >= 0 && s.cpu <= 100, JSON.stringify(s))
            assert.ok(s.memGb > 0 && s.memGb <= os.totalmem() / 1024 ** 3 + 0.05 && Math.round(s.memGb * 10) === s.memGb * 10, JSON.stringify(s))
        }
    })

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
        }), (e) => e.message === 'invalid opt.k6Path: must be an existing file')
        assert.equal(called, false)
    })

})


describe('WScanStress: 嚴格讀取、平台與去值(假 k6)', function () {
    this.timeout(60000)

    let fdS = path.resolve('./test/_tmp/WScanStressStrict')
    let fakeS = path.join(fdS, 'ZZMARKER-dir', 'k6.exe')
    let tap = null
    let envBak = {}
    let fetchBak = null
    let nFetch = 0
    let seq = 0

    before(function () {
        fs.rmSync(fdS, { recursive: true, force: true })
        fs.mkdirSync(path.dirname(fakeS), { recursive: true })
        fs.mkdirSync(path.join(fdS, 'empty-cache'), { recursive: true })
        fs.writeFileSync(fakeS, 'fake', 'utf8')
        tap = tapSpawn({ fakeExe: fakeS })
        for (let k of ['W_BIN_OFFLINE', 'W_BIN_CACHE']) envBak[k] = process.env[k]
        process.env.W_BIN_OFFLINE = '1'
        process.env.W_BIN_CACHE = path.join(fdS, 'empty-cache') //取用 k6 之路徑一旦被走到即以離線錯誤拒絕, 不會真下載
        fetchBak = globalThis.fetch
        globalThis.fetch = () => {
            nFetch++
            throw new Error('network access is forbidden in tests')
        }
    })

    after(function () {
        tap.restore()
        globalThis.fetch = fetchBak
        for (let k of ['W_BIN_OFFLINE', 'W_BIN_CACHE']) {
            if (envBak[k] === undefined) delete process.env[k]
            else process.env[k] = envBak[k]
        }
        fs.rmSync(fdS, { recursive: true, force: true })
        assert.ok(!fs.existsSync(fdS))
    })

    //以有效之 base 併上 over(保留存取器)呼叫入口; 斷言以 msg 拒絕、主控台無輸出、且無任何副作用
    let rejects = async (over, msg, label, k6Path = fakeS) => {
        let fdo = path.join(fdS, `o${++seq}`)
        let sessions = 0
        let opt = {
            scenario,
            mode: 'level',
            levels: [1],
            gap: 0,
            k6Path,
            getSessions: async () => {
                sessions++
                return [{}]
            },
        }
        Object.defineProperties(opt, Object.getOwnPropertyDescriptors(over))
        tap.calls.length = 0
        nFetch = 0
        let err = null
        let { out, err: errOut } = await captureConsole(async () => {
            err = await wss(fdo, opt).then(() => null, (e) => e)
        })
        assert.ok(err, label)
        if (msg instanceof RegExp) assert.match(err.message, msg, label)
        else assert.equal(err.message, msg, label)
        //規則: 訊息與主控台不帶輸入值(dspec V20)
        assert.ok(!`${err.message}${out}${errOut}`.includes('ZZMARKER'), `${label}: ${err.message} ${out}`)
        //規則: 設定有誤於下載 k6、啟動任何程式、取 session、建立結果資料夾之前拒絕
        assert.deepStrictEqual([tap.calls.length, nFetch, sessions, fs.existsSync(fdo)], [0, 0, 0, false], label)
    }

    it('fdOut 任一段為 Windows 保留名或以點、空白結尾: 啟動任何程式、取 session、建夾之前拒絕', async function () {
        let n = 0
        let opt = {
            scenario,
            mode: 'smoke',
            quiet: true,
            k6Path: fakeExe,
            getSessions: async () => {
                n++
                return []
            },
        }
        tap.calls.length = 0
        let base = path.join(fd, 'win-name')
        for (let name of ['out.', 'out ', 'CON', 'nul', path.join('aux', 'out'), path.join('x.', 'out')]) {
            //規則: 建出之資料夾檔案總管與多數工具刪不掉或指到他處者拒絕, 訊息不帶路徑
            await assert.rejects(wss(path.join(base, name), opt), /^Error: invalid fdOut: must not contain a name that is reserved on Windows or ends with a dot or space$/, name)
        }
        assert.deepStrictEqual([n, tap.calls.length, fs.existsSync(base)], [0, 0, false])
    })

    it('mode 非 level、smoke(大小寫、空白、空字串、布林、數值)即拒, 不施壓', async function () {
        for (let v of ['Smoke', 'smoke ', '', true, 1, 'ZZMARKER']) {
            //規則: mode 給了而不是 'level'、'smoke' 即拒(rulebook R03), 不得改為逐級施壓
            await rejects({ mode: v }, 'invalid opt.mode: must be one of \'level\', \'smoke\'', JSON.stringify(v))
        }
    })

    it('情境之欄位無效: 以位置與鍵名定位拒絕, 先於取得 k6、起子行程、取 session 與建夾', async function () {
        let q = { name: 'q', url: 'http://127.0.0.1:1/' }
        let cases = [
            [{ phases: 'ZZMARKER' }, 'invalid phases: must be a non-empty array'],
            [{ bodies: { b: 'ZZMARKER!' }, phases: [{ kind: 'sleep', sec: 1 }] }, 'invalid bodies.b: must be a base64 string (standard alphabet with = padding)'],
            [{ phases: [{ kind: 'ZZMARKER' }] }, 'invalid phases[0].kind: must be one of \'requests\', \'stay\', \'sleep\''],
            [{ phases: [{ kind: 'requests', steps: [[q, { ...q, method: 'ZZMARKER ' }]] }] }, 'invalid phases[0].steps[0][1].method: must be a string of letters, digits, underscores or hyphens starting with a letter'],
            [{ phases: [{ kind: 'stay', sec: 2, ticks: [{ every: 1, reqs: [{ ...q, body: { ref: 'ZZMARKER' } }] }] }] }, 'invalid phases[0].ticks[0].reqs[0].body.ref: must be a key of bodies'],
        ]
        for (let [scenario, msg] of cases) {
            //規則: 固定情境之格式有誤於取得 k6、取 session 之前即拋錯, 訊息為 invalid <位置>: must …、不帶傳入之值(README〈情境〉)
            await rejects({ scenario }, msg, msg)
        }
    })

    it('入口之嚴格鍵為 null、undefined 或僅由原型繼承者: 視為未給(不讀繼承之值)', async function () {
        let base = { scenario, mode: 'smoke', k6Path: fakeS, quiet: true }
        //以原型污染暫時放入繼承值; 結束即移除
        let inherited = async (keys, opt) => {
            for (let k of keys) Object.defineProperty(Object.prototype, k, { value: 'ZZMARKER', configurable: true, writable: true }) // eslint-disable-line no-extend-native
            try {
                let r = null
                let err = null
                await captureConsole(async () => {
                    await wss(path.join(fdS, `o${++seq}`), opt).then((v) => {
                        r = v
                    }, (e) => {
                        err = e
                    })
                })
                return { r, err }
            }
            finally {
                for (let k of keys) delete Object.prototype[k]
            }
        }
        let noScenario = 'invalid opt.scenario: must be an object when opt.buildScenario is not given'

        //規則: 只讀自有屬性, undefined、null 視為未給(rulebook R03)
        let a = await inherited(['buildScenario', 'getSessions', 'releaseSessions', 'offline'], { ...base })
        assert.equal(a.err, null, String(a.err))
        assert.ok(a.r.fdRun)
        let b = await inherited([], { ...base, buildScenario: null, getSessions: undefined, releaseSessions: null, offline: null })
        assert.equal(b.err, null, String(b.err))
        let c = await inherited(['scenario'], { mode: 'smoke', k6Path: fakeS })
        assert.equal(c.err && c.err.message, noScenario)
        let d = await inherited([], { mode: 'smoke', k6Path: fakeS, scenario: null })
        assert.equal(d.err && d.err.message, noScenario)
        //k6Path 未給即走快取取用: 快取為空且離線, 故以離線缺檔拒絕, 而非 invalid opt.k6Path
        let mirror = process.env.W_BIN_MIRROR
        delete process.env.W_BIN_MIRROR
        try {
            for (let [keys, over] of [[['k6Path'], {}], [[], { k6Path: null }], [[], { k6Path: undefined }]]) {
                let e = await inherited(keys, { scenario, mode: 'smoke', ...over })
                assert.equal(e.err && e.err.code, 'E_OFFLINE_MISSING', String(e.err))
            }
        }
        finally {
            if (mirror !== undefined) process.env.W_BIN_MIRROR = mirror
        }
        assert.equal(nFetch, 0)
    })

    it('各嚴格鍵給了而無效或讀取拋錯: 啟動任何程式、取 session、建夾之前拒絕, 不帶值', async function () {
        let bad = [
            ['levels', ['ZZMARKER'], 'invalid opt.levels[0]: must be a positive integer'],
            ['ramp', 'ZZMARKER', /^invalid opt\.ramp: must be a k6 duration string/],
            ['dur', 'ZZMARKER', /^invalid opt\.dur: must be a k6 duration string/],
            ['gap', 'ZZMARKER', 'invalid opt.gap: must be a non-negative number'],
            ['batchPerHost', 'ZZMARKER', 'invalid opt.batchPerHost: must be a positive integer'],
            ['gate', 'ZZMARKER', 'invalid opt.gate: must be a readable object'],
            ['gate', { zzKey: 1 }, 'invalid opt.gate: must only have keys failRate, appErrRate, p95Ms, timeout, nameP95Ms (unknown key: zzKey)'],
            ['gate', { 'ZZMARKER x': 1 }, 'invalid opt.gate: must only have keys failRate, appErrRate, p95Ms, timeout, nameP95Ms'],
            ['meta', { a: 1n }, 'invalid opt.meta: must be an object that can be converted to JSON'],
            ['meta', Object.assign([{}].map((o) => Object.assign(o, { ZZMARKER: o }))[0]), 'invalid opt.meta: must be an object that can be converted to JSON'],
            ['meta', { toJSON: () => 'ZZMARKER' }, 'invalid opt.meta: must be an object that can be converted to JSON'],
            ['label', 'ZZMARKER/x', /^invalid opt\.label: must be a single folder name/],
            ['fpPending', 'ZZMARKER\u0000', /^invalid opt\.fpPending: must not contain a NUL character$/],
            ['procPorts', 'ZZMARKER', 'invalid opt.procPorts: must be a readable object'],
            ['procPorts', JSON.parse('{"__proto__":8090}'), 'invalid opt.procPorts: must not have a key named __proto__'],
            ['k6Path', ['ZZMARKER'], 'invalid opt.k6Path: must be a string'],
            ['offline', 'ZZMARKER', 'invalid opt.offline: must be a boolean'],
            ['buildScenario', 'ZZMARKER', 'invalid opt.buildScenario: must be a function'],
            ['getSessions', 'ZZMARKER', 'invalid opt.getSessions: must be a function'],
            ['releaseSessions', 'ZZMARKER', 'invalid opt.releaseSessions: must be a function'],
            ['scenario', 'ZZMARKER', 'invalid scenario: must be an object'],
        ]
        for (let [key, v, msg] of bad) await rejects({ [key]: v }, msg, key)
        //規則: smoke 時給了之 levels 亦照同一規則檢核
        await rejects({ mode: 'smoke', levels: [1, 'ZZMARKER'] }, 'invalid opt.levels[1]: must be a positive integer', 'smoke levels')
        for (let key of new Set(bad.map((b) => b[0]).filter((k) => k !== 'meta'))) {
            let o = {}
            Object.defineProperty(o, key, {
                enumerable: true,
                get() {
                    throw new Error('ZZMARKER')
                },
            })
            //規則: 讀取拋錯即拒, 以參數名定位
            await rejects(o, new RegExp(`^invalid opt\\.${key}: must be `), `getter ${key}`)
        }
    })

    it('指定之 k6Path 不存在: 固定訊息(不帶路徑), 不取 session、不建夾', async function () {
        await rejects({}, 'invalid opt.k6Path: must be an existing file', 'k6Path', path.join(fdS, 'ZZMARKER-none', 'k6.exe'))
    })

    it('成功施壓時主控台不帶使用者之路徑與名稱(fdOut、k6Path、fpPending、label); report.txt 與回傳值不變', async function () {
        let fdo = path.join(fdS, 'ZZMARKER-out')
        let fpPending = path.join(fdS, 'ZZMARKER-pending.json')
        let r
        let { out, err } = await captureConsole(async () => {
            r = await wss(fdo, {
                scenario,
                mode: 'smoke',
                k6Path: fakeS,
                label: 'ZZMARKER-label',
                fpPending,
                getSessions: async () => [{ n: 'v' }],
                releaseSessions: async (ss) => ss,
            })
        })
        let mine = out + err
        //規則: 主控台之完整輸出(含 k6 之輸出, 不排除任何列)不帶使用者路徑, 以參數名定位(dspec V20)
        assert.equal(mine.split('\n').filter((s) => /^ +script: .+k6Scenario\.js$/.test(s)).length, 1, mine)
        assert.ok(!mine.includes('ZZMARKER'), mine)
        assert.ok(mine.includes('已存於 opt.fpPending 指定之檔'), mine)
        assert.ok(mine.includes('資料夾: (路徑見回傳值之 fdRun)'), mine)
        //規則: report.txt 與回傳之 report 仍記結果資料夾(結果檔內容不變)
        assert.ok(r.report.split('\n')[0] === `資料夾: ${r.fdRun}`, r.report.split('\n')[0])
        assert.equal(fs.readFileSync(path.join(r.fdRun, 'report.txt'), 'utf8'), r.report)
        assert.ok(fs.existsSync(fpPending))
    })

    it('opt.fpPending 無法寫入: 訊息以參數名定位, 不帶路徑, 改存結果資料夾', async function () {
        let fpPending = path.join(fdS, 'ZZMARKER-isdir')
        fs.mkdirSync(fpPending, { recursive: true })
        let { out } = await captureConsole(() => wss(path.join(fdS, 'ZZMARKER-out2'), {
            scenario,
            mode: 'smoke',
            quiet: true,
            k6Path: fakeS,
            fpPending,
            getSessions: async () => [{ n: 'v' }],
            releaseSessions: async (ss) => ss,
        }))
        let mine = out
        //規則: 存檔失敗之訊息不帶路徑, 改存結果資料夾內
        assert.ok(mine.includes('未能釋放之 session 無法存於 opt.fpPending 指定之檔: '), mine)
        assert.ok(mine.includes('已存於結果資料夾之 sessions_pending.json'), mine)
        assert.ok(!mine.includes('ZZMARKER'), mine)
    })

    it('labels、meta 之類別實例視為未給(物件判定採 isPlainObj)', async function () {
        class L {
            constructor() {
                this.web = 'ZZ'
            }
        }
        let r = await wss(path.join(fdS, 'ocls'), { scenario, mode: 'smoke', quiet: true, k6Path: fakeS, labels: new L(), meta: new L() })
        let meta = JSON.parse(fs.readFileSync(path.join(r.fdRun, 'meta.json'), 'utf8'))
        //規則: labels、meta 非一般物件者視為未給
        assert.deepStrictEqual(meta.labels, {})
        assert.ok(!('web' in meta), JSON.stringify(meta))
    })

    it('meta 為函數: 回傳值之判定同直接給值(一般物件併入 meta.json, 其餘視為未給)', async function () {
        class M {
            constructor() {
                this.web = 'ZZ'
            }
        }
        let base = null
        for (let [label, v] of [['none', undefined], ['null', null], ['inst', new M()], ['map', new Map([['web', 1]])], ['arr', ['web']], ['str', 'web'], ['num', 5], ['fun', Object.assign(() => 1, { web: 1 })]]) {
            let r = await wss(path.join(fdS, `ometa-${label}`), { scenario, mode: 'smoke', quiet: true, k6Path: fakeS, meta: async () => v })
            let keys = Object.keys(JSON.parse(fs.readFileSync(path.join(r.fdRun, 'meta.json'), 'utf8')))
            if (!base) base = keys
            //規則: meta 函數之回傳值非一般物件者視為未給, 不另生欄位
            assert.deepStrictEqual(keys, base, label)
            assert.ok(!keys.includes('web') && !keys.includes('0'), `${label}: ${keys}`)
        }
        for (let [label, v] of [['obj', { web: 'v' }], ['bare', Object.assign(Object.create(null), { web: 'v' })]]) {
            let r = await wss(path.join(fdS, `ometa-${label}`), { scenario, mode: 'smoke', quiet: true, k6Path: fakeS, meta: () => v })
            //規則: 一般物件併入 meta.json
            assert.equal(JSON.parse(fs.readFileSync(path.join(r.fdRun, 'meta.json'), 'utf8')).web, 'v', label)
        }
    })

    it('k6Path 為批次檔: 以參數名定位拒絕, 不取 session、不建夾', async function () {
        for (let ext of ['.cmd', '.BAT']) {
            let fp = path.join(fdS, `ZZMARKER-k6${ext}`)
            fs.writeFileSync(fp, '@echo k6 v9.9.9\r\n', 'utf8')
            await rejects({}, 'invalid opt.k6Path: must be a k6 executable, not a .cmd or .bat file', ext, fp)
        }
    })

    it('getSessions 回傳之類別實例: 拒收, 已取得者仍交給 releaseSessions', async function () {
        class S {
            constructor() {
                this.token = 't'
            }
        }
        let got = []
        let s = new S()
        //規則: session 須為一般物件; 已取得之 session 物件仍須釋放
        await assert.rejects(wss(path.join(fdS, 'ocls2'), {
            scenario,
            mode: 'smoke',
            quiet: true,
            k6Path: fakeS,
            getSessions: async () => [s],
            releaseSessions: async (ss) => {
                got.push(...ss)
                return []
            },
        }), /^Error: invalid opt\.getSessions: must return an array of plain objects$/)
        assert.deepStrictEqual(got, [s])
    })

    it('非 Windows: 於任何下載、寫檔、取 session 之前以固定訊息拒絕; import 不拋錯', async function () {
        let desc = Object.getOwnPropertyDescriptor(process, 'platform')
        let fdo = path.join(fdS, 'o-linux')
        let sessions = 0
        let getSessions = async () => {
            sessions++
            return [{}]
        }
        let mod = null
        let errs = []
        tap.calls.length = 0
        nFetch = 0
        Object.defineProperty(process, 'platform', { ...desc, value: 'linux' })
        try {
            //規則: import 本身不得拋錯
            mod = await import('../src/WScanStress.mjs?platform=linux')
            for (let [o, k6Path] of [[fdo, fakeS], [fdo, ''], [null, fakeS]]) {
                errs.push(await mod.default(o, { scenario, mode: 'smoke', k6Path, getSessions }).then(() => null, (e) => e))
            }
            errs.push(await mod.default(fdo, null).then(() => null, (e) => e))
        }
        finally {
            Object.defineProperty(process, 'platform', desc)
        }
        //規則: 非 Windows 以 'operating system is not windows' 拒絕, 先於檢核引數與任何副作用
        assert.deepStrictEqual(errs.map((e) => e && e.message), ['operating system is not windows', 'operating system is not windows', 'operating system is not windows', 'operating system is not windows'])
        assert.deepStrictEqual([tap.calls.length, nFetch, sessions, fs.existsSync(fdo)], [0, 0, 0, false])
        assert.equal(process.platform, 'win32')
    })

    //以假 k6 實跑, 回傳結果、錯誤與主控台各列
    let runLines = async (name, over = {}) => {
        let r = null
        let err = null
        let { out, err: errOut } = await captureConsole(async () => {
            try {
                r = await wss(path.join(fdS, name), { scenario, mode: 'smoke', quiet: true, k6Path: fakeS, ...over })
            }
            catch (e) {
                err = e
            }
        })
        return { r, err, lines: (out + errOut).split('\n') }
    }

    it('主控台之進度各列(smoke、逐級): 模式、結果資料夾、級間休息、完成', async function () {
        let a = await runLines('olog-smoke')
        assert.ok(!a.err, a.err && a.err.message)
        let ts = path.basename(a.r.fdRun).slice(0, 15)
        //規則: 進度訊息不帶使用者路徑與值, 以固定詞彙呈現模式、結果位置(dspec V20)
        for (let s of ['  煙霧測試(1 位虛擬使用者走 1 趟)', `  結果資料夾: fdOut 下以 ${ts} 起首者(完整路徑為回傳值之 fdRun)`, ' 完成! 報告: 結果資料夾之 report.txt(路徑見回傳值之 fdRun)']) {
            assert.ok(a.lines.includes(s), `${s} <- ${a.lines.join('|')}`)
        }
        let b = await runLines('olog-level', { mode: 'level', levels: [1, 2], gap: 0 })
        assert.ok(!b.err, b.err && b.err.message)
        assert.ok(b.lines.includes('  逐級施壓, 共 2 級(各級人數、爬升與持續時間見 meta.json)'), b.lines.join('|'))
        assert.equal(b.lines.filter((s) => s === '級間休息(opt.gap), 待各服務回穩').length, 1, b.lines.join('|'))
        //規則: 各級之標題只指出級次與總級數, 人數(opt.levels 之值)不回顯, 指向 meta.json(dspec V20)
        assert.deepStrictEqual(b.lines.filter((s) => s.startsWith('===== ')), [
            '===== 第 1 級(共 2 級, 人數見 meta.json 之 levels) =====',
            '===== 第 2 級(共 2 級, 人數見 meta.json 之 levels) =====',
        ])
    })

    it('未能釋放之 session 之存檔訊息: 固定位置名、個數與失敗原因', async function () {
        let dir = path.join(fdS, 'oerr-isdir')
        fs.mkdirSync(dir, { recursive: true })
        let a = await runLines('oerr-dir', { fpPending: dir, getSessions: async () => [{ n: 'v' }], releaseSessions: async (ss) => ss })
        assert.ok(!a.err, a.err && a.err.message)
        //規則: 存檔失敗之訊息帶固定位置名與原因; 成功者帶個數(dspec V20: 不帶路徑)
        assert.ok(a.lines.includes('未能釋放之 session 無法存於 opt.fpPending 指定之檔: invalid fp: must be a file or not exist'), a.lines.join('|'))
        assert.ok(a.lines.includes('未能釋放 1 個, 已存於結果資料夾之 sessions_pending.json, 請另行處理後刪除'), a.lines.join('|'))
        //序列化拋錯(訊息非空)
        let b = await runLines('oerr-ser', {
            getSessions: async () => [{ n: 'v' }],
            releaseSessions: async () => Object.assign([{ a: 1 }], {
                toJSON() {
                    throw new Error('boom-serialize')
                },
            }),
        })
        assert.ok(b.lines.includes('未能釋放之 session 無法存於結果資料夾之 sessions_pending.json: boom-serialize'), b.lines.join('|'))
        //未給 fpPending: 只寫結果資料夾, 不得出現失敗訊息
        let c = await runLines('oerr-nofp', { getSessions: async () => [{ n: 'v' }], releaseSessions: async (ss) => ss })
        assert.equal(c.lines.filter((s) => s.includes('已存於結果資料夾之 sessions_pending.json')).length, 1, c.lines.join('|'))
        assert.ok(!c.lines.some((s) => s.includes('無法存於')), c.lines.join('|'))
    })

    it('k6.log 遮蔽失敗: 記訊息指出第幾級與原因, 流程續行', async function () {
        let orig = fs.readFileSync
        let n = 0
        fs.readFileSync = function (fp, ...args) {
            if (path.basename(String(fp)) === 'k6.log' && n++ === 0) throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })
            return orig.call(fs, fp, ...args)
        }
        let a = null
        try {
            a = await runLines('omask')
        }
        finally {
            fs.readFileSync = orig
        }
        assert.ok(n > 0, '夾具前提: k6.log 之讀取有走到替身')
        assert.ok(!a.err, a.err && a.err.message)
        //規則: 遮蔽失敗只記訊息(指出級次與原因, 不帶路徑), 不阻斷流程
        assert.ok(a.lines.includes('第 1 級之 k6.log 遮蔽失敗, 其內容可能含 session 之值: 無法讀取 k6.log: EACCES'), a.lines.join('|'))
    })

    it('情境鍵讀取拋錯: 以固定訊息拒絕', async function () {
        let o = { mode: 'smoke', k6Path: fakeS }
        Object.defineProperty(o, 'scenario', {
            enumerable: true,
            get() {
                throw new Error('ZZMARKER')
            },
        })
        //規則: 函數與情境鍵讀取拋錯即拒, 訊息以鍵名定位、不帶傳入之值
        await assert.rejects(wss(path.join(fdS, 'oscn'), o), { message: 'invalid opt.scenario: must be a readable object' })
    })

    it('可省略鍵之非預期值: debug 時經 funLog 提示(標示出處與鍵); meta 為一般物件者併入 meta.json', async function () {
        let warns = []
        await captureConsole(async () => {
            await wss(path.join(fdS, 'owarn'), {
                scenario,
                mode: 'smoke',
                k6Path: fakeS,
                debug: true,
                funLog: (msg, info) => warns.push([msg, info]),
                quiet: 'x',
                labels: 'abc',
                meta: 'xyz',
            })
        })
        let tag = 'w-scan-stress WScanStress'
        //規則: 非預期之 quiet、labels、meta 取預設, opt.debug 時以 opt.funLog 提示(tag、鍵、應為種類與預設值, 不帶傳入之值)
        assert.deepStrictEqual(warns.map(([msg, info]) => [msg, info.fn, info.reason, info.key]), [
            [`[${tag}] invalid opt.quiet: must be a boolean, using default false`, tag, 'invalid', 'quiet'],
            [`[${tag}] invalid opt.labels: must be an object, using default {}`, tag, 'invalid', 'labels'],
            [`[${tag}] invalid opt.meta: must be an object or a function, using default {}`, tag, 'invalid', 'meta'],
        ])
        let r = await wss(path.join(fdS, 'ometa'), { scenario, mode: 'smoke', quiet: true, k6Path: fakeS, meta: { extraKey: 'v1' } })
        //規則: meta 為一般物件者併入 meta.json
        assert.equal(JSON.parse(fs.readFileSync(path.join(r.fdRun, 'meta.json'), 'utf8')).extraKey, 'v1')
    })

    it('未給 k6Path 時依清單取得 k6: offline 為真不連網、假(含未給)才下載', async function () {
        let bak = {}
        for (let k of ['W_BIN_OFFLINE', 'W_BIN_MIRROR']) {
            bak[k] = process.env[k]
            delete process.env[k]
        }
        try {
            nFetch = 0
            //規則: offline 為真者只用快取與鏡像, 缺檔即 E_OFFLINE_MISSING
            await assert.rejects(wss(path.join(fdS, 'ooff1'), { scenario, mode: 'smoke', offline: true }), (e) => e.code === 'E_OFFLINE_MISSING')
            assert.equal(nFetch, 0)
            //規則: 未給與 false 者不帶 offline, 快取無則下載(此處網路替身拒絕, 故仍 reject)
            for (let [i, o] of [{}, { offline: false }].entries()) {
                nFetch = 0
                await assert.rejects(wss(path.join(fdS, `ooff${i + 2}`), { scenario, mode: 'smoke', ...o }))
                assert.ok(nFetch > 0, `${i}: 應嘗試下載`)
            }
        }
        finally {
            for (let k of ['W_BIN_OFFLINE', 'W_BIN_MIRROR']) {
                if (bak[k] !== undefined) process.env[k] = bak[k]
            }
        }
    })

    it('建立資料夾失敗: 固定詞彙加錯誤碼, 不帶路徑', async function () {
        let fp = path.join(fdS, 'ZZMARKER-isfile')
        fs.writeFileSync(fp, 'x', 'utf8')
        //規則: Node 原生錯誤之訊息(含路徑)改以固定詞彙加錯誤碼呈現, code 保留(dspec V20)
        await assert.rejects(wss(fp, { scenario, mode: 'smoke', k6Path: fakeS }), (e) => e.message === '無法寫入 fdOut 指定之資料夾: EEXIST' && e.code === 'EEXIST')
        let orig = fs.mkdirSync
        fs.mkdirSync = function (p, ...args) {
            if (path.basename(String(p)).endsWith('_ZZMARKER-mk')) throw Object.assign(new Error(`EACCES: permission denied, mkdir '${p}'`), { code: 'EACCES' })
            return orig.call(fs, p, ...args)
        }
        let err = null
        try {
            err = await wss(path.join(fdS, 'omk'), { scenario, mode: 'smoke', k6Path: fakeS, label: 'ZZMARKER-mk' }).then(() => null, (e) => e)
        }
        finally {
            fs.mkdirSync = orig
        }
        assert.ok(err, 'should reject')
        assert.equal(err.message, '無法寫入 fdOut 下之結果資料夾: EACCES')
        assert.equal(err.code, 'EACCES')
    })

})
