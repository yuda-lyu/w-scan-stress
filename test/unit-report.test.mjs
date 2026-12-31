//
// unit: 文字報告(src/report.mjs 之 buildReport 與其輔助函數), 以 test/fixtures/run 之結果(1 級 10 人)為輸入
//
// 對應規則(src/report.mjs 之說明, README 之〈報告與對照〉):
//   分組取自彙總之 http_req_duration{name:<分組>}, 計時取自有 <計時>_ok 之 Trend, 行程取自 meta.json 之 procPorts, 顯示名稱取 meta.json 之 labels;
//   分組依情境(meta.scenario.names)之順序; 各分組 p95 達 nameP95Ms 者標 ✗; 本次未發出之分組標示;
//   行程之處理器使用率為該級期間累計處理器時間之增量除以秒數(以單核為 100%), 前後 PID 不同(行程重啟)者不計;
//   失敗之檢核依 root_group 逐層列出; k6.log 之失敗請求依型態(網址與位址歸一)與逐秒分佈統計;
//   輸入單一 summary.json 時只列該結果之明細
//
import { strict as assert } from 'assert'
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { buildReport, namesOf, timersOf, failedChecks, failStat, cpuOf, loadLevel, readSummary } from '../src/report.mjs'


let fdRun = path.resolve('./test/fixtures/run')
let fdLevel = path.join(fdRun, 'vus010')


//snapshot, 資料夾內全部檔案(遞迴, 相對路徑)與其內容之 sha256
let snapshot = (dir) => {
    let out = {}
    let walk = (d) => {
        for (let ent of fs.readdirSync(d, { withFileTypes: true })) {
            let p = path.join(d, ent.name)
            if (ent.isDirectory()) {
                walk(p)
            }
            else {
                out[path.relative(dir, p).split(path.sep).join('/')] = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')
            }
        }
    }
    walk(dir)
    return out
}
let snap0 = snapshot(fdRun) //於任何報告函數執行之前取得


describe('report: 輔助函數', function () {

    let L = loadLevel(fdLevel)

    it('loadLevel: 讀 summary.json、sys.json 與 k6.log; 無 summary.json 回傳 null', function () {
        //規則: 回傳{fd,data,m,sys,fpLog}
        assert.equal(L.fd, fdLevel)
        assert.equal(L.sys.sec, 100)
        assert.equal(L.fpLog, path.join(fdLevel, 'k6.log'))
        //規則: 無summary.json則回傳null
        assert.equal(loadLevel(fdRun), null)
    })

    it('namesOf、timersOf: 分組取自 http_req_duration{name:*}, 計時取自有 _ok 者', function () {
        //規則: 分組名稱(http_req_duration{name:<分組>})
        assert.deepEqual(namesOf(L.m).sort(), ['list', 'poll', 'profile', 'query'])
        //規則: 計時名稱(有<計時>_ok之Trend)
        assert.deepEqual(timersOf(L.m), ['enter_page'])
    })

    it('failedChecks: 依 root_group 逐層列出失敗者', function () {
        //規則: 只列fails大於0者, 含所在之group
        assert.deepEqual(failedChecks(L.data), [{ group: 'enter', name: 'list 成功', passes: 18, fails: 2 }])
        //規則: 無root_group者為空
        assert.deepEqual(failedChecks({}), [])
    })

    it('failStat: 失敗請求之筆數、首次、型態(網址與位址歸一)與逐秒分佈', function () {
        let r = failStat(L.fpLog)
        //規則: 筆數與首次發生之時點
        assert.equal(r.n, 3)
        assert.equal(r.first, '0m20.0s (10/10 VUs)')
        //規則: 逐秒分佈
        assert.deepEqual(r.kp, { '0m20.0s': 2, '0m21.0s': 1 })
        //規則: 型態之網址與位址歸一(不同網址之拒絕連線歸為同一型態)
        assert.deepEqual(r.kinds, {
            'Get <網址>: dial tcp <位址>: connectex: No connection could be made because the target machine actively refused it.': 2,
            'Get <網址>: request timeout': 1,
        })
        //規則: 無檔案則回傳null
        assert.equal(failStat(''), null)
    })

    it('cpuOf: 累計處理器時間之增量除以秒數, 前後 PID 不同者不計', function () {
        //規則: (20 - 10) / 100 秒 = 10%
        assert.equal(cpuOf(L.sys, 'api'), 10)
        //規則: 前後PID不同(行程重啟)者不計
        assert.equal(cpuOf(L.sys, 'auth'), null)
        //規則: 無資源記錄者不計
        assert.equal(cpuOf(null, 'api'), null)
        //規則: 該級秒數非正數(無法求使用率)者不計, 不得得到Infinity或NaN
        assert.equal(cpuOf({ ...L.sys, sec: 0 }, 'api'), null)
        assert.equal(cpuOf({ ...L.sys, sec: undefined }, 'api'), null)
    })

    it('cpuOf: 查詢監聽行程失敗({error})者不計, 不得得到 NaN', function () {
        let ok = L.sys.procBefore.api
        let er = { error: '監聽查詢失敗(netstat none, powershell timeout)' }
        //規則: 前後任一次為查詢監聽行程失敗(error)者不計(兩次皆失敗時前後PID同為undefined, 仍不得算出NaN)
        assert.equal(cpuOf({ sec: 100, procBefore: { api: er }, procAfter: { api: er } }, 'api'), null)
        assert.equal(cpuOf({ sec: 100, procBefore: { api: er }, procAfter: { api: ok } }, 'api'), null)
        assert.equal(cpuOf({ sec: 100, procBefore: { api: ok }, procAfter: { api: er } }, 'api'), null)
    })

})


