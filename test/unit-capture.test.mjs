//
// unit: 以瀏覽器擷取網頁之請求(src/capture.mjs), 以示範服務(test/tools/demoServer.mjs, 埠 8092)之示範網頁為對象
//
// 對應規則(src/capture.mjs 之說明, README 之〈擷取〉):
//   依序執行 steps, 每步為一個階段(S1_<名稱>、S2_<名稱>…), 期間完成之請求記入該階段; prepare 於開始前執行(注入登入狀態);
//   只記錄 origins 內之來源; 依 classify 分類, 'static' 只計數、'' 不記錄、其餘逐筆記錄(預設 XHR 與 fetch 為 'api');
//   XMLHttpRequest 送出之二進位本體(Blob)經攔截後交 decode 解讀, decode 之回傳併入紀錄; 網址之查詢參數名含 token 等者遮蔽為 <masked>;
//   擷取結果存於 fpOut; 步驟失敗時印出訊息並繼續後續步驟, 失敗之階段記於 failedSteps; 給 fpBase 則與上次比對各階段之請求(以 keyOf 取鍵、skip 者不比對);
//   給 launchBrowser 則以其回傳之瀏覽器擷取, 結束時關閉之;
//   請求歸屬於其完成當下之階段(不因處理延遲而移到下一階段); 事件處理之錯誤不成為未處理之 rejection, 收尾時以原錯誤 reject 並關閉瀏覽器;
//   收尾時排空事件工作(等待期間才完成之請求不遺漏); fpBase 與 fpOut 為同一檔案時先讀取上次結果再覆寫(以假瀏覽器驗證, 不需瀏覽器);
//   預設啟動點經 w-playwright 之 launchChromium(以 setBrowserTypeForTest 之替身斷言送出之選項含守門參數, 不啟動瀏覽器; 缺檔之失敗為帶 code 之錯誤);
//   注入 launchBrowser 者不呼叫 w-playwright(注入者須自行注入 wpw.launchChromium)
//   (「實擷」需受管之 headless shell: 未安裝時先執行 await wpw.ensureChromium(); 本檔不啟動真 Chrome、Edge 或完整 Chromium)
//
import { strict as assert } from 'assert'
import { EventEmitter } from 'events'
import fs from 'fs'
import path from 'path'
import wpw from 'w-playwright'
import capture, { diffCapture, maskUrlDef } from '../src/capture.mjs'
import startDemoServer from './tools/demoServer.mjs'


describe('capture: maskUrlDef、diffCapture', function () {

    it('maskUrlDef: 查詢參數名含 token、key、secret、password、auth 者遮蔽', function () {
        //規則: 查詢參數名含token、key、secret、password、auth者改為<masked>
        assert.equal(maskUrlDef(new URL('http://a/b?token=x&apiKey=y&n=1&Authorization=z')), '/b?token=<masked>&apiKey=<masked>&n=1&Authorization=<masked>')
        assert.equal(maskUrlDef(new URL('http://a/b')), '/b')
    })

    it('diffCapture: 階段以序號比對, skip 者不比對', function () {
        let base = [{ stage: 'S1_首頁', path: '/a' }, { stage: 'S2_甲', path: '/b' }, { stage: 'S2_甲', path: '/poll' }]
        let now = [{ stage: 'S1_進入', path: '/a' }, { stage: 'S2_甲', path: '/c' }, { stage: 'S3_乙', path: '/poll' }]
        let r = diffCapture(base, now, { skip: (q) => q.path === '/poll' })
        //規則: 階段以序號(S1、S2…)比對, 名稱不同不影響
        assert.deepEqual(r, { nBase: 2, nNow: 2, added: ['S2 | /c'], removed: ['S2 | /b'] })
        //規則: keyOf 預設取 func 或 path
        assert.deepEqual(diffCapture([{ stage: 'S1', func: 'f', path: '/main' }], [{ stage: 'S1', func: 'g', path: '/main' }]).added, ['S1 | g'])
    })

})


