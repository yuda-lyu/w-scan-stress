//
// unit: 擷取之請求本體對應(src/capBody.mjs, 內部模組), 不需瀏覽器
//
// 對應規則(src/capBody.mjs 之說明, README 之〈擷取〉, sgud/rule/rulebook_process.md 之 R16):
//   頁面內之初始化腳本: 每份文件各執行一次, 編號於整次擷取內唯一; 只攔截二進位本體(Blob、ArrayBuffer、型別陣列), 攔截失敗不影響原請求之送出;
//   本體用完即刪: 取用後、請求失敗後、頁面關閉後、擷取結束後皆不留; 釋放後才到之本體直接丟棄
//
import { strict as assert } from 'assert'
import { initCapBody, genCapBodies } from '../src/capBody.mjs'


//genDoc, 模擬一份文件: 以替身之 XMLHttpRequest 執行初始化腳本, 回傳{ send, got, sent }, got為交回之[{ id, buf }], sent為原send收到之[{ headers, body }]
let genDoc = (opt = {}) => {
    let got = []
    let sent = []
    class Xhr {
        constructor() {
            this.headers = {}
        }

        setRequestHeader(k, v) {
            if (opt.failHeader) throw new Error('InvalidStateError')
            this.headers[k] = v
        }

        send(body) {
            sent.push({ headers: this.headers, body })
            return 'sent'
        }
    }
    let win = {
        __capBody: (id, b64) => got.push({ id, buf: Buffer.from(b64, 'base64') }),
    }
    let bak = Object.getOwnPropertyDescriptors({ XMLHttpRequest: globalThis.XMLHttpRequest, window: globalThis.window })
    globalThis.XMLHttpRequest = Xhr
    globalThis.window = win
    try {
        initCapBody()
    }
    finally {
        for (let k of ['XMLHttpRequest', 'window']) {
            if (bak[k].value === undefined) delete globalThis[k]
            else globalThis[k] = bak[k].value
        }
    }
    let send = async (body) => {
        globalThis.window = win
        try {
            let r = new Xhr().send(body)
            await new Promise((resolve) => setImmediate(resolve)) //Blob 之讀取為非同步
            return r
        }
        finally {
            delete globalThis.window
        }
    }
    return { send, got, sent }
}


describe('capBody: 頁面內之初始化腳本', function () {

    it('兩份文件各執行一次: 編號互不相同; 同一文件內依序相異', async function () {
        //規則: 各文件之前綴取自隨機數
        let a = genDoc()
        let b = genDoc()
        await a.send(new Uint8Array([1]))
        await b.send(new Uint8Array([2]))
        await a.send(new Uint8Array([3]))
        let ids = [...a.got, ...b.got].map((x) => x.id)
        //規則: 編號於整次擷取內唯一(各文件之第一個二進位請求不得同號)
        assert.equal(new Set(ids).size, 3, ids.join(','))
        //規則: 標頭 X-Cap-Id 與交回之編號一致, 供對應
        assert.deepStrictEqual(a.sent.map((s) => s.headers['X-Cap-Id']), a.got.map((x) => x.id))
        assert.deepStrictEqual([a.got[0].buf[0], a.got[1].buf[0], b.got[0].buf[0]], [1, 3, 2])
    })

    it('編號: 每份文件各取 16 位元組之隨機前綴(固定 32 位十六進位), 加自 1 起之序號', async function () {
        let bytes = [0, 1, 15, 16, 17, 31, 32, 127, 128, 200, 250, 251, 252, 253, 254, 255] //含須補 0 者
        let d
        globalThis.crypto.getRandomValues = (u8) => u8.map((v, i) => bytes[i])
        try {
            d = genDoc()
        }
        finally {
            delete globalThis.crypto.getRandomValues //刪去自有屬性, 回到原型之原函數
        }
        await d.send(new Uint8Array([1]))
        await d.send(new Uint8Array([2]))
        //規則: 編號為該文件之隨機前綴加序號
        let prefix = '00010f10111f207f80c8fafbfcfdfeff'
        assert.deepStrictEqual(d.got.map((x) => x.id), [`${prefix}-1`, `${prefix}-2`])
    })

    it('Blob、ArrayBuffer、型別陣列(含位移)、DataView: 交回之位元組與送出者相同', async function () {
        let d = genDoc()
        let ab = new Uint8Array([9, 1, 2, 3, 9]).buffer
        let want = [[1, 2], [9, 1, 2, 3, 9], [1, 2, 3], [2, 3]]
        let bodies = [new Blob([new Uint8Array([1, 2])]), ab, new Uint8Array(ab, 1, 3), new DataView(ab, 2, 2)]
        for (let body of bodies) assert.equal(await d.send(body), 'sent')
        assert.deepStrictEqual(d.got.map((x) => [...x.buf]), want)
        //規則: 標頭 X-Cap-Id 與交回之編號一致, 供對應(各型別皆然)
        assert.deepStrictEqual(d.got.map((x) => x.id), d.sent.map((s) => s.headers['X-Cap-Id']))
        assert.equal(new Set(d.got.map((x) => x.id)).size, bodies.length)
        //規則: 原請求照常送出原本體
        assert.ok(d.sent.every((s, i) => s.body === bodies[i]))
    })

    it('大於一次轉換上限之本體: 位元組完整', async function () {
        let d = genDoc()
        let u8 = Uint8Array.from({ length: 0x8000 * 2 + 7 }, (v, i) => i % 251)
        await d.send(u8)
        assert.equal(Buffer.compare(d.got[0].buf, Buffer.from(u8)), 0)
    })

    it('文字、null、無本體: 不攔截, 不加標頭', async function () {
        let d = genDoc()
        for (let body of ['text', null, undefined, { a: 1 }]) assert.equal(await d.send(body), 'sent')
        //規則: 只攔截二進位本體
        assert.deepStrictEqual(d.got, [])
        assert.deepStrictEqual(d.sent.map((s) => s.headers), [{}, {}, {}, {}])
    })

    it('加標頭失敗: 原請求仍送出, 不交回本體', async function () {
        let d = genDoc({ failHeader: true })
        //規則: 攔截失敗不影響網頁
        assert.equal(await d.send(new Uint8Array([1])), 'sent')
        assert.equal(d.sent.length, 1)
        assert.deepStrictEqual(d.got, [])
    })

})