describe('report: buildReport', function () {

    let txt = buildReport(fdRun)
    let lines = txt.split('\n')
    let sec = (title) => {
        let i = lines.findIndex((s) => s.startsWith(title))
        assert.ok(i >= 0, `找不到段落: ${title}`)
        let j = lines.findIndex((s, k) => k > i && s.startsWith('==='))
        return lines.slice(i, j < 0 ? lines.length : j)
    }

    it('參數與情境之摘要', function () {
        //規則: 逐級時列爬升、持續與級間休息
        assert.ok(txt.includes('參數: mode=level 每級爬升 30s + 持續 3m; 級間休息 30s; k6 k6.exe v2.3.0'))
        //規則: 情境之各階段與請求數
        assert.ok(txt.includes('情境: requests(enter) 3 個請求 → stay(stay) 1 個請求'))
    })

    it('各級總覽: 行程欄取自 procPorts, PID 變動者為 -', function () {
        let s = sec('=== 各級總覽 ===')
        //規則: 行程取自meta.json之procPorts
        assert.ok(/\bapi\b/.test(s[1]) && /\bauth\b/.test(s[1]))
        //規則: 該級之列(10人): req/s、完成趟、失敗率、整機處理器平均/最高、各行程處理器
        let row = s.find((x) => x.startsWith('10人'))
        assert.ok(row, s.join('\n'))
        let cells = row.trim().split(/\s+/)
        assert.deepEqual(cells, ['10人', '0.8', '20', '1.25%', '0.00%', '98.57%', '239ms', '2.65s', '20%/30%', '10%', '-'])
    })

    it('計時: 標題附顯示名稱, 列全部成功比例與 p95、max', function () {
        let s = sec('=== 計時 enter_page(進入頁面) ===')
        let cells = s.find((x) => x.startsWith('10人')).trim().split(/\s+/)
        //規則: 次數、全部成功(<計時>_ok)、med、p90、p95、max
        assert.deepEqual(cells, ['10人', '20', '90.00%', '748ms', '773ms', '783ms', '1.80s'])
    })

    it('各分組 p95: 依情境之順序, 達門檻標 ✗, 未發出為 -, 附顯示名稱', function () {
        let s = sec('=== 各分組 p95')
        //規則: 門檻取meta.gate.nameP95Ms
        assert.ok(s[0].includes('✗ 為超過 2.00s'))
        let rows = s.slice(2).filter((x) => x.trim())
        //規則: 依情境(meta.scenario.names)之順序
        assert.deepEqual(rows.map((x) => x.trim().split(/\s+/)[0]), ['profile', 'list', 'query', 'poll'])
        //規則: 達門檻者標✗, 附顯示名稱
        assert.deepEqual(rows[1].trim().split(/\s+/), ['list', '2.50s✗', '取清單'])
        //規則: 本次未發出者為-
        assert.deepEqual(rows[2].trim().split(/\s+/), ['query', '-'])
    })

    it('各級明細: 行程之處理器與記憶體、門檻、安全閘、失敗之檢核、失敗請求', function () {
        let i = lines.findIndex((s) => s.startsWith('--- 10人 ---'))
        let d = lines.slice(i).join('\n')
        //規則: 行程以顯示名稱列出, PID變動者處理器為-
        assert.ok(d.includes('各行程CPU(單核%): api(主服務) 10%、auth -'))
        assert.ok(d.includes('各行程記憶體(MB, 前→後): api(主服務) 500→520、auth 100→110'))
        //規則: 計時之明細
        assert.ok(d.includes('計時 enter_page(進入頁面): 20 次, 全部成功 90.00%'))
        //規則: 分組之門檻未過者標超標
        assert.ok(/list\s+20\s+900ms\s+800ms\s+2\.20s\s+2\.50s\s+2\.65s\s+p\(95\)<2000 ✗ 超標\s+取清單/.test(d))
        //規則: 本次未發出之分組
        assert.ok(/query\s+\(本次未發出\)/.test(d))
        //規則: 安全閘之狀態
        assert.ok(/http_req_failed\s+rate<0\.05\s+✓ 未觸發/.test(d))
        //規則: 失敗之檢核依root_group列出
        assert.ok(d.includes('enter / list 成功: 失敗 2、成功 18'))
        //規則: 失敗請求之筆數與型態
        assert.ok(d.includes('失敗請求(k6 log): 3  首次於 0m20.0s (10/10 VUs)'))
        assert.ok(/型態 2 筆\s+Get <網址>: dial tcp <位址>/.test(d))
    })

    it('單一 summary.json: 只列該結果之明細(無 meta 之顯示名稱)', function () {
        let t = buildReport(path.join(fdLevel, 'summary.json'), { fpLog: path.join(fdLevel, 'k6.log') })
        //規則: 輸入單一summary.json時列檔案與明細
        assert.ok(t.startsWith('檔案: '))
        assert.ok(t.includes('--- 結果 ---'))
        assert.ok(!t.includes('=== 各級總覽 ==='))
        //規則: 給opt.fpLog時統計失敗請求
        assert.ok(t.includes('失敗請求(k6 log): 3'))
        //規則: 無meta.json時不附顯示名稱
        assert.ok(t.includes('計時 enter_page: 20 次'))
    })

    it('opt.labels 之值為數字 0: 顯示為 0', function () {
        assert.ok(buildReport(fdRun, { labels: { enter_page: 0 } }).includes('=== 計時 enter_page(0) ==='))
        assert.ok(buildReport(fdRun, { labels: { enter_page: '' } }).includes('=== 計時 enter_page ==='))
    })

    it('opt.labels 覆寫 meta.json 之顯示名稱', function () {
        let t = buildReport(fdRun, { labels: { enter_page: '進站' } })
        //規則: opt.labels預設取meta.json之labels, 給予則覆寫
        assert.ok(t.includes('=== 計時 enter_page(進站) ==='))
        assert.ok(!t.includes('取清單'))
    })

    it('資源取樣皆成功時, 不出現查詢監聽行程失敗之列', function () {
        //規則: 只在有查詢監聽行程失敗({error})時才列出
        assert.ok(!txt.includes('查詢監聽行程失敗'))
    })

    it('opt 為 null 或非一般物件: 視為未給', function () {
        //規則: opt 可省略, 非預期者視為未給(dspec〈輸入參數之檢測機制〉K3、V4)
        assert.equal(buildReport(fdRun, null), txt)
        assert.equal(buildReport(fdRun, 'x'), txt)
    })

    it('fixtures 未被改動', function () {
        //報告為唯讀: 不寫入結果資料夾(檔案清單與內容雜湊皆與呼叫前相同; 呼叫前之快照於本檔載入時取得)
        assert.deepEqual(snapshot(fdRun), snap0)
        assert.deepEqual(fs.readdirSync(fdRun).sort(), ['meta.json', 'vus010'])
    })

})


describe('report: 查詢監聽行程失敗', function () {

    let fd = path.resolve('./test/_tmp/report-procerr')
    let msg = '監聽查詢失敗(netstat none, powershell timeout)'

    before(function () {
        fs.rmSync(fd, { recursive: true, force: true })
        fs.cpSync(fdRun, fd, { recursive: true })
        //api: 施壓前查詢失敗、施壓後成功; auth: 前後皆失敗(原因相同)
        let sys = JSON.parse(fs.readFileSync(path.join(fd, 'vus010', 'sys.json'), 'utf8'))
        sys.procBefore = { api: { error: msg }, auth: { error: msg } }
        sys.procAfter = { api: sys.procAfter.api, auth: { error: msg } }
        fs.writeFileSync(path.join(fd, 'vus010', 'sys.json'), JSON.stringify(sys), 'utf8')
    })

    after(function () {
        fs.rmSync(fd, { recursive: true, force: true })
        assert.ok(!fs.existsSync(fd))
    })

    it('明細列出失敗之行程與原因, 該行程之處理器與記憶體欄為 -(不是 NaN), 總覽欄亦為 -', function () {
        let t = buildReport(fd)
        let i = t.split('\n').findIndex((s) => s.startsWith('--- 10人 ---'))
        let d = t.split('\n').slice(i).join('\n')
        //規則: 查詢監聽行程失敗者須列出(與無人監聽之 - 區分), 附失敗原因
        assert.ok(d.includes(`施壓前查詢監聽行程失敗(資源欄為 -) api: ${msg}`), d)
        assert.ok(d.includes(`施壓前查詢監聽行程失敗(資源欄為 -) auth: ${msg}`), d)
        assert.ok(d.includes(`施壓後查詢監聽行程失敗(資源欄為 -) auth: ${msg}`), d)
        //規則: 施壓後成功者不列
        assert.ok(!d.includes('施壓後查詢監聽行程失敗(資源欄為 -) api'), d)
        //規則: 該行程之處理器與記憶體欄為-
        assert.ok(d.includes('各行程CPU(單核%): api(主服務) -、auth -'), d)
        assert.ok(d.includes('各行程記憶體(MB, 前→後): api(主服務) -、auth -'), d)
        assert.ok(!/NaN|undefined/.test(t), t)
        let row = t.split('\n').find((x) => x.startsWith('10人'))
        assert.deepEqual(row.trim().split(/\s+/).slice(-2), ['-', '-'])
    })

})