describe('capture: 實擷', function () {
    this.timeout(120000)

    let fd = path.resolve('./test/_tmp/capture')
    let demo
    let token

    before(async function () {
        fs.rmSync(fd, { recursive: true, force: true })
        demo = await startDemoServer({ port: 8092 })
        let res = await fetch(`${demo.url}/api/login`, { method: 'POST', body: JSON.stringify({ account: 'demo', password: 'demo-pass' }) })
        token = (await res.json()).msg.token
    })

    after(async function () {
        await demo.close()
        fs.rmSync(fd, { recursive: true, force: true })
        assert.ok(!fs.existsSync(fd))
    })

    it('依步驟擷取, 攔截二進位本體交 decode, 遮蔽網址之令牌, 與上次比對', async function () {
        let fpOut = path.join(fd, 'cap.json')
        let fpBase = path.join(fd, 'cap_base.json')
        fs.mkdirSync(fd, { recursive: true })
        fs.writeFileSync(fpBase, JSON.stringify({ reqs: [{ stage: 'S1_x', path: '/api/query' }, { stage: 'S1_x', path: '/api/old' }] }), 'utf8')
        let decoded = []
        let r = await capture(fpOut, {
            url: demo.url,
            //規則: prepare 於開始前執行(注入登入狀態)
            prepare: async ({ page, url }) => {
                await page.goto(`${url}/api/none`).catch(() => {})
                await page.evaluate((t) => localStorage.setItem('demo:token', t), token)
            },
            steps: [
                { name: '進入', run: ({ page, url }) => page.goto(url), waitMs: 1500 },
                { name: '輪詢', run: ({ page }) => page.evaluate((t) => fetch('/api/poll', { headers: { Authorization: 'Bearer ' + t } }), token), waitMs: 500 },
            ],
            classify: ({ url, resourceType }) => {
                if (url.pathname === '/api/none') return '' //規則: '' 不記錄
                return (resourceType === 'xhr' || resourceType === 'fetch') ? 'api' : 'static'
            },
            decode: ({ method, url, reqBody, resBody }) => {
                decoded.push(url.pathname)
                if (url.pathname !== '/api/query') return {}
                return { func: 'query', nIn: [...reqBody].join(','), out: JSON.parse(resBody.toString('utf8')).msg.bytes }
            },
            fpBase,
            diff: { keyOf: (q) => q.path.split('?')[0] },
        })

        let j = JSON.parse(fs.readFileSync(fpOut, 'utf8'))
        let rq = (p) => j.reqs.find((q) => q.path.startsWith(p))
        //規則: 擷取結果存於fpOut
        assert.equal(r.fpOut, fpOut)
        //規則: 全部步驟成功者failedSteps為空陣列(回傳與fpOut皆有)
        assert.deepEqual(r.failedSteps, [])
        assert.deepEqual(j.failedSteps, [])
        assert.equal(r.nReqs, j.reqs.length)
        //規則: 每步為一個階段, 期間完成之請求記入該階段
        assert.deepEqual(j.reqs.map((q) => `${q.stage} ${q.method} ${q.path.split('?')[0]}`).sort(), ['S1_進入 GET /api/list', 'S1_進入 POST /api/query', 'S2_輪詢 GET /api/poll'])
        //規則: XMLHttpRequest之二進位本體(Blob)經攔截後交decode解讀, decode之回傳併入紀錄
        assert.deepEqual([rq('/api/query').func, rq('/api/query').nIn, rq('/api/query').out, rq('/api/query').reqBytes], ['query', '1,2,3,4,5', 5, 5])
        //規則: 預設XHR與fetch為api
        assert.equal(rq('/api/list').svc, 'api')
        assert.equal(rq('/api/list').status, 200)
        //規則: 網址之查詢參數名含token者遮蔽
        assert.equal(rq('/api/list').path, '/api/list?token=<masked>')
        //規則: 'static'只計數(示範網頁本身)
        assert.ok(r.nStatic['S1_進入'] >= 1, JSON.stringify(r.nStatic))
        //規則: ''不記錄(亦不交decode)
        assert.ok(!decoded.includes('/api/none'))
        //規則: 擷取結果不含令牌
        assert.ok(!fs.readFileSync(fpOut, 'utf8').includes(token))
        //規則: 與上次比對各階段之請求(以keyOf取鍵)
        assert.deepEqual(r.diff.added.sort(), ['S1 | /api/list', 'S2 | /api/poll'])
        assert.deepEqual(r.diff.removed, ['S1 | /api/old'])
    })

    it('步驟失敗: 繼續後續步驟, 失敗之階段記於 failedSteps(不被吞掉)', async function () {
        let logs = []
        let log0 = console.log
        console.log = (m) => logs.push(String(m))
        let r
        try {
            r = await capture(path.join(fd, 'cap_fail.json'), {
                url: demo.url,
                steps: [
                    { name: '進入', run: ({ page, url }) => page.goto(url), waitMs: 500 },
                    {
                        name: '壞',
                        run: () => {
                            throw new Error('boom')
                        },
                    },
                    { name: '輪詢', run: ({ page }) => page.evaluate(() => fetch('/api/poll')), waitMs: 500 },
                ],
            })
        }
        finally {
            console.log = log0
        }
        //規則: 步驟失敗時繼續後續步驟, 失敗之階段記於failedSteps(回傳與fpOut皆有), 並印出訊息
        assert.deepEqual(r.failedSteps, ['S2_壞'])
        let j = JSON.parse(fs.readFileSync(r.fpOut, 'utf8'))
        assert.deepEqual(j.failedSteps, ['S2_壞'])
        assert.ok(j.reqs.some((q) => q.stage === 'S3_輪詢' && q.path === '/api/poll'), JSON.stringify(j.reqs))
        assert.ok(logs.some((s) => s.includes('步驟[S2_壞]失敗: boom')), logs.join('\n'))
    })

    it('launchBrowser 注入: 以其回傳之瀏覽器擷取, 結束時關閉之', async function () {
        let browser = null
        let r = await capture(path.join(fd, 'cap_launch.json'), {
            url: demo.url,
            //規則: 給予 launchBrowser 則以其回傳之瀏覽器擷取
            launchBrowser: async () => {
                browser = await wpw.launchChromium()
                return browser
            },
            //規則: 未給 steps 時預設開啟 opt.url(此處縮短等待)
            steps: [{ name: 'entry', run: ({ page, url }) => page.goto(url), waitMs: 1000 }],
        })
        assert.ok(browser)
        //規則: 擷取結束時關閉之
        assert.equal(browser.isConnected(), false)
        //規則: 預設 XHR 與 fetch 為 api(示範網頁發出 2 個, 未注入令牌而回 401 亦記錄)
        assert.deepEqual(JSON.parse(fs.readFileSync(r.fpOut, 'utf8')).reqs.map((q) => `${q.svc} ${q.status} ${q.path}`).sort(), ['api 401 /api/list?token=<masked>', 'api 401 /api/query'])
    })

})


