//
// unit: 資源記錄(src/procStat.mjs), 以本測試程序及其監聽之埠(8093)為對象
//
// 對應規則(src/procStat.mjs 之說明, README 之〈設計〉procPorts, sgud/rule/rulebook.md 之 R15):
//   pidOfPort: 經 wsemi 之 execProcessPortPidsSync 取監聽指定埠之行程 PID 陣列(數字、由小到大);
//              判定不依 netstat 之狀態欄(本機 OS 之 TCP 狀態值有錯置, netstat 亦會漏列新起之監聽: 漏列時以 Get-NetTCPConnection 確認);
//              空陣列只代表已確認無人監聽, 查詢失敗與埠號不合法一律拋錯, 不以空陣列代替
//   procStat: PID 存在(wsemi isPidAlive)者自行程清單(wsemi execProcessListSync)取記憶體(工作集, MB)與累計處理器時間(秒), 取不到為 null;
//             snapProcs 一次取樣只列舉一次行程
//   snapProcs: 依行程鍵名對埠號取各行程之資源; 無人監聽為 null, 查詢監聽者失敗為 { error }; 多個行程監聽同一埠取 PID 最小者
//   listSnapErrors: 列出查詢監聽者失敗之行程
//   toSysSample: w-sysmonitor 之整機取樣轉為 sys.json 之欄位與單位
//
import { strict as assert } from 'assert'
import net from 'net'
import { pidOfPort, procStat, snapProcs, listSnapErrors, toSysSample } from '../src/procStat.mjs'
import { row, ns, BG, ps, ok, err, fakeExec } from './tools/portExec.mjs'
import { tapSpawn } from './tools/spawnTap.mjs'