describe('report: 無請求或無結果', function () {

    let fd = path.resolve('./test/_tmp/report')

    before(function () {
        fs.rmSync(fd, { recursive: true, force: true })
        fs.mkdirSync(path.join(fd, 'smoke'), { recursive: true })
        fs.mkdirSync(path.join(fd, 'none'), { recursive: true })
        //僅 sleep 之情境: 彙總內沒有 http_reqs、checks 等指標
        fs.writeFileSync(path.join(fd, 'smoke', 'summary.json'), JSON.stringify({ metrics: { iterations: { values: { count: 1, rate: 0.9 } } } }), 'utf8')
    })

    after(function () {
        fs.rmSync(fd, { recursive: true, force: true })
        assert.ok(!fs.existsSync(fd))
    })

    it('彙總無請求類指標: 數值欄位為 0, 不出現 null', function () {
        let t = buildReport(path.join(fd, 'smoke', 'summary.json'))
        //規則: 無請求之情境, 請求總數、checks通過數等以0列出
        assert.ok(t.includes('請求總數      : 0  ( 0.0 req/s )'), t)
        assert.ok(t.includes('checks 通過率 : 0.00% ( 0 / 0 )'), t)
        assert.ok(!/\bnull\b|undefined/.test(t), t)
    })

    it('failStat: 失敗請求早於任何進度行時, 首次不出現空值', function () {
        let fp = path.join(fd, 'early.log')
        fs.writeFileSync(fp, 'time="2026-10-18T19:12:20+08:00" level=warning msg="Request Failed" error="Get \\"http://127.0.0.1:1/x\\": timeout"\n', 'utf8')
        let r = failStat(fp)
        //規則: 失敗請求早於任何進度行(無時點與VU數)時, 首次以(進度行之前)表示
        assert.equal(r.n, 1)
        assert.equal(r.first, '(進度行之前)')
    })

    it('failStat: 進度行與失敗行以 \\r 相接(k6 之進度列以 \\r 覆寫): 逐段切開, 各失敗歸入其前之進度時點', function () {
        let fp = path.join(fd, 'cr.log')
        let bad = (u) => `time="2026-10-18T19:12:20+08:00" level=warning msg="Request Failed" error="Get \\"http://127.0.0.1:1/${u}\\": timeout"`
        fs.writeFileSync(fp, [
            'users   [ 10% ] 10/10 VUs  0m20.0s/3m30.0s',
            bad('x'),
            'users   [ 20% ] 20/20 VUs  0m40.0s/3m30.0s',
            bad('y'),
        ].join('\r'), 'utf8')
        let r = failStat(fp)
        //規則: k6 之進度列以 \r 相接而無 \n; 逐段切開後, 每筆失敗歸入其前最近之進度時點(含 VU 數), 首次取第一筆之時點
        assert.equal(r.n, 2)
        assert.equal(r.first, '0m20.0s (10/10 VUs)')
        assert.deepStrictEqual(r.kp, { '0m20.0s': 1, '0m40.0s': 1 })
        assert.deepStrictEqual(r.kinds, { 'Get <網址>: timeout': 2 })
    })

    it('資料夾內無任何一級之彙總: 報告註明並指向 k6.log', function () {
        let t = buildReport(fd)
        //規則: 有 smoke 之彙總者照列
        assert.ok(t.includes('=== 各級總覽 ==='))
        assert.ok(/^smoke\s/m.test(t), t)
        let t2 = buildReport(path.join(fd, 'none'))
        //規則: 無任何一級之彙總時註明, 不留空白報告
        assert.ok(t2.includes('無任何一級之彙總(summary.json), 請查看各級資料夾內之 k6.log'), t2)
    })

})


