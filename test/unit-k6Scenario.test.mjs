//
// unit: k6 腳本(src/k6Scenario.js), 以替身模組與虛擬時鐘執行(test/tools/k6Stub.mjs), 不需 k6、不發任何請求
//
// 對應規則(src/k6Scenario.js 之檔頭, README 之〈情境〉〈Options〉):
//   stay 以開始時刻加 t 秒為準送出, 不累加請求耗時; 輪到某秒時已超過該秒者略過不補發; 總時間為 sec 秒加最後一次請求之餘下時間;
//   {{鍵}} 之鍵名為大括號以外之任意字元(前後空白不修剪), 只認 session 之自有鍵, 無此鍵者維持原字面;
//   check.status 所列之狀態碼視為成功(只放寬不收緊); 每一筆不符之回應恰使 http_req_failed 與 app_errors 之一增加;
//   印出之文字不帶路徑
//
import { strict as assert } from 'assert'
import runK6Stub from './tools/k6Stub.mjs'
import { validateScenario, countMissingKeys } from '../src/scenario.mjs'


//one, 單一請求之情境
let one = (req) => ({ phases: [{ kind: 'requests', name: 'p', steps: [[{ name: 'a', url: 'http://h/a', ...req }]] }] })

let run = (scenario, opt = {}) => runK6Stub({ manifest: { sessions: opt.sessions || [{}], scenario: validateScenario(scenario) }, ...opt })


describe('k6Scenario: 停留(stay)', function () {

    let stay = (sec, ticks) => ({ phases: [{ kind: 'stay', name: 's', sec, ticks: ticks.map(([every, name]) => ({ every, reqs: [{ name, url: `http://h/${name}` }] })) }] })
    let at = (r) => r.sent.map((q) => [q.t, q.url.split('/').pop()])

    it('請求耗時不累加: 於開始後第 t 秒送出, 總時間為 sec 秒加最後一次請求之餘下時間', function () {
        let r = run(stay(5, [[1, 'a']]), { respond: () => ({ ms: 300 }) })
        //規則: 第 t 秒之請求於開始時刻加 t 秒送出, 不因前面之請求耗時而延後
        assert.deepEqual(at(r), [[1000, 'a'], [2000, 'a'], [3000, 'a'], [4000, 'a'], [5000, 'a']])
        //規則: 總時間為 sec 秒加最後一次請求之餘下時間
        assert.equal(r.elapsed, 5300)
    })

    it('輪到某秒時已超過該秒: 該秒之請求略過不補發; 恰到該秒者照送', function () {
        let r = run(stay(6, [[1, 'a']]), { respond: () => ({ ms: 2500 }) })
        //規則: 第 1 秒之請求於 3.5 秒才結束, 第 2、3 秒略過, 第 4 秒照常; 其後同
        assert.deepEqual(at(r), [[1000, 'a'], [4000, 'a']])
        assert.equal(r.elapsed, 6500)
        //規則: 請求恰於某秒結束者未超過該秒, 照送
        let r2 = run(stay(4, [[1, 'a']]), { respond: () => ({ ms: 2000 }) })
        assert.deepEqual(at(r2), [[1000, 'a'], [3000, 'a']])
        assert.equal(r2.elapsed, 5000)
        //規則: 只超過 1 毫秒亦屬已超過該秒, 略過
        assert.deepEqual(at(run(stay(3, [[1, 'a']]), { respond: () => ({ ms: 1001 }) })), [[1000, 'a'], [3000, 'a']])
    })

    it('依 every 送出; 無請求之秒數只等候', function () {
        let r = run(stay(6, [[2, 'a'], [3, 'b']]))
        //規則: 第 t 秒發出 t 可被 every 整除之 ticks 之請求(同一秒者同一批)
        assert.deepEqual(at(r), [[2000, 'a'], [3000, 'b'], [4000, 'a'], [6000, 'a'], [6000, 'b']])
        assert.equal(r.elapsed, 6000)
        assert.equal(run(stay(3, [])).elapsed, 3000)
    })

})


