//
// unit: 報告與對照共用之小函數(src/fmt.mjs, 內部模組)
//
// 對應規則(sgud/rule/rulebook.md 之 R20⑥、README 〈報告與對照〉): 毫秒值 1 秒以上以秒表示, 其餘以毫秒表示, 無值為 -; 欄位對齊以補空白
//
import { strict as assert } from 'assert'
import { own, isNum, objOf, labelOf, thsOf, g, ms, pad, padL } from '../src/fmt.mjs'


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
        //規則: 有指標而缺該統計者亦為 null
        assert.equal(g(m, 'http_reqs', 'p(95)'), null)
    })

    it('g: 各層形狀不符(彙總為外來檔案)或非有限數字者為 null, 不拋錯; 只看自有鍵', function () {
        //規則: 逐層取值, 任一層不是物件即為無值
        for (let m of [{ a: null }, { a: 5 }, { a: [] }, { a: { values: null } }, { a: { values: 'x' } }, { a: { values: [1] } }, null, undefined, 'x']) {
            assert.equal(g(m, 'a', 'count'), null, JSON.stringify(m))
        }
        //規則: 非有限數字(字串、物件、布林)不作為數值使用
        for (let v of ['7', {}, true, null, NaN, Infinity]) assert.equal(g({ a: { values: { count: v } } }, 'a', 'count'), null, String(v))
        //規則: 不讀繼承之成員
        assert.equal(g({}, 'constructor', 'length'), null)
        assert.equal(g({ a: { values: {} } }, 'a', 'constructor'), null)
    })

    it('thsOf: 門檻結果 [式, 結果] 之陣列, 形狀不符者不列', function () {
        let ok = { ok: true }
        //規則: 依原順序列出; 無門檻、形狀不符者為空陣列
        assert.deepStrictEqual(thsOf({ a: { thresholds: { 'p<1': ok, 'p<2': null, 'p<3': 5 } } }, 'a'), [['p<1', ok]])
        for (let m of [{}, { a: null }, { a: {} }, { a: { thresholds: null } }, { a: { thresholds: 'xy' } }, { a: { thresholds: [ok] } }]) {
            assert.deepStrictEqual(thsOf(m, 'a'), [], JSON.stringify(m))
        }
        assert.deepStrictEqual(thsOf({}, 'constructor'), [])
    })

    it('labelOf: 顯示名稱只取自有鍵之文字或數字, 其餘為空字串', function () {
        //規則: 未給、繼承之成員、非文字者皆視為未給
        let lb = { a: '甲', n: 5, n0: 0, neg: -1, z: '', o: { x: 1 }, r: ['x'], u: null, b: true, f: false, nan: NaN }
        assert.deepStrictEqual(['a', 'n', 'neg', 'z', 'o', 'r', 'u', 'b', 'f', 'nan', 'none', 'constructor'].map((k) => labelOf(lb, k)), ['甲', '5', '-1', '', '', '', '', '', '', '', '', ''])
        //規則: 數字 0 為有效之顯示名稱
        assert.equal(labelOf(lb, 'n0'), '0')
        for (let v of [null, undefined, 5, []]) assert.equal(labelOf(v, 'a'), '', String(v))
    })

    it('own、isNum、objOf: 只取自有鍵; 有限數字; 非一般物件為空物件', function () {
        //規則: 以外來文字為鍵查表者只取自有鍵, 不讀 toString 等繼承之成員; o 非物件不拋錯
        assert.deepStrictEqual([own({ a: 1 }, 'a'), own({ a: 1 }, 'b'), own({}, 'toString'), own(null, 'a'), own(undefined, 'a')], [1, undefined, undefined, undefined, undefined])
        assert.equal(own({ toString: 'x' }, 'toString'), 'x')
        assert.deepStrictEqual([0, -1.5, '1', NaN, Infinity, null].map(isNum), [true, true, false, false, false, false])
        let o = { a: 1 }
        assert.equal(objOf(o), o)
        assert.deepStrictEqual([null, undefined, [1], 'x', 5].map(objOf), [{}, {}, {}, {}, {}])
    })

})
