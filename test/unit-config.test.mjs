//
// unit: 預設參數與 opt 之檢核整理(src/config.mjs 之 normOpt), 不需 k6、不需網路
//
// 對應規則(src/config.mjs 之說明, README 之〈Options〉):
//   預設: mode 為 level, levels 為 [10,25,50,75,100,150,200], ramp 30s, dur 3m, gap 30, batchPerHost 6, 安全閘同 GATE, label 由級距組成
//   mode 為 smoke 時 levels 固定為 [1]、label 預設 smoke, 給了之 levels 仍照同一規則檢核; mode 為其他值即拒
//   levels 為正整數(數字字串亦可)之非空陣列; ramp、dur、gate.timeout 為 k6 之時間格式; gap 為非負數; batchPerHost 為正整數;
//   gate 之門檻為非負數, 覆寫值併入預設, 未知之子鍵即拒; label 不含路徑分隔與檔名禁用字元, 未給而級距相接逾 100 字元時改用「首級-末級-級數」;
//   procPorts 之值為 1~65535 之整數, 鍵不得為 __proto__
//
import { strict as assert } from 'assert'
import { normOpt, DEFAULTS, GATE, RESERVED_METRICS, GATE_METRICS } from '../src/config.mjs'


describe('config: normOpt', function () {

    it('預設值', function () {
        let r = normOpt({})
        //規則: 預設值同DEFAULTS與GATE
        assert.deepEqual(r, {
            mode: 'level',
            levels: [10, 25, 50, 75, 100, 150, 200],
            ramp: '30s',
            dur: '3m',
            gap: 30,
            batchPerHost: 6,
            gate: GATE,
            label: '10-25-50-75-100-150-200',
            procPorts: {},
        })
        assert.deepEqual(r.levels, DEFAULTS.levels)
        //規則: 回傳之gate為複本, 改動不影響預設
        assert.notEqual(r.gate, GATE)
    })

    it('smoke: levels 固定為 [1]; 給了之 levels 仍照同一規則檢核, 合格者不使用; 其他 mode 值即拒', function () {
        //規則: smoke時levels固定為[1], label預設smoke; 合格之levels不使用(亦不進入預設標籤)
        for (let levels of [undefined, null, [10, 25], ['3']]) {
            let r = normOpt({ mode: 'smoke', levels })
            assert.deepEqual([r.mode, r.levels, r.label], ['smoke', [1], 'smoke'])
        }
        //規則: 給了而無效之levels, 於smoke時亦拒, 訊息與逐級時相同
        for (let levels of [[], [0], [0, 'x'], [1, 1], 'abc', 10, [1.5]]) {
            let msgs = ['smoke', 'level'].map((mode) => {
                try {
                    normOpt({ mode, levels })
                    return 'no error'
                }
                catch (err) {
                    return err.message
                }
            })
            assert.match(msgs[0], /^invalid opt\.levels(\[\d+\])?: must /, JSON.stringify(levels))
            assert.equal(msgs[0], msgs[1])
        }
        //規則: mode給了而非level、smoke即拒, 不得視為level
        assert.throws(() => normOpt({ mode: 'other' }), { message: 'invalid opt.mode: must be one of \'level\', \'smoke\'' })
    })

    it('levels: 數字字串轉為數字, 標籤由級距組成', function () {
        let r = normOpt({ levels: ['10', 25] })
        //規則: levels為正整數(數字字串亦可)
        assert.deepEqual([r.levels, r.label], [[10, 25], '10-25'])
        //規則: 非正整數、空陣列、非陣列、稀疏陣列之空位者拋錯並指出欄位
        for (let v of [[], [0], [1.5], ['x'], [''], [-1], 10, 'abc', [, 1], new Array(2)]) { // eslint-disable-line no-sparse-arrays
            assert.throws(() => normOpt({ levels: v }), /^Error: invalid opt\.levels(\[\d+\])?: must be a (non-empty array of positive integers|positive integer)$/, JSON.stringify(v))
        }
    })

    it('levels 不得重複(各級以人數命名輸出資料夾, 重複者會互相覆寫)', function () {
        //規則: 重複之級距拋錯(含數字與數字字串同值)
        for (let v of [[1, 1], [10, 25, 10], ['10', 10]]) {
            assert.throws(() => normOpt({ levels: v }), /^Error: invalid opt\.levels\[\d+\]: must not duplicate an earlier level$/, JSON.stringify(v))
        }
        //規則: 不要求遞增, 依給定順序逐級
        assert.deepEqual(normOpt({ levels: [50, 10] }).levels, [50, 10])
    })

    it('ramp、dur、gate.timeout: k6 之時間格式', function () {
        //規則: 數字加單位ns、us、µs、ms、s、m、h、d, 可連寫, 可為小數(以k6 v2.3.0之inspect實測: 接受1d、.5s、100us, 不接受1w、3x)
        for (let v of ['30s', '3m', '1m30s', '500ms', '1.5h', '.5s', '100us', '2µs', '1d', '2h45m', '10ns']) {
            let r = normOpt({ ramp: v, dur: v, gate: { timeout: v } })
            assert.deepEqual([r.ramp, r.dur, r.gate.timeout], [v, v, v])
        }
        //規則: 其他格式(含空字串)拋錯並指出欄位; undefined、null 才取預設
        assert.equal(normOpt({ ramp: undefined, dur: null }).ramp, DEFAULTS.ramp)
        assert.equal(normOpt({ ramp: undefined, dur: null }).dur, DEFAULTS.dur)
        //(裸數字 k6 視為毫秒, 易誤把秒當毫秒, 本套件要求帶單位; 整數部分超過 9 位者 k6 於初始化失敗)
        for (let v of ['', '30', '30 s', 's', '3x', '1w', 'abc', 5, '9999999999h']) {
            assert.throws(() => normOpt({ ramp: v }), /opt\.ramp/, String(v))
            assert.throws(() => normOpt({ dur: v }), /opt\.dur/, String(v))
            assert.throws(() => normOpt({ gate: { timeout: v } }), /opt\.gate\.timeout/, String(v))
        }
    })

    it('gap、batchPerHost', function () {
        //規則: gap為非負數(0與數字字串可)
        assert.equal(normOpt({ gap: 0 }).gap, 0)
        assert.equal(normOpt({ gap: '5' }).gap, 5)
        //規則: 空字串不當成0
        for (let v of [-1, 'x', Infinity, '', ' ']) {
            assert.throws(() => normOpt({ gap: v }), /opt\.gap/, JSON.stringify(v))
        }
        //規則: batchPerHost為正整數
        assert.equal(normOpt({ batchPerHost: '3' }).batchPerHost, 3)
        for (let v of [0, -1, 1.5, 'x', '']) {
            assert.throws(() => normOpt({ batchPerHost: v }), /opt\.batchPerHost/, JSON.stringify(v))
        }
        //規則: 未給(undefined、null)時取預設
        assert.equal(normOpt({}).batchPerHost, DEFAULTS.batchPerHost)
        assert.equal(normOpt({ batchPerHost: null }).batchPerHost, DEFAULTS.batchPerHost)
    })

    it('gate: 覆寫值併入預設, 門檻為非負數', function () {
        //規則: 覆寫值併入預設
        assert.deepEqual(normOpt({ gate: { p95Ms: 100 } }).gate, { ...GATE, p95Ms: 100 })
        assert.deepEqual(normOpt({ gate: { failRate: 0 } }).gate, { ...GATE, failRate: 0 })
        //規則: 門檻為非負數
        for (let k of ['failRate', 'appErrRate', 'p95Ms', 'nameP95Ms']) {
            for (let v of [-1, 'x', NaN, Infinity]) {
                assert.throws(() => normOpt({ gate: { [k]: v } }), new RegExp(`opt\\.gate\\.${k}`), `${k}=${v}`)
            }
        }
        //規則: gate須為物件
        assert.throws(() => normOpt({ gate: [] }), { message: 'invalid opt.gate: must be a readable object' })
        assert.throws(() => normOpt({ gate: 'x' }), { message: 'invalid opt.gate: must be a readable object' })
    })

    it('label: 不含路徑分隔與檔名禁用字元', function () {
        //規則: 中文、空白、點、底線皆可
        for (let v of ['壓測_v2', 'a b', 'a.b', 'a-1']) {
            assert.equal(normOpt({ label: v }).label, v)
        }
        //規則: 路徑分隔、檔名禁用字元與控制字元拋錯
        for (let v of ['a/b', 'a\\b', 'a:b', 'a*b', 'a?b', 'a"b', 'a<b', 'a>b', 'a|b', 'a\u0001b']) {
            assert.throws(() => normOpt({ label: v }), /opt\.label/, JSON.stringify(v))
        }
        //規則: 不得超過100字元(結果資料夾之路徑長度有上限, 過長者在取得session後才建立資料夾失敗)
        assert.equal(normOpt({ label: 'x'.repeat(100) }).label.length, 100)
        assert.throws(() => normOpt({ label: 'x'.repeat(101) }), /invalid opt\.label: must be at most 100 characters/)
    })

    it('label 未給: 級距相接, 逾 100 字元者改用「首級-末級-級數」; 結果恆在 label 之上限內', function () {
        //規則: 級距相接恰為100字元者維持相接(33個2位數加分隔為98字元, 末級改為4位數成100字元)
        let lv = [...new Array(32)].map((_, i) => i + 10)
        let at100 = [...lv, 1000]
        assert.equal(at100.join('-').length, 100)
        assert.equal(normOpt({ levels: at100 }).label, at100.join('-'))
        //規則: 101字元者改用「首級-末級-級數」
        let at101 = [...lv, 10000]
        assert.equal(at101.join('-').length, 101)
        assert.equal(normOpt({ levels: at101 }).label, '10-10000-33')
        //規則: 級數很多者亦同, 且所得標籤自己通過label之檢核
        let many = [...new Array(200)].map((_, i) => i + 1)
        let r = normOpt({ levels: many })
        assert.equal(r.label, '1-200-200')
        assert.equal(normOpt({ label: r.label }).label, r.label)
        //規則: 明給label者以所給為準
        assert.equal(normOpt({ levels: many, label: 'x' }).label, 'x')
    })

    it('fpPending: 給了而無效即拒(非字串、空字串、純空白、含 NUL)', function () {
        //規則: fpPending 為寫入目標, 非字串、空字串即拒(dspec §11;V19、V20, 不帶值)
        for (let v of [5, {}, [], true, '']) {
            assert.throws(() => normOpt({ fpPending: v }), /invalid opt\.fpPending: must be a non-empty string/, JSON.stringify(v))
        }
        //規則: 純空白(含全形空白)與含 NUL 者拒
        assert.throws(() => normOpt({ fpPending: '   ' }), /invalid opt\.fpPending: must be a non-blank string/)
        assert.throws(() => normOpt({ fpPending: '　' }), /invalid opt\.fpPending: must be a non-blank string/)
        assert.throws(() => normOpt({ fpPending: 'a\0b' }), /invalid opt\.fpPending: must not contain a NUL character/)
        //規則: 有效路徑與 null/undefined(視為未給)照常
        normOpt({ fpPending: './x/p.json' })
        normOpt({ fpPending: undefined })
        normOpt({ fpPending: null })
    })

    it('procPorts: 值為 1~65535 之整數', function () {
        assert.deepEqual(normOpt({ procPorts: { api: 8000, auth: 65535 } }).procPorts, { api: 8000, auth: 65535 })
        //規則: 值須為1~65535之整數, 錯誤訊息指出鍵名
        for (let v of [0, 65536, 1.5, '8000x', null]) {
            assert.throws(() => normOpt({ procPorts: { api: v } }), /opt\.procPorts\.api/, String(v))
        }
        assert.throws(() => normOpt({ procPorts: [] }), { message: 'invalid opt.procPorts: must be a readable object' })
    })

    it('數值類不收布林、十六進位寫法與包裝物件', function () {
        //規則: levels、gap、batchPerHost、gate 之門檻、procPorts 之值只收數字與十進位數字字串(true 不當 1, '0x10' 不當 16)
        for (let v of [[true], ['0x10'], ['0b11'], [new Number(5)]]) { // eslint-disable-line no-new-wrappers
            assert.throws(() => normOpt({ levels: v }), /invalid opt\.levels/, String(v))
        }
        assert.throws(() => normOpt({ gap: true }), /invalid opt\.gap: must be a non-negative number/)
        assert.throws(() => normOpt({ gap: '0x10' }), /invalid opt\.gap: must be a non-negative number/)
        assert.throws(() => normOpt({ batchPerHost: true }), /invalid opt\.batchPerHost: must be a positive integer/)
        assert.throws(() => normOpt({ batchPerHost: '0x6' }), /invalid opt\.batchPerHost: must be a positive integer/)
        assert.throws(() => normOpt({ gate: { p95Ms: '0x10' } }), /opt\.gate\.p95Ms/)
        assert.throws(() => normOpt({ gate: { failRate: true } }), /opt\.gate\.failRate/)
        assert.throws(() => normOpt({ procPorts: { api: '0x50' } }), /opt\.procPorts\.api/)
    })

    it('gap 超過計時器上限(秒×1000 > 2147483647): 視為未給, 取預設; 上限值本身照用', function () {
        //規則: 超出計時範圍之 gap 視為未給改用預設(dspec〈輸入參數之檢測機制〉K3), 不得使級間休息變為 1 毫秒
        assert.equal(normOpt({ gap: 1e10 }).gap, DEFAULTS.gap)
        assert.equal(normOpt({ gap: '2147484' }).gap, DEFAULTS.gap)
        assert.equal(normOpt({ gap: 2147483.647 }).gap, 2147483.647)
    })

    it('gate 之門檻與 procPorts 之值收數字字串, 轉為數字後使用', function () {
        //規則: 數字字串一經判為數字, 其後一律使用轉換後之數值(K4)
        let r = normOpt({ gate: { failRate: '0.1', appErrRate: ' 0 ', p95Ms: '100', nameP95Ms: '1e3' }, procPorts: { api: '8000', auth: ' 8001 ' } })
        assert.deepStrictEqual([r.gate.failRate, r.gate.appErrRate, r.gate.p95Ms, r.gate.nameP95Ms], [0.1, 0, 100, 1000])
        assert.deepStrictEqual(r.procPorts, { api: 8000, auth: 8001 })
    })

    it('label: 尾端為點或空白者拒收(Windows 會自資料夾名去除), 保留裝置名可(夾名前有時間)', function () {
        //規則: label 併入結果資料夾名<時間>_<標籤>, 組成之名須為合法之單一資料夾名
        for (let v of ['a.', 'a ', '.', '..']) {
            assert.throws(() => normOpt({ label: v }), /opt\.label/, JSON.stringify(v))
        }
        for (let v of ['CON', 'nul.txt', '.hidden', 'a b.c']) {
            assert.equal(normOpt({ label: v }).label, v)
        }
    })

    it('施壓相關之鍵讀取拋錯: 拒絕, 不改用預設', function () {
        //規則: 決定施壓內容、寫入目標之鍵讀取拋錯即拒絕
        for (let k of ['mode', 'levels', 'ramp', 'dur', 'gap', 'batchPerHost', 'gate', 'label', 'fpPending', 'procPorts']) {
            let o = {}
            Object.defineProperty(o, k, {
                enumerable: true,
                get() {
                    throw new Error('boom')
                },
            })
            assert.throws(() => normOpt(o), new RegExp(`invalid opt\\.${k}: must be`), k)
        }
    })

    it('檢核之值即使用之值: levels 元素只讀一次; ramp、dur 須為字串; procPorts 給 false 等拒收', function () {
        //規則: 檢核通過之值即其後使用之值(K4)
        let n = 0
        let a = [1]
        Object.defineProperty(a, 0, {
            enumerable: true,
            get: () => (n++ === 0 ? 3 : 0),
        })
        assert.deepStrictEqual(normOpt({ levels: a }).levels, [3])
        let t = {
            toString: () => '1s',
        }
        assert.throws(() => normOpt({ ramp: t }), /opt\.ramp/)
        assert.throws(() => normOpt({ dur: t }), /opt\.dur/)
        //規則: 只有 undefined、null 視為未給
        for (let v of [false, 0, '']) {
            assert.throws(() => normOpt({ procPorts: v }), /invalid opt\.procPorts: must be a readable object/, String(v))
        }
        assert.deepStrictEqual(normOpt({ procPorts: null }).procPorts, {})
    })

    it('gate、procPorts 給 Map 等非物件者拒收(不得靜默改用預設)', function () {
        //規則: gate、procPorts 須為物件
        assert.throws(() => normOpt({ gate: new Map([['p95Ms', 1]]) }), { message: 'invalid opt.gate: must be a readable object' })
        assert.throws(() => normOpt({ procPorts: new Map([['api', 8000]]) }), { message: 'invalid opt.procPorts: must be a readable object' })
    })

})