describe('capture: 事件處理(假瀏覽器, 不需 playwright 之瀏覽器)', function () {
    this.timeout(30000)

    let fd = path.resolve('./test/_tmp/capture_fake')
    let sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    let U = 'http://127.0.0.1:8099'

    before(function () {
        fs.rmSync(fd, { recursive: true, force: true })
        fs.mkdirSync(fd, { recursive: true })
    })

    after(function () {
        fs.rmSync(fd, { recursive: true, force: true })
        assert.ok(!fs.existsSync(fd))
    })

    //fakeBrowser, 只實作 capture 用到之介面; page 為 EventEmitter, 以 emit('requestfinished', req) 模擬請求完成
    let fakeBrowser = () => {
        let page = new EventEmitter()
        page.exposeFunction = async () => {}
        page.addInitScript = async () => {}
        page.waitForTimeout = (ms) => sleep(ms)
        let browser = {
            closed: false,
            newContext: async () => ({ newPage: async () => page }),
            close: async () => {
                browser.closed = true
            },
        }
        return { browser, page }
    }

    //fakeReq, 回應延遲 delayMs 毫秒
    let fakeReq = (p, delayMs = 0) => ({
        url: () => `${U}${p}`,
        resourceType: () => 'xhr',
        response: async () => {
            await sleep(delayMs)
            return { status: () => 200, body: async () => Buffer.from('ok'), headers: () => ({}) }
        },
        headers: () => ({}),
        postDataBuffer: () => null,
        timing: () => ({ responseEnd: 5, requestStart: 1 }),
        method: () => 'GET',
    })

    it('請求歸屬於其完成當下之階段, 不因處理延遲而移到下一階段', async function () {
        let { browser, page } = fakeBrowser()
        let r = await capture(path.join(fd, 'stage.json'), {
            url: U,
            launchBrowser: async () => browser,
            steps: [
                {
                    name: 'first',
                    run: () => {
                        page.emit('requestfinished', fakeReq('/a', 300)) //回應 300ms 後才處理完, 此時流程已進入第 2 階段
                    },
                },
                { name: 'second', run: () => {}, waitMs: 500 },
            ],
        })
        //規則: 請求完成當下屬於第1階段者記入第1階段(階段於事件發生當下擷取, 不在之後的 await 才讀取)
        let j = JSON.parse(fs.readFileSync(r.fpOut, 'utf8'))
        assert.deepEqual(j.reqs.map((q) => `${q.stage} ${q.path}`), ['S1_first /a'])
    })

    it('事件處理拋錯: 不成為未處理之 rejection, 收尾時以原錯誤 reject 並關閉瀏覽器', async function () {
        let { browser, page } = fakeBrowser()
        let unhandled = []
        let h = (reason) => unhandled.push(reason)
        let listeners = process.listeners('unhandledRejection')
        process.removeAllListeners('unhandledRejection') //暫時移除 mocha 之處理, 以觀察是否有未處理之 rejection
        process.on('unhandledRejection', h)
        let err
        try {
            err = await capture(path.join(fd, 'err.json'), {
                url: U,
                launchBrowser: async () => browser,
                classify: () => {
                    throw new Error('classifier failed')
                },
                steps: [{
                    name: 'one',
                    run: () => {
                        page.emit('requestfinished', fakeReq('/a'))
                    },
                    waitMs: 300,
                }],
            }).then(() => null, (e) => e)
            await sleep(50)
        }
        finally {
            process.removeListener('unhandledRejection', h)
            for (let l of listeners) process.on('unhandledRejection', l)
        }
        //規則: 事件處理之錯誤於建立工作當下即接上處理(收尾統一拋出), 不留下暫時未被處理之rejected Promise
        assert.deepEqual(unhandled.map((e) => e.message), [])
        assert.ok(err && /classifier failed/.test(err.message), String(err))
        //規則: 失敗時仍關閉瀏覽器
        assert.equal(browser.closed, true)
    })

    it('收尾時排空事件工作: 等待期間才完成之請求不遺漏', async function () {
        let { browser, page } = fakeBrowser()
        let r = await capture(path.join(fd, 'drain.json'), {
            url: U,
            launchBrowser: async () => browser,
            steps: [{
                name: 'one',
                run: () => {
                    page.emit('requestfinished', fakeReq('/a', 300)) //約 300ms 處理完
                    setTimeout(() => page.emit('requestfinished', fakeReq('/b', 300)), 200) //於 A 處理期間才完成, 約 500ms 處理完
                },
            }],
        })
        //規則: 收尾時重複等待直到事件工作不再增加, 之後才存檔與關閉瀏覽器
        assert.equal(r.nReqs, 2)
        assert.deepEqual(JSON.parse(fs.readFileSync(r.fpOut, 'utf8')).reqs.map((q) => q.path).sort(), ['/a', '/b'])
        assert.equal(browser.closed, true)
    })

    it('fpBase 與 fpOut 為同一檔案: 先讀取上次結果再覆寫, 比對不落空', async function () {
        let fp = path.join(fd, 'same.json')
        fs.writeFileSync(fp, JSON.stringify({ reqs: [{ stage: 'S1_one', path: '/old' }] }), 'utf8')
        let { browser, page } = fakeBrowser()
        let r = await capture(fp, {
            url: U,
            launchBrowser: async () => browser,
            steps: [{
                name: 'one',
                run: () => {
                    page.emit('requestfinished', fakeReq('/new'))
                },
                waitMs: 100,
            }],
            fpBase: fp,
        })
        //規則: 上次之結果須在寫入fpOut之前讀取; 同一檔案時不得先覆寫而與自己比對
        assert.deepEqual(r.diff.added, ['S1 | /new'])
        assert.deepEqual(r.diff.removed, ['S1 | /old'])
    })

    it('opt 為 null、url 非字串(非 URL 物件)者: 須給網頁網址, 不啟動瀏覽器', async function () {
        let started = 0
        let launchBrowser = async () => {
            started++
            return fakeBrowser().browser
        }
        //規則: 須給網頁網址(opt.url); opt 為 null 視為未給
        await assert.rejects(capture(path.join(fd, 'n.json'), null), /須給網頁網址/)
        for (let url of [{}, 5, true, '', ['http://127.0.0.1:8099']]) {
            await assert.rejects(capture(path.join(fd, 'n.json'), { url, launchBrowser }), /須給網頁網址/, String(url))
        }
        assert.equal(started, 0)
    })

    it('url 為 URL 物件: 可', async function () {
        let r = await capture(path.join(fd, 'urlobj.json'), { url: new URL(U), launchBrowser: async () => fakeBrowser().browser, steps: [] })
        //規則: url 可為 URL 物件, 以其 href 記錄
        assert.equal(JSON.parse(fs.readFileSync(r.fpOut, 'utf8')).url, '/')
    })

    it('maskUrl 給了而非函數: 拒絕(不改用預設之遮蔽)', async function () {
        //規則: 網址遮蔽函數給了而無效即拒絕
        await assert.rejects(capture(path.join(fd, 'mu.json'), { url: U, maskUrl: 'x', launchBrowser: async () => fakeBrowser().browser, steps: [] }), /opt\.maskUrl 須為函數/)
    })

    it('maskUrl 讀取拋錯: 拒絕(不改用預設之遮蔽)', async function () {
        let o = { url: U, launchBrowser: async () => fakeBrowser().browser, steps: [] }
        Object.defineProperty(o, 'maskUrl', {
            enumerable: true,
            get() {
                throw new Error('boom')
            },
        })
        //規則: 網址遮蔽函數讀不到即拒絕
        await assert.rejects(capture(path.join(fd, 'mu2.json'), o), /opt\.maskUrl 讀取失敗/)
    })

    it('decode、步驟拋出非 Error 之值: 以其訊息記錄; fpBase 內容損毀之訊息不帶檔案內容', async function () {
        let fpBase = path.join(fd, 'bad_base.json')
        fs.writeFileSync(fpBase, '{ SECRETSNIPPET-123456', 'utf8')
        let { browser, page } = fakeBrowser()
        let logs = []
        let orig = console.log
        console.log = (m) => logs.push(String(m))
        let r
        try {
            r = await capture(path.join(fd, 'msg.json'), {
                url: U,
                launchBrowser: async () => browser,
                decode: () => {
                    throw '解碼失敗-字串' // eslint-disable-line no-throw-literal
                },
                steps: [
                    {
                        name: 'one',
                        run: () => {
                            page.emit('requestfinished', fakeReq('/a'))
                        },
                        waitMs: 50,
                    },
                    {
                        name: 'two',
                        run: () => {
                            throw '步驟失敗-字串\n第二列' // eslint-disable-line no-throw-literal
                        },
                    },
                ],
                fpBase,
            })
        }
        finally {
            console.log = orig
        }
        let j = JSON.parse(fs.readFileSync(r.fpOut, 'utf8'))
        //規則: 解讀失敗記於該筆之 decodeError; 步驟失敗印首列訊息並繼續
        assert.equal(j.reqs[0].decodeError, '解碼失敗-字串')
        assert.ok(logs.some((m) => m.includes('步驟[S2_two]失敗: 步驟失敗-字串') && !m.includes('第二列')), logs.join('\n'))
        //規則: 無法讀取上次之擷取結果者不比對, 訊息不帶檔案內容
        let warn = logs.find((m) => m.includes('無法讀取上次之擷取結果'))
        assert.ok(warn && !warn.includes('SECRETSNIPPET'), logs.join('\n'))
        assert.equal(r.diff, null)
    })

    it('fpOut 無效: 啟動瀏覽器前拒絕', async function () {
        let sb = path.join(fd, 'cwd-fpout')
        fs.rmSync(sb, { recursive: true, force: true })
        fs.mkdirSync(sb, { recursive: true })
        let cwdBak = process.cwd()
        let started = 0
        let launchBrowser = async () => {
            started++
            throw new Error('SHOULD-NOT-LAUNCH')
        }
        let cases = [
            ['', /invalid fpOut: must be a non-empty string/],
            ['   ', /invalid fpOut: must be a non-blank string/],
            [undefined, /invalid fpOut: must be a non-empty string/],
            [123, /invalid fpOut: must be a non-empty string/],
            ['a\0b', /invalid fpOut: must not contain a NUL character/],
        ]
        try {
            process.chdir(sb)
            for (let [v, re] of cases) {
                //規則: fpOut 為寫入目標, 無效即拒(非字串、空字串、純空白、含 NUL), 先於啟動瀏覽器(dspec §11、V17、V19、V20)
                await assert.rejects(capture(v, { url: U, launchBrowser, steps: [] }), re, String(v))
                //規則: 無效時不啟動瀏覽器、不在工作目錄留下任何檔案
                assert.equal(started, 0, String(v))
                assert.deepStrictEqual(fs.readdirSync(sb), [], String(v))
            }
        }
        finally {
            process.chdir(cwdBak)
            fs.rmSync(sb, { recursive: true, force: true })
        }
    })

    it('擷取結果原子寫入: 硬連結之另一名維持舊內容', async function () {
        let fpOut = path.join(fd, 'atomic.json')
        let other = path.join(fd, 'atomic.link.json')
        let old = JSON.stringify({ reqs: [{ stage: 'S1_one', path: '/old' }] })
        fs.writeFileSync(fpOut, old, 'utf8')
        fs.rmSync(other, { force: true })
        fs.linkSync(fpOut, other)
        let { browser, page } = fakeBrowser()
        let r = await capture(fpOut, {
            url: U,
            launchBrowser: async () => browser,
            steps: [{
                name: 'one',
                run: () => {
                    page.emit('requestfinished', fakeReq('/new'))
                },
                waitMs: 100,
            }],
            fpBase: fpOut,
        })
        //規則: 比對照常(基準於寫入前讀取)
        assert.deepStrictEqual(r.diff.added, ['S1 | /new'])
        assert.deepStrictEqual(r.diff.removed, ['S1 | /old'])
        //規則: 擷取結果以原子寫入(暫存檔後改名取代), 硬連結之另一名維持舊內容
        assert.equal(fs.readFileSync(other, 'utf8'), old)
        assert.ok(JSON.parse(fs.readFileSync(fpOut, 'utf8')).reqs.some((q) => q.path === '/new'))
        //規則: 成功後不留暫存檔
        assert.deepStrictEqual(fs.readdirSync(fd).filter((x) => x.endsWith('.tmp')), [])
    })

    it('擷取結果寫入失敗: 舊檔位元組不變, 不留暫存', async function () {
        let fpOut = path.join(fd, 'keep.json')
        let old = '{"reqs":[]}'
        fs.writeFileSync(fpOut, old, 'utf8')
        let bn = path.basename(fpOut)
        let origW = fs.writeFileSync
        fs.writeFileSync = function (fp, data, o) {
            if (path.basename(String(fp)).startsWith(bn)) {
                origW.call(fs, fp, String(data).slice(0, 10), (o && typeof o === 'object') ? { ...o } : o)
                throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' })
            }
            return origW.call(fs, fp, data, o)
        }
        let err
        try {
            //規則: 寫入失敗即 reject(訊息不帶路徑), 舊檔完整保留
            err = await capture(fpOut, { url: U, launchBrowser: async () => fakeBrowser().browser, steps: [] }).then(() => null, (e) => e)
        }
        finally {
            fs.writeFileSync = origW
        }
        //規則: 訊息只指名寫入目標與錯誤碼, 不帶路徑(V20)
        assert.equal(err && err.message, '無法寫入 擷取結果(fpOut): ENOSPC')
        assert.equal(err.code, 'ENOSPC')
        assert.equal(fs.readFileSync(fpOut, 'utf8'), old)
        //規則: 失敗路徑清除暫存檔
        assert.deepStrictEqual(fs.readdirSync(fd).filter((x) => x.endsWith('.tmp')), [])
    })

    it('擷取結果之目標為資料夾: 以寫入器之原因拒絕, 不帶路徑', async function () {
        let fpOut = path.join(fd, 'isdir')
        fs.mkdirSync(fpOut, { recursive: true })
        let err = await capture(fpOut, { url: U, launchBrowser: async () => fakeBrowser().browser, steps: [] }).then(() => null, (e) => e)
        //規則: 寫入器回字串原因者原樣併入訊息(不帶路徑), 資料夾內容不動
        assert.equal(err && err.message, '無法寫入 擷取結果(fpOut): invalid fp: must be a file or not exist')
        assert.deepStrictEqual(fs.readdirSync(fpOut), [])
    })

})