describe('report: 級距不完整、損毀與排序', function () {

    let fd = path.resolve('./test/_tmp/report2')

    //put, 將 fixtures 之 vus010 複製為指定級距資料夾
    let put = (name) => {
        fs.cpSync(fdLevel, path.join(fd, name), { recursive: true })
        return path.join(fd, name)
    }

    beforeEach(function () {
        fs.rmSync(fd, { recursive: true, force: true })
        fs.mkdirSync(fd, { recursive: true })
        fs.copyFileSync(path.join(fdRun, 'meta.json'), path.join(fd, 'meta.json'))
    })

    after(function () {
        fs.rmSync(fd, { recursive: true, force: true })
        assert.ok(!fs.existsSync(fd))
    })

    it('loadLevel: summary.json 或 sys.json 損毀', function () {
        let lv = put('vus010')
        fs.writeFileSync(path.join(lv, 'summary.json'), '{"metrics": {', 'utf8')
        //規則: summary.json損毀(如k6被中斷而寫入不完整)視為無結果, 回傳null
        assert.equal(loadLevel(lv), null)
        fs.copyFileSync(path.join(fdLevel, 'summary.json'), path.join(lv, 'summary.json'))
        fs.writeFileSync(path.join(lv, 'sys.json'), 'xx', 'utf8')
        //規則: sys.json損毀視為無資源記錄
        let L = loadLevel(lv)
        assert.equal(L.sys, null)
        assert.ok(L.m.http_reqs)
    })

    it('loadLevel: 彙總為空物件(無 metrics 鍵): 回傳該級而非 null, m 為空物件', function () {
        let lv = put('vus010')
        fs.writeFileSync(path.join(lv, 'summary.json'), '{}', 'utf8')
        let L = loadLevel(lv)
        //規則: 彙總為物件即有結果; 缺 metrics 者其指標視為空(m 為 {}), 供報告列 0 與 - 而不拋錯
        assert.ok(L !== null)
        assert.deepStrictEqual(L.m, {})
        assert.doesNotThrow(() => buildReport(fd))
    })

    it('某級無彙總或彙總損毀: 仍列出該級並指向 k6.log, 其餘級照列, 不拋錯', function () {
        put('vus010')
        let lv = put('vus020')
        fs.writeFileSync(path.join(lv, 'summary.json'), '{"metrics": {', 'utf8')
        let lv3 = put('vus030')
        fs.rmSync(path.join(lv3, 'summary.json'))
        let t = buildReport(fd)
        //規則: 無有效彙總之級(不存在或損毀)不得被隱去, 註明並指向該級之k6.log; 不得因損毀之JSON而拋錯
        assert.ok(t.includes('(20人 無有效之彙總(summary.json 不存在或損毀), 未列入下列各表, 請查看 vus020/k6.log)'), t)
        assert.ok(t.includes('(30人 無有效之彙總'), t)
        //規則: 有彙總之級照列
        assert.ok(/^10人\s/m.test(t), t)
        assert.ok(!/^20人\s/m.test(t))
    })

    it('級距依人數(數值)排序, 非字串順序', function () {
        put('vus200')
        put('vus1000')
        put('vus050')
        let t = buildReport(fd)
        let s = t.split('\n')
        let i = s.findIndex((x) => x.startsWith('=== 各級總覽 ==='))
        let j = s.findIndex((x, k) => k > i && x.startsWith('==='))
        let rows = s.slice(i, j).filter((x) => /^\d+人\s/.test(x)).map((x) => x.split(/\s+/)[0])
        //規則: 級距依人數數值由小至大(vus1000 在 vus200 之後)
        assert.deepEqual(rows, ['50人', '200人', '1000人'])
        let titles = t.split('\n').filter((s) => s.startsWith('--- ')).map((s) => s.replace(/-/g, '').trim())
        assert.deepEqual(titles, ['50人', '200人', '1000人'])
    })

    it('gate.nameP95Ms 為 0: 視為有效門檻, 總表與明細一致', function () {
        put('vus010')
        let meta = JSON.parse(fs.readFileSync(path.join(fd, 'meta.json'), 'utf8'))
        meta.gate.nameP95Ms = 0
        fs.writeFileSync(path.join(fd, 'meta.json'), JSON.stringify(meta), 'utf8')
        let t = buildReport(fd)
        //規則: 0為有效門檻, 不得當成缺值而改用預設(2000ms)
        assert.ok(t.includes('✗ 為超過 0ms'), t)
        let s = t.split('\n')
        let i = s.findIndex((x) => x.startsWith('=== 各分組 p95'))
        let rows = s.slice(i + 2).filter((x) => x.trim()).slice(0, 4)
        //規則: p95大於門檻者標✗(profile 之 p95 大於 0)
        let cells = (n) => rows.find((x) => x.trim().startsWith(n)).trim().split(/\s+/)
        assert.ok(cells('profile')[1].endsWith('✗'), rows.join('\n'))
        assert.ok(cells('list')[1].endsWith('✗'), rows.join('\n'))
    })

    it('門檻邊界: p95 恰等於門檻不標 ✗', function () {
        put('vus010')
        let meta = JSON.parse(fs.readFileSync(path.join(fd, 'meta.json'), 'utf8'))
        let sm = JSON.parse(fs.readFileSync(path.join(fd, 'vus010', 'summary.json'), 'utf8'))
        meta.gate.nameP95Ms = sm.metrics['http_req_duration{name:list}'].values['p(95)']
        fs.writeFileSync(path.join(fd, 'meta.json'), JSON.stringify(meta), 'utf8')
        let t = buildReport(fd)
        let s = t.split('\n')
        let i = s.findIndex((x) => x.startsWith('=== 各分組 p95'))
        let row = s.slice(i + 2).find((x) => x.trim().startsWith('list'))
        //規則: 「超過」門檻才標✗, 恰等於不標(與k6門檻 p(95)<=上限 一致)
        assert.ok(!row.includes('✗'), row)
    })

})


describe('report: 讀檔訊息與 meta 損毀', function () {

    let fd = path.resolve('./test/_tmp/report_read')

    before(function () {
        fs.rmSync(fd, { recursive: true, force: true })
        fs.cpSync(fdRun, fd, { recursive: true })
    })

    after(function () {
        fs.rmSync(fd, { recursive: true, force: true })
        assert.ok(!fs.existsSync(fd))
    })

    it('單檔: 非 JSON、null、路徑空字串', function () {
        let fpBad = path.join(fd, 'single_bad.json')
        fs.writeFileSync(fpBad, 'SECRETMARK{', 'utf8')
        //規則: 讀不到或非合法 JSON 者以固定訊息拋錯, 指名參數 fpIn, 不帶路徑與檔案內容(V20)
        assert.throws(() => buildReport(fpBad), { message: '無法解析 fpIn 指定之彙總: 非合法之 JSON' })
        let fpNull = path.join(fd, 'single_null.json')
        fs.writeFileSync(fpNull, 'null', 'utf8')
        //規則: 內容非物件(含 null)即拒
        assert.throws(() => buildReport(fpNull), { message: 'fpIn 指定之彙總內容非物件(非 k6 之 summary.json?)' })
        //規則: 路徑參數無效即拒(不帶值)
        assert.throws(() => buildReport(''), /invalid fpIn: must be a non-empty string/)
    })

    it('fpIn 不存在: 固定訊息加錯誤碼, 不帶路徑', function () {
        let fp = path.join(fd, 'no-such-run')
        let err = null
        try {
            buildReport(fp)
        }
        catch (e) {
            err = e
        }
        //規則: statSync 失敗包為固定訊息並保留 code, 指名參數 fpIn, 不帶路徑(Node 原生訊息含路徑, V20)
        assert.ok(err, 'should throw')
        assert.equal(err.code, 'ENOENT')
        assert.equal(err.message, '無法讀取 fpIn 指定之結果: ENOENT')
    })

    it('列舉結果資料夾失敗: 固定訊息加錯誤碼, 不帶路徑', function () {
        let dir = path.join(fd, 'ZZMARKER-noread')
        fs.mkdirSync(dir)
        let orig = fs.readdirSync
        let err = null
        fs.readdirSync = (p, ...args) => {
            if (p === dir) {
                throw Object.assign(new Error(`EPERM: operation not permitted, scandir '${p}'`), { code: 'EPERM' })
            }
            return orig(p, ...args)
        }
        try {
            buildReport(dir)
        }
        catch (e) {
            err = e
        }
        finally {
            fs.readdirSync = orig
        }
        //規則: Node 原生錯誤之訊息(含路徑)改以固定詞彙加錯誤碼呈現(dspec V20)
        assert.ok(err, 'should throw')
        assert.equal(err.code, 'EPERM')
        assert.equal(err.message, '無法讀取 fpIn 指定之結果: EPERM')
        //無錯誤碼者用固定詞「讀取失敗」, 不帶 code
        fs.readdirSync = (p, ...args) => {
            if (p === dir) throw new Error(`boom ${p}`)
            return orig(p, ...args)
        }
        try {
            buildReport(dir)
        }
        catch (e) {
            err = e
        }
        finally {
            fs.readdirSync = orig
        }
        assert.equal(err.message, '無法讀取 fpIn 指定之結果: 讀取失敗')
        assert.equal(err.code, undefined)
    })

    it('k6.log: 不存在回 null; 項目存在而讀不到(為資料夾)拋固定訊息加錯誤碼, 不帶路徑, 不當成不存在', function () {
        //規則: 無檔案則回傳 null(不拋錯)
        assert.equal(failStat(path.join(fd, 'no-such.log')), null)
        let dir = path.join(fd, 'asdir.log')
        fs.mkdirSync(dir)
        let err = null
        try {
            failStat(dir)
        }
        catch (e) {
            err = e
        }
        //規則: 有項目而讀取失敗者拋「無法讀取 k6.log: <錯誤碼>」(保留 code, 不帶 Node 原生訊息之路徑, V20), 不靜默略過
        assert.ok(err, 'should throw')
        assert.equal(err.message, '無法讀取 k6.log: EISDIR')
        assert.equal(err.code, 'EISDIR')
        //規則: 同上經 buildReport(某級之 k6.log 為資料夾); 該級之 fpLog 仍記為存在
        let lv = path.join(fd, path.basename(fdLevel))
        let fpLog = path.join(lv, 'k6.log')
        let orig = fs.readFileSync(fpLog)
        fs.rmSync(fpLog)
        fs.mkdirSync(fpLog)
        try {
            assert.equal(loadLevel(lv).fpLog, fpLog)
            assert.throws(() => buildReport(fd), { message: '無法讀取 k6.log: EISDIR' })
        }
        finally {
            fs.rmSync(fpLog, { recursive: true, force: true })
            fs.writeFileSync(fpLog, orig)
        }
    })

    it('結果夾之 meta.json 損毀、空檔、null: 不拋, 加註記列, 各級照列', function () {
        let fpMeta = path.join(fd, 'meta.json')
        let orig = fs.readFileSync(fpMeta)
        let note = '(meta.json 無法讀取或內容損毀: 參數、情境、測試機與各行程欄從缺, 各分組 p95 之 ✗ 以預設門檻 2.00s 標示)'
        //規則: meta.json 完好者不加註記列
        assert.ok(!buildReport(fd).includes('meta.json 無法讀取'))
        try {
            for (let v of ['{"time":', '', 'null', '[]']) {
                fs.writeFileSync(fpMeta, v, 'utf8')
                let t = ''
                //規則: meta.json 損毀或非物件不拋錯(與 R13① 對 summary/sys 一致)
                assert.doesNotThrow(() => {
                    t = buildReport(fd)
                }, v)
                //規則: 於資料夾列之後加一列註記, 並照列各級
                assert.ok(t.includes(`\n${note}\n`), v)
                assert.ok(t.includes('=== 各級總覽 ==='), v)
                assert.ok(/^10人\s/m.test(t), v)
            }
        }
        finally {
            fs.writeFileSync(fpMeta, orig)
        }
    })

    it('結果夾無 meta.json: 不加註記列, 不拋錯, 各級照列(只有存在而損毀者才加註記)', function () {
        let fpMeta = path.join(fd, 'meta.json')
        let orig = fs.readFileSync(fpMeta)
        fs.rmSync(fpMeta)
        try {
            let t = ''
            assert.doesNotThrow(() => {
                t = buildReport(fd)
            })
            //規則: meta.json 不存在(未寫入)非損毀, 不加註記列; 僅「存在而讀不到或非物件」才加註記
            assert.ok(!t.includes('meta.json 無法讀取'), t)
            assert.ok(t.includes('=== 各級總覽 ==='))
            assert.ok(/^10人\s/m.test(t), t)
        }
        finally {
            fs.writeFileSync(fpMeta, orig)
        }
    })

})


