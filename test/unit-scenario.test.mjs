//
// unit: 情境之檢查、摘要與 session 之遮蔽(src/scenario.mjs)
//
// 對應規則(src/scenario.mjs 之說明, src/k6Scenario.js 之情境格式, README 之〈情境〉〈session 與遮蔽〉):
//   情境為一般物件且有非空之 phases; kind 只能為 requests、stay、sleep; requests 須有非空之 steps(每步為請求之陣列);
//   stay 須有正整數之 sec 與 ticks(every 為正整數、reqs 為請求之陣列); sleep 須有非負數之 sec; 請求之 name 為英數字、底線、點、冒號或連字號(不得為 __proto__), 須有 url;
//   body.ref 須在 bodies、body.refPerVu 須在 bodiesPerVu(自有鍵); bodies、bodiesPerVu 之內容為合法之標準 base64 字串, bodiesPerVu 之各項為非空陣列;
//   timer 為英數字與底線且不以數字開頭, 不可與 k6 內建指標或 app_errors 同名、不可以 _ok 結尾;
//   method、headers、body、check(含 equals 必須給且可序列化)之型別須能被 k6 腳本使用(其格式在施壓前即檢查, 不待 k6 執行期才失敗); 稀疏陣列之空位視為未給
//   摘要: 各階段之種類、名稱、計時與請求數, 全部分組名稱(依出現順序不重複)與計時名稱
//   代入: {{鍵}} 之鍵名為大括號以外之任意字元(前後空白不修剪), 只取 session 之自有鍵; 可代入者為字串與數值(含 BigInt)
//   遮蔽: session 中字串與數值(以其字串形式)且長度 8 以上之值改為 <鍵>, 值相同者只取一次, 長者先遮蔽;
//         maskDeep 先取 JSON 表示再遮蔽鍵與字串值(含跳脫字元之值亦遮蔽); maskFile 原地遮蔽檔案
//   釋放: releaseAll 回傳未能釋放者; 拋錯或回傳非陣列視為全部未能釋放, 訊息中 session 之值已遮蔽
//
import { strict as assert } from 'assert'
import fs from 'fs'
import path from 'path'
import { validateScenario, summarizeScenario, countMissingKeys, stringifySessions, collectSecrets, maskSecrets, maskDeep, maskFile, releaseAll, errReason, writeError, readError } from '../src/scenario.mjs'


//req, 最小之請求
let req = (o = {}) => ({ name: 'a', url: 'http://127.0.0.1:8000/a', ...o })