describe('procStat', function () {
    this.timeout(30000)

    let srv
    let port = 8093
    let portFree //確定沒有行程監聽之埠(取得一個空閒埠後即關閉)

    before(async function () {
        srv = net.createServer()
        await new Promise((resolve, reject) => {
            srv.once('error', reject)
            srv.listen(port, '127.0.0.1', resolve)
        })
        let tmp = net.createServer()
        await new Promise((resolve) => tmp.listen(0, '127.0.0.1', resolve))
        portFree = tmp.address().port
        await new Promise((resolve) => tmp.close(resolve))
    })

    after(async function () {
        await new Promise((resolve) => srv.close(resolve))
    })


    describe('pidOfPort: 以替身(spawnSync 形)注入 netstat 與 Get-NetTCPConnection 之輸出', function () {
        let P = 8080
        let run = (outs) => {
            let calls = []
            let pids = pidOfPort(P, { platform: 'win32', exec: fakeExec(outs, calls) })
            return { pids, calls }
        }

        it('netstat 有列: 回傳 PID 數字陣列, 不再查 Get-NetTCPConnection', function () {
            let r = run({ netstat: ok(ns([...BG, row('TCP', '0.0.0.0:8080', '0.0.0.0:0', 'LISTENING', '1111')])) })
            //規則: 回傳PID數字陣列
            assert.deepEqual(r.pids, [1111])
            //規則: netstat 有查到即採用(不查 Get-NetTCPConnection)
            assert.deepEqual(r.calls, ['netstat'])
        })

        it('狀態錯置: 狀態欄為 FIN_WAIT_1、CLOSED 或缺欄之監聽列, 仍判為監聽(不依狀態欄)', function () {
            for (let st of ['FIN_WAIT_1', 'CLOSED', 'ESTABLISHED', null]) {
                let r = run({ netstat: ok(ns([...BG, row('TCP', '0.0.0.0:8080', '0.0.0.0:0', st, '1111')])) })
                //規則: 判定不依netstat之狀態欄
                assert.deepEqual(r.pids, [1111], `state=${st}`)
                assert.deepEqual(r.calls, ['netstat'], `state=${st}`)
            }
        })

        it('狀態錯置: 進入或對外之連線反列 LISTENING 者不是監聽(遠端非萬用位址), 不得回傳其 PID', function () {
            let r = run({
                netstat: ok(ns([
                    ...BG,
                    //本地埠 8080 之進入連線(遠端為對端位址)被標為 LISTENING
                    row('TCP', '10.0.0.5:8080', '10.0.0.9:50000', 'LISTENING', '7000'),
                    //對外連線至遠端 :8080 被標為 LISTENING
                    row('TCP', '10.0.0.5:51000', '10.0.0.9:8080', 'LISTENING', '7001'),
                ])),
                powershell: ok(ps([])),
            })
            //規則: 以遠端位址為萬用位址(且遠端埠0)判定監聽, 不以狀態欄; 無人監聽時為[]
            assert.deepEqual(r.pids, [])
            assert.deepEqual(r.calls, ['netstat', 'powershell'])
        })

        it('netstat 漏列新起之監聽: 改以 Get-NetTCPConnection 確認而查得', function () {
            //netstat 他埠有列、目標埠整列缺漏(本機實測之異常形)
            let r = run({ netstat: ok(ns(BG)), powershell: ok(ps([[8080, '0.0.0.0', 0, 1111]])) })
            //規則: netstat 查無時以 Get-NetTCPConnection 確認, 查得即回傳其 PID
            assert.deepEqual(r.pids, [1111])
            assert.deepEqual(r.calls, ['netstat', 'powershell'])
        })

        it('兩者皆查無: 回傳空陣列(已確認無人監聽)', function () {
            let r = run({ netstat: ok(ns(BG)), powershell: ok(ps([])) })
            //規則: 空陣列只代表已確認無人監聽
            assert.deepEqual(r.pids, [])
        })

        it('netstat 失敗(指令不存在): 仍以 Get-NetTCPConnection 之結果為準', function () {
            let r = run({ netstat: err('ENOENT'), powershell: ok(ps([[8080, '::', 0, 2222]])) })
            assert.deepEqual(r.pids, [2222])
            assert.deepEqual(r.calls, ['netstat', 'powershell'])
        })

        it('查詢失敗: Get-NetTCPConnection 逾時或失敗而 netstat 查無, 拋錯而非回傳空陣列', function () {
            //規則: 查詢失敗一律拋錯, 不以空陣列代表(失敗不得與無人監聽混淆); 訊息為固定文字加各資料來源之結果
            assert.throws(() => run({ netstat: ok(ns(BG)), powershell: err('ETIMEDOUT') }), { message: '監聽查詢失敗(netstat none, powershell timeout)' })
            assert.throws(() => run({ netstat: ok(ns(BG)), powershell: err('ENOENT') }), { message: '監聽查詢失敗(netstat none, powershell error)' })
            assert.throws(() => run({ netstat: ok(ns(BG)), powershell: ok('', 3) }), { message: '監聽查詢失敗(netstat none, powershell code 3)' })
            assert.throws(() => run({ netstat: ok(ns(BG)), powershell: ok('garbage') }), { message: '監聽查詢失敗(netstat none, powershell parse)' })
            //兩者皆失敗
            assert.throws(() => run({ netstat: err('ENOENT'), powershell: err('ENOENT') }), { message: '監聽查詢失敗(netstat error, powershell error)' })
            assert.throws(() => run({ netstat: ok('', 1), powershell: err('ETIMEDOUT') }), { message: '監聽查詢失敗(netstat code 1, powershell timeout)' })
        })

        it('查詢失敗: 訊息不帶原生文字(可能含系統路徑), 原因保留於 cause; snapProcs 之 { error } 亦同', function () {
            let e0 = Object.assign(new Error('spawn C:\\ZZMARKER\\System32\\netstat.exe ENOENT'), { code: 'ENOENT' })
            let bad = { status: null, stdout: '', error: e0 }
            let got = null
            try {
                run({ netstat: bad, powershell: bad })
            }
            catch (e) {
                got = e
            }
            //規則: 查詢失敗之訊息為固定文字, 不直接印可能含本機路徑之原文; 原始原因以 cause 保留
            assert.equal(got.message, '監聽查詢失敗(netstat error, powershell error)')
            assert.ok(got.cause instanceof Error)
            assert.match(got.cause.message, /ENOENT/)
            let r = snapProcs({ a: P }, { platform: 'win32', exec: fakeExec({ netstat: bad, powershell: bad }) })
            assert.deepEqual(r, { a: { error: '監聽查詢失敗(netstat error, powershell error)' } })
        })

        it('多個行程監聽同一埠: 回傳全部 PID(去重, 數字, 由小到大)', function () {
            let r = run({
                netstat: ok(ns([
                    ...BG,
                    row('TCP', '0.0.0.0:8080', '0.0.0.0:0', 'LISTENING', '2222'),
                    row('TCP', '[::]:8080', '[::]:0', 'LISTENING', '1111'),
                    row('TCP', '127.0.0.1:8080', '0.0.0.0:0', 'LISTENING', '2222'),
                ])),
            })
            assert.deepEqual(r.pids, [1111, 2222])
        })

        it('埠號須為 1~65535 之整數(數字或十進位數字字串): 其餘拋錯且不執行任何子指令', function () {
            for (let v of [undefined, null, '8080x', '0x1F90', '80.3', '8093|1', '', 0, 65536, 1.5, -1, NaN, Infinity, true, [8080], {}]) {
                let calls = []
                //規則: 埠號須為整數, 其他值不合法(不將其組入子指令), 不合法為拋錯而非空陣列
                assert.throws(() => pidOfPort(v, { platform: 'win32', exec: fakeExec({}, calls) }), /port/, String(v))
                assert.deepEqual(calls, [], String(v))
            }
        })

        it('數字字串之埠號: 轉為數字後查詢', function () {
            let exec = fakeExec({ netstat: ok(ns([row('TCP', '0.0.0.0:8001', '0.0.0.0:0', 'LISTENING', '1234')])) })
            //規則: 數字字串一經判為數字, 其後使用轉換後之數值(K4)
            assert.deepEqual(pidOfPort(' 8001 ', { platform: 'win32', exec }), [1234])
        })
    })


    describe('pidOfPort: 真實監聽與真實查詢失敗', function () {
        it('取監聽指定埠之行程; 無人監聽為空陣列', function () {
            //規則: 回傳監聽指定埠之行程PID(數字陣列); 本機 OS 之 netstat 不列出新起之監聽, 仍須查得
            assert.deepEqual(pidOfPort(port), [process.pid])
            //規則: 已確認無人監聽則回傳[]
            assert.deepEqual(pidOfPort(portFree), [])
        })

        it('取得其他介面(0.0.0.0、::)之監聽者', async function () {
            for (let host of ['0.0.0.0', '::']) {
                let s = net.createServer()
                await new Promise((resolve, reject) => {
                    s.once('error', reject)
                    s.listen(0, host, resolve)
                })
                try {
                    //規則: 不論監聽之位址族, 查得監聽該埠之行程
                    assert.deepEqual(pidOfPort(s.address().port), [process.pid], host)
                }
                finally {
                    await new Promise((resolve) => s.close(resolve))
                }
            }
        })

        it('查詢失敗(系統資料夾不存在, netstat 與 PowerShell 皆無法啟動): 拋錯而非回傳空陣列', function () {
            let sysRoot = process.env.SystemRoot
            process.env.SystemRoot = 'Z:\\__no_such_system_root__'
            try {
                //規則: 查詢失敗一律拋錯, 不以空陣列代表
                assert.throws(() => pidOfPort(port), { message: '監聽查詢失敗(netstat error, powershell error)' })
            }
            finally {
                process.env.SystemRoot = sysRoot
            }
            //還原後恢復正常
            assert.deepEqual(pidOfPort(port), [process.pid])
        })
    })


    it('procStat: 記憶體與累計處理器時間; 無此行程為 null', function () {
        let r = procStat(String(process.pid))
        //規則: 回傳{pid,memMb,cpuSec}
        assert.equal(r.pid, String(process.pid))
        assert.ok(r.memMb > 0, JSON.stringify(r))
        assert.ok(r.cpuSec >= 0, JSON.stringify(r))
        //規則: 取不到則回傳null
        assert.equal(procStat(''), null)
        assert.equal(procStat('99999999'), null)
    })


    describe('行程清單與存活判定(wsemi execProcessListSync、isPidAlive)', function () {

        it('不存在之 PID: null, 不列舉行程', function () {
            let n = 0
            let listProcs = () => {
                n++
                return []
            }
            //規則: PID 不存在即 null(存活判定, 不為此列舉全部行程)
            assert.equal(procStat('99999999', { listProcs }), null)
            assert.equal(procStat('', { listProcs }), null)
            assert.equal(n, 0)
        })

        it('由清單取記憶體(工作集 MB, 四捨五入)與累計處理器時間(秒, 捨去)', function () {
            let listProcs = () => [{ pid: process.pid, memBytes: 10 * 1048576 + 600000, cpuMs: 61999 }]
            //規則: memMb 為工作集位元組 / 1048576 四捨五入, cpuSec 為累計處理器時間之整秒
            assert.deepStrictEqual(procStat(String(process.pid), { listProcs }), { pid: String(process.pid), memMb: 11, cpuSec: 61 })
        })

        it('清單查詢失敗(null)或清單內無此 PID: null', function () {
            //規則: 取不到則回傳 null
            assert.equal(procStat(String(process.pid), { listProcs: () => null }), null)
            assert.equal(procStat(String(process.pid), { listProcs: () => [] }), null)
        })

        it('snapProcs: 一次取樣只列舉一次行程; 無人監聽時不列舉', function () {
            let n = 0
            let listProcs = () => {
                n++
                return [{ pid: process.pid, memBytes: 1048576, cpuMs: 1000 }, { pid: process.ppid, memBytes: 2097152, cpuMs: 2000 }]
            }
            let exec = fakeExec({
                netstat: ok(ns([
                    row('TCP', '0.0.0.0:8001', '0.0.0.0:0', 'LISTENING', String(process.pid)),
                    row('TCP', '0.0.0.0:8002', '0.0.0.0:0', 'LISTENING', String(process.ppid)),
                ])),
                powershell: ok(ps([])),
            })
            let r = snapProcs({ a: 8001, b: 8002, c: 8003 }, { platform: 'win32', exec, listProcs })
            //規則: 各行程之資源取自同一次清單
            assert.deepStrictEqual(r, { a: { pid: String(process.pid), memMb: 1, cpuSec: 1 }, b: { pid: String(process.ppid), memMb: 2, cpuSec: 2 }, c: null })
            assert.equal(n, 1)
            n = 0
            assert.deepStrictEqual(snapProcs({ c: 8003 }, { platform: 'win32', exec, listProcs }), { c: null })
            assert.equal(n, 0)
        })

        it('取樣所起之子行程皆 windowsHide', function () {
            let tap = tapSpawn()
            let r
            try {
                r = snapProcs({ self: port })
            }
            finally {
                tap.restore()
            }
            //規則: 子行程不開可見視窗(且確有起子行程)
            assert.equal(r.self.pid, String(process.pid))
            assert.ok(tap.calls.length > 0)
            assert.deepStrictEqual(tap.calls.filter((c) => c.opt.windowsHide !== true).map((c) => c.cmd), [])
        })

    })


    describe('snapProcs', function () {
        it('依鍵名對埠號取各行程之資源: 無人監聽為 null, 查詢失敗為 { error }(兩者不同), 鍵名順序不變', function () {
            //各鍵依序查詢: a(netstat 有列)、b(netstat 漏列且 Get-NetTCPConnection 無)、c(netstat 漏列且 Get-NetTCPConnection 逾時)
            let nPs = 0
            let exec = fakeExec({
                netstat: ok(ns([...BG, row('TCP', '0.0.0.0:8001', '0.0.0.0:0', 'LISTENING', String(process.pid))])),
                get powershell() {
                    nPs++
                    return nPs === 1 ? ok(ps([])) : err('ETIMEDOUT')
                },
            })
            let r = snapProcs({ a: 8001, b: 8002, c: 8003 }, { platform: 'win32', exec })
            //規則: 回傳行程鍵名對{pid,memMb,cpuSec}之物件
            assert.deepEqual(Object.keys(r), ['a', 'b', 'c'])
            assert.equal(r.a.pid, String(process.pid))
            assert.ok(r.a.memMb > 0, JSON.stringify(r.a))
            //規則: 無人監聽該埠者為null
            assert.equal(r.b, null)
            //規則: 查詢監聽者失敗者為{error}(失敗原因字串), 不與無人監聽混淆
            assert.equal(r.c.error, '監聽查詢失敗(netstat none, powershell timeout)')
            assert.deepEqual(Object.keys(r.c), ['error'])
        })

        it('鍵名為 constructor、toString 等: 照常記錄, 順序不變', function () {
            let exec = fakeExec({ netstat: ok(ns([...BG, row('TCP', '0.0.0.0:8001', '0.0.0.0:0', 'LISTENING', String(process.pid))])), powershell: ok(ps([])) })
            let r = snapProcs({ constructor: 8001, web: 8002, toString: 8001 }, { platform: 'win32', exec })
            //規則: 鍵名不受內建屬性名影響
            assert.deepStrictEqual(Object.keys(r), ['constructor', 'web', 'toString'])
            assert.deepStrictEqual([r.constructor.pid, r.web, r.toString.pid], [String(process.pid), null, String(process.pid)])
        })

        it('埠號不合法者記為 { error }, 不拋出', function () {
            let r = snapProcs({ x: 'abc' })
            //規則: 查詢失敗(含埠號不合法)記錄於該鍵, 不使整次取樣中斷
            assert.match(r.x.error, /port/)
        })

        it('同一埠多個行程監聽: 取 PID 最小者', function () {
            let big = process.pid + 100000
            let exec = fakeExec({
                netstat: ok(ns([
                    row('TCP', '0.0.0.0:8001', '0.0.0.0:0', 'LISTENING', String(big)),
                    row('TCP', '[::]:8001', '[::]:0', 'LISTENING', String(process.pid)),
                ])),
            })
            let r = snapProcs({ a: 8001 }, { platform: 'win32', exec })
            //規則: 同一埠有多個行程監聽時取PID最小者
            assert.equal(r.a.pid, String(process.pid))
        })

        it('真實監聽: 找到本程序之資源; 無人監聽為 null', function () {
            let r = snapProcs({ self: port, none: portFree })
            //規則: 回傳行程鍵名對{pid,memMb,cpuSec}之物件, 無人監聽者為null
            assert.equal(r.self.pid, String(process.pid))
            assert.equal(r.none, null)
        })
    })


    it('listSnapErrors: 列出查詢監聽者失敗之行程(「鍵名: 原因」); 無則為空陣列', function () {
        //規則: 只列{error}者, 不列null(無人監聽)與正常取樣
        assert.deepEqual(listSnapErrors({ a: { error: 'x y' }, b: null, c: { pid: '1', memMb: 1, cpuSec: 0 }, d: { error: 'z' } }), ['a: x y', 'd: z'])
        //規則: 無資料(含舊格式之空值)為空陣列
        assert.deepEqual(listSnapErrors({}), [])
        assert.deepEqual(listSnapErrors(null), [])
        assert.deepEqual(listSnapErrors(undefined), [])
    })

    it('toSysSample: 整機取樣轉為 sys.json 之 {t,cpu,memGb}(cpu 百分比整數, memGb 一位小數)', function () {
        let gb = 1024 * 1024 * 1024
        //規則: cpu 為 cpuRatio(0~1)之百分比四捨五入; memGb 為使用量(byte)換算之 GB, 一位小數; 只留此三鍵
        assert.deepStrictEqual(toSysSample({ t: 5, cpuRatio: 0.254, memUsed: 8 * gb, memTotal: 16 * gb }), { t: 5, cpu: 25, memGb: 8 })
        assert.deepStrictEqual(toSysSample({ t: 6, cpuRatio: 0.256, memUsed: 11093159936, memTotal: 16 * gb }), { t: 6, cpu: 26, memGb: 10.3 })
        assert.deepStrictEqual(toSysSample({ t: 7, cpuRatio: 1, memUsed: 10.36 * gb, memTotal: 16 * gb }), { t: 7, cpu: 100, memGb: 10.4 })
        //規則: 無從計算使用率(null)者記 0
        assert.deepStrictEqual(toSysSample({ t: 8, cpuRatio: null, memUsed: 0, memTotal: 0 }), { t: 8, cpu: 0, memGb: 0 })
    })

})