describe('report: 公開之輔助函數之必須參數', function () {

    //msgOf, 呼叫後之錯誤訊息(未拋錯者為 'no error')
    let msgOf = (f) => {
        try {
            f()
        }
        catch (err) {
            assert.equal(err.constructor, Error) //不是 TypeError 等執行期之意外錯誤
            return err.message
        }
        return 'no error'
    }

    it('loadLevel、readSummary: 路徑非字串、空字串、含 NUL 即拒; readSummary 之 name 須為非空字串', function () {
        for (let v of [undefined, null, 5, {}, '']) {
            //規則: 必須參數無效以 invalid <參數>: must … 拋錯(V19), 不帶值
            assert.equal(msgOf(() => loadLevel(v)), 'invalid fd: must be a non-empty string', String(v))
            assert.equal(msgOf(() => readSummary(v, 'fpA')), 'invalid fp: must be a non-empty string', String(v))
        }
        assert.equal(msgOf(() => loadLevel('a\0ZZMARKER')), 'invalid fd: must not contain a NUL character')
        for (let v of [undefined, null, 5, '']) assert.equal(msgOf(() => readSummary(path.join(fdLevel, 'summary.json'), v)), 'invalid name: must be a non-empty string', String(v))
        //規則: 有效者照常; 讀不到者之訊息指名 name
        assert.ok(readSummary(path.join(fdLevel, 'summary.json'), 'fpA').metrics)
        assert.equal(msgOf(() => readSummary(path.join(fdLevel, 'none.json'), 'fpA')), '無法讀取 fpA 指定之彙總: ENOENT')
    })

    it('namesOf、timersOf: metrics 非一般物件即拒', function () {
        for (let v of [undefined, null, 5, 'x', []]) {
            assert.equal(msgOf(() => namesOf(v)), 'invalid m: must be an object', String(v))
            assert.equal(msgOf(() => timersOf(v)), 'invalid m: must be an object', String(v))
        }
        //規則: 空物件為有效之輸入(無分組、無計時)
        assert.deepStrictEqual([namesOf({}), timersOf({})], [[], []])
    })

    it('failedChecks、failStat、cpuOf: 給了而無效即拒; undefined、null、空字串為沒有值', function () {
        for (let v of [undefined, null, '']) {
            //規則: 沒有值者回傳無結果, 不拋錯
            assert.deepStrictEqual([failedChecks(v), failStat(v), cpuOf(v, 'api'), cpuOf(v, v)], [[], null, null, null], String(v))
            assert.equal(cpuOf({ sec: 1, procBefore: {}, procAfter: {} }, v), null, String(v))
        }
        for (let v of [5, 0, true, false, 'ZZMARKER', [], new Map(), () => {}]) {
            //規則: 必須參數無效以 invalid <參數>: must … 拋錯(V19), 不帶值
            assert.equal(msgOf(() => failedChecks(v)), 'invalid data: must be an object', String(v))
            assert.equal(msgOf(() => cpuOf(v, 'api')), 'invalid sys: must be an object', String(v))
            if (typeof v !== 'string') {
                assert.equal(msgOf(() => failStat(v)), 'invalid fpLog: must be a non-empty string', String(v))
                assert.equal(msgOf(() => cpuOf({}, v)), 'invalid k: must be a string', String(v))
                assert.equal(msgOf(() => cpuOf(null, v)), 'invalid k: must be a string', String(v))
            }
        }
        assert.equal(msgOf(() => failStat('a\0ZZMARKER')), 'invalid fpLog: must not contain a NUL character')
        //規則: 有效者照常
        assert.deepStrictEqual([failedChecks({}), failStat(path.join(fdLevel, 'none.log')), cpuOf({}, 'api')], [[], null, null])
    })

    it('單一 summary.json: opt.fpLog 無效者視為未給, 不拋錯', function () {
        let fpIn = path.join(fdLevel, 'summary.json')
        let want = buildReport(fpIn)
        for (let v of [undefined, null, '', 5, {}, true, 'a\0b']) assert.equal(buildReport(fpIn, { fpLog: v }), want, String(v))
        assert.notEqual(buildReport(fpIn, { fpLog: path.join(fdLevel, 'k6.log') }), want) //對照: 有效者採用
    })

    it('timersOf: 只認自有之 <計時>_ok 且計時本身有次數', function () {
        assert.deepStrictEqual(timersOf({ a: { values: { count: 1 } }, a_ok: {}, b: { values: { count: 1 } }, c: { values: {} }, c_ok: {}, d: null, d_ok: {} }), ['a'])
    })

})