describe('scenario: validateScenario', function () {

    it('合格之情境: 回傳原物件', function () {
        let sc = {
            bodies: { b: 'AQID' },
            bodiesPerVu: { p: ['AQ==', 'Ag=='] },
            phases: [
                { kind: 'requests', name: 'enter', timer: 'enter_page', steps: [[req({ body: { ref: 'b' } })], [req({ name: 'x.y:z-1', body: { refPerVu: 'p' } })]] },
                { kind: 'stay', sec: 4, ticks: [{ every: 2, reqs: [req({ body: { text: '{{token}}' } })] }] },
                { kind: 'sleep', sec: 0 },
            ],
        }
        //規則: 合格者回傳原情境物件
        assert.equal(validateScenario(sc), sc)
        //規則: check.status 為非空之整數陣列, 只列一個狀態碼者亦可(README〈情境〉)
        let sc1 = { phases: [{ kind: 'requests', steps: [[req({ check: { status: [201] } })]] }] }
        assert.equal(validateScenario(sc1), sc1)
    })

    it('非物件或無 phases: 拋錯', function () {
        //規則: 情境為一般物件
        assert.throws(() => validateScenario(null), { message: 'invalid scenario: must be an object' })
        //規則: 須有 phases(非空陣列)
        assert.throws(() => validateScenario({}), { message: 'invalid phases: must be a non-empty array' })
        assert.throws(() => validateScenario({ phases: [] }), { message: 'invalid phases: must be a non-empty array' })
    })

    it('kind 不明: 拋錯並指出位置', function () {
        //規則: kind 只能為 requests、stay、sleep
        assert.throws(() => validateScenario({ phases: [{ kind: 'x' }] }), { message: 'invalid phases[0].kind: must be one of \'requests\', \'stay\', \'sleep\'' })
    })

    it('requests 之 steps 為空或非請求陣列: 拋錯', function () {
        //規則: requests 須有非空之 steps
        assert.throws(() => validateScenario({ phases: [{ kind: 'requests', steps: [] }] }), { message: 'invalid phases[0].steps: must be a non-empty array' })
        //規則: 每步為請求之陣列
        assert.throws(() => validateScenario({ phases: [{ kind: 'requests', steps: [req()] }] }), { message: 'invalid phases[0].steps[0]: must be an array of requests' })
    })

    it('請求之 name 含不允許之字元或缺 url: 拋錯', function () {
        //規則: name 為英數字、底線、點、冒號或連字號
        assert.throws(() => validateScenario({ phases: [{ kind: 'requests', steps: [[req({ name: 'a b' })]] }] }), { message: 'invalid phases[0].steps[0][0].name: must be a non-empty string of letters, digits, underscores, dots, colons or hyphens other than \'__proto__\'' })
        assert.throws(() => validateScenario({ phases: [{ kind: 'requests', steps: [[req({ name: '' })]] }] }), { message: 'invalid phases[0].steps[0][0].name: must be a non-empty string of letters, digits, underscores, dots, colons or hyphens other than \'__proto__\'' })
        //規則: 須有 url
        assert.throws(() => validateScenario({ phases: [{ kind: 'requests', steps: [[req({ url: '' })]] }] }), { message: 'invalid phases[0].steps[0][0].url: must be a non-empty string' })
    })

    it('body 之 ref、refPerVu 不存在: 拋錯', function () {
        //規則: body.ref 須在 bodies
        assert.throws(() => validateScenario({ phases: [{ kind: 'requests', steps: [[req({ body: { ref: 'none' } })]] }] }), { message: 'invalid phases[0].steps[0][0].body.ref: must be a key of bodies' })
        //規則: body.refPerVu 須在 bodiesPerVu
        assert.throws(() => validateScenario({ phases: [{ kind: 'requests', steps: [[req({ body: { refPerVu: 'none' } })]] }] }), { message: 'invalid phases[0].steps[0][0].body.refPerVu: must be a key of bodiesPerVu' })
    })

    it('bodiesPerVu 之項為空陣列: 拋錯', function () {
        //規則: bodiesPerVu 之各項為非空陣列
        assert.throws(() => validateScenario({ bodiesPerVu: { p: [] }, phases: [{ kind: 'sleep', sec: 1 }] }), { message: 'invalid bodiesPerVu.p: must be a non-empty array' })
    })

    it('timer 不合格: 拋錯', function () {
        //規則: timer 為英數字與底線且不以數字開頭
        assert.throws(() => validateScenario({ phases: [{ kind: 'requests', timer: '1a', steps: [[req()]] }] }), { message: 'invalid phases[0].timer: must be a string of letters, digits or underscores not starting with a digit' })
        assert.throws(() => validateScenario({ phases: [{ kind: 'requests', timer: 'a-b', steps: [[req()]] }] }), { message: 'invalid phases[0].timer: must be a string of letters, digits or underscores not starting with a digit' })
    })

    it('stay 缺 sec、ticks 或 every 非正數: 拋錯', function () {
        //規則: stay 須有正數之 sec
        assert.throws(() => validateScenario({ phases: [{ kind: 'stay', sec: 0, ticks: [] }] }), { message: 'invalid phases[0].sec: must be a positive integer (seconds)' })
        //規則: stay 之 ticks 為陣列
        assert.throws(() => validateScenario({ phases: [{ kind: 'stay', sec: 2 }] }), { message: 'invalid phases[0].ticks: must be an array' })
        //規則: every 為正數
        assert.throws(() => validateScenario({ phases: [{ kind: 'stay', sec: 2, ticks: [{ every: 0, reqs: [] }] }] }), { message: 'invalid phases[0].ticks[0].every: must be a positive integer (seconds)' })
        //規則: sec、every 須為正整數(k6 腳本逐秒執行, 小數之 sec 會被截斷、小數之 every 無法整除)
        assert.throws(() => validateScenario({ phases: [{ kind: 'stay', sec: 2.5, ticks: [] }] }), { message: 'invalid phases[0].sec: must be a positive integer (seconds)' })
        assert.throws(() => validateScenario({ phases: [{ kind: 'stay', sec: '4', ticks: [] }] }), { message: 'invalid phases[0].sec: must be a positive integer (seconds)' })
        assert.throws(() => validateScenario({ phases: [{ kind: 'stay', sec: 2, ticks: [{ every: 0.5, reqs: [] }] }] }), { message: 'invalid phases[0].ticks[0].every: must be a positive integer (seconds)' })
        //規則: ticks 之 reqs 為請求之陣列(不得到 k6 執行時才以執行期例外出現)
        assert.throws(() => validateScenario({ phases: [{ kind: 'stay', sec: 2, ticks: [{ every: 1 }] }] }), { message: 'invalid phases[0].ticks[0].reqs: must be an array of requests' })
        assert.throws(() => validateScenario({ phases: [{ kind: 'stay', sec: 2, ticks: [null] }] }), { message: 'invalid phases[0].ticks[0]: must be an object' })
    })

    it('sleep 之 sec 為負數、階段非物件: 拋錯', function () {
        //規則: sleep 須有非負數之 sec
        assert.throws(() => validateScenario({ phases: [{ kind: 'sleep', sec: -1 }] }), { message: 'invalid phases[0].sec: must be a non-negative number (seconds)' })
        assert.throws(() => validateScenario({ phases: [{ kind: 'sleep' }] }), { message: 'invalid phases[0].sec: must be a non-negative number (seconds)' })
        //規則: 階段須為物件
        assert.throws(() => validateScenario({ phases: [null] }), { message: 'invalid phases[0]: must be an object' })
    })

    it('bodies、bodiesPerVu 之內容須為 base64 字串', function () {
        //規則: bodies 之各項為 base64 字串(k6 以 b64decode 解碼, 非字串者於 k6 初始化時才失敗)
        assert.throws(() => validateScenario({ bodies: { b: 123 }, phases: [{ kind: 'sleep', sec: 1 }] }), { message: 'invalid bodies.b: must be a base64 string (standard alphabet with = padding)' })
        //規則: bodiesPerVu 之各項為 base64 字串
        assert.throws(() => validateScenario({ bodiesPerVu: { p: ['AQ==', 5] }, phases: [{ kind: 'sleep', sec: 1 }] }), { message: 'invalid bodiesPerVu.p[1]: must be a base64 string (standard alphabet with = padding)' })
        //規則: 須為標準編碼且含補齊(k6 之 b64decode 'std'), 非法字元、缺補齊、URL-safe 字元者拒收; 空字串可
        for (let v of ['AQI', 'A', 'AQ=', 'AQ==AQ==', 'A-_B', '中文', 'AQ ==']) {
            assert.throws(() => validateScenario({ bodies: { b: v }, phases: [{ kind: 'sleep', sec: 1 }] }), { message: 'invalid bodies.b: must be a base64 string (standard alphabet with = padding)' }, v)
            assert.throws(() => validateScenario({ bodiesPerVu: { p: [v] }, phases: [{ kind: 'sleep', sec: 1 }] }), { message: 'invalid bodiesPerVu.p[0]: must be a base64 string (standard alphabet with = padding)' }, v)
        }
        for (let v of ['', 'AQID', 'AQ==', 'AQI=', Buffer.from('示範之二進位本體').toString('base64')]) {
            validateScenario({ bodies: { b: v }, bodiesPerVu: { p: [v] }, phases: [{ kind: 'sleep', sec: 1 }] })
        }
    })

    it('bodies、bodiesPerVu 之 base64 判定: 與 k6 b64decode(標準編碼)之接受規則(獨立預言機)逐筆一致, 含換行、空白、URL 安全字母、補齊錯誤、空字串與非字串', function () {
        //預言機: k6 b64decode 'std' 接受之字串(4 字元一組, 末組為 2 字元加 == 或 3 字元加 =, 空字串可), 取自規格而非受測碼
        const ORACLE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/
        let seed = 20261215
        const rnd = () => {
            seed = (seed + 0x6D2B79F5) | 0
            let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296
        }
        const ri = (n) => Math.floor(rnd() * n)
        const STD = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
        const noise = ['\n', '\r\n', ' ', '\t', '-', '_', '=', '==', '\u00a0', '\u3000', '中']
        const genStd = (n) => Array.from({ length: n }, () => STD[ri(64)]).join('')
        const enc = (n) => Buffer.from(Array.from({ length: n }, () => ri(256))).toString('base64')
        const samples = ['', '=', '====', 'A', 'AA==', 'AAA=', 'AA=A', 'AAAA\n', 'AB==']
        for (let i = 0; i < 300; i++) {
            const s = enc(ri(40))
            const p = ri(s.length + 1)
            samples.push(s) //合法
            samples.push(s.replace(/=+$/, '')) //末段不補齊
            samples.push(s + '=') //多餘之補齊
            samples.push(s.slice(0, p) + noise[ri(noise.length)] + s.slice(p)) //插入雜訊
            samples.push(s.replace(/\+/g, '-').replace(/\//g, '_')) //URL 安全字母
            samples.push(genStd(ri(30))) //任意長度(末段 1 字元者不合法)
            samples.push(genStd(4 * ri(4) + 2) + '=') //補齊之 = 數與末段長不符
        }
        //鑑別前提: 兩種結果皆需有足夠之案數(全為真或全為假之樣本無鑑別力)
        const nOk = samples.filter((v) => ORACLE.test(v)).length
        assert.ok(nOk > 200 && samples.length - nOk > 800, `ok=${nOk}/${samples.length}`)
        //另一前提: 樣本含「字母表正確而末段未補齊」者(預設之 isb64 接受而本處須拒收), 否則補齊要求(padded)無鑑別力
        assert.ok(samples.filter((v) => /^(?:[A-Za-z0-9+/]{4})*[A-Za-z0-9+/]{2,3}$/.test(v)).length > 100)
        const ph = [{ kind: 'sleep', sec: 1 }]
        const accepts = (sc) => {
            try {
                validateScenario(sc)
                return true
            }
            catch {
                return false
            }
        }
        for (const v of samples) {
            const want = ORACLE.test(v)
            assert.strictEqual(accepts({ bodies: { b: v }, phases: ph }), want, `bodies ${JSON.stringify(v)}`)
            assert.strictEqual(accepts({ bodiesPerVu: { p: [v] }, phases: ph }), want, `bodiesPerVu ${JSON.stringify(v)}`)
        }
        //非字串(含 String 包裝物件、Buffer): 一律拒收
        for (const v of [undefined, null, 0, 1, true, {}, [], ['AAAA'], Object('AAAA'), Buffer.from('AAAA')]) {
            assert.strictEqual(accepts({ bodies: { b: v }, phases: ph }), false, `bodies ${String(v)}`)
            assert.strictEqual(accepts({ bodiesPerVu: { p: [v] }, phases: ph }), false, `bodiesPerVu ${String(v)}`)
        }
    })

    it('階段之 name 須為字串', function () {
        //規則: name 作為 k6 之 group 名稱, 須為字串
        assert.throws(() => validateScenario({ phases: [{ kind: 'sleep', sec: 1, name: 5 }] }), { message: 'invalid phases[0].name: must be a string' })
        validateScenario({ phases: [{ kind: 'sleep', sec: 1, name: '等待' }] })
    })

    it('請求之 method、headers、url、body 型別不合: 拋錯', function () {
        let one = (o) => validateScenario({ phases: [{ kind: 'requests', steps: [[req(o)]] }] })
        //規則: method 為英文字母開頭、僅含英數字、底線與連字號之字串(HTTP 方法為 token, 可含連字號, 如 M-SEARCH)
        assert.throws(() => one({ method: 1 }), { message: 'invalid phases[0].steps[0][0].method: must be a string of letters, digits, underscores or hyphens starting with a letter' })
        assert.throws(() => one({ method: 'GE T' }), { message: 'invalid phases[0].steps[0][0].method: must be a string of letters, digits, underscores or hyphens starting with a letter' })
        assert.throws(() => one({ method: '1GET' }), { message: 'invalid phases[0].steps[0][0].method: must be a string of letters, digits, underscores or hyphens starting with a letter' })
        one({ method: 'M-SEARCH' })
        one({ method: 'patch' })
        //規則: headers 為物件
        assert.throws(() => one({ headers: [] }), { message: 'invalid phases[0].steps[0][0].headers: must be an object' })
        assert.throws(() => one({ headers: 'x' }), { message: 'invalid phases[0].steps[0][0].headers: must be an object' })
        //規則: url 為字串
        assert.throws(() => one({ url: 123 }), { message: 'invalid phases[0].steps[0][0].url: must be a non-empty string' })
        //規則: body 為物件, body.text 為字串
        assert.throws(() => one({ body: 'x' }), { message: 'invalid phases[0].steps[0][0].body: must be an object with ref, refPerVu or text' })
        assert.throws(() => one({ body: { text: 5 } }), { message: 'invalid phases[0].steps[0][0].body.text: must be a string' })
        assert.throws(() => one({ body: [] }), { message: 'invalid phases[0].steps[0][0].body: must be an object with ref, refPerVu or text' })
        //規則: 合格者不拋錯
        one({ method: 'POST', headers: { a: '{{b}}' }, body: { text: 'x' } })
    })

    it('Map、class 實例等非一般物件者拒收(Map 序列化後成 {} 而靜默遺失)', function () {
        let one = (o) => validateScenario({ phases: [{ kind: 'requests', steps: [[req(o)]] }] })
        //規則: headers、body、check 為物件
        assert.throws(() => one({ headers: new Map([['a', 'b']]) }), { message: 'invalid phases[0].steps[0][0].headers: must be an object' })
        assert.throws(() => one({ body: new Map() }), { message: 'invalid phases[0].steps[0][0].body: must be an object with ref, refPerVu or text' })
        assert.throws(() => one({ check: new Set() }), { message: 'invalid phases[0].steps[0][0].check: must be an object' })
        //規則: bodies、bodiesPerVu 為物件
        assert.throws(() => validateScenario({ bodies: new Map(), phases: [{ kind: 'sleep', sec: 1 }] }), { message: 'invalid bodies: must be an object' })
        assert.throws(() => validateScenario({ bodiesPerVu: new Map(), phases: [{ kind: 'sleep', sec: 1 }] }), { message: 'invalid bodiesPerVu: must be an object' })
        assert.throws(() => validateScenario(new Map([['phases', []]])), { message: 'invalid scenario: must be an object' })
        class H {
            constructor() {
                this.Authorization = 'Bearer {{token}}'
            }
        }
        //規則: 物件欄位須為一般物件, class 實例不收
        assert.throws(() => one({ headers: new H() }), { message: 'invalid phases[0].steps[0][0].headers: must be an object' })
    })

    it('請求之 check 型別不合: 拋錯(k6 以 includes、every 等使用之)', function () {
        let one = (check) => validateScenario({ phases: [{ kind: 'requests', steps: [[req({ check })]] }] })
        //規則: check 為物件
        assert.throws(() => one('x'), { message: 'invalid phases[0].steps[0][0].check: must be an object' })
        //規則: check.status 為非空之整數陣列
        assert.throws(() => one({ status: 200 }), { message: 'invalid phases[0].steps[0][0].check.status: must be a non-empty array of integers' })
        assert.throws(() => one({ status: [] }), { message: 'invalid phases[0].steps[0][0].check.status: must be a non-empty array of integers' })
        assert.throws(() => one({ status: ['200'] }), { message: 'invalid phases[0].steps[0][0].check.status: must be a non-empty array of integers' })
        //規則: check.header 為物件且有 name
        assert.throws(() => one({ header: 'x' }), { message: 'invalid phases[0].steps[0][0].check.header: must be an object whose name is a non-empty string' })
        assert.throws(() => one({ header: { equals: 'x' } }), { message: 'invalid phases[0].steps[0][0].check.header: must be an object whose name is a non-empty string' })
        //規則: check.json 為陣列, 各項有 path
        assert.throws(() => one({ json: { path: 'a', equals: 1 } }), { message: 'invalid phases[0].steps[0][0].check.json: must be an array' })
        assert.throws(() => one({ json: [{ equals: 1 }] }), { message: 'invalid phases[0].steps[0][0].check.json[0]: must be an object whose path is a non-empty string' })
        //規則: equals 必須給且可序列化(缺少時 undefined === undefined, 缺少的標頭或欄位反而通過檢核)
        assert.throws(() => one({ header: { name: 'X-A' } }), { message: 'invalid phases[0].steps[0][0].check.header.equals: must be a string' })
        assert.throws(() => one({ header: { name: 'X-A', equals: 1 } }), { message: 'invalid phases[0].steps[0][0].check.header.equals: must be a string' })
        assert.throws(() => one({ json: [{ path: 'a' }] }), { message: 'invalid phases[0].steps[0][0].check.json[0].equals: must be a string, a finite number, a boolean or null' })
        assert.throws(() => one({ json: [{ path: 'a', equals: undefined }] }), { message: 'invalid phases[0].steps[0][0].check.json[0].equals: must be a string, a finite number, a boolean or null' })
        assert.throws(() => one({ json: [{ path: 'a', equals: NaN }] }), { message: 'invalid phases[0].steps[0][0].check.json[0].equals: must be a string, a finite number, a boolean or null' })
        assert.throws(() => one({ json: [{ path: 'a', equals: {} }] }), { message: 'invalid phases[0].steps[0][0].check.json[0].equals: must be a string, a finite number, a boolean or null' })
        //規則: 合格者不拋錯(equals 可為字串、有限數字、布林、null)
        one({ status: [200, 204], header: { name: 'Content-Type', equals: 'x' }, json: [{ path: 'a.b', equals: 1 }] })
        one({ json: [{ path: 'a', equals: 'x' }, { path: 'b', equals: true }, { path: 'c', equals: null }, { path: 'd', equals: 0 }] })
        one(undefined)
    })

    it('稀疏陣列: 空位視為未給而拒收(序列化後空位會變成 null)', function () {
        let sleep = { kind: 'sleep', sec: 1 }
        //規則: 各陣列之每個索引皆須檢核, 不得因 forEach、every 跳過空位而放行
        assert.throws(() => validateScenario({ phases: new Array(1) }), { message: 'invalid phases[0]: must be an object' })
        assert.throws(() => validateScenario({ phases: [sleep, , sleep] }), { message: 'invalid phases[1]: must be an object' }) // eslint-disable-line no-sparse-arrays
        assert.throws(() => validateScenario({ phases: [{ kind: 'requests', steps: new Array(1) }] }), { message: 'invalid phases[0].steps[0]: must be an array of requests' })
        assert.throws(() => validateScenario({ phases: [{ kind: 'requests', steps: [new Array(1)] }] }), { message: 'invalid phases[0].steps[0][0]: must be a request object' })
        assert.throws(() => validateScenario({ phases: [{ kind: 'stay', sec: 2, ticks: new Array(1) }] }), { message: 'invalid phases[0].ticks[0]: must be an object' })
        assert.throws(() => validateScenario({ phases: [{ kind: 'requests', steps: [[req({ check: { status: [200, , 201] } })]] }] }), { message: 'invalid phases[0].steps[0][0].check.status: must be a non-empty array of integers' }) // eslint-disable-line no-sparse-arrays
        assert.throws(() => validateScenario({ phases: [{ kind: 'requests', steps: [[req({ check: { json: new Array(1) } })]] }] }), { message: 'invalid phases[0].steps[0][0].check.json[0]: must be an object whose path is a non-empty string' })
        assert.throws(() => validateScenario({ bodiesPerVu: { p: new Array(2) }, phases: [sleep] }), { message: 'invalid bodiesPerVu.p[0]: must be a base64 string (standard alphabet with = padding)' })
    })

    it('原型屬性名稱: 不得作為分組名稱、計時名稱或本體引用', function () {
        //規則: __proto__ 無法作為普通物件的鍵(k6 腳本以物件記錄分組與計時), 拒收
        assert.throws(() => validateScenario({ phases: [{ kind: 'requests', steps: [[req({ name: '__proto__' })]] }] }), { message: 'invalid phases[0].steps[0][0].name: must be a non-empty string of letters, digits, underscores, dots, colons or hyphens other than \'__proto__\'' })
        assert.throws(() => validateScenario({ phases: [{ kind: 'requests', timer: '__proto__', steps: [[req()]] }] }), { message: 'invalid phases[0].timer: must not be a k6 built-in metric name, \'app_errors\' or \'__proto__\'' })
        //規則: body.ref、body.refPerVu 須為使用方自己給的鍵, 繼承自 Object.prototype 者(如 toString)不算存在
        assert.throws(() => validateScenario({ phases: [{ kind: 'requests', steps: [[req({ body: { ref: 'toString' } })]] }] }), { message: 'invalid phases[0].steps[0][0].body.ref: must be a key of bodies' })
        assert.throws(() => validateScenario({ phases: [{ kind: 'requests', steps: [[req({ body: { refPerVu: 'constructor' } })]] }] }), { message: 'invalid phases[0].steps[0][0].body.refPerVu: must be a key of bodiesPerVu' })
        //規則: 合格之名稱(含 toString 這類一般字串)不拋錯
        validateScenario({ phases: [{ kind: 'requests', timer: 'toString_t', steps: [[req({ name: 'toString' })]] }] })
    })

    it('timer 不得與內建指標同名或以 _ok 結尾', function () {
        let one = (timer) => validateScenario({ phases: [{ kind: 'requests', timer, steps: [[req()]] }] })
        //規則: timer 不可與 k6 內建指標或 app_errors 同名(k6 建立指標時重名即失敗)
        assert.throws(() => one('http_reqs'), { message: 'invalid phases[0].timer: must not be a k6 built-in metric name, \'app_errors\' or \'__proto__\'' })
        assert.throws(() => one('app_errors'), { message: 'invalid phases[0].timer: must not be a k6 built-in metric name, \'app_errors\' or \'__proto__\'' })
        //規則: timer 不可以 _ok 結尾(<timer>_ok 為其全部成功之比例指標)
        assert.throws(() => one('enter_ok'), { message: 'invalid phases[0].timer: must not end with \'_ok\'' })
        //規則: 合格者不拋錯
        one('enter_page')
    })

})


describe('scenario: summarizeScenario', function () {

    it('各階段之請求數、分組名稱(依出現順序不重複)與計時', function () {
        let sc = {
            phases: [
                { kind: 'requests', name: 'enter', timer: 'enter_page', steps: [[req({ name: 'p' })], [req({ name: 'l' }), req({ name: 'q' })]] },
                { kind: 'stay', name: 'stay', sec: 4, ticks: [{ every: 2, reqs: [req({ name: 'poll' })] }, { every: 3, reqs: [req({ name: 'l' })] }] },
                { kind: 'sleep', sec: 1 },
            ],
        }
        let r = summarizeScenario(sc)
        //規則: 各階段之種類、名稱、計時與請求數
        assert.deepEqual(r.phases, [
            { kind: 'requests', name: 'enter', timer: 'enter_page', nReqs: 3 },
            { kind: 'stay', name: 'stay', timer: '', nReqs: 2 },
            { kind: 'sleep', name: '', timer: '', nReqs: 0 },
        ])
        //規則: 全部分組名稱依出現順序不重複
        assert.deepEqual(r.names, ['p', 'l', 'q', 'poll'])
        //規則: 計時名稱
        assert.deepEqual(r.timers, ['enter_page'])
    })

})


describe('scenario: countMissingKeys', function () {

    let scOf = (reqs) => ({ phases: [{ kind: 'requests', steps: [reqs] }] })

    it('引用而 session 沒有之鍵: 計不重複之個數(網址、標頭、文字本體; requests 與 stay)', function () {
        let sc = {
            phases: [
                { kind: 'requests', steps: [[req({ url: 'http://a/{{k1}}/{{k2}}' })], [req({ headers: { h1: '{{k3}}', h2: '{{k1}}' }, body: { text: '{{k4}}{{token}}' } })]] },
                { kind: 'sleep', sec: 1 },
                { kind: 'stay', sec: 2, ticks: [{ every: 1, reqs: [req({ url: 'http://a/{{k5}}' })] }] },
            ],
        }
        //規則: 每一鍵計一次; session 有者不計
        assert.equal(countMissingKeys([{ token: 'x' }], sc), 5)
        assert.equal(countMissingKeys([{ token: 'x', k1: 'a', k2: 'a', k3: 'a', k4: 'a', k5: 'a' }], sc), 0)
        //規則: 任一位虛擬使用者沒有即計入
        assert.equal(countMissingKeys([{ token: 'x', k1: 'a', k2: 'a', k3: 'a', k4: 'a', k5: 'a' }, { token: 'x', k1: 'a', k2: 'a', k3: 'a', k4: 'a' }], sc), 1)
    })

    it('鍵名為大括號以外之任意字元, 前後空白不修剪; 只看自有鍵', function () {
        let ss = [{ 'a-b': '1', 'a.b': '1', '中 文': '1', ' x ': '1', '0': '1' }]
        assert.equal(countMissingKeys(ss, scOf([req({ url: 'http://a/{{a-b}}{{a.b}}{{中 文}}{{ x }}{{0}}' })])), 0)
        //規則: 空白不修剪, 'x' 與 ' x ' 為不同之鍵; 繼承之成員不算 session 之鍵
        assert.equal(countMissingKeys(ss, scOf([req({ url: 'http://a/{{x}}{{constructor}}{{toString}}' })])), 3)
        //規則: 不成對或空的大括號不是引用; 請求本體之二進位引用不看
        assert.equal(countMissingKeys(ss, scOf([req({ url: 'http://a/{{}}{x}{{y}', body: { ref: '{{z}}' } })])), 0)
    })

})


describe('scenario: stringifySessions', function () {

    it('BigInt 以字串寫出, 其餘同 JSON.stringify', function () {
        //規則: session 之 BigInt 可代入, 故清單檔與未能釋放之存檔須寫得出來
        assert.equal(stringifySessions([{ a: 12345678901234567890n, b: 1, c: 'x', d: null }]), '[{"a":"12345678901234567890","b":1,"c":"x","d":null}]')
        assert.equal(stringifySessions({ t: new Date(0) }), '{"t":"1970-01-01T00:00:00.000Z"}')
    })

})


describe('scenario: collectSecrets、maskSecrets', function () {

    it('取字串與數值且長度 8 以上之值, 值相同者只取一次, 長者在前', function () {
        let r = collectSecrets([
            { token: 'abcdefgh12345678', name: 'u1', n: 123456789 },
            { token: 'abcdefgh12345678', key: 'abcdefgh' },
        ])
        //規則: 長度 8 以上; 值相同者只取一次; 依長度由長至短; 數值以其字串形式列入
        assert.deepStrictEqual(r, [{ key: 'token', value: 'abcdefgh12345678' }, { key: 'n', value: '123456789' }, { key: 'key', value: 'abcdefgh' }])
        //規則: 無 session 時為空
        assert.deepEqual(collectSecrets(undefined), [])
    })

    it('數值(含 BigInt、負數、小數)以字串形式之長度判定; 物件、陣列、布林、null 不列入', function () {
        let r = collectSecrets([{ a: 1234567, b: 12345678, c: 98765432109876543210n, d: -1234567, e: 1234.5678, f: [123456789], g: { v: '123456789' }, h: true, i: null, j: undefined }])
        //規則: 會被代入之數值以字串形式、長度 8 以上者列入; 不可代入之型別不列入
        assert.deepStrictEqual(r.map((x) => `${x.key}=${x.value}`).sort(), ['b=12345678', 'c=98765432109876543210', 'd=-1234567', 'e=1234.5678'])
        assert.equal(maskSecrets('id=12345678&n=1234567', r), 'id=<b>&n=1234567')
    })

    it('遮蔽全部出現處為 <鍵>, 長者先遮蔽(不留短值之殘片)', function () {
        let secrets = collectSecrets([{ token: 'abcdefgh12345678', key: 'abcdefgh' }])
        let t = maskSecrets('a=abcdefgh12345678&b=abcdefgh12345678&c=abcdefgh', secrets)
        //規則: session 之值改為 <鍵>
        assert.equal(t, 'a=<token>&b=<token>&c=<key>')
        //規則: 無須遮蔽者不變
        assert.equal(maskSecrets('none', secrets), 'none')
    })

})


describe('scenario: maskDeep、maskFile、releaseAll', function () {

    let fd = path.resolve('./test/_tmp/scenario')

    before(function () {
        fs.rmSync(fd, { recursive: true, force: true })
        fs.mkdirSync(fd, { recursive: true })
    })

    after(function () {
        fs.rmSync(fd, { recursive: true, force: true })
        assert.ok(!fs.existsSync(fd))
    })

    it('maskDeep: 先遮蔽再序列化, 含引號與反斜線之值亦遮蔽, 佔位符含引號時 JSON 仍合法', function () {
        let secrets = collectSecrets([{ 'token': 'ab"cd\\ef-1234', 'bad"key': 'plainvalue123' }])
        let src = { 'scenario': { name: 'x ab"cd\\ef-1234 y', list: ['plainvalue123', 5, null, true] }, 'n': 1, 'k ab"cd\\ef-1234': 'v' }
        let j = JSON.parse(JSON.stringify(maskDeep(src, secrets), null, 2))
        //規則: 值與鍵名中之session值皆改為<鍵>(序列化前遮蔽, 已跳脫之值也不遺漏)
        assert.equal(j.scenario.name, 'x <token> y')
        assert.deepStrictEqual(j.scenario.list, ['<bad"key>', 5, null, true])
        assert.deepEqual(Object.keys(j), ['scenario', 'n', 'k <token>'])
        //規則: 不改動來源物件
        assert.equal(src.scenario.name, 'x ab"cd\\ef-1234 y')
        //規則: 先取 JSON 表示再遮蔽: 日期為 ISO 字串, Buffer 與帶 toJSON 者依其結果, 值為 undefined 之鍵不列
        let at = new Date(1700000000000)
        let d = maskDeep({ at, list: [at, undefined], buf: Buffer.from([7]), v: { toJSON: () => ({ s: 'plainvalue123' }) }, u: undefined }, secrets)
        assert.deepStrictEqual(d, { at: at.toISOString(), list: [at.toISOString(), null], buf: { type: 'Buffer', data: [7] }, v: { s: '<bad"key>' } })
        //規則: 無 JSON 表示者回 undefined; 無法序列化者拋出原錯誤(由呼叫端記錄, 不靜默寫出不完整之內容)
        assert.equal(maskDeep(undefined, secrets), undefined)
        let loop = {}
        loop.self = loop
        assert.throws(() => maskDeep(loop, secrets), TypeError)
        assert.throws(() => maskDeep({ a: 1n }, secrets), TypeError)
        //規則: 已序列化之文字內之跳脫形亦遮蔽
        let t = maskSecrets(JSON.stringify(src), secrets)
        assert.ok(!t.includes(JSON.stringify('ab"cd\\ef-1234').slice(1, -1)), t)
    })

    it('maskDeep: 數值與 BigInt 以文字形式比對, 含 session 值者改為遮蔽後之文字, 不含者維持原數值', function () {
        let secrets = collectSecrets([{ id: 9988776655, neg: -12345678.5, big: 987654321098765432n, s: '22334455', n: 1234567 }])
        let src = { id: 9988776655, deep: [{ v: -12345678.5 }, 22334455], big: 987654321098765432n, more: 9988776655123, labels: { api: 9988776655 }, n: 1234567, k: { '9988776655': 1 } }
        //規則: 數值型之 session 值於 meta.json 內不論以文字或數字寫入皆遮蔽(含於較長之數字者亦同); 長度不足 8 者不遮蔽
        assert.deepStrictEqual(maskDeep(src, secrets), { id: '<id>', deep: [{ v: '<neg>' }, '<s>'], big: '<big>', more: '<id>123', labels: { api: '<id>' }, n: 1234567, k: { '<id>': 1 } })
        assert.equal(src.id, 9988776655) //不改動來源物件
        //規則: 不含 session 值之數值維持原型別與原值, JSON 無法表示者依 JSON 之結果
        assert.deepStrictEqual(maskDeep({ a: 0, b: -0, c: 1.5, d: 1e21, e: NaN, f: Infinity, g: 99887766 }, secrets), { a: 0, b: 0, c: 1.5, d: 1e21, e: null, f: null, g: 99887766 })
        assert.deepStrictEqual([maskDeep(9988776655, secrets), maskDeep(7, secrets)], ['<id>', 7])
        assert.throws(() => maskDeep({ a: 99887766n }, secrets), TypeError)
        //規則: 沒有須遮蔽之值者全部照舊
        assert.deepStrictEqual(maskDeep({ id: 9988776655 }, []), { id: 9988776655 })
    })

    it('maskSecrets: JSON 一層與兩層跳脫形(k6 之失敗請求日誌)亦遮蔽為 <鍵>', function () {
        let odd = 'pw"q\\z-unit-987654'
        let secrets = collectSecrets([{ odd }])
        let esc = (s) => JSON.stringify(s).slice(1, -1)
        //規則: 日誌中 session 之值(含引號、反斜線者之跳脫形)遮蔽為 <鍵>
        assert.equal(maskSecrets(`a ${esc(odd)} b`, secrets), 'a <odd> b')
        assert.equal(maskSecrets(`error="Get \\"http://x?o=${esc(esc(odd))}\\": refused"`, secrets), 'error="Get \\"http://x?o=<odd>\\": refused"')
    })

    it('maskSecrets: 只遮 session 之值, 不依樣式另遮其他文字', function () {
        //規則: 遮蔽對象為 session 之值(README〈session 與遮蔽〉); 非 session 值之 token= 等照原樣
        let secrets = collectSecrets([{ token: 'abcdefgh12345678' }])
        let s = 'url=http://u:pw@127.0.0.1/x?token=static-value-123 password=demo'
        assert.equal(maskSecrets(s, secrets), s)
    })

    it('maskSecrets: 超過 20000 字元之文字完整保留(不截斷), 其內之值遮蔽', function () {
        let secrets = collectSecrets([{ token: 'abcdefgh12345678' }])
        let long = `${'x'.repeat(30000)} abcdefgh12345678 ${'y'.repeat(30000)}`
        assert.equal(maskSecrets(long, secrets), `${'x'.repeat(30000)} <token> ${'y'.repeat(30000)}`)
    })

    it('maskFile: 原地遮蔽, 無須遮蔽或檔案不存在者不改寫', function () {
        let fp = path.join(fd, 'k6.log')
        let secrets = collectSecrets([{ token: 'abcdefgh12345678' }])
        fs.writeFileSync(fp, 'Request Failed url=http://127.0.0.1:1/x?token=abcdefgh12345678\n', 'utf8')
        //規則: 含session之值者原地遮蔽並回傳true
        assert.equal(maskFile(fp, secrets), true)
        assert.equal(fs.readFileSync(fp, 'utf8'), 'Request Failed url=http://127.0.0.1:1/x?token=<token>\n')
        //規則: 已無須遮蔽者回傳false且不改寫
        assert.equal(maskFile(fp, secrets), false)
        //規則: 檔案不存在則略過
        assert.equal(maskFile(path.join(fd, 'none.log'), secrets), false)
    })

    it('maskFile: 原子改寫(不就地改寫, 不留暫存檔); 只改 session 之值, 其餘位元組(BOM、換行)不動', function () {
        let secrets = collectSecrets([{ token: 'abcdefgh12345678' }])
        let fp = path.join(fd, 'atomic.log')
        let other = path.join(fd, 'atomic.link.log')
        fs.rmSync(other, { force: true })
        fs.writeFileSync(fp, '\uFEFFa abcdefgh12345678\r\nb\n', 'utf8')
        fs.linkSync(fp, other)
        assert.equal(maskFile(fp, secrets), true)
        //規則: 改名取代, 不就地改寫(硬連結之另一名維持原內容)
        assert.equal(fs.readFileSync(other, 'utf8'), '\uFEFFa abcdefgh12345678\r\nb\n')
        //規則: 除 session 之值外位元組不動(BOM、CRLF 保留)
        assert.equal(fs.readFileSync(fp, 'utf8'), '\uFEFFa <token>\r\nb\n')
        assert.deepStrictEqual(fs.readdirSync(fd).filter((x) => x.startsWith('atomic.log.')), [])
    })

    it('maskFile: 寫入失敗拋錯(帶 code, 訊息不帶路徑), 原檔維持原內容, 不留暫存檔', function () {
        let secrets = collectSecrets([{ token: 'abcdefgh12345678' }])
        let fp = path.join(fd, 'wfail.log')
        let orig = 'x abcdefgh12345678\n'
        fs.writeFileSync(fp, orig, 'utf8')
        let origW = fs.writeFileSync
        fs.writeFileSync = function (f, data, o) {
            if (path.basename(String(f)).startsWith('wfail.log.')) {
                origW.call(fs, f, String(data).slice(0, 3), (o && typeof o === 'object') ? { ...o } : o)
                throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' })
            }
            return origW.call(fs, f, data, o)
        }
        let err = null
        try {
            maskFile(fp, secrets)
        }
        catch (e) {
            err = e
        }
        finally {
            fs.writeFileSync = origW
        }
        //規則: 寫入失敗不靜默(檔案內容可能仍含 session 之值, 呼叫端須知悉); 訊息只指名檔名與錯誤碼, 不帶路徑(V20)
        assert.ok(err, 'should throw')
        assert.equal(err.message, '無法寫入 wfail.log: ENOSPC')
        assert.equal(err.code, 'ENOSPC')
        //規則: 原子寫入, 失敗時原檔維持原內容、不留暫存檔
        assert.equal(fs.readFileSync(fp, 'utf8'), orig)
        assert.deepStrictEqual(fs.readdirSync(fd).filter((x) => x.startsWith('wfail.log.')), [])
    })

    it('maskFile: 路徑為資料夾(讀取失敗)拋錯, 訊息不帶路徑, 保留 code', function () {
        let fp = path.join(fd, 'asdir.log')
        fs.mkdirSync(fp, { recursive: true })
        let err = null
        try {
            maskFile(fp, collectSecrets([{ token: 'abcdefgh12345678' }]))
        }
        catch (e) {
            err = e
        }
        //規則: 項目存在而無法讀取者拋錯(不當成不存在而略過); 訊息只指名檔名與錯誤碼
        assert.ok(err, 'should throw')
        assert.equal(err.message, '無法讀取 asdir.log: EISDIR')
        assert.equal(err.code, 'EISDIR')
    })

    it('errReason、writeError、readError: 失敗原因取字串原文或錯誤碼(無則預設詞), 不帶路徑, 錯誤碼保留於 code', function () {
        //規則: 字串(wsemi 之固定說明)用原文; Error 用其固定說明或錯誤碼; 無碼用預設詞(寫入「寫入失敗」、讀取「讀取失敗」、可由呼叫端指定)
        assert.equal(errReason('invalid fp: must be a file or not exist'), 'invalid fp: must be a file or not exist')
        assert.equal(errReason(Object.assign(new Error('x'), { code: 'EBUSY' })), 'EBUSY')
        assert.equal(errReason(new Error('x')), '寫入失敗')
        assert.equal(errReason(new Error('x'), '刪除失敗'), '刪除失敗')
        //規則: 帶錯誤碼而訊息為 wsemi 之固定說明(以「invalid <參數>: 」起首)者用其訊息, 其餘只用錯誤碼(Node 原生訊息含路徑); 固定說明而無錯誤碼者用預設詞
        let mkE = (message, code) => Object.assign(new Error(message), { code })
        assert.equal(errReason(mkE('invalid fp: must be a file or not exist', 'EISDIR')), 'invalid fp: must be a file or not exist')
        assert.equal(errReason(mkE('invalid fpsIn[0]: must be an existing file', 'ENOENT')), 'invalid fpsIn[0]: must be an existing file')
        for (let m of ['operation failed (code EISDIR)', 'EISDIR: illegal operation on a directory, open \'C:\\x\\meta.json\'', 'not invalid fp: C:\\x', 'invalid path C:\\x: y', 'invalid: C:\\x', 'invalid fp:C:\\x', '']) {
            assert.equal(errReason(mkE(m, 'EISDIR')), 'EISDIR', m)
        }
        assert.equal(errReason(new Error('invalid fp: must be a file or not exist')), '寫入失敗')
        let badMsg = Object.defineProperty(mkE('x', 'EISDIR'), 'message', {
            get() {
                throw new Error('message-boom')
            },
        })
        assert.equal(errReason(badMsg), 'EISDIR', '訊息讀取即拋錯者用錯誤碼, 不外拋')
        let eS = writeError('meta.json', mkE('invalid fp: must be a file or not exist', 'EISDIR'))
        assert.equal(eS.message, '無法寫入 meta.json: invalid fp: must be a file or not exist')
        assert.equal(eS.code, 'EISDIR')
        for (let v of [null, undefined, 5, true, {}, [], () => 1, Object.assign(new Error('x'), { code: '' })]) {
            assert.equal(errReason(v), '寫入失敗', String(v))
            assert.equal(errReason(v, '刪除失敗'), '刪除失敗', String(v))
        }
        //錯誤碼須為非空字串且可讀取: 讀取即拋錯、已撤銷之 Proxy、物件、Symbol、數字皆視為無錯誤碼, 不外拋
        let revoked = Proxy.revocable({}, {})
        revoked.revoke()
        let thrower = Object.defineProperty(new Error('x'), 'code', {
            get() {
                throw new Error('code-boom')
            },
        })
        for (let v of [thrower, revoked.proxy, Object.assign(new Error('x'), { code: { a: 1 } }), Object.assign(new Error('x'), { code: Symbol('s') }), Object.assign(new Error('x'), { code: 8 })]) {
            assert.equal(errReason(v), '寫入失敗')
            assert.equal(writeError('meta.json', v).message, '無法寫入 meta.json: 寫入失敗')
            assert.equal(writeError('meta.json', v).code, undefined)
            assert.equal(readError('k6.log', v).message, '無法讀取 k6.log: 讀取失敗')
            assert.equal(readError('k6.log', v).code, undefined)
        }
        let e1 = writeError('meta.json', Object.assign(new Error('EPERM: rename \'C:\\x\\meta.json\''), { code: 'EPERM' }))
        assert.equal(e1.message, '無法寫入 meta.json: EPERM')
        assert.equal(e1.code, 'EPERM')
        let e2 = writeError('meta.json', 'invalid fp: must be a file or not exist')
        assert.equal(e2.message, '無法寫入 meta.json: invalid fp: must be a file or not exist')
        assert.equal(e2.code, undefined)
        let e3 = writeError('meta.json', new Error('x'))
        assert.equal(e3.message, '無法寫入 meta.json: 寫入失敗')
        assert.equal(e3.code, undefined)
        let r1 = readError('k6.log', Object.assign(new Error('x'), { code: 'EACCES' }))
        assert.equal(r1.message, '無法讀取 k6.log: EACCES')
        assert.equal(r1.code, 'EACCES')
        let r2 = readError('k6.log', new Error('x'))
        assert.equal(r2.message, '無法讀取 k6.log: 讀取失敗')
        assert.equal(r2.code, undefined)
        let r3 = readError('k6.log', 'invalid fp: must be a non-empty string')
        assert.equal(r3.message, '無法讀取 k6.log: invalid fp: must be a non-empty string')
        assert.equal(r3.code, undefined)
    })

    it('releaseAll: 回傳未能釋放者; 拋錯或非陣列(含未回傳值)視為全部未能釋放, 訊息已遮蔽', async function () {
        let sessions = [{ token: 'abcdefgh12345678' }, { token: 'zyxwvuts87654321' }]
        let secrets = collectSecrets(sessions)
        let logs = []
        let log = (m) => logs.push(m)
        //規則: 回傳陣列者原樣採用(空陣列為全部釋放)
        assert.deepEqual(await releaseAll(async () => [], sessions, secrets, log), [])
        assert.deepEqual(await releaseAll(async (ss) => [ss[1]], sessions, secrets, log), [sessions[1]])
        assert.equal(logs.length, 0)
        //規則: 回傳非陣列(含 undefined、null、false、0、空字串、字串、true、物件)視為全部未能釋放, 不得當成全部釋放
        for (let v of [undefined, null, false, 0, '', 'ok', true, {}]) {
            assert.deepEqual(await releaseAll(async () => v, sessions, secrets, log), sessions, JSON.stringify(v))
        }
        assert.deepEqual(logs, Array(8).fill('invalid opt.releaseSessions: must return an array of the sessions not released (empty if all released), treating all as not released'))
        //規則: 拋錯(同步或非同步)視為全部未能釋放, 不拋出; 訊息中 session 之值已遮蔽
        logs.length = 0
        assert.deepEqual(await releaseAll(() => {
            throw new Error('logout failed for abcdefgh12345678')
        }, sessions, secrets, log), sessions)
        assert.deepEqual(await releaseAll(async () => {
            throw new Error('boom zyxwvuts87654321\nstack')
        }, sessions, secrets, log), sessions)
        assert.equal(logs.length, 2)
        assert.ok(logs[0].includes('logout failed for <token>'), logs[0])
        assert.ok(logs[1].includes('boom <token>') && !logs[1].includes('stack'), logs[1])
    })

    it('releaseAll: 含換行之 session 值於錯誤訊息中整段遮蔽(先遮蔽再取首列)', async function () {
        let key = '-----BEGIN-UNIT-KEY-----\nMIIBsecretbody1234567890\n-----END-----'
        let sessions = [{ key }]
        let logs = []
        //規則: 訊息中 session 之值已遮蔽(多列之值不得因取首列而露出其首列)
        await releaseAll(async () => {
            throw new Error(`bad ${key} tail`)
        }, sessions, collectSecrets(sessions), (m) => logs.push(m))
        assert.ok(!logs[0].includes('BEGIN-UNIT-KEY'), logs[0])
        assert.ok(logs[0].includes('bad <key>'), logs[0])
    })

})


describe('scenario: 訊息不帶輸入值、物件須為一般物件', function () {

    let msgOf = (sc) => {
        try {
            validateScenario(sc)
        }
        catch (err) {
            return err.message
        }
        return ''
    }
    let one = (o) => ({ phases: [{ kind: 'requests', steps: [[req(o)]] }] })

    it('情境之各欄無效: 訊息以索引定位, 不帶該值', function () {
        let cases = [
            one({ name: 'ZZMARKER\n' }),
            one({ name: '__proto__', url: 'ZZMARKER' }),
            one({ method: 'ZZMARKER bad' }),
            one({ url: { ZZMARKER: 1 } }),
            one({ body: { ref: 'ZZMARKER' } }),
            one({ body: { refPerVu: 'ZZMARKER' } }),
            { phases: [{ kind: 'requests', timer: 'ZZMARKER-bad', steps: [[req()]] }] },
            { phases: [{ kind: 'requests', timer: 'ZZMARKER_ok', steps: [[req()]] }] },
            { phases: [{ kind: 'ZZMARKER' }] },
        ]
        for (let [i, sc] of cases.entries()) {
            let m = msgOf(sc)
            //規則: 情境有誤即拋錯, 訊息指出位置, 不帶使用方之值(dspec V20)
            assert.ok(m, `${i}`)
            assert.ok(!m.includes('ZZMARKER'), `${i}: ${m}`)
        }
    })

    it('各欄無效: 全部拒絕訊息逐字為 invalid <位置>: must …, 位置以索引與鍵名指出', function () {
        let at = 'phases[0].steps[0][0]'
        class Q {
            constructor() {
                this.name = 'x'
                this.path = 'a'
                this.equals = 'v'
            }
        }
        let sleep = { kind: 'sleep', sec: 1 }
        let ph = (o) => ({ phases: [{ kind: 'requests', steps: [[req()]], ...o }] })
        let stay = (o) => ({ phases: [{ kind: 'stay', sec: 2, ticks: [], ...o }] })
        let b64 = 'must be a base64 string (standard alphabet with = padding)'
        let mName = `must be a non-empty string of letters, digits, underscores, dots, colons or hyphens other than '__proto__'`
        let mHeader = 'must be an object whose name is a non-empty string'
        let mPath = 'must be an object whose path is a non-empty string'
        let mEquals = 'must be a string, a finite number, a boolean or null'
        let mReserved = `must not be a k6 built-in metric name, 'app_errors' or '__proto__'`
        let cases = [
            //情境、本體
            [undefined, 'invalid scenario: must be an object'],
            [[], 'invalid scenario: must be an object'],
            [{}, 'invalid phases: must be a non-empty array'],
            [{ phases: 'x' }, 'invalid phases: must be a non-empty array'],
            [{ phases: [] }, 'invalid phases: must be a non-empty array'],
            [{ bodies: [], phases: [sleep] }, 'invalid bodies: must be an object'],
            [{ bodies: null, phases: [sleep] }, 'invalid bodies: must be an object'],
            [{ bodiesPerVu: 'x', phases: [sleep] }, 'invalid bodiesPerVu: must be an object'],
            [{ bodies: { ok: 'AQID', b: 5 }, phases: [sleep] }, `invalid bodies.b: ${b64}`],
            [{ bodiesPerVu: { p: 'AQID' }, phases: [sleep] }, 'invalid bodiesPerVu.p: must be a non-empty array'],
            [{ bodiesPerVu: { p: [] }, phases: [sleep] }, 'invalid bodiesPerVu.p: must be a non-empty array'],
            [{ bodiesPerVu: { p: ['AQID', 'A'] }, phases: [sleep] }, `invalid bodiesPerVu.p[1]: ${b64}`],
            //階段
            [{ phases: [sleep, 'x'] }, 'invalid phases[1]: must be an object'],
            [{ phases: [{ ...sleep, name: 5 }] }, 'invalid phases[0].name: must be a string'],
            [{ phases: [{ kind: 'x' }] }, `invalid phases[0].kind: must be one of 'requests', 'stay', 'sleep'`],
            [{ phases: [{}] }, `invalid phases[0].kind: must be one of 'requests', 'stay', 'sleep'`],
            [ph({ steps: undefined }), 'invalid phases[0].steps: must be a non-empty array'],
            [ph({ steps: [] }), 'invalid phases[0].steps: must be a non-empty array'],
            [ph({ steps: [[req()], req()] }), 'invalid phases[0].steps[1]: must be an array of requests'],
            [ph({ timer: 5 }), 'invalid phases[0].timer: must be a string of letters, digits or underscores not starting with a digit'],
            [ph({ timer: '1a' }), 'invalid phases[0].timer: must be a string of letters, digits or underscores not starting with a digit'],
            [ph({ timer: 'app_errors' }), `invalid phases[0].timer: ${mReserved}`],
            [ph({ timer: '__proto__' }), `invalid phases[0].timer: ${mReserved}`],
            [ph({ timer: 'a_ok' }), `invalid phases[0].timer: must not end with '_ok'`],
            [stay({ sec: 2.5 }), 'invalid phases[0].sec: must be a positive integer (seconds)'],
            [stay({ ticks: undefined }), 'invalid phases[0].ticks: must be an array'],
            [stay({ ticks: ['x'] }), 'invalid phases[0].ticks[0]: must be an object'],
            [stay({ ticks: [{ every: 0, reqs: [] }] }), 'invalid phases[0].ticks[0].every: must be a positive integer (seconds)'],
            [stay({ ticks: [{ every: 1, reqs: [] }, { every: 1 }] }), 'invalid phases[0].ticks[1].reqs: must be an array of requests'],
            [{ phases: [{ kind: 'sleep', sec: '1' }] }, 'invalid phases[0].sec: must be a non-negative number (seconds)'],
            //請求(steps 與 ticks 之位置)
            [ph({ steps: [[req(), 'x']] }), 'invalid phases[0].steps[0][1]: must be a request object'],
            [{ phases: [sleep, { kind: 'stay', sec: 2, ticks: [{ every: 1, reqs: [req(), req({ url: '' })] }] }] }, 'invalid phases[1].ticks[0].reqs[1].url: must be a non-empty string'],
            [one({ name: 'a b' }), `invalid ${at}.name: ${mName}`],
            [one({ name: 5 }), `invalid ${at}.name: ${mName}`],
            [one({ name: '__proto__' }), `invalid ${at}.name: ${mName}`],
            [one({ url: undefined }), `invalid ${at}.url: must be a non-empty string`],
            [one({ url: '' }), `invalid ${at}.url: must be a non-empty string`],
            [one({ url: 5 }), `invalid ${at}.url: must be a non-empty string`],
            [one({ method: '1GET' }), `invalid ${at}.method: must be a string of letters, digits, underscores or hyphens starting with a letter`],
            [one({ headers: 'x' }), `invalid ${at}.headers: must be an object`],
            [one({ body: 'x' }), `invalid ${at}.body: must be an object with ref, refPerVu or text`],
            [one({ body: { ref: 'nope' } }), `invalid ${at}.body.ref: must be a key of bodies`],
            [one({ body: { refPerVu: 'nope' } }), `invalid ${at}.body.refPerVu: must be a key of bodiesPerVu`],
            [one({ body: { text: 5 } }), `invalid ${at}.body.text: must be a string`],
            [one({ check: 'x' }), `invalid ${at}.check: must be an object`],
            [one({ check: { status: 200 } }), `invalid ${at}.check.status: must be a non-empty array of integers`],
            [one({ check: { status: [] } }), `invalid ${at}.check.status: must be a non-empty array of integers`],
            [one({ check: { header: { equals: 'v' } } }), `invalid ${at}.check.header: ${mHeader}`],
            [one({ check: { header: { name: '', equals: 'v' } } }), `invalid ${at}.check.header: ${mHeader}`],
            [one({ check: { header: { name: 1, equals: 'v' } } }), `invalid ${at}.check.header: ${mHeader}`],
            [one({ check: { header: new Q() } }), `invalid ${at}.check.header: ${mHeader}`],
            [one({ check: { header: { name: 'X-A' } } }), `invalid ${at}.check.header.equals: must be a string`],
            [one({ check: { json: {} } }), `invalid ${at}.check.json: must be an array`],
            [one({ check: { json: [{ equals: 1 }] } }), `invalid ${at}.check.json[0]: ${mPath}`],
            [one({ check: { json: [{ path: '', equals: 1 }] } }), `invalid ${at}.check.json[0]: ${mPath}`],
            [one({ check: { json: [{ path: 1, equals: 1 }] } }), `invalid ${at}.check.json[0]: ${mPath}`],
            [one({ check: { json: [new Q()] } }), `invalid ${at}.check.json[0]: ${mPath}`],
            [one({ check: { json: [{ path: 'a', equals: 1 }, { path: 'a' }] } }), `invalid ${at}.check.json[1].equals: ${mEquals}`],
        ]
        for (let [i, [sc, msg]] of cases.entries()) {
            //規則: 情境有誤即拋錯, 訊息為 invalid <位置>: must …(README〈情境〉, dspec V19)
            assert.equal(msgOf(sc), msg, `${i}`)
        }
    })

    it('情境內之物件欄位給類別實例即拒', function () {
        class H {
            constructor() {
                this.a = 'b'
            }
        }
        //規則: 物件判定採 isPlainObj
        assert.equal(msgOf({ bodies: new H(), phases: [{ kind: 'sleep', sec: 1 }] }), 'invalid bodies: must be an object')
        assert.equal(msgOf({ bodiesPerVu: new H(), phases: [{ kind: 'sleep', sec: 1 }] }), 'invalid bodiesPerVu: must be an object')
        assert.equal(msgOf(one({ body: new H() })), 'invalid phases[0].steps[0][0].body: must be an object with ref, refPerVu or text')
        assert.equal(msgOf(one({ check: new H() })), 'invalid phases[0].steps[0][0].check: must be an object')
        assert.equal(msgOf({ phases: [new H()] }), 'invalid phases[0]: must be an object')
        assert.equal(msgOf(Object.assign(new H(), { phases: [{ kind: 'sleep', sec: 1 }] })), 'invalid scenario: must be an object')
    })

})
