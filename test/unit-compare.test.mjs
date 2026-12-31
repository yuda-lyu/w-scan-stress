//
// unit: 兩次結果之對照(src/compare.mjs)
//
// 對應規則(src/compare.mjs 之說明, README 之〈報告與對照〉):
//   改善倍數: 延遲類數值越小越好、吞吐類越大越好; 比值 1.05 以上為改善, 0.95 以下為退步, 其間為持平; 任一無值或為 0 不對照
//   分組與計時取自兩次之彙總本身(聯集); 一方未發出之分組標示無法對照, 兩方皆未發出者不列;
//   門檻: 只列前後狀態不同之分組(✗→✓ 為已改善, 反之為已退步; 任一方未發出者標示無法對照); 安全閘列兩次之觸發狀態
//
import { strict as assert } from 'assert'
import fs from 'fs'
import path from 'path'
import { ratio, buildCompare } from '../src/compare.mjs'


describe('compare: ratio', function () {

    it('延遲類(越小越好)', function () {
        //規則: 比值1.05以上為改善
        assert.equal(ratio(100, 50), '2.00x 改善')
        //規則: 比值0.95以下為退步
        assert.equal(ratio(50, 100), '2.00x 退步')
        //規則: 其間為持平
        assert.equal(ratio(100, 98), '持平')
    })

    it('吞吐類(越大越好)', function () {
        //規則: lower為false時, 後值大者為改善
        assert.equal(ratio(10, 20, false), '2.00x 改善')
        assert.equal(ratio(20, 10, false), '2.00x 退步')
    })

    it('無值或為 0: 不對照', function () {
        //規則: 任一無值或為0回傳-
        assert.equal(ratio(null, 1), '-')
        assert.equal(ratio(1, undefined), '-')
        assert.equal(ratio(0, 1), '-')
        for (let v of [undefined, null, '', 0, -0, '0']) assert.deepStrictEqual([ratio(v, 1), ratio(1, v), ratio(v, v), ratio(v, 1, false)], ['-', '-', '-', '-'], String(v))
    })

    it('給了而非有限數字即拒, 訊息指名參數而不帶值; 數字字串可', function () {
        for (let v of [NaN, Infinity, -Infinity, 'ZZMARKER', ' ', '0x10', true, false, {}, [], [5], () => {}, 5n]) {
            //規則: 必須參數無效以 invalid <參數>: must … 拋錯(V19)
            assert.throws(() => ratio(v, 1), { name: 'Error', message: 'invalid a: must be a valid number' }, String(v))
            assert.throws(() => ratio(1, v), { name: 'Error', message: 'invalid b: must be a valid number' }, String(v))
            assert.throws(() => ratio(null, v), { name: 'Error', message: 'invalid b: must be a valid number' }, String(v)) //另一值沒有值者亦檢核
        }
        assert.equal(ratio('100', '50'), '2.00x 改善')
        assert.equal(ratio('10', '20', false), '2.00x 改善')
    })

})