describe('k6Scenario: {{鍵}} 之代入', function () {

    let ss = { 'token': 'T', '令牌': '中', 'access-token': 'D', 'a.b': 'P', ' x ': 'S', 'n': 12345678, 'z': 0 }
    let fill = (s, sessions = [ss]) => run(one({ method: 'POST', url: `http://h/${s}`, headers: { h: s }, body: { text: s } }), { sessions }).sent[0]

    it('鍵名可為大括號以外之任意字元(中文、連字號、點、空白), 前後空白不修剪; 網址、標頭、本體皆代入', function () {
        let q = fill('{{token}}|{{令牌}}|{{access-token}}|{{a.b}}|{{ x }}|{{n}}|{{z}}')
        //規則: 各鍵皆代入 session 之值(數值以其字串形式)
        assert.equal(q.url, 'http://h/T|中|D|P|S|12345678|0')
        assert.equal(q.params.headers.h, 'T|中|D|P|S|12345678|0')
        assert.equal(q.body, 'T|中|D|P|S|12345678|0')
    })

    it('session 沒有之鍵(含繼承之成員名、只差空白者)、空鍵名: 維持原字面', function () {
        let s = '{{none}}|{{toString}}|{{constructor}}|{{__proto__}}|{{ token }}|{{}}|{token}'
        //規則: 只認 session 之自有鍵, 無此鍵者維持原字面
        assert.equal(fill(s).body, s)
        //規則: 自有之 constructor、__proto__ 鍵照樣代入
        assert.equal(fill('{{constructor}}{{__proto__}}', [JSON.parse('{"constructor":"C","__proto__":"P"}')]).body, 'CP')
    })

    it('第 i 位虛擬使用者取第 (i - 1) % 長度 個 session', function () {
        let sessions = [{ k: 'a' }, { k: 'b' }]
        //規則: session 依虛擬使用者之編號輪流取用
        assert.deepEqual([1, 2, 3].map((vu) => run(one({ body: { text: '{{k}}' } }), { sessions, vu }).sent[0].body), ['a', 'b', 'a'])
    })

    it('與 countMissingKeys 對鍵名之判定一致', function () {
        let names = ['token', '令牌', 'access-token', 'a.b', ' x ', ' token ', 'none', 'toString', '__proto__', 'a\nb', '']
        for (let n of names) {
            let sc = one({ url: 'http://h/a', body: { text: `{{${n}}}` } })
            let kept = run(sc, { sessions: [ss] }).sent[0].body === `{{${n}}}`
            //規則: 維持原字面者即計入未提供之鍵數(空鍵名不是 {{鍵}}, 不計)
            assert.equal(countMissingKeys([ss], sc), kept && n !== '' ? 1 : 0, JSON.stringify(n))
        }
    })

})


describe('k6Scenario: 回應之檢核與安全閘之兩比例', function () {

    //cnt, 一筆回應後 [http_req_failed 是否計入, app_errors 是否計入, 檢核是否通過]
    let cnt = (check, res) => {
        let r = run(one({ check }), { respond: () => res })
        assert.deepEqual([r.rates.http_req_failed.length, r.rates.app_errors.length, r.checks.length], [1, 1, 1]) //規則: 兩比例之分母皆為全部回應
        return [r.rates.http_req_failed[0], r.rates.app_errors[0], r.checks[0][1]]
    }

    it('預期 4xx、5xx: 得所列之狀態碼者不計為連線失敗', function () {
        for (let s of [403, 404, 503, 0]) {
            //規則: check.status 所列之狀態碼視為成功, 不計入 http_req_failed
            assert.deepEqual(cnt({ status: [s] }, { status: s }), [false, false, true], `${s}`)
        }
        //規則: 混合列出者各自有效
        assert.deepEqual([200, 403, 409].map((s) => cnt({ status: [200, 403, 409] }, { status: s })), [[false, false, true], [false, false, true], [false, false, true]])
    })

    it('給有 check.status 者, 每一筆不符之回應恰使兩比例之一增加; 未給者得其他 2xx、3xx 只計檢核失敗', function () {
        let cases = [
            [{ status: [201] }, 200, [false, true, false]], //k6 視為成功而狀態碼不符: 計入 app_errors
            [{ status: [403] }, 200, [false, true, false]],
            [{ status: [200] }, 399, [false, true, false]],
            [undefined, 204, [false, false, false]], //未給 check.status 者以 [200] 檢核, 只計檢核失敗, 不計入兩比例
            [{ json: [{ path: 'a', equals: 1 }] }, 302, [false, false, false]],
            [{ status: [201] }, 199, [true, false, false]], //k6 已計為失敗: 不重複計入 app_errors
            [{ status: [201] }, 400, [true, false, false]],
            [{ status: [403] }, 404, [true, false, false]],
            [{ status: [403] }, 0, [true, false, false]],
            [undefined, 500, [true, false, false]],
        ]
        for (let [check, status, exp] of cases) {
            //規則: 狀態碼不符而 k6 未計入 http_req_failed 者計入 app_errors, 已計入者不重複
            assert.deepEqual(cnt(check, { status }), exp, JSON.stringify([check, status]))
        }
    })

    it('狀態碼符合而標頭或 JSON 內容不符: 計入 app_errors; 皆符合者兩比例皆不計', function () {
        let ck = { status: [200], header: { name: 'X-Ok', equals: '1' }, json: [{ path: 'a.b', equals: null }] }
        let body = JSON.stringify({ a: { b: null } })
        //規則: 標頭名不分大小寫
        assert.deepEqual(cnt(ck, { headers: { 'x-ok': '1' }, body }), [false, false, true])
        assert.deepEqual(cnt(ck, { headers: { 'X-Ok': '2' }, body }), [false, true, false])
        assert.deepEqual(cnt(ck, { headers: {}, body }), [false, true, false])
        assert.deepEqual(cnt(ck, { headers: { 'X-Ok': '1' }, body: '{}' }), [false, true, false])
        assert.deepEqual(cnt(ck, { headers: { 'X-Ok': '1' }, body: 'not json' }), [false, true, false])
        assert.deepEqual(cnt(ck, { headers: { 'X-Ok': '1' }, body: '{"a":null}' }), [false, true, false])
    })

    it('標頭名、JSON 路徑為繼承之成員名: 只看回應自有者', function () {
        //規則: 標頭以回應自有之標頭比對(constructor 等繼承之成員不算)
        assert.deepEqual(cnt({ header: { name: 'constructor', equals: 'v' } }, { headers: { Constructor: 'v' } }), [false, false, true])
        //規則: 有同名(大小寫亦同)之標頭者優先取之
        assert.deepEqual(cnt({ header: { name: 'X-Ok', equals: '1' } }, { headers: { 'x-ok': '2', 'X-Ok': '1' } }), [false, false, true])
        //規則: 回應沒有該標頭者不符(不以其他標頭代替)
        assert.deepEqual(cnt({ header: { name: 'X-Ok', equals: '1' } }, { headers: { undefined: '1' } }), [false, true, false])
        //規則: JSON 欄位只取自有者
        assert.deepEqual(cnt({ json: [{ path: 'constructor.name', equals: 'Object' }] }, { body: '{}' }), [false, true, false])
        assert.deepEqual(cnt({ json: [{ path: 'list.length', equals: 2 }] }, { body: '{"list":[1,2]}' }), [false, false, true])
    })

    it('k6 之 responseCallback 只於列有 200～399 以外之狀態碼時給予(只放寬不收緊)', function () {
        let params = (check) => run(one({ check })).sent[0].params
        //規則: 所列皆在 200～399 內者不改 k6 之預設
        assert.ok(!('responseCallback' in params({ status: [201, 302] })))
        assert.ok(!('responseCallback' in params(undefined)))
        let cb = params({ status: [200, 403] }).responseCallback
        //規則: 200～399 仍為成功, 另加所列者
        assert.deepEqual([200, 302, 399, 403, 404, 199, 400].map(cb), [true, true, true, true, false, false, false])
    })

})