describe('capBody: 本體之暫存表', function () {

    let b64 = (...a) => Buffer.from(a).toString('base64')
    let quick = { timeoutMs: 60, timeInterval: 5 }

    it('取用後釋放即刪: 連續多次大本體後表為空', async function () {
        let t = genCapBodies(quick)
        let big = Buffer.alloc(256 * 1024, 7).toString('base64')
        for (let i = 0; i < 200; i++) {
            t.push(`d-${i}`, big)
            t.claim(`d-${i}`)
            assert.equal((await t.take(`d-${i}`)).length, 256 * 1024)
            assert.equal(t.count(), 1)
            t.release(`d-${i}`)
            //規則: 取用後即刪除, 不隨請求數積存
            assert.equal(t.count(), 0)
        }
    })

    it('take: 等本體到達; 逾時回 null, 不拋錯', async function () {
        let t = genCapBodies(quick)
        t.claim('a')
        setTimeout(() => t.push('a', b64(5)), 15)
        assert.deepStrictEqual([...await t.take('a')], [5])
        //規則: 逾時未到者回 null
        assert.equal(await t.take('none'), null)
    })

    it('take: 本體一到即取得, 不等滿上限', async function () {
        let t = genCapBodies({ timeoutMs: 4000, timeInterval: 5 })
        let t0 = performance.now()
        t.push('a', b64(5))
        assert.deepStrictEqual([...await t.take('a')], [5])
        setTimeout(() => t.push('b', b64(6)), 15)
        assert.deepStrictEqual([...await t.take('b')], [6])
        //規則: 等本體到達而非固定等待(兩次皆取得時, 所費時間仍少於一次之上限)
        let used = performance.now() - t0
        assert.ok(used < 4000, String(used))
    })

    it('釋放後才到之本體: 直接丟棄, 不積存', function () {
        let t = genCapBodies(quick)
        t.claim('a')
        t.release('a')
        t.push('a', b64(1))
        assert.equal(t.count(), 0)
        //規則: 未曾認領者(請求失敗)之釋放亦同
        t.release('b')
        t.push('b', b64(1))
        assert.equal(t.count(), 0)
        //規則: 丟棄後該編號之紀錄一併刪除(再有同號者視為新的一筆)
        t.push('b', b64(1))
        assert.equal(t.count(), 1)
    })

    it('prune: 已釋放而本體始終未到者之紀錄一併刪除', function () {
        let t = genCapBodies(quick)
        t.claim('a')
        t.release('a')
        t.prune()
        //規則: 頁面關閉後不留該頁面之紀錄(再有同號者視為新的一筆, 由其後之 prune 或 close 清除)
        t.push('a', b64(1))
        assert.equal(t.count(), 1)
        t.prune()
        assert.equal(t.count(), 0)
    })

    it('prune: 只刪無人認領者, 處理中之請求仍取得本體', async function () {
        let t = genCapBodies(quick)
        t.push('a', b64(1))
        t.push('b', b64(2))
        t.claim('b')
        t.prune()
        //規則: 頁面關閉時釋放其餘
        assert.equal(t.count(), 1)
        assert.deepStrictEqual([...await t.take('b')], [2])
    })

    it('close: 清空且不再接收', function () {
        let t = genCapBodies(quick)
        t.push('a', b64(1))
        t.claim('a')
        t.close()
        assert.equal(t.count(), 0)
        t.push('c', b64(1))
        //規則: 擷取結束後不再留存任何本體
        assert.equal(t.count(), 0)
    })

    it('預設等待上限為 2 秒, 每 100 毫秒查一次', async function () {
        let t = genCapBodies()
        let every = []
        let ori = globalThis.setInterval
        globalThis.setInterval = (f, ms, ...rest) => {
            every.push(ms)
            return ori(f, ms, ...rest)
        }
        let t0 = performance.now()
        try {
            assert.equal(await t.take('none'), null)
        }
        finally {
            globalThis.setInterval = ori
        }
        let used = performance.now() - t0
        //規則: 最多等 2 秒(負載時只會更久, 故只斷言下界)
        assert.ok(used >= 1900, String(used))
        //規則: 預設每 100 毫秒查一次
        assert.ok(every.includes(100), String(every))
    })

})