describe('capture: 啟動經 w-playwright(接線; 以 setBrowserTypeForTest 之替身, 不啟動瀏覽器)', function () {
    this.timeout(30000)

    let fd = path.resolve('./test/_tmp/capture_wiring')
    let U = 'http://127.0.0.1:8099'
    let steps = [{ name: 'entry', run: () => {} }]

    before(function () {
        fs.rmSync(fd, { recursive: true, force: true })
        fs.mkdirSync(fd, { recursive: true })
    })

    after(function () {
        fs.rmSync(fd, { recursive: true, force: true })
        assert.ok(!fs.existsSync(fd))
    })

    //fakeBrowser, 只實作 capture 用到之介面
    let fakeBrowser = () => {
        let page = new EventEmitter()
        page.exposeFunction = async () => {}
        page.addInitScript = async () => {}
        page.waitForTimeout = async () => {}
        let browser = {
            closed: false,
            newContext: async () => ({ newPage: async () => page }),
            close: async () => {
                browser.closed = true
            },
        }
        return browser
    }

    //withFake, 安裝替身後執行 fn 再還原; 替身之 launch 不呼叫 next, 故不會啟動任何瀏覽器
    let withFake = async (launch, fn) => {
        let restore = wpw.setBrowserTypeForTest({ launch })
        try {
            return await fn()
        }
        finally {
            restore()
        }
    }

    //assertGuard, 斷言 w-playwright 合併後之選項含守門: 命令列恰一個 --disable-features, 為 args 之最後一個元素, 且含 AutofillAiWalletPrivatePasses
    let assertGuard = (o) => {
        let ds = o.args.filter((a) => a.startsWith('--disable-features='))
        assert.equal(ds.length, 1, JSON.stringify(o.args))
        assert.equal(o.args[o.args.length - 1], ds[0])
        assert.ok(ds[0].slice('--disable-features='.length).split(',').includes('AutofillAiWalletPrivatePasses'), ds[0])
    }

    it('預設啟動點(未給 launchBrowser): 經 w-playwright 之 launchChromium, 送出之選項含守門參數, 結束時關閉瀏覽器', async function () {
        let browser = fakeBrowser()
        let seen = []
        await withFake(async (o) => {
            seen.push(o)
            return browser
        }, () => capture(path.join(fd, 'default.json'), { url: U, steps }))
        //規則: 預設啟動點經 w-playwright(替身確被呼叫, 且只啟動一次)
        assert.equal(seen.length, 1)
        //規則: 未給 opt.headless 時無頭; 未給 browserChannel、executablePath 時不指定通道與執行檔
        assert.equal(seen[0].headless, true)
        assert.equal(seen[0].channel, undefined)
        assert.equal(seen[0].executablePath, undefined)
        //規則: 送出之選項含守門參數(README〈擷取〉: 一律經 w-playwright, 命令列恰一個 --disable-features 且含 AutofillAiWalletPrivatePasses)
        assertGuard(seen[0])
        //規則: 除守門外, 啟動參數與 w-playwright 對相同選項合併之結果一致(擷取本身不另加參數)
        assert.deepEqual(seen[0].args, wpw.getChromiumLaunchOptions({ headless: true }).args)
        //規則: 擷取結束時關閉瀏覽器
        assert.equal(browser.closed, true)
    })

    it('opt.headless、browserChannel、executablePath: 轉傳給 w-playwright(msedge 為 w-playwright 已驗之通道)', async function () {
        let browser = fakeBrowser()
        let seen = []
        //executablePath 指向不存在之檔案: 即使替身未生效, Playwright 亦因找不到執行檔而失敗, 不會啟動 Edge
        let fp = path.join(fd, 'no-such-browser', 'msedge.exe')
        await withFake(async (o) => {
            seen.push(o)
            return browser
        }, () => capture(path.join(fd, 'channel.json'), { url: U, steps, headless: false, browserChannel: 'msedge', executablePath: fp }))
        //規則: opt.headless、opt.browserChannel、opt.executablePath 轉傳為 headless、channel、executablePath
        assert.equal(seen.length, 1)
        assert.equal(seen[0].headless, false)
        assert.equal(seen[0].channel, 'msedge')
        assert.equal(seen[0].executablePath, fp)
        //規則: 給了通道與有頭, 守門參數仍在
        assertGuard(seen[0])
    })

    it('launchBrowser 注入: 擷取自身不啟動瀏覽器(不呼叫 w-playwright); 注入 wpw.launchChromium 者之選項含守門參數', async function () {
        let seen = []
        let launch = async (o) => {
            seen.push(o)
            return fakeBrowser()
        }
        //規則: 給 launchBrowser 則不使用 opt.headless、opt.browserChannel、opt.executablePath, 擷取自身不呼叫 w-playwright
        let injected = fakeBrowser()
        await withFake(launch, () => capture(path.join(fd, 'inject_own.json'), { url: U, steps, launchBrowser: async () => injected, headless: false, browserChannel: 'msedge' }))
        assert.equal(seen.length, 0)
        assert.equal(injected.closed, true)
        //規則: 注入者須注入 w-playwright 之 launchChromium(README〈擷取〉), 其送出之選項含守門參數
        let r = await withFake(launch, () => capture(path.join(fd, 'inject_wpw.json'), { url: U, steps, launchBrowser: () => wpw.launchChromium({ headless: true }) }))
        assert.equal(seen.length, 1)
        assertGuard(seen[0])
        assert.equal(r.nReqs, 0)
    })

    it('受管瀏覽器缺檔: reject 帶 code 之錯誤(E_BROWSER_MISSING), 訊息指向 ensureChromium, 不附 Playwright 之原錯誤', async function () {
        let err = await withFake(async () => {
            throw new Error('browserType.launch: Executable doesn\'t exist at X:\\no-such\\chrome-headless-shell.exe')
        }, () => capture(path.join(fd, 'missing.json'), { url: U, steps }).then(() => null, (e) => e))
        //規則: 啟動失敗之 reject 為 w-playwright 之固定詞彙錯誤(README〈擷取〉: 受管瀏覽器缺檔為 E_BROWSER_MISSING)
        assert.ok(err)
        assert.equal(err.code, 'E_BROWSER_MISSING')
        assert.ok(err.message.includes('ensureChromium'), err.message)
        assert.ok(!err.message.includes('no-such'), err.message)
    })

})