describe('config: 常數', function () {

    it('RESERVED_METRICS 含 k6 內建指標與 app_errors; GATE_METRICS 為三項安全閘', function () {
        //規則: timer不得與k6內建指標或app_errors同名
        for (let k of ['http_reqs', 'http_req_duration', 'iterations', 'vus', 'checks', 'app_errors']) {
            assert.ok(RESERVED_METRICS.includes(k), k)
        }
        //規則: 安全閘依據連線失敗比例、內容檢核失敗比例、全部請求之回應時間
        assert.deepEqual(GATE_METRICS, ['http_req_failed', 'app_errors', 'http_req_duration'])
    })

})


describe('config: normOpt 嚴格鍵 × 輸入形態', function () {

    const MODE = 'invalid opt.mode: must be one of \'level\', \'smoke\''
    const LEVELS = 'invalid opt.levels: must be a non-empty array of positive integers'
    const LEVEL = (i) => `invalid opt.levels[${i}]: must be a positive integer`
    const DUP = 'invalid opt.levels[1]: must not duplicate an earlier level'
    const DUR = 'must be a k6 duration string such as \'30s\', \'3m\' or \'1m30s\''
    const NUM = 'must be a non-negative number'
    const INT = 'invalid opt.batchPerHost: must be a positive integer'
    const PORT = 'invalid opt.procPorts.web: must be an integer from 1 to 65535'
    const LABEL = 'invalid opt.label: must be a single folder name without path separators, reserved characters, control characters or a trailing dot or space'

    //[鍵, 值併入 opt 之寫法, 自結果取值, 拒收之[值, 訊息], 收下之[值, 結果]]
    let rows = [
        ['mode', (v) => ({ mode: v }), (r) => r.mode,
            [['Smoke', MODE], ['smoke ', MODE], ['', MODE], [true, MODE], [1, MODE], ['ZZMARKER', MODE], [['smoke'], MODE]],
            [['level', 'level'], ['smoke', 'smoke'], [null, 'level'], [undefined, 'level']]],
        ['levels', (v) => ({ levels: v }), (r) => r.levels,
            [['ZZMARKER', LEVELS], ['10', LEVELS], [10, LEVELS], [[], LEVELS], [{}, LEVELS], [[0], LEVEL(0)], [[1, -1], LEVEL(1)], [[1.5], LEVEL(0)], [['ZZMARKER'], LEVEL(0)], [[null], LEVEL(0)], [[true], LEVEL(0)], [['0x10'], LEVEL(0)], [new Array(2), LEVEL(0)], [[5, 5], DUP], [[5, '5'], DUP]],
            [[['5', 7], [5, 7]], [null, DEFAULTS.levels], [undefined, DEFAULTS.levels]]],
        ['ramp', (v) => ({ ramp: v }), (r) => r.ramp,
            [['ZZMARKER', `invalid opt.ramp: ${DUR}`], ['30', `invalid opt.ramp: ${DUR}`], [30, `invalid opt.ramp: ${DUR}`], ['', `invalid opt.ramp: ${DUR}`], ['3x', `invalid opt.ramp: ${DUR}`]],
            [['1m30s', '1m30s'], [null, DEFAULTS.ramp], [undefined, DEFAULTS.ramp]]],
        ['dur', (v) => ({ dur: v }), (r) => r.dur,
            [['ZZMARKER', `invalid opt.dur: ${DUR}`], [3, `invalid opt.dur: ${DUR}`], ['', `invalid opt.dur: ${DUR}`]],
            [['2m', '2m'], [null, DEFAULTS.dur], [undefined, DEFAULTS.dur]]],
        ['gap', (v) => ({ gap: v }), (r) => r.gap,
            [['ZZMARKER', `invalid opt.gap: ${NUM}`], [-1, `invalid opt.gap: ${NUM}`], ['-1', `invalid opt.gap: ${NUM}`], ['', `invalid opt.gap: ${NUM}`], [true, `invalid opt.gap: ${NUM}`], [NaN, `invalid opt.gap: ${NUM}`], [{}, `invalid opt.gap: ${NUM}`]],
            [['1.5', 1.5], [0, 0], [2147483.647, 2147483.647], [2147483.648, DEFAULTS.gap], [1e12, DEFAULTS.gap], [null, DEFAULTS.gap], [undefined, DEFAULTS.gap]]],
        ['batchPerHost', (v) => ({ batchPerHost: v }), (r) => r.batchPerHost,
            [['ZZMARKER', INT], [0, INT], [-1, INT], [1.5, INT], ['', INT], [true, INT]],
            [['3', 3], [1, 1], [null, DEFAULTS.batchPerHost], [undefined, DEFAULTS.batchPerHost]]],
        ...['failRate', 'appErrRate', 'p95Ms', 'nameP95Ms'].map((k) => [`gate.${k}`, (v) => ({ gate: { [k]: v } }), (r) => r.gate[k],
            [['ZZMARKER', `invalid opt.gate.${k}: ${NUM}`], [-1, `invalid opt.gate.${k}: ${NUM}`], ['', `invalid opt.gate.${k}: ${NUM}`], [true, `invalid opt.gate.${k}: ${NUM}`]],
            [['0.5', 0.5], [0, 0], [null, GATE[k]], [undefined, GATE[k]]]]),
        ['gate.timeout', (v) => ({ gate: { timeout: v } }), (r) => r.gate.timeout,
            [['ZZMARKER', `invalid opt.gate.timeout: ${DUR}`], [60, `invalid opt.gate.timeout: ${DUR}`], ['', `invalid opt.gate.timeout: ${DUR}`]],
            [['5s', '5s'], [null, GATE.timeout], [undefined, GATE.timeout]]],
        ['gate', (v) => ({ gate: v }), (r) => r.gate,
            [['ZZMARKER', 'invalid opt.gate: must be a readable object'], [1, 'invalid opt.gate: must be a readable object'], [[], 'invalid opt.gate: must be a readable object'], [new Map(), 'invalid opt.gate: must be a readable object']],
            [[{}, GATE], [null, GATE], [undefined, GATE]]],
        ['label', (v) => ({ mode: 'smoke', label: v }), (r) => r.label,
            [[1, 'invalid opt.label: must be a string'], [{}, 'invalid opt.label: must be a string'], ['ZZMARKER/x', LABEL], ['a'.repeat(101), 'invalid opt.label: must be at most 100 characters']],
            [['30', '30'], ['a'.repeat(100), 'a'.repeat(100)], ['', 'smoke'], [null, 'smoke'], [undefined, 'smoke']]],
        ['fpPending', (v) => ({ fpPending: v }), () => 'ok',
            [[1, 'invalid opt.fpPending'], ['', 'invalid opt.fpPending'], ['   ', 'invalid opt.fpPending'], ['ZZMARKER\u0000x', 'invalid opt.fpPending']],
            [['30', 'ok'], [null, 'ok'], [undefined, 'ok']]],
        ['procPorts', (v) => ({ procPorts: v }), (r) => r.procPorts,
            [['ZZMARKER', 'invalid opt.procPorts: must be a readable object'], [8090, 'invalid opt.procPorts: must be a readable object'], [[8090], 'invalid opt.procPorts: must be a readable object']],
            [[{}, {}], [null, {}], [undefined, {}]]],
        ['procPorts.web', (v) => ({ procPorts: { web: v } }), (r) => r.procPorts.web,
            [['ZZMARKER', PORT], [0, PORT], [65536, PORT], [1.5, PORT], ['', PORT], [null, PORT], [undefined, PORT]],
            [['8090', 8090], [1, 1], [65535, 65535]]],
    ]

    let msgOf = (opt) => {
        try {
            normOpt(opt)
        }
        catch (err) {
            return err.message
        }
        return ''
    }

    for (let [key, wrap, get, bad, good] of rows) {
        it(`${key}: 無效值以固定訊息拒收(不帶值), 有效值與未給照收`, function () {
            for (let [v, msg] of bad) {
                let m = msgOf(wrap(v))
                //規則: 決定施壓內容、寫入目標與執行方式之鍵給了而無效即拒(rulebook R03); 訊息為 invalid opt.<鍵>: must be …, 不帶傳入之值(dspec V19、V20)
                if (key === 'fpPending') assert.match(m, /^invalid opt\.fpPending: must (be|not contain) /, String(v))
                else assert.equal(m, msg, `${key} ${String(v)}`)
                assert.ok(!m.includes('ZZMARKER'), m)
            }
            for (let [v, want] of good) {
                //規則: 未給(undefined、null)取預設; 數字字串收下並轉為數字
                assert.deepStrictEqual(get(normOpt(wrap(v))), want, `${key} ${String(v)}`)
            }
        })
    }

    it('各鍵讀取拋錯即拒(固定訊息, 不帶原訊息)', function () {
        let thrower = (o, k) => Object.defineProperty(o, k, {
            enumerable: true,
            get() {
                throw new Error('ZZMARKER')
            },
        })
        let cases = [
            ...['mode', 'levels', 'ramp', 'dur', 'gap', 'batchPerHost', 'gate', 'label', 'fpPending', 'procPorts'].map((k) => [k, thrower({}, k), k]),
            ...['failRate', 'appErrRate', 'p95Ms', 'nameP95Ms', 'timeout'].map((k) => [`gate.${k}`, { gate: thrower({}, k) }, `gate.${k}`]),
            ['procPorts.web', { procPorts: thrower({}, 'web') }, 'procPorts'],
        ]
        for (let [label, opt, name] of cases) {
            let m = msgOf(opt)
            //規則: 讀取拋錯視為無效, 以參數名定位, 不外洩原訊息
            assert.ok(m.startsWith(`invalid opt.${name}: must be `), `${label}: ${m}`)
            assert.ok(!m.includes('ZZMARKER'), m)
        }
        //規則: gate 之未知子鍵不讀其值即拒(讀取拋錯者亦同一訊息)
        assert.equal(msgOf({ gate: thrower({}, 'other') }), 'invalid opt.gate: must only have keys failRate, appErrRate, p95Ms, timeout, nameP95Ms (unknown key: other)')
    })

    it('繼承之鍵不生效(只讀自有屬性)', function () {
        let base = normOpt({})
        let keys = ['mode', 'levels', 'ramp', 'dur', 'gap', 'batchPerHost', 'gate', 'label', 'fpPending', 'procPorts', 'failRate', 'appErrRate', 'p95Ms', 'nameP95Ms', 'timeout']
        for (let k of keys) {
            Object.defineProperty(Object.prototype, k, { value: 'ZZMARKER', configurable: true, writable: true }) // eslint-disable-line no-extend-native
        }
        let r
        let rGate
        try {
            r = normOpt({})
            rGate = normOpt({ gate: {} })
        }
        finally {
            for (let k of keys) delete Object.prototype[k]
        }
        //規則: 只讀自有屬性(原型鏈上之值視為未給)
        assert.deepStrictEqual(r, base)
        assert.deepStrictEqual(rGate, base)
    })

    it('gate: 未知之子鍵即拒(列出可用鍵名, 鍵名為識別字者附於訊息尾, 不帶值), 結果之鍵序同 GATE(meta.json 之格式)', function () {
        //規則: 有效設定之結果檔格式不變: gate 寫入 meta.json 之鍵序為 GATE 之鍵序
        assert.deepStrictEqual(Object.keys(normOpt({}).gate), Object.keys(GATE))
        assert.deepStrictEqual(Object.keys(normOpt({ gate: { p95Ms: 1, failRate: 0.1 } }).gate), Object.keys(GATE))
        //規則: 未知之子鍵(如打錯之鍵名)即拒, 不得靜默改用預設門檻; 訊息為固定詞彙(V19、V20), 尾附識別字形之鍵名(不逾 32 字元)
        let base = 'invalid opt.gate: must only have keys failRate, appErrRate, p95Ms, timeout, nameP95Ms'
        for (let gate of [{ failrate: 0 }, { failRate: 0.1, other: 1 }, { ZZMARKER: undefined }, { p95MS: null }, { 'constructor': 1 }, { debug: true }, { funLog: () => {} }]) {
            let key = Object.keys(gate).find((k) => !Object.keys(GATE).includes(k))
            assert.equal(msgOf({ gate }), `${base} (unknown key: ${key})`)
        }
        //規則: 非識別字或過長之鍵名不回顯
        for (let gate of [{ 'a b': 1 }, { 'C:\\x': 1 }, { ['k'.repeat(33)]: 1 }]) {
            assert.equal(msgOf({ gate }), base)
        }
        //規則: 列出之可用鍵名即 GATE 之全部鍵
        assert.deepStrictEqual(msgOf({ gate: { x: 1 } }).replace(/^.*keys /, '').replace(/ \(unknown key: x\)$/, '').split(', '), Object.keys(GATE))
        //規則: 已知子鍵給undefined、null者視為未給, 取預設
        assert.deepStrictEqual(normOpt({ gate: { failRate: undefined, timeout: null } }).gate, GATE)
    })

    it('procPorts 之鍵: __proto__ 即拒, 其餘(如 constructor、toString)照常收', function () {
        //規則: 名為 __proto__ 之自有鍵於入口即拒(固定訊息, 不帶值)
        assert.equal(msgOf({ procPorts: JSON.parse('{"__proto__":8090,"web":8091}') }), 'invalid opt.procPorts: must not have a key named __proto__')
        //規則: 其餘鍵名不受限
        let r = normOpt({ procPorts: { constructor: 8090, toString: '8091', hasOwnProperty: 8092 } })
        assert.deepStrictEqual(Object.entries(r.procPorts), [['constructor', 8090], ['toString', 8091], ['hasOwnProperty', 8092]])
    })

    it('未給之鍵取預設而不發警告(opt.debug 亦然)', function () {
        let logs = []
        //規則: undefined、null 視為未給, 不是無效值, 不警告
        normOpt({ debug: true, funLog: (m) => logs.push(m), gap: null })
        normOpt({ debug: true, funLog: (m) => logs.push(m) })
        assert.deepStrictEqual(logs, [])
    })

    it('gate、procPorts 之類別實例不收(須為一般物件)', function () {
        class G {
            constructor() {
                this.failRate = 0.5
            }
        }
        class P {
            constructor() {
                this.web = 8090
            }
        }
        //規則: 物件判定採 isPlainObj, 類別實例不收
        assert.equal(msgOf({ gate: new G() }), 'invalid opt.gate: must be a readable object')
        assert.equal(msgOf({ procPorts: new P() }), 'invalid opt.procPorts: must be a readable object')
        //規則: 無原型之物件仍為一般物件
        assert.equal(normOpt({ gate: Object.assign(Object.create(null), { failRate: 0.5 }) }).gate.failRate, 0.5)
    })

})