describe('report: 結果檔各層之形狀不合與鍵名為內建屬性名', function () {

    let fd = path.resolve('./test/_tmp/report_layers')
    let lv = path.join(fd, 'vus010')
    let fpMeta = path.join(fd, 'meta.json')
    let base = JSON.parse(fs.readFileSync(path.join(fdRun, 'meta.json'), 'utf8'))
    let baseSys = JSON.parse(fs.readFileSync(path.join(fdLevel, 'sys.json'), 'utf8'))
    let put = (fp, v) => fs.writeFileSync(fp, JSON.stringify(v), 'utf8')
    let note = '(meta.json 之 scenario 內容損毀: 情境從缺, 各分組依彙總內之順序列出)'

    beforeEach(function () {
        fs.rmSync(fd, { recursive: true, force: true })
        fs.cpSync(fdRun, fd, { recursive: true })
    })

    after(function () {
        fs.rmSync(fd, { recursive: true, force: true })
        assert.ok(!fs.existsSync(fd))
    })

    it('meta.json 之 scenario 形狀不合: 加註一列, 其餘(參數、測試機、行程、門檻)照常', function () {
        let good = buildReport(fd).split('\n')
        assert.ok(!good.includes(note))
        for (let scenario of ['x', 5, [], {}, { phases: 'x', names: [] }, { phases: [null], names: [] }, { phases: [] }, { phases: [], names: 'list' }, { phases: [], names: [5] }, ...[{}, { kind: '' }, { kind: 5 }, { kind: null }, { kind: { a: 1 } }, { kind: ['stay'] }, { kind: 'stay', name: 5 }, { kind: 'stay', name: {} }, { kind: 'stay', name: false }, { kind: 'stay', nReqs: '2' }, { kind: 'stay', nReqs: '' }, { kind: 'stay', nReqs: true }, { kind: 'stay', nReqs: {} }].map((ph) => ({ phases: [{ kind: 'sleep' }, ph], names: [] }))]) {
            put(fpMeta, { ...base, scenario })
            let t = buildReport(fd).split('\n')
            //規則: 視同損毀, 於資料夾列之後加註
            assert.equal(t[1], note, JSON.stringify(scenario))
            assert.ok(!t.some((s) => s.startsWith('情境: ')), JSON.stringify(scenario))
            //規則: 只少情境一列, 各分組之列順序或有不同而內容不變
            assert.deepStrictEqual(t.filter((s) => s !== note).sort(), good.filter((s) => !s.startsWith('情境: ')).sort(), JSON.stringify(scenario))
        }
        //規則: 階段之 name、nReqs 可省略(含 null)
        put(fpMeta, { ...base, scenario: { phases: [{ kind: 'sleep' }, { kind: 'stay', name: null, nReqs: null }, { kind: 'requests', name: 'a', nReqs: 0 }], names: [] } })
        assert.ok(!buildReport(fd).includes(note))
        assert.ok(buildReport(fd).split('\n').includes('情境: sleep → stay → requests(a)'))
        //規則: 未記錄 scenario(舊結果)者不加註
        for (let scenario of [undefined, null]) {
            put(fpMeta, { ...base, scenario })
            assert.ok(!buildReport(fd).includes(note))
        }
    })

    it('meta.json 之其餘各鍵形狀不合: 不拋錯, 該項從缺', function () {
        let row = (t, head) => t.split('\n').find((s) => s.startsWith(head))
        for (let v of ['x', 5, [1], null, true]) {
            put(fpMeta, { ...base, machine: v })
            assert.equal(row(buildReport(fd), '測試機: '), '測試機: -, - 執行緒, - GB, -', JSON.stringify(v))
            put(fpMeta, { ...base, labels: v })
            assert.ok(!buildReport(fd).includes('取清單'), JSON.stringify(v))
            put(fpMeta, { ...base, procPorts: v })
            assert.ok(!buildReport(fd).includes('各行程記憶體'), JSON.stringify(v))
            put(fpMeta, { ...base, gate: v })
            //規則: 無有效之 nameP95Ms 以預設門檻標示
            assert.ok(buildReport(fd).includes('✗ 為超過 2.00s'), JSON.stringify(v))
            put(fpMeta, { ...base, gate: { nameP95Ms: v } })
            assert.ok(buildReport(fd).includes(v === 5 ? '✗ 為超過 5ms' : '✗ 為超過 2.00s'), JSON.stringify(v))
        }
        //規則: labels 之值非文字者視為未給
        put(fpMeta, { ...base, labels: { list: { a: 1 }, api: ['x'], enter_page: null } })
        assert.ok(!/\[object|\(x\)|\(null\)/.test(buildReport(fd)), buildReport(fd))
    })

    it('sys.json 形狀不合: 視為無資源記錄, 報告照常產出', function () {
        let P = { pid: '1', memMb: 1, cpuSec: 1 }
        let bad = [
            [], 'x', null, {},
            { ...baseSys, sec: undefined }, { ...baseSys, sec: '100' },
            { ...baseSys, samples: undefined }, { ...baseSys, samples: null }, { ...baseSys, samples: { length: 1 } }, { ...baseSys, samples: [null] }, { ...baseSys, samples: [5] }, { ...baseSys, samples: [{ t: 1 }] }, { ...baseSys, samples: [{ t: 1, cpu: '10' }] },
            { ...baseSys, procBefore: null }, { ...baseSys, procAfter: undefined }, { ...baseSys, procAfter: [P] }, { ...baseSys, procBefore: { api: 5 } }, { ...baseSys, procAfter: { api: { pid: '1', memMb: '1', cpuSec: 1 } } }, { ...baseSys, procAfter: { api: { pid: '1', memMb: 1 } } }, { ...baseSys, procAfter: { api: { error: 5 } } },
        ]
        for (let v of bad) {
            put(path.join(lv, 'sys.json'), v)
            //規則: 同讀不到: 無資源記錄(null), 其餘照常
            assert.equal(loadLevel(lv).sys, null, JSON.stringify(v))
            let t = buildReport(fd)
            assert.match(t, /^10人 .* - +- +-$/m, JSON.stringify(v))
            assert.ok(!t.includes('整機CPU 平均/最高'), JSON.stringify(v))
        }
        for (let v of [baseSys, { ...baseSys, samples: [] }, { ...baseSys, procBefore: {}, procAfter: {} }, { ...baseSys, procBefore: { api: null }, procAfter: { api: { error: 'x' } } }]) {
            put(path.join(lv, 'sys.json'), v)
            //規則: 合於格式者(含無取樣、無行程、無人監聽、查詢失敗)照用
            assert.deepStrictEqual(loadLevel(lv).sys, v)
            assert.ok(buildReport(fd).includes('整機CPU 平均/最高'), JSON.stringify(v))
        }
    })

    it('summary.json 之各層形狀不合: 不拋錯, 該項為 0 或 -', function () {
        let fp = path.join(lv, 'summary.json')
        let k = 'http_req_duration{name:list}'
        for (let v of [null, 5, 'x', [], {}, { values: null }, { values: { count: 'x', rate: {} } }, { values: { 'count': 1, 'p(95)': 'x' }, thresholds: null }, { values: { count: 1 }, thresholds: { 'p<1': null } }]) {
            put(fp, { metrics: { http_reqs: v, http_req_failed: v, http_req_duration: v, checks: v, enter_page: v, enter_page_ok: v, [k]: v } })
            assert.doesNotThrow(() => buildReport(fd), JSON.stringify(v))
            assert.ok(!/NaN|undefined|\[object/.test(buildReport(fd)), `${JSON.stringify(v)}\n${buildReport(fd)}`)
        }
        for (let root_group of [null, 5, [], { checks: 'x', groups: 5 }, { checks: [null, 5, { name: 'c', fails: 'x' }], groups: [null, 'x'] }]) {
            //規則: 檢核樹形狀不合者視為無失敗之檢核
            assert.deepStrictEqual(failedChecks({ root_group }), [], JSON.stringify(root_group))
        }
    })

    it('分組、計時、行程之名為 constructor、toString 等: 不讀到內建成員, 自有之顯示名稱照用', function () {
        let j = JSON.parse(fs.readFileSync(path.join(lv, 'summary.json'), 'utf8'))
        let m = j.metrics
        for (let n of ['constructor', 'toString']) {
            m[`http_req_duration{name:${n}}`] = m['http_req_duration{name:list}']
            m[n] = m.enter_page
            m[`${n}_ok`] = m.enter_page_ok
        }
        put(path.join(lv, 'summary.json'), j)
        put(path.join(lv, 'sys.json'), { ...baseSys, procBefore: {}, procAfter: {} })
        put(fpMeta, { ...base, procPorts: { constructor: 1, valueOf: 2 }, labels: { toString: '服務乙' } })
        let t = buildReport(fd)
        //規則: 顯示名稱只取 labels 之自有鍵; 取樣內無該行程者為 -
        assert.ok(!/native code|NaN|undefined/.test(t), t)
        assert.ok(t.includes('=== 計時 constructor ===') && t.includes('=== 計時 toString(服務乙) ==='), t)
        assert.ok(t.includes('各行程CPU(單核%): constructor -、valueOf -'), t)
        assert.ok(t.includes('各行程記憶體(MB, 前→後): constructor -、valueOf -'), t)
        //規則: opt.labels 亦同
        assert.ok(!/native code/.test(buildReport(fd, { labels: { web: 'x' } })))
        assert.equal(cpuOf(baseSys, 'constructor'), null)
    })

    it('failStat: 失敗型態與時點之文字為 constructor 等: 照常計數', function () {
        let fp = path.join(fd, 'x.log')
        fs.writeFileSync(fp, ['running users   [ 1% ] 1/1 VUs  constructor/1s', 'x "Request Failed" error="constructor"', 'x "Request Failed" error="constructor"', 'x "Request Failed" error="toString"'].join('\n'), 'utf8')
        let r = failStat(fp)
        assert.deepStrictEqual(Object.entries(r.kinds), [['constructor', 2], ['toString', 1]])
        assert.deepStrictEqual(Object.entries(r.kp), [['constructor', 3]])
    })

})


describe('report: 各列之完整文字(欄寬與數值)', function () {

    let fd = path.resolve('./test/_tmp/report_rows')
    let base = JSON.parse(fs.readFileSync(path.join(fdRun, 'meta.json'), 'utf8'))
    let sm = JSON.parse(fs.readFileSync(path.join(fdLevel, 'summary.json'), 'utf8'))
    let sys = JSON.parse(fs.readFileSync(path.join(fdLevel, 'sys.json'), 'utf8'))
    let sp = (n) => ' '.repeat(n)
    let kList = 'http_req_duration{name:list}'

    //put, 寫入一級之結果
    let put = (name, j, sy = sys) => {
        fs.mkdirSync(path.join(fd, name), { recursive: true })
        fs.writeFileSync(path.join(fd, name, 'summary.json'), JSON.stringify(j), 'utf8')
        fs.writeFileSync(path.join(fd, name, 'sys.json'), JSON.stringify(sy), 'utf8')
    }
    let putMeta = (v) => fs.writeFileSync(path.join(fd, 'meta.json'), JSON.stringify(v), 'utf8')
    //p95Of, 彙總之複本, list 之 p95 改為指定值
    let p95Of = (v) => {
        let j = structuredClone(sm)
        j.metrics[kList].values['p(95)'] = v
        return j
    }
    //secOf, 某段落之標題列以下各列(至空列為止)
    let secOf = (t, head) => {
        let ls = t.split('\n')
        let i = ls.findIndex((s) => s.startsWith(head))
        assert.ok(i >= 0, `找不到: ${head}\n${t}`)
        return ls.slice(i + 1, ls.indexOf('', i))
    }

    beforeEach(function () {
        fs.rmSync(fd, { recursive: true, force: true })
        fs.mkdirSync(fd, { recursive: true })
        putMeta(base)
    })

    after(function () {
        fs.rmSync(fd, { recursive: true, force: true })
        assert.ok(!fs.existsSync(fd))
    })

    it('各分組 p95: 分組欄 18 字元、各級 10 字元靠右, 其後為顯示名稱; 未給門檻者以預設 2000 毫秒標 ✗(恰等於不標)', function () {
        put('vus010', p95Of(2500))
        put('vus025', p95Of(2000))
        put('vus050', p95Of(2001))
        let { gate, ...rest } = base
        assert.equal(gate.nameP95Ms, 2000)
        putMeta(rest)
        //規則: 各列與標題列同欄寬; 門檻取 meta.gate.nameP95Ms, 無者為預設 2000, 超過才標 ✗; 依情境之順序; 未發出者為 -
        assert.deepStrictEqual(secOf(buildReport(fd), '=== 各分組 p95'), [
            `分組${sp(16)}${sp(7)}10人${sp(7)}25人${sp(7)}50人`,
            `profile${sp(11)}${sp(7)}9ms${sp(7)}9ms${sp(7)}9ms`,
            `list${sp(14)}${sp(4)}2.50s✗${sp(5)}2.00s${sp(4)}2.00s✗   取清單`,
            `query${sp(13)}${sp(9)}-${sp(9)}-${sp(9)}-`,
            `poll${sp(14)}${sp(6)}19ms${sp(6)}19ms${sp(6)}19ms`,
        ])
    })

    it('各級明細之分組列: 分組 18 字元, 次數 8 字元, avg、med、p90、p95、max 各 9 字元靠右, 其後為門檻與顯示名稱', function () {
        put('vus010', sm)
        let ls = buildReport(fd).split('\n')
        let i = ls.findIndex((s) => s.startsWith('  分組 '))
        //規則: 各列與標題列同欄寬; 次數為 0 者標示本次未發出
        assert.deepStrictEqual(ls.slice(i, i + 5), [
            `  分組${sp(16)}${sp(6)}次數${sp(6)}avg${sp(6)}med${sp(6)}p90${sp(6)}p95${sp(6)}max   門檻`,
            `  profile${sp(11)}${sp(6)}20${sp(6)}5ms${sp(6)}4ms${sp(6)}8ms${sp(6)}9ms${sp(5)}12ms   p(95)<2000 ✓`,
            `  list${sp(14)}${sp(6)}20${sp(4)}900ms${sp(4)}800ms${sp(4)}2.20s${sp(4)}2.50s${sp(4)}2.65s   p(95)<2000 ✗ 超標  取清單`,
            `  query${sp(13)}${sp(23)}(本次未發出)`,
            `  poll${sp(14)}${sp(5)}100${sp(5)}11ms${sp(5)}10ms${sp(5)}19ms${sp(5)}19ms${sp(5)}29ms   p(95)<2000 ✓`,
        ])
    })

    it('計時: 某級無該計時者不列該級', function () {
        let j = structuredClone(sm)
        delete j.metrics.enter_page
        put('vus010', sm)
        put('vus025', j)
        put('vus050', sm)
        //規則: 只列有該計時之各級
        assert.deepStrictEqual(secOf(buildReport(fd), '=== 計時 enter_page').slice(1).map((s) => s.split(/\s+/)[0]), ['10人', '50人'])
    })

    it('情境與測試機之列: 階段無名稱、無請求者只列種類; 測試機各項照列', function () {
        put('vus010', sm)
        putMeta({ ...base, scenario: { phases: [{ kind: 'requests', name: 'a', nReqs: 2 }, { kind: 'stay', name: '', nReqs: 0 }], names: [] } })
        let ls = buildReport(fd).split('\n')
        //規則: 情境為 <種類>(<名稱>) <數> 個請求, 無名稱或無請求者從缺
        assert.ok(ls.includes('情境: requests(a) 2 個請求 → stay'), ls.join('\n'))
        //規則: 測試機之處理器、執行緒數、記憶體、作業系統
        assert.ok(ls.includes('測試機: Test CPU, 8 執行緒, 16 GB, Windows_NT 10.0.26300'), ls.join('\n'))
    })

    it('整機處理器: 只有 1 筆取樣者照算, 無取樣者為 -', function () {
        put('vus010', sm, { ...sys, samples: [{ t: 1, cpu: 12, memGb: 1 }] })
        put('vus025', sm, { ...sys, samples: [] })
        let ls = buildReport(fd).split('\n').filter((s) => s.startsWith('  整機CPU 平均/最高: ')).map((s) => s.split(/\s+/)[3])
        //規則: 平均與最高取自該級之取樣
        assert.deepStrictEqual(ls, ['12%/12%', '-'])
    })

    it('單一 summary.json: 明細含失敗之檢核', function () {
        put('vus010', sm)
        //規則: 失敗之檢核取自該彙總之 root_group
        assert.ok(buildReport(path.join(fd, 'vus010', 'summary.json')).split('\n').includes('    enter / list 成功: 失敗 2、成功 18'))
    })

    it('單一 summary.json 而未給 fpLog: 不查亦不讀其他檔', function () {
        put('vus010', sm)
        let fpIn = path.join(fd, 'vus010', 'summary.json')
        let fpLog = path.join(fdLevel, 'k6.log')
        let names = ['existsSync', 'statSync', 'lstatSync', 'accessSync', 'openSync', 'readFileSync']
        //touched, 執行期間以上列函數碰到之路徑(去重)
        let touched = (f) => {
            let kp = new Set()
            let ori = names.map((n) => fs[n])
            names.forEach((n, i) => {
                fs[n] = function (fp, ...args) {
                    kp.add(String(fp))
                    return ori[i].call(fs, fp, ...args)
                }
            })
            try {
                f()
            }
            finally {
                names.forEach((n, i) => {
                    fs[n] = ori[i]
                })
            }
            return [...kp].sort()
        }
        //規則: fpLog 預設為空字串, 未給者無失敗請求一段, 只讀該彙總檔
        assert.deepStrictEqual(touched(() => buildReport(fpIn)), [fpIn])
        //規則: 給了者才讀該檔(對照: 上列攔截確能見到)
        assert.deepStrictEqual(touched(() => buildReport(fpIn, { fpLog })), [fpIn, fpLog].sort())
    })

    it('failedChecks: 失敗 1 次即列, 0 次不列', function () {
        let root_group = { name: '', checks: [{ name: 'a', passes: 9, fails: 1 }, { name: 'b', passes: 9, fails: 0 }], groups: [{ name: 'g1', checks: [], groups: [{ name: 'g2', checks: [{ name: 'c', passes: 0, fails: 3 }], groups: [] }] }] }
        //規則: 只列 fails 大於 0 者; group 為各層之名以 / 相接
        assert.deepStrictEqual(failedChecks({ root_group }), [{ group: '', name: 'a', passes: 9, fails: 1 }, { group: 'g1/g2', name: 'c', passes: 0, fails: 3 }])
    })

})


describe('report: 彙總內容非物件', function () {

    let fd = path.resolve('./test/_tmp/report_shape')

    before(function () {
        fs.rmSync(fd, { recursive: true, force: true })
        fs.mkdirSync(path.join(fd, 'vus001'), { recursive: true })
    })

    after(function () {
        fs.rmSync(fd, { recursive: true, force: true })
        assert.ok(!fs.existsSync(fd))
    })

    it('summary.json 內容為陣列、null、字串、數值或損毀者: 視為無有效彙總', function () {
        let fp = path.join(fd, 'vus001', 'summary.json')
        for (let text of ['[]', '[{"metrics":{}}]', 'null', '"x"', '5', '{ "metrics": ', '']) {
            fs.writeFileSync(fp, text, 'utf8')
            //規則: 彙總須為一般物件, 否則該級視為無彙總(loadLevel 回 null)
            assert.strictEqual(loadLevel(path.join(fd, 'vus001')), null, text)
            //規則: 無有效彙總之級於報告列出並指向 k6.log
            assert.match(buildReport(fd), /1人 無有效之彙總/, text)
        }
        fs.writeFileSync(fp, '{"metrics":{}}', 'utf8')
        assert.notStrictEqual(loadLevel(path.join(fd, 'vus001')), null)
    })

})