describe('compare: buildCompare', function () {

    it('彙總內 metrics 為陣列或缺少: 訊息只指名參數, 不帶路徑', function () {
        let d = path.resolve('./test/_tmp/compare_ZZMARKER')
        fs.rmSync(d, { recursive: true, force: true })
        fs.mkdirSync(d, { recursive: true })
        try {
            let ok = path.join(d, 'ok.json')
            fs.writeFileSync(ok, '{"metrics":{}}', 'utf8')
            for (let [i, text] of ['{"metrics":[]}', '{}'].entries()) {
                let bad = path.join(d, `bad${i}.json`)
                fs.writeFileSync(bad, text, 'utf8')
                //規則: metrics 須為一般物件; 訊息以參數名定位(dspec V20)
                assert.throws(() => buildCompare(bad, ok), (e) => e.message.startsWith('fpA 指定之彙總內無 metrics') && !e.message.includes('ZZMARKER'))
                assert.throws(() => buildCompare(ok, bad), (e) => e.message.startsWith('fpB 指定之彙總內無 metrics') && !e.message.includes('ZZMARKER'))
            }
        }
        finally {
            fs.rmSync(d, { recursive: true, force: true })
        }
    })

    let fd = path.resolve('./test/_tmp/compare')
    let fpA = path.resolve('./test/fixtures/run/vus010/summary.json')
    let fpB = path.join(fd, 'summary_b.json')

    before(function () {
        fs.rmSync(fd, { recursive: true, force: true })
        fs.mkdirSync(fd, { recursive: true })
        //後次: 吞吐加倍, 取清單 p95 由 2.5 秒降為 1 秒(門檻轉為通過), 進入頁面 p95 減半, 查詢改為有發出, 輪詢移除
        let j = JSON.parse(fs.readFileSync(fpA, 'utf8'))
        let m = j.metrics
        m.http_reqs.values.rate = 1.6
        m['http_req_duration{name:list}'].values['p(95)'] = 1000
        m['http_req_duration{name:list}'].thresholds['p(95)<2000'].ok = true
        m.enter_page.values['p(95)'] = 391.5
        m['http_req_duration{name:query}'].values = { 'count': 20, 'avg': 3, 'med': 3, 'p(90)': 4, 'p(95)': 5, 'max': 6 }
        delete m['http_req_duration{name:poll}']
        fs.writeFileSync(fpB, JSON.stringify(j), 'utf8')
    })

    after(function () {
        fs.rmSync(fd, { recursive: true, force: true })
        assert.ok(!fs.existsSync(fd))
    })

    it('整體、計時、各分組與門檻之對照', function () {
        let t = buildCompare(fpA, fpB, { labA: '改善前', labB: '改善後', labels: { enter_page: '進入頁面' } })
        let lines = t.split('\n')
        let row = (head) => {
            let r = lines.find((s) => s.startsWith(head))
            assert.ok(r, `找不到: ${head}\n${t}`)
            return r.trim().split(/\s{2,}/)
        }
        //規則: 標籤
        assert.ok(t.startsWith(`改善前: ${fpA}`))
        //規則: 吞吐類越大越好
        assert.deepEqual(row('請求數 req/s'), ['請求數 req/s', '0.8', '1.6', '2.00x 改善'])
        //規則: 計時取自彙總本身, 以顯示名稱列出
        assert.deepEqual(row('進入頁面 p(95)'), ['進入頁面 p(95)', '783ms', '392ms', '2.00x 改善'])
        //規則: 分組p95之改善倍數
        assert.deepEqual(row('list '), ['list', '2.50s', '1.00s', '2.50x 改善'])
        //規則: 一方未發出者標示無法對照
        assert.deepEqual(row('query '), ['query', '(未發出)', '5ms', '(無法對照)'])
        assert.deepEqual(row('poll '), ['poll', '19ms', '(未發出)', '(無法對照)'])
        //規則: 門檻只列前後狀態不同者
        let th = lines.slice(lines.indexOf('=== 門檻 ===') + 1)
        assert.ok(th.some((s) => /list\s+改善前=✗\s+改善後=✓\s+<= 已改善/.test(s)), th.join('\n'))
        assert.ok(!th.some((s) => /profile/.test(s)))
        //規則: 任一方未發出者標示無法對照, 不判為改善或退步: poll 於後次無該指標; query 於前次為 0 次而仍有門檻結果
        assert.deepStrictEqual(th.filter((s) => /poll|query/.test(s)).map((s) => s.trim().split(/\s{2,}/)), [['poll', '改善前=✓', '改善後=(未發出)', '(無法對照)'], ['query', '改善前=(未發出)', '改善後=✓', '(無法對照)']])
        //規則: 安全閘列兩次之觸發狀態
        assert.ok(th.some((s) => /安全閘 http_req_failed rate<0\.05\s+改善前=未觸發\s+改善後=未觸發/.test(s)))
    })

    it('各列之完整文字: 名稱 20 字元靠左, 兩次之值各 12 字元靠右, 其後為對照; 安全閘之門檻式只有一方有者不列', function () {
        let j = JSON.parse(fs.readFileSync(fpA, 'utf8'))
        j.metrics.http_req_failed.thresholds['rate<0.99'] = { ok: true }
        j.metrics.app_errors.thresholds = { 'rate<0.05': { ok: false } }
        let fpA2 = path.join(fd, 'summary_a2.json')
        fs.writeFileSync(fpA2, JSON.stringify(j), 'utf8')
        let j2 = JSON.parse(fs.readFileSync(fpB, 'utf8'))
        j2.metrics.app_errors.thresholds = { 'rate<0.05': { ok: true } }
        let fpB2 = path.join(fd, 'summary_b2.json')
        fs.writeFileSync(fpB2, JSON.stringify(j2), 'utf8')
        let ls = buildCompare(fpA2, fpB2, { labA: '前次', labB: '後次', labels: { enter_page: '進入頁面' } }).split('\n')
        let sp = (n) => ' '.repeat(n)
        //規則: 各列與標題列同欄寬; 未發出者以(未發出)標示而無法對照
        for (let s of [
            `進入頁面 p(95)${sp(10)}${sp(7)}783ms${sp(7)}392ms   2.00x 改善`,
            `list${sp(16)}${sp(7)}2.50s${sp(7)}1.00s   2.50x 改善`,
            `query${sp(15)}${sp(7)}(未發出)${sp(9)}5ms   (無法對照)`,
            `poll${sp(16)}${sp(8)}19ms${sp(7)}(未發出)   (無法對照)`,
        ]) {
            assert.ok(ls.includes(s), `${JSON.stringify(s)}\n${ls.join('\n')}`)
        }
        //規則: 安全閘列兩次皆有之門檻式與其觸發狀態
        let gates = ls.filter((s) => s.startsWith('  安全閘 '))
        assert.ok(gates.includes(`  安全閘 http_req_failed rate<0.05${sp(9)} 前次=未觸發  後次=未觸發`), gates.join('\n'))
        assert.ok(gates.includes(`  安全閘 app_errors rate<0.05${sp(14)} 前次=觸發  後次=未觸發`), gates.join('\n'))
        assert.ok(!gates.some((s) => s.includes('rate<0.99')), gates.join('\n'))
    })

    it('彙總內無 metrics: 拋錯並指出檔案', function () {
        let fpBad = path.join(fd, 'nometrics.json')
        fs.writeFileSync(fpBad, JSON.stringify({ metrics: null }), 'utf8')
        //規則: 彙總內無metrics(非k6之summary.json)者拋錯並指出檔案, 不得以TypeError中止
        assert.throws(() => buildCompare(fpA, fpBad), (err) => err.message === 'fpB 指定之彙總內無 metrics(非 k6 之 summary.json?)' && !err.message.includes(fpBad))
        assert.throws(() => buildCompare(fpBad, fpB), /彙總內無 metrics/)
    })

    it('顯示名稱只取 labels 之自有鍵(計時名為 constructor、toString 等); 各層形狀不合者不拋錯', function () {
        let j = JSON.parse(fs.readFileSync(fpA, 'utf8'))
        let m = j.metrics
        for (let n of ['constructor', 'toString']) {
            m[n] = m.enter_page
            m[`${n}_ok`] = m.enter_page_ok
        }
        let fp = path.join(fd, 'proto.json')
        fs.writeFileSync(fp, JSON.stringify(j), 'utf8')
        for (let labels of [undefined, {}, { toString: '乙' }]) {
            let t = buildCompare(fp, fp, { labels })
            //規則: 未給顯示名稱者以計時名列出, 不讀到內建成員
            assert.ok(!/native code/.test(t), t)
            assert.match(t, /^constructor p\(95\) /m)
            assert.match(t, labels && labels.toString === '乙' ? /^乙 p\(95\) /m : /^toString p\(95\) /m)
        }
        let k = 'http_req_duration{name:list}'
        for (let v of [null, 5, 'x', [], { values: null }, { values: { count: 1 }, thresholds: null }, { values: { count: 1 }, thresholds: { 'p<1': null } }]) {
            fs.writeFileSync(fp, JSON.stringify({ metrics: { http_reqs: v, http_req_failed: v, http_req_duration: v, app_errors: v, enter_page: v, enter_page_ok: v, [k]: v } }), 'utf8')
            for (let [a, b] of [[fp, fpA], [fpA, fp], [fp, fp]]) {
                //規則: 彙總各層形狀不合者視為無值
                assert.ok(!/NaN|undefined|\[object/.test(buildCompare(a, b)), JSON.stringify(v))
            }
        }
    })

    it('未發出(次數 0)之分組仍有門檻結果者: 兩方向皆標示無法對照, 不判為改善或退步', function () {
        let kq = 'http_req_duration{name:query}'
        let j = JSON.parse(fs.readFileSync(fpA, 'utf8'))
        assert.deepStrictEqual([j.metrics[kq].values.count, j.metrics[kq].thresholds['p(95)<2000'].ok], [0, true]) //夾具前提: 次數 0 而有門檻結果
        let fpS = path.join(fd, 'summary_sent.json')
        let sp = (n) => ' '.repeat(n)
        for (let [ok, mark] of [[false, '✗'], [true, '✓']]) {
            j.metrics[kq] = { values: { 'count': 20, 'p(95)': ok ? 5 : 2500 }, thresholds: { 'p(95)<2000': { ok } } }
            fs.writeFileSync(fpS, JSON.stringify(j), 'utf8')
            for (let [a, b, want] of [
                [fpA, fpS, `  query${sp(15)} 前=(未發出)  後=${mark}  (無法對照)`],
                [fpS, fpA, `  query${sp(15)} 前=${mark}  後=(未發出)  (無法對照)`],
            ]) {
                let t = buildCompare(a, b)
                let ls = t.split('\n')
                let i = ls.indexOf('=== 門檻 ===')
                //規則: 門檻段與各分組 p95 段以同一判定認定未發出, 皆標示無法對照
                assert.deepStrictEqual(ls.slice(i).filter((s) => s.includes('query')), [want], t)
                assert.equal(ls.slice(0, i).filter((s) => s.startsWith('query') && s.endsWith('(無法對照)')).length, 1, t)
                assert.ok(!t.includes('已改善') && !t.includes('已退步'), t)
            }
        }
    })

    it('只發出 1 次之分組: 視為有發出, 照常對照', function () {
        let j = JSON.parse(fs.readFileSync(fpB, 'utf8'))
        let v = j.metrics['http_req_duration{name:query}'].values
        assert.ok(v.count > 0) //夾具前提: 後次有發出
        v.count = 1
        let fpOne = path.join(fd, 'summary_one.json')
        fs.writeFileSync(fpOne, JSON.stringify(j), 'utf8')
        //規則: 次數大於 0 即為有發出
        let ls = buildCompare(fpOne, fpB).split('\n').filter((s) => /^\s*query\s/.test(s))
        assert.equal(ls.length, 1, ls.join('\n'))
        assert.deepStrictEqual(ls[0].trim().split(/\s{2,}/), ['query', '5ms', '5ms', '持平'])
    })

    it('有發出而無門檻結果之分組: 門檻段不列', function () {
        let j = JSON.parse(fs.readFileSync(fpA, 'utf8'))
        delete j.metrics['http_req_duration{name:list}'].thresholds
        delete j.metrics['http_req_duration{name:poll}'].thresholds
        let fpN = path.join(fd, 'summary_noth.json')
        fs.writeFileSync(fpN, JSON.stringify(j), 'utf8')
        //list 兩方皆有發出而一方無門檻結果; poll 一方未發出, 另一方無門檻結果
        for (let [a, b] of [[fpN, fpB], [fpB, fpN]]) {
            let ls = buildCompare(a, b).split('\n')
            assert.ok(!ls.slice(ls.indexOf('=== 門檻 ===')).some((s) => /list|poll/.test(s)), ls.join('\n'))
        }
    })

    it('兩方皆未發出之分組不列', function () {
        let t = buildCompare(fpA, fpA)
        //規則: 兩方皆未發出者不列(query 於前次為 0 次)
        assert.ok(!/^\s*query\s/m.test(t)) //各分組 p95 與門檻兩段皆不列
        //規則: 預設標籤為前、後
        assert.ok(t.startsWith('前: '))
    })

    it('opt 為 null 或非一般物件: 視為未給', function () {
        //規則: opt 可省略, 非預期者視為未給(dspec〈輸入參數之檢測機制〉K3、V4)
        assert.equal(buildCompare(fpA, fpA, null), buildCompare(fpA, fpA))
        assert.equal(buildCompare(fpA, fpA, 'x'), buildCompare(fpA, fpA))
    })

    it('非 JSON 彙總: 固定訊息指名參數, 不帶檔案內容', function () {
        let fpBad = path.join(fd, 'secret.json')
        fs.writeFileSync(fpBad, 'SECRETMARK{', 'utf8')
        let err = null
        try {
            buildCompare(fpA, fpBad)
        }
        catch (e) {
            err = e
        }
        //規則: 讀不到或非合法 JSON 者以固定訊息拋錯, 指名參數名 fpB, 不帶路徑與檔案內容(規範 V20)
        assert.ok(err, 'should throw')
        assert.equal(err.message, '無法解析 fpB 指定之彙總: 非合法之 JSON')
    })

    it('null、不存在、metrics 為陣列、路徑為空字串', function () {
        let fpNull = path.join(fd, 'null.json')
        fs.writeFileSync(fpNull, 'null', 'utf8')
        //規則: 內容非物件(含 null)即拒
        assert.throws(() => buildCompare(fpA, fpNull), { message: 'fpB 指定之彙總內容非物件(非 k6 之 summary.json?)' })
        let fpNo = path.join(fd, 'no-such.json')
        let e = null
        try {
            buildCompare(fpA, fpNo)
        }
        catch (x) {
            e = x
        }
        //規則: 不存在者以固定訊息加錯誤碼拋錯(code 保留), 指名參數, 不帶路徑
        assert.ok(e && e.code === 'ENOENT', String(e))
        assert.equal(e.message, '無法讀取 fpB 指定之彙總: ENOENT')
        let fpArr = path.join(fd, 'arr.json')
        fs.writeFileSync(fpArr, JSON.stringify({ metrics: [] }), 'utf8')
        //規則: metrics 非一般物件(陣列亦拒), 既有訊息原文不動
        assert.throws(() => buildCompare(fpA, fpArr), /彙總內無 metrics/)
        //規則: 路徑參數無效即拒(不帶值)
        assert.throws(() => buildCompare('', fpB), /invalid fpA: must be a non-empty string/)
        assert.throws(() => buildCompare(fpA, ''), /invalid fpB: must be a non-empty string/)
    })

})