describe('k6Scenario: 其他', function () {

    it('請求之方法、標頭、分組標籤、回應本體之取用與逾時', function () {
        let q = (req, opt) => {
            let { method, url, body, params } = run(one(req), opt).sent[0]
            return { method, url, body, params }
        }
        //規則: 未給 method 者為 GET, 無本體者為 null; 分組名為請求之 name; 不需讀本體者不取回; 逾時預設 60s
        assert.deepStrictEqual(q({}), { method: 'GET', url: 'http://h/a', body: null, params: { headers: {}, tags: { name: 'a' }, responseType: 'none', timeout: '60s' } })
        //規則: 檢核 JSON 內容者取回文字; 逾時取自 opt.gate.timeout(環境變數 TIMEOUT)
        assert.deepStrictEqual(
            q({ method: 'PUT', headers: { h: 'v' }, body: { text: 'x' }, check: { json: [{ path: 'a', equals: 1 }] } }, { env: { TIMEOUT: '5s' } }),
            { method: 'PUT', url: 'http://h/a', body: 'x', params: { headers: { h: 'v' }, tags: { name: 'a' }, responseType: 'text', timeout: '5s' } },
        )
    })

    it('印出之文字不帶路徑, 彙總寫入 OUT 所指之檔', function () {
        let { summary } = run(one({}))
        //規則: 本腳本所印之行只帶檔名
        assert.equal(summary.stdout, 'summary => summary.json\n')
        assert.deepEqual(Object.keys(summary), ['stdout', 'C:/ZZMARKER/summary.json'])
    })

    it('共用與各虛擬使用者各自之二進位本體: 依鍵取用(含 __proto__ 等鍵名)', function () {
        let b64 = (s) => Buffer.from(s).toString('base64')
        let sc = JSON.parse(`{"bodies":{"q":"${b64('Q')}","__proto__":"${b64('R')}"},"bodiesPerVu":{"p":["${b64('1')}","${b64('2')}"]}}`)
        sc.phases = [{ kind: 'requests', name: 'p', steps: [[{ ref: 'q' }, { ref: '__proto__' }, { refPerVu: 'p' }].map((body, i) => ({ name: `r${i}`, url: 'http://h/', body }))] }]
        //規則: ref 取 bodies 之該鍵, refPerVu 取該虛擬使用者之第 (i - 1) % 長度 個
        assert.deepEqual(run(sc, { vu: 2 }).sent.map((q) => String(q.body)), ['Q', 'R', '2'])
    })

})
