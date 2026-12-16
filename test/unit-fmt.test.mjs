//
// unit: 報告與對照共用之小函數(src/fmt.mjs, 內部模組)
//
// 對應規則(sgud/rule/rulebook.md 之 R20⑥、README 〈報告與對照〉): 毫秒值 1 秒以上以秒表示, 其餘以毫秒表示, 無值為 -; 欄位對齊以補空白
//
import { strict as assert } from 'assert'
import { g, ms, pad, padL } from '../src/fmt.mjs'


describe('fmt: 毫秒值之文字', function () {

    it('ms: 無值(null、undefined)為 -', function () {
        //規則: 無值以 - 表示(不是 0ms、不是 NaN)
        assert.equal(ms(null), '-')
        assert.equal(ms(undefined), '-')
    })

    it('ms: 不足 1 秒以整數毫秒表示, 1 秒(含)以上以秒(兩位小數)表示', function () {
        //規則: 0 為有效值(0ms), 非無值
        assert.equal(ms(0), '0ms')
        //規則: 不足 1000 之值四捨五入為整數毫秒
        assert.equal(ms(1), '1ms')
        assert.equal(ms(12.4), '12ms')
        assert.equal(ms(12.5), '13ms')
        assert.equal(ms(999), '999ms')
        assert.equal(ms(999.4), '999ms')
        //規則: 恰 1000 起以秒表示(含界線)
        assert.equal(ms(1000), '1.00s')
        assert.equal(ms(1001), '1.00s')
        assert.equal(ms(1234), '1.23s')
        assert.equal(ms(1999), '2.00s')
        assert.equal(ms(123456), '123.46s')
    })

    it('ms: 界線兩側之表示不同(999.5 以毫秒、1000 以秒)', function () {
        //規則: 判斷以原值(未四捨五入)比較 1000: 999.5 仍為毫秒表示(四捨五入為 1000ms), 不與 1.00s 混淆
        assert.equal(ms(999.5), '1000ms')
        assert.notEqual(ms(999.5), ms(1000))
    })

})


describe('fmt: 補空白與取彙總值', function () {

    it('pad、padL: 補空白至指定寬度(靠左、靠右), 數字輸入先轉字串, 超寬不截斷', function () {
        //規則: pad 靠左(右側補空白)、padL 靠右(左側補空白)
        assert.equal(pad('ab', 5), 'ab   ')
        assert.equal(padL('ab', 5), '   ab')
        assert.equal(pad(12, 5), '12   ')
        assert.equal(padL(12, 5), '   12')
        //規則: 超過寬度者不截斷
        assert.equal(pad('abcdef', 3), 'abcdef')
        assert.equal(padL('abcdef', 3), 'abcdef')
        //規則: 兩者互為鏡像(補在相反之一側), 寬度不同時可辨
        assert.notEqual(pad('x', 3), padL('x', 3))
    })

    it('g: 取彙總 metrics 中某指標之某統計值, 缺指標、缺 values 或缺統計為 null', function () {
        let m = { http_reqs: { values: { count: 7, rate: 0.5, zero: 0 } }, noValues: {} }
        //規則: 有值者原樣回傳(含 0)
        assert.equal(g(m, 'http_reqs', 'count'), 7)
        assert.equal(g(m, 'http_reqs', 'rate'), 0.5)
        assert.equal(g(m, 'http_reqs', 'zero'), 0)
        //規則: 缺指標、指標無 values 皆為 null(不拋錯)
        assert.equal(g(m, 'none', 'count'), null)
        assert.equal(g(m, 'noValues', 'count'), null)
        //規則: 有指標而缺該統計者為 undefined(原樣取值, 呼叫端以 || 0 或 ms() 處理)
        assert.equal(g(m, 'http_reqs', 'p(95)'), undefined)
    })

})
