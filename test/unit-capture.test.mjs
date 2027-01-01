//
// unit: 以瀏覽器擷取網頁之請求(src/capture.mjs), 以示範服務(test/tools/demoServer.mjs, 埠 8092)之示範網頁為對象
//
// 對應規則(src/capture.mjs 之說明, README 之〈擷取〉):
//   依序執行 steps, 每步為一個階段(S1_<名稱>、S2_<名稱>…), 期間完成之請求記入該階段; prepare 於開始前執行(注入登入狀態);
//   只記錄 origins 內之來源; 依 classify 分類, 'static' 只計數、'' 不記錄、其餘逐筆記錄(預設 XHR 與 fetch 為 'api');
//   XMLHttpRequest 送出之二進位本體(Blob)經攔截後交 decode 解讀, decode 之回傳併入紀錄; 網址之查詢參數名含 token 等者遮蔽為 <masked>, 其餘逐字保留;
//   各文件(導覽後之新文件、框架)之請求各得自己之本體, 本體用完即刪(取用、請求失敗、頁面關閉、擷取結束);
//   擷取結果存於 fpOut; 步驟失敗時印出訊息並繼續後續步驟, 失敗之階段記於 failedSteps; 給 fpBase 則與上次比對各階段之請求(以 keyOf 取鍵、skip 者不比對);
//   給 launchBrowser 則以其回傳之瀏覽器擷取, 結束時關閉之;
//   請求歸屬於其完成當下之階段(不因處理延遲而移到下一階段); 事件處理之錯誤不成為未處理之 rejection, 收尾時 reject 並關閉瀏覽器;
//   收尾時排空事件工作(等待期間才完成之請求不遺漏); fpBase 與 fpOut 為同一檔案時先讀取上次結果再覆寫(以假瀏覽器驗證, 不需瀏覽器);
//   預設啟動點經 w-playwright 之 launchChromium(以 setBrowserTypeForTest 之替身斷言送出之選項含守門參數, 不啟動瀏覽器; 缺檔之失敗為帶 code 之錯誤);
//   注入 launchBrowser 者不呼叫 w-playwright(注入者須自行注入 wpw.launchChromium);
//   opt 各鍵嚴格讀取: 未給(undefined、null)取預設, 給了而無效或讀取拋錯即以 invalid opt.<鍵>: must … 拒絕, 先於啟動瀏覽器與寫檔;
//   瀏覽器介面之錯誤為「<動作>失敗(<錯誤碼或未知原因>)」, 不帶原文, 原始錯誤保留於 cause; 使用方注入之函數自拋之錯誤原樣拋出
//   (「實擷」需受管之 headless shell: 未安裝時先執行 await wpw.ensureChromium(); 本檔不啟動真 Chrome、Edge 或完整 Chromium)
//
import { strict as assert } from 'assert'
import { EventEmitter, once } from 'events'
import { spawn } from 'child_process'
import fs from 'fs'
import http from 'http'
import path from 'path'
import { createHook } from 'node:async_hooks'
import { mock } from 'node:test'
import wpw from 'w-playwright'
import capture, { diffCapture, maskUrlDef } from '../src/capture.mjs'
import startDemoServer from './tools/demoServer.mjs'
import { tapSpawn, captureConsole } from './tools/spawnTap.mjs'


describe('capture: maskUrlDef、diffCapture', function () {

    it('maskUrlDef: 查詢參數名含 token、key、secret、password、auth 者遮蔽', function () {
        //規則: 查詢參數名含token、key、secret、password、auth者改為<masked>
        assert.equal(maskUrlDef(new URL('http://a/b?token=x&apiKey=y&n=1&Authorization=z')), '/b?token=<masked>&apiKey=<masked>&n=1&Authorization=<masked>')
        assert.equal(maskUrlDef(new URL('http://a/b')), '/b')
    })

    it('maskUrlDef: 只改寫命中之參數值, 路徑與其餘查詢字串逐字保留; 同名多個全部遮蔽', function () {
        let cases = [
            //規則: %20、+、;、~ 與已編碼之文字不改寫
            ['/b%20c;v=1/~x?q=a%20b&r=a+b&s=1;2&t=~x&u=%3Cmasked%3E', '/b%20c;v=1/~x?q=a%20b&r=a+b&s=1;2&t=~x&u=%3Cmasked%3E'],
            ['/b?q=a%20b&token=x%20y&r=a+b', '/b?q=a%20b&token=<masked>&r=a+b'],
            ['/b?u=%3Cmasked%3E&token=%3Cmasked%3E', '/b?u=%3Cmasked%3E&token=<masked>'],
            //規則: 同名多個全部遮蔽
            ['/b?token=a&n=1&token=b&TOKEN=c', '/b?token=<masked>&n=1&token=<masked>&TOKEN=<masked>'],
            //規則: 無值之參數原樣保留; 空值與值內之等號照樣遮蔽
            ['/b?token&flag&&n=', '/b?token&flag&&n='],
            ['/b?token=&k=v', '/b?token=<masked>&k=v'],
            ['/b?token=a=b=c&x=1=2', '/b?token=<masked>&x=1=2'],
            //規則: 參數名以解碼後之文字判定, 名稱本身逐字保留
            ['/b?%74oken=x&api%5Fkey=y&my+secret=z', '/b?%74oken=<masked>&api%5Fkey=<masked>&my+secret=<masked>'],
            //規則: 值含 token 等字樣而名稱不含者不遮蔽
            ['/b?q=token', '/b?q=token'],
            //規則: 片段不列入(同請求之網址)
            ['/b?token=x#token=y', '/b?token=<masked>'],
            ['/b#token=y', '/b'],
            ['/b?', '/b'],
        ]
        for (let [u, want] of cases) {
            assert.equal(maskUrlDef(new URL(u, 'http://a')), want, u)
        }
        //不改動傳入之 URL 物件
        let u0 = new URL('http://a/b?token=x')
        maskUrlDef(u0)
        assert.equal(u0.href, 'http://a/b?token=x')
    })

    it('maskUrlDef、diffCapture: 必須參數無效以固定訊息拒絕, 不出現執行期之意外錯誤', function () {
        for (let v of [undefined, null, 5, 'http://a/b', {}, { href: 'ZZMARKER' }]) {
            //規則: 訊息為 invalid <參數>: must …(V19), 不帶值
            assert.throws(() => maskUrlDef(v), { name: 'Error', message: 'invalid u: must be a URL object' }, String(v))
        }
        //規則: 以 href 可解析為絕對網址判定(他執行環境所建之網址物件非本環境 URL 之實例, 亦收)
        assert.equal(maskUrlDef({ href: 'http://a/b?token=x&n=1' }), '/b?token=<masked>&n=1')
        let ok = [{ stage: 'S1', path: '/a' }]
        for (let v of [undefined, null, 5, 'ZZMARKER', {}]) {
            assert.throws(() => diffCapture(v, ok), { name: 'Error', message: 'invalid reqsBase: must be an array' }, String(v))
            assert.throws(() => diffCapture(ok, v), { name: 'Error', message: 'invalid reqs: must be an array' }, String(v))
        }
        for (let v of [null, undefined, 5, 'x', []]) {
            assert.throws(() => diffCapture([...ok, v], ok), { name: 'Error', message: 'invalid reqsBase[1]: must be an object' }, String(v))
            assert.throws(() => diffCapture(ok, [v]), { name: 'Error', message: 'invalid reqs[0]: must be an object' }, String(v))
        }
        //規則: 空陣列為有效之輸入
        assert.deepStrictEqual(diffCapture([], []), { nBase: 0, nNow: 0, added: [], removed: [] })
        assert.deepStrictEqual(diffCapture([], ok), { nBase: 0, nNow: 1, added: ['S1 | /a'], removed: [] })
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
    let restoreLaunch

    before(async function () {
        //守門: 本組只許真啟動受管之 headless shell; 被測碼若改成有頭、指定通道或執行檔, 即以錯誤現形而不開出可見視窗或安裝版瀏覽器
        restoreLaunch = wpw.setBrowserTypeForTest({
            launch: async (o, next) => {
                if (o.headless === false || o.channel || o.executablePath) throw new Error('測試守門: 只許啟動受管之 headless shell')
                return next()
            },
        })
        fs.rmSync(fd, { recursive: true, force: true })
        demo = await startDemoServer({ port: 8092 })
        let res = await fetch(`${demo.url}/api/login`, { method: 'POST', body: JSON.stringify({ account: 'demo', password: 'demo-pass' }) })
        token = (await res.json()).msg.token
    })

    after(async function () {
        restoreLaunch()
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

    it('導覽前後之兩份文件與框架: 各文件之第一個二進位請求各得自己之本體, 其間有重新導向者亦不錯置', async function () {
        //受測服務: 各頁於載入時以 XMLHttpRequest 送出 1 個不同之二進位本體, /p/ 回覆所收到之位元組
        let page = (url, bytes, extra = '') => `<!doctype html><meta charset="utf-8"><body>${extra}<script>
            const x = new XMLHttpRequest()
            x.open('POST', '${url}')
            x.send(new Blob([new Uint8Array([${bytes}])]))
        </script></body>`
        let pages = {
            '/doc1': page('/p/doc1', '1,1', '<iframe src="/frame"></iframe>'),
            '/frame': page('/p/frame', '2,2,2'),
            '/doc2': page('/p/doc2', '3,3,3,3'),
            '/doc3': page('/r307', '4,4,4,4,4'),
            '/doc4': page('/r303', '5,5,5,5,5,5'),
        }
        let srv = http.createServer((req, res) => {
            let bufs = []
            req.on('data', (b) => bufs.push(b))
            req.on('end', () => {
                let code = Number(/^\/r(\d+)$/.exec(req.url)?.[1] || 200)
                res.writeHead(code, { 'Content-Type': pages[req.url] ? 'text/html' : 'text/plain', 'Connection': 'close', ...(code === 200 ? {} : { Location: `/p${req.url}` }) })
                res.end(pages[req.url] || [...Buffer.concat(bufs)].join(','))
            })
        })
        await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve))
        let url = `http://127.0.0.1:${srv.address().port}`
        let r
        try {
            r = await capture(path.join(fd, 'cap_docs.json'), {
                url,
                steps: ['/doc1', '/doc2', '/doc3', '/doc4'].map((p) => ({ name: p.slice(1), run: ({ page }) => page.goto(url + p, { waitUntil: 'networkidle' }) })),
                decode: ({ reqBody, resBody }) => ({ body: [...reqBody].join(','), got: resBody.toString('utf8') }),
            })
        }
        finally {
            await new Promise((resolve) => srv.close(resolve))
        }
        let rows = JSON.parse(fs.readFileSync(r.fpOut, 'utf8')).reqs
        let bodyOf = Object.fromEntries(rows.map((q) => [`${q.method} ${q.path}`, q.body]))
        //規則: 各請求得自己之本體, 不得為他文件之第一個本體
        assert.deepStrictEqual(bodyOf, {
            'POST /p/doc1': '1,1',
            'POST /p/frame': '2,2,2',
            'POST /p/doc2': '3,3,3,3',
            //規則: 被重新導向之請求得自己之本體; 導向後之請求, 瀏覽器介面不提供其編號, 本體為空, 不得為他請求之本體
            'POST /r307': '4,4,4,4,4',
            'POST /p/r307': '',
            'POST /r303': '5,5,5,5,5,5',
            'GET /p/r303': '',
        })
        //與伺服器實際收到者相同
        for (let q of rows.filter((x) => /^\/p\/(doc|frame)/.test(x.path))) assert.equal(q.body, q.got, q.path)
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
        assert.ok(logs.some((s) => s.includes('步驟 steps[1] 失敗: boom')), logs.join('\n'))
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
    let restoreLaunch

    before(function () {
        //守門: 本組一律注入假瀏覽器, 被測碼若改走預設啟動點即以錯誤現形, 不啟動任何瀏覽器
        restoreLaunch = wpw.setBrowserTypeForTest({
            launch: async () => {
                throw new Error('測試守門: 本組不啟動瀏覽器')
            },
        })
        fs.rmSync(fd, { recursive: true, force: true })
        fs.mkdirSync(fd, { recursive: true })
    })

    after(function () {
        restoreLaunch()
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

    it('事件處理拋錯(使用方之 classify): 不成為未處理之 rejection, 收尾時以原錯誤 reject 並關閉瀏覽器', async function () {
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
        await assert.rejects(capture(path.join(fd, 'n.json'), null), /invalid opt\.url: must be a non-empty string or URL/)
        for (let url of [{}, 5, true, '', ['http://127.0.0.1:8099']]) {
            await assert.rejects(capture(path.join(fd, 'n.json'), { url, launchBrowser }), /invalid opt\.url: must be a non-empty string or URL/, String(url))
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
        await assert.rejects(capture(path.join(fd, 'mu.json'), { url: U, maskUrl: 'x', launchBrowser: async () => fakeBrowser().browser, steps: [] }), /^Error: invalid opt\.maskUrl: must be a function$/)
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
        await assert.rejects(capture(path.join(fd, 'mu2.json'), o), /^Error: invalid opt\.maskUrl: must be a function$/)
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
        assert.ok(logs.some((m) => m.includes('步驟 steps[1] 失敗: 步驟失敗-字串') && !m.includes('第二列')), logs.join('\n'))
        //規則: 無法讀取上次之擷取結果者不比對, 訊息不帶檔案內容
        let warn = logs.find((m) => m.includes('上次擷取結果'))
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

    it('擷取結果之目標寫不進去(資料夾、唯讀、上層是檔案、保留名): 啟動瀏覽器之前即拒絕, 不帶路徑', async function () {
        let fpDir = path.join(fd, 'isdir')
        fs.mkdirSync(fpDir, { recursive: true })
        let fpRo = path.join(fd, 'ro.json')
        fs.writeFileSync(fpRo, 'old')
        fs.chmodSync(fpRo, 0o444)
        let n = 0
        let launchBrowser = async () => {
            n++
            return fakeBrowser().browser
        }
        let cases = [
            [fpDir, 'invalid fpOut: must be a file or not exist'],
            [fpRo, 'invalid fpOut: must not be read-only'],
            [path.join(fpRo, 'x.json'), 'invalid fpOut: must be under a folder'],
            [path.join(fd, 'CON'), 'invalid fpOut: must not contain a name that is reserved on Windows or ends with a dot or space'],
        ]
        try {
            for (let [fp, msg] of cases) {
                let err = await capture(fp, { url: U, launchBrowser, steps: [] }).then(() => null, (e) => e)
                //規則: 寫不進去者先於啟動瀏覽器拒絕, 訊息不帶路徑
                assert.equal(err && err.message, msg)
            }
        }
        finally {
            fs.chmodSync(fpRo, 0o666)
        }
        assert.equal(n, 0)
        //規則: 既有內容不動
        assert.deepStrictEqual(fs.readdirSync(fpDir), [])
        assert.equal(fs.readFileSync(fpRo, 'utf8'), 'old')
        //規則: 上層資料夾不存在者照常(寫入時建立)
        let fpNew = path.join(fd, 'no-such', 'dir', 'out.json')
        await capture(fpNew, { url: U, launchBrowser, steps: [] })
        assert.ok(fs.existsSync(fpNew))
    })

    it('擷取期間目標變成資料夾: 以寫入器之原因拒絕, 不帶路徑', async function () {
        let fpOut = path.join(fd, 'becomes-dir')
        let steps = [{ name: 'entry', run: () => fs.mkdirSync(fpOut) }]
        let err = await capture(fpOut, { url: U, launchBrowser: async () => fakeBrowser().browser, steps }).then(() => null, (e) => e)
        //規則: 寫入器回字串原因者原樣併入訊息(不帶路徑), 資料夾內容不動
        assert.equal(err && err.message, '無法寫入 擷取結果(fpOut): invalid fp: must be a file or not exist')
        assert.deepStrictEqual(fs.readdirSync(fpOut), [])
    })

    //擷取 console.log 之文字
    let withLogs = async (fun) => {
        let logs = []
        let orig = console.log
        console.log = (m) => logs.push(String(m))
        try {
            await fun()
        }
        finally {
            console.log = orig
        }
        return logs
    }

    it('函數鍵給了而非函數或讀取拋錯: 啟動瀏覽器前以固定訊息拒絕, 不寫結果, 訊息不帶值', async function () {
        let started = 0
        let launchBrowser = async () => {
            started++
            return fakeBrowser().browser
        }
        //launchBrowser 之案另給不存在之 executablePath: 未拒絕時亦無法起任何瀏覽器
        let base = { url: U, steps: [], executablePath: path.join(fd, 'no-such-browser.exe') }
        let n = 0
        for (let key of ['maskUrl', 'classify', 'prepare', 'decode', 'launchBrowser']) {
            let re = new RegExp(`^Error: invalid opt\\.${key}: must be a function$`)
            for (let [label, v] of [['str', 'ZZMARKER'], ['num', 1], ['bool', true], ['obj', {}], ['getter', undefined]]) {
                let fpOut = path.join(fd, `strict-${n++}.json`)
                let o = key === 'launchBrowser' ? { ...base } : { ...base, launchBrowser }
                if (label === 'getter') {
                    Object.defineProperty(o, key, {
                        enumerable: true,
                        get() {
                            throw new Error('ZZMARKER')
                        },
                    })
                }
                else {
                    o[key] = v
                }
                //規則: 函數鍵(maskUrl、classify、prepare、decode、launchBrowser)給了而無效或讀取拋錯即拒絕, 訊息不帶值
                await assert.rejects(capture(fpOut, o), re, `${key} ${label}`)
                assert.ok(!fs.existsSync(fpOut), `${key} ${label}`)
            }
        }
        assert.equal(started, 0)
    })

    it('函數鍵為 null、undefined 或繼承者: 視為未給而用預設', async function () {
        for (let v of [null, undefined]) {
            let fpOut = path.join(fd, `dft-${v === null ? 'null' : 'undef'}.json`)
            //規則: 未給(undefined、null)取預設
            let r = await capture(fpOut, { url: U, steps: [], launchBrowser: async () => fakeBrowser().browser, maskUrl: v, classify: v, prepare: v, decode: v })
            assert.equal(JSON.parse(fs.readFileSync(r.fpOut, 'utf8')).url, '/')
        }
        //規則: 只讀自有屬性, 繼承之鍵不生效
        Object.defineProperty(Object.prototype, 'maskUrl', { value: 'ZZMARKER', configurable: true }) // eslint-disable-line no-extend-native
        try {
            await capture(path.join(fd, 'inh.json'), { url: U, steps: [], launchBrowser: async () => fakeBrowser().browser })
        }
        finally {
            delete Object.prototype.maskUrl
        }
        assert.ok(fs.existsSync(path.join(fd, 'inh.json')))
    })

    it('步驟失敗之主控台訊息不帶 opt.url 與輸入值(只取網路錯誤代碼); 完成訊息不帶 fpOut', async function () {
        let secretUrl = 'http://127.0.0.1:8099/ZZMARKER'
        let fpOut = path.join(fd, 'ZZMARKER-out.json')
        let logs = await withLogs(async () => {
            for (let msg of [`page.goto: net::ERR_CONNECTION_REFUSED at ${secretUrl}`, `page.goto: Timeout 30000ms exceeded at ${secretUrl}`]) {
                let { browser, page } = fakeBrowser()
                page.waitForTimeout = async () => {} //預設步驟於開啟後等 10 秒
                page.goto = async () => {
                    throw new Error(msg)
                }
                await capture(fpOut, { url: secretUrl, launchBrowser: async () => browser, steps: null })
            }
        })
        //規則: 預設步驟之訊息帶網址, 只印網路錯誤代碼或固定說明(V20)
        assert.ok(logs.some((m) => m === '步驟 steps[0] 失敗: net::ERR_CONNECTION_REFUSED'), logs.join('\n'))
        assert.ok(logs.some((m) => m === '步驟 steps[0] 失敗: 無法開啟 opt.url'), logs.join('\n'))
        //規則: 主控台不帶輸入值與使用者路徑
        assert.ok(!logs.join('\n').includes('ZZMARKER'), logs.join('\n'))
    })

    //一筆帶 x-cap-id 之請求, 回傳請求本體位元組數與等待本體之時間; deliverAfterMs 後由頁面回傳本體(null 為永不回傳)
    //時間以假計時器推進(每次 50ms), 量得者不受機器負載影響: 自讀 x-cap-id(開始等待之前一句)起, 至讀 timing(等待結束之後一句)止
    let capBody = async (name, deliverAfterMs) => {
        let { browser, page } = fakeBrowser()
        let deliver = null
        page.exposeFunction = async (n, f) => {
            deliver = f
        }
        //關閉瀏覽器等到計時器還原之後, 使其後之寫檔(失敗時以計時器重試)不受假計時器影響
        let restored = null
        let pmRestored = new Promise((resolve) => {
            restored = resolve
        })
        browser.close = () => pmRestored
        let now = 0
        let st = { begin: null, end: null, done: false }
        let req = {
            ...fakeReq('/a'),
            response: async () => ({ status: () => 200, body: async () => Buffer.from('ok'), headers: () => ({}) }), //不用計時器
            headers: () => {
                st.begin ??= now
                return { 'x-cap-id': 'c1' }
            },
            postDataBuffer: () => Buffer.from('pdb'),
            timing: () => {
                st.end ??= now
                return { responseEnd: 5, requestStart: 1 }
            },
        }
        let turn = () => new Promise((resolve) => {
            setImmediate(resolve)
        })
        mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
        let clock = mock.method(performance, 'now', () => now)
        let pm = null
        try {
            pm = capture(path.join(fd, `${name}.json`), {
                url: U,
                launchBrowser: async () => browser,
                steps: [{
                    name: 'one',
                    run: () => {
                        page.emit('requestfinished', req)
                        if (deliverAfterMs !== null) setTimeout(() => deliver('c1', Buffer.from('hello-body').toString('base64')), deliverAfterMs)
                    },
                }],
            }).finally(() => {
                st.done = true
            })
            pm.catch(() => {}) //失敗於下方 await 時拋出
            for (let i = 0; i < 1000 && st.begin === null && !st.done; i++) await turn()
            await turn() //使等待之計時器已建立
            while (st.end === null && !st.done && now < 10000) {
                now += 50
                mock.timers.tick(50)
                await turn()
            }
        }
        finally {
            clock.mock.restore()
            mock.timers.reset()
            restored()
        }
        assert.ok(st.begin !== null && st.end !== null, `${name}: 推進 ${now} 毫秒仍未結束等待`)
        let r = await pm
        let reqBytes = JSON.parse(fs.readFileSync(r.fpOut, 'utf8')).reqs[0].reqBytes
        return { reqBytes, ms: st.end - st.begin }
    }

    it('請求本體由頁面稍後回傳: 等到為止; 逾 2 秒未回傳者改取 postDataBuffer', async function () {
        //規則: 本體非同步回傳者等其到達(最多 2 秒); 到達即繼續(每 100ms 查一次), 不須等滿
        assert.deepEqual(await capBody('body-soon', 150), { reqBytes: 10, ms: 200 })
        assert.deepEqual(await capBody('body-late', 1850), { reqBytes: 10, ms: 1900 })
        //規則: 滿 2 秒未回傳者不拋錯, 改取 postDataBuffer
        assert.deepEqual(await capBody('body-never', null), { reqBytes: 3, ms: 2000 })
    })

    it('本體用完即刪: 不記錄之請求、請求失敗、頁面關閉後, 同一編號不再得到舊本體; 擷取結束後不再解碼', async function () {
        let { browser, page } = fakeBrowser()
        let deliver = null
        page.exposeFunction = async (n, f) => {
            deliver = f
        }
        let reqOf = (p, id, over = {}) => ({ ...fakeReq(p), headers: () => ({ 'x-cap-id': id }), postDataBuffer: () => Buffer.from('pdb'), ...over })
        let old = Buffer.from('old-body').toString('base64')
        let r = await capture(path.join(fd, 'body-release.json'), {
            url: U,
            launchBrowser: async () => browser,
            classify: ({ url }) => url.pathname === '/skip' ? '' : (url.pathname === '/static' ? 'static' : 'api'),
            decode: ({ reqBody }) => ({ body: reqBody.toString('utf8') }),
            steps: [{
                name: 'one',
                run: async () => {
                    for (let id of ['used', 'skip', 'static', 'other', 'failed', 'closed']) deliver(id, old)
                    page.emit('requestfinished', reqOf('/used', 'used'))
                    page.emit('requestfinished', reqOf('/skip', 'skip'))
                    page.emit('requestfinished', reqOf('/static', 'static'))
                    page.emit('requestfinished', reqOf('/other', 'other', { url: () => 'http://127.0.0.1:9/other' }))
                    page.emit('requestfailed', reqOf('/failed', 'failed'))
                    page.emit('requestfailed', fakeReq('/no-id'))
                    await sleep(200)
                    //於頁面關閉之前再取: 各由其自身之釋放清除, 不靠頁面關閉
                    for (let id of ['used', 'skip', 'static', 'other', 'failed']) page.emit('requestfinished', reqOf(`/again-${id}`, id))
                    //頁面關閉時尚在處理中(回應未到)者, 仍取得自己之本體
                    deliver('busy', old)
                    page.emit('requestfinished', reqOf('/busy', 'busy', { response: fakeReq('/busy', 300).response }))
                    page.emit('close')
                    page.emit('requestfinished', reqOf('/again-closed', 'closed'))
                },
            }],
        })
        let rows = JSON.parse(fs.readFileSync(r.fpOut, 'utf8')).reqs
        //規則: 取用後即刪除; 不記錄、請求失敗、頁面關閉者亦釋放(再以同一編號取用者等不到本體, 改取 postDataBuffer)
        assert.deepStrictEqual(Object.fromEntries(rows.map((q) => [q.path, q.body])), {
            '/used': 'old-body',
            '/busy': 'old-body',
            '/again-used': 'pdb',
            '/again-skip': 'pdb',
            '/again-static': 'pdb',
            '/again-other': 'pdb',
            '/again-failed': 'pdb',
            '/again-closed': 'pdb',
        })
        //規則: 擷取結束後才到之本體不再解碼留存
        let spy = mock.method(Buffer, 'from')
        try {
            deliver('late', old)
            assert.equal(spy.mock.callCount(), 0)
        }
        finally {
            spy.mock.restore()
        }
    })

    it('收尾時排空事件工作: 等候總數與請求數成正比(逐一接續完成之請求, 不重複等候已等過者)', async function () {
        //countOf, n 個請求中每一個之處理期間才使下一個完成, 回傳整次擷取建立之 Promise 個數
        let countOf = async (n) => {
            let { browser, page } = fakeBrowser()
            page.waitForTimeout = async () => {}
            let i = 0
            let next = () => {
                if (i >= n) return
                i++
                page.emit('requestfinished', {
                    ...fakeReq(`/${i}`),
                    response: async () => ({ status: () => 200, body: async () => Buffer.alloc(0), headers: () => ({}) }), //不用計時器
                    timing: () => {
                        next() //本請求尚未處理完時, 下一個請求完成
                        return null
                    },
                })
            }
            let nPm = 0
            let hook = createHook({
                init: (id, type) => {
                    if (type === 'PROMISE') nPm++
                },
            })
            hook.enable()
            let r
            try {
                r = await capture(path.join(fd, 'drain.json'), { url: U, launchBrowser: async () => browser, steps: [{ name: 'one', run: next }] })
            }
            finally {
                hook.disable()
            }
            return { nReqs: r.nReqs, nPm }
        }
        let a = await countOf(100)
        let b = await countOf(400)
        //規則: 全部接續完成之請求皆不遺漏
        assert.deepStrictEqual([a.nReqs, b.nReqs], [100, 400])
        //規則: 請求數為 4 倍時, 等候數約為 4 倍(平方成長者為 10 倍以上)
        assert.ok(b.nPm / a.nPm < 6, `${a.nPm} -> ${b.nPm}`)
    })

    it('opt 非一般物件: 以固定訊息拒絕, 不啟動瀏覽器', async function () {
        class Opt {}
        let revoked = new Proxy({}, {
            getPrototypeOf() {
                throw new Error('ZZMARKER')
            },
        })
        for (let [label, v] of [['num', 5], ['str', 'ZZMARKER'], ['arr', []], ['inst', new Opt()], ['bad', revoked]]) {
            //規則: opt 給了而非一般物件(陣列、原始值、類別實例、判型即拋錯)即拒絕, 訊息不帶值
            await assert.rejects(capture(path.join(fd, 'optbad.json'), v), /^Error: invalid opt: must be a readable object$/, label)
        }
        assert.ok(!fs.existsSync(path.join(fd, 'optbad.json')))
    })

    it('未給 steps: 單一步驟 entry 以 domcontentloaded 開啟 opt.url, 之後等 10 秒', async function () {
        let { browser, page } = fakeBrowser()
        let gotos = []
        let waits = []
        page.goto = async (...a) => {
            gotos.push(a)
            page.emit('requestfinished', fakeReq('/entry'))
        }
        page.waitForTimeout = async (ms) => {
            waits.push(ms)
        }
        let r = await capture(path.join(fd, 'default-steps.json'), { url: U, launchBrowser: async () => browser })
        //規則: 預設步驟 {name:'entry', run: 開啟 opt.url(waitUntil domcontentloaded), waitMs:10000}
        assert.deepStrictEqual(gotos, [[U, { waitUntil: 'domcontentloaded' }]])
        assert.deepStrictEqual(waits, [10000])
        assert.deepStrictEqual(JSON.parse(fs.readFileSync(r.fpOut, 'utf8')).reqs.map((q) => q.stage), ['S1_entry'])
    })

    it('prepare: 以 opt 為 this 呼叫, 傳入 {page, context, url}', async function () {
        let { browser, page } = fakeBrowser()
        let context = await browser.newContext()
        browser.newContext = async () => context
        let got = null
        let self = null
        let o = {
            url: U,
            steps: [],
            launchBrowser: async () => browser,
            prepare(a) {
                self = this
                got = a
            },
        }
        await capture(path.join(fd, 'prepare.json'), o)
        //規則: opt.prepare 傳入 {page, context, url}, 以 opt 為 this
        assert.equal(self, o)
        assert.equal(got.page, page)
        assert.equal(got.context, context)
        assert.equal(got.url, U)
    })

    it('擷取結果檔: 頂層欄位為 time、url、nStatic、failedSteps、reqs, 以 1 格縮排; fpBase 指向不存在之檔者不比對亦不提示', async function () {
        let r
        let logs = await withLogs(async () => {
            r = await capture(path.join(fd, 'shape.json'), { url: U, steps: [], launchBrowser: async () => fakeBrowser().browser, fpBase: path.join(fd, 'base-none.json') })
        })
        let t = fs.readFileSync(r.fpOut, 'utf8')
        let j = JSON.parse(t)
        assert.deepStrictEqual(Object.keys(j), ['time', 'url', 'nStatic', 'failedSteps', 'reqs'])
        assert.match(j.time, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
        assert.ok(t.startsWith('{\n "time": '))
        //規則: 沒有上次之結果者不比對
        assert.equal(r.diff, null)
        assert.deepStrictEqual(logs.filter((m) => m.includes('上次擷取結果')), [])
    })

    it('fpBase 無法讀取或內容為空: 以固定文字加原因之首列提示, 不比對', async function () {
        let logsOf = async (fpBase) => {
            let logs = await withLogs(async () => {
                let r = await capture(path.join(fd, 'base-out.json'), { url: U, steps: [], launchBrowser: async () => fakeBrowser().browser, fpBase })
                //規則: 無法讀取上次之擷取結果者不比對
                assert.equal(r.diff, null)
            })
            return logs.filter((m) => m.includes('上次擷取結果'))
        }
        let head = '無法讀取 opt.fpBase 指定之上次擷取結果, 不比對: '
        //內容為 JSON 之 null: 讀取成功但內容為空
        let fpNull = path.join(fd, 'base-null.json')
        fs.writeFileSync(fpNull, 'null', 'utf8')
        //規則: 讀取無錯誤訊息者以固定文字「內容為空」
        assert.deepStrictEqual(await logsOf(fpNull), [`${head}內容為空`])
        //規則: 內容不是擷取結果(根不是物件、reqs 不是物件之陣列)者以固定文字提示, 不比對, 本次結果照常寫出
        for (let v of ['[]', '5', '"ZZMARKER"', '{}', '{"reqs":null}', '{"time":"x","levels":[1]}', '{"reqs":{}}', '{"reqs":5}', '{"reqs":"x"}', '{"reqs":[null]}', '{"reqs":[5]}']) {
            fs.writeFileSync(fpNull, v, 'utf8')
            fs.rmSync(path.join(fd, 'base-out.json'), { force: true })
            assert.deepStrictEqual(await logsOf(fpNull), [`${head}內容不符擷取結果之格式`], v)
            assert.ok(fs.existsSync(path.join(fd, 'base-out.json')), v)
        }
        //規則: reqs 為空陣列者為有效之擷取結果(上次沒有請求), 照常比對
        fs.writeFileSync(fpNull, '{"reqs":[]}', 'utf8')
        let rEmpty
        let logsEmpty = await withLogs(async () => {
            rEmpty = await capture(path.join(fd, 'base-out.json'), { url: U, steps: [], launchBrowser: async () => fakeBrowser().browser, fpBase: fpNull })
        })
        assert.deepStrictEqual(rEmpty.diff, { nBase: 0, nNow: 0, added: [], removed: [] })
        assert.ok(!logsEmpty.some((m) => m.includes('上次擷取結果')), logsEmpty.join('\n'))
        //fpBase 為資料夾: 讀取失敗, 原因取首列
        let fpDir = path.join(fd, 'base-dir')
        fs.mkdirSync(fpDir, { recursive: true })
        let origR = fs.readFileSync
        fs.readFileSync = function (fp, ...a) {
            if (path.basename(String(fp)) === 'base-dir') throw new Error('READFAIL-first\nREADFAIL-second')
            return origR.call(fs, fp, ...a)
        }
        let got
        try {
            got = await logsOf(fpDir)
        }
        finally {
            fs.readFileSync = origR
        }
        //規則: 原因只取首列
        assert.equal(got.length, 1)
        assert.match(got[0], new RegExp(`^${head.replace(/[.()]/g, '\\$&')}(Error: )?READFAIL-first$`))
    })

    it('完成訊息: 請求數、失敗步驟數(無失敗者不附)', async function () {
        let run = async (steps) => {
            let { browser, page } = fakeBrowser()
            let logs = await withLogs(async () => {
                await capture(path.join(fd, 'done.json'), { url: U, launchBrowser: async () => browser, steps: steps(page) })
            })
            return logs.filter((m) => m.startsWith('擷取 '))
        }
        let ok = await run((page) => [{
            name: 'one',
            run: () => {
                page.emit('requestfinished', fakeReq('/a'))
                page.emit('requestfinished', fakeReq('/b'))
            },
        }])
        //規則: 完成訊息指出請求數, 寫入位置以固定名稱表示; 無失敗步驟者不附失敗段
        assert.deepStrictEqual(ok, ['擷取 2 個請求(不含只計數者), 已存至 fpOut'])
        let bad = await run(() => [{
            run: () => {
                throw new Error('x')
            },
        }])
        //規則: 有失敗步驟者附個數
        assert.deepStrictEqual(bad, ['擷取 0 個請求(不含只計數者), 已存至 fpOut; 失敗之步驟: 1 個(見結果之 failedSteps)'])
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

    //hungBrowser, close() 永不返回而仍連線之瀏覽器; pid 為 CDP 所回之主行程識別碼(未給者取不到)
    let hungBrowser = (pid) => {
        let browser = Object.assign(new EventEmitter(), fakeBrowser())
        browser.up = true
        browser.isConnected = () => browser.up
        browser.close = () => new Promise(() => {})
        browser.nCdp = 0
        browser.newBrowserCDPSession = async () => {
            browser.nCdp++
            return { send: async () => ({ processInfo: pid ? [{ type: 'browser', id: pid }] : [] }), detach: async () => {} }
        }
        return browser
    }

    it('自行啟動之瀏覽器卡住而關不掉: 限時後結束其行程, 擷取結果照常寫出(R16)', async function () {
        //以真的子行程扮演瀏覽器之主行程
        let child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true })
        await once(child, 'spawn')
        let browser = hungBrowser(child.pid)
        let exited = once(child, 'exit').then(() => {
            browser.up = false
            browser.emit('disconnected')
        })
        try {
            let r = await withFake(async () => browser, () => capture(path.join(fd, 'hung.json'), { url: U, steps }))
            await exited
            assert.deepEqual(JSON.parse(fs.readFileSync(r.fpOut, 'utf8')).reqs, [])
        }
        finally {
            child.kill()
        }
    })

    it('自行啟動之瀏覽器關不掉又無從結束其行程者: 限時後以「關閉瀏覽器失敗」reject, 不無限等待(R16)', async function () {
        let browser = hungBrowser(0)
        let err = await withFake(async () => browser, () => capture(path.join(fd, 'hung0.json'), { url: U, steps })).then(() => null, (e) => e)
        assert.equal(err.message, '關閉瀏覽器失敗(未知原因)')
        assert.equal(err.cause.message, 'close browser: no-pid')
    })

    it('使用方注入之瀏覽器: 只呼叫其 close(), 不取其行程識別碼亦不結束行程(可能在他機)', async function () {
        let browser = hungBrowser(0)
        let n = 0
        browser.close = async () => {
            n++
        }
        await capture(path.join(fd, 'inj.json'), { url: U, steps, launchBrowser: async () => browser })
        assert.deepEqual([n, browser.nCdp], [1, 0])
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


describe('capture: 各鍵之嚴格讀取(先於啟動瀏覽器、起子行程與寫檔)', function () {
    this.timeout(30000)

    let fd = path.resolve('./test/_tmp/capture_strict')
    let U = 'http://127.0.0.1:8099'
    let seq = 0

    before(function () {
        fs.rmSync(fd, { recursive: true, force: true })
        fs.mkdirSync(fd, { recursive: true })
    })

    after(function () {
        fs.rmSync(fd, { recursive: true, force: true })
        assert.ok(!fs.existsSync(fd))
    })

    //fakeBrowser, 只實作 capture 用到之介面, 記錄各呼叫之引數
    let fakeBrowser = () => {
        let page = new EventEmitter()
        let seen = { contexts: [], exposed: 0, inits: 0, waits: [], closed: 0 }
        page.exposeFunction = async () => {
            seen.exposed++
        }
        page.addInitScript = async () => {
            seen.inits++
        }
        page.waitForTimeout = async (ms) => {
            seen.waits.push(ms)
        }
        page.goto = async () => {}
        let browser = {
            newContext: async (o) => {
                seen.contexts.push(o)
                return { newPage: async () => page }
            },
            close: async () => {
                seen.closed++
            },
        }
        return { browser, page, seen }
    }

    //fakeReq, 立即有回應之請求
    let fakeReq = (href) => ({
        url: () => href,
        resourceType: () => 'xhr',
        response: async () => ({ status: () => 200, body: async () => Buffer.from('ok'), headers: () => ({}) }),
        headers: () => ({}),
        postDataBuffer: () => null,
        timing: () => ({ responseEnd: 5, requestStart: 1 }),
        method: () => 'GET',
    })

    //getterOf, 讀取鍵 key 即拋錯之物件
    let getterOf = (key, o = {}) => Object.defineProperty(o, key, {
        enumerable: true,
        get() {
            throw new Error('ZZMARKER')
        },
    })

    //revoked, 任何操作皆拋錯之值
    let revoked = () => {
        let p = Proxy.revocable({}, {})
        p.revoke()
        return p.proxy
    }

    //rejects, 斷言以 msg 拒絕, 且未啟動瀏覽器(注入者與預設啟動點皆是)、未起子行程、未寫任何檔、主控台與訊息不帶傳入之值
    let rejects = async (over, msg, label, inject = true) => {
        let launched = 0
        let launch = async () => {
            launched++
            return fakeBrowser().browser
        }
        let opt = { url: U, steps: [] }
        if (inject) opt.launchBrowser = launch
        Object.defineProperties(opt, Object.getOwnPropertyDescriptors(over))
        let fpOut = path.join(fd, `r${++seq}.json`)
        let before = fs.readdirSync(fd)
        let restore = wpw.setBrowserTypeForTest({ launch })
        let tap = tapSpawn()
        let err = null
        let con
        try {
            con = await captureConsole(async () => {
                err = await capture(fpOut, opt).then(() => null, (e) => e)
            })
        }
        finally {
            tap.restore()
            restore()
        }
        assert.ok(err, `${label}: 應拒絕`)
        //規則: 訊息為 invalid opt.<鍵>: must …(dspec V19), 不帶傳入之值(V20)
        assert.equal(err.message, msg, label)
        assert.ok(!`${err.message}${con.out}${con.err}`.includes('ZZMARKER'), label)
        //規則: 拒絕先於啟動瀏覽器、起子行程與寫檔
        assert.deepStrictEqual([launched, tap.calls.length, fs.readdirSync(fd)], [0, 0, before], label)
    }

    //run, 以假瀏覽器執行一次, 回傳結果與呼叫紀錄
    let run = async (over, emit = []) => {
        let f = fakeBrowser()
        let fpOut = path.join(fd, `ok${++seq}.json`)
        let opt = {
            url: U,
            steps: [{
                run: () => {
                    for (let href of emit) f.page.emit('requestfinished', fakeReq(href))
                },
            }],
            launchBrowser: async () => f.browser,
        }
        Object.defineProperties(opt, Object.getOwnPropertyDescriptors(over))
        let r = null
        await captureConsole(async () => {
            r = await capture(fpOut, opt)
        })
        return { ...f, r, j: JSON.parse(fs.readFileSync(fpOut, 'utf8')) }
    }

    class Inst {
        constructor() {
            this.run = () => {}
            this.width = 10
            this.height = 10
        }
    }

    let mArrS = 'invalid opt.steps: must be an array of step objects'
    let mArrO = 'invalid opt.origins: must be an array of origins'
    let mOrigin = (i) => `invalid opt.origins[${i}]: must be an origin such as 'https://example.com:8080'`
    let mView = 'invalid opt.viewport: must be an object whose width and height are positive integers'
    let mPath = 'must be an empty string or a non-blank path string without NUL characters'
    let mChannel = `invalid opt.browserChannel: must be an empty string or a channel supported by w-playwright such as 'chrome' or 'msedge'`

    it('url 非絕對網址: 以參數名定位拒絕(不拋原生之 Invalid URL)', async function () {
        for (let v of ['ZZMARKER', '/ZZMARKER', '127.0.0.1', '//a/b', 'http://']) {
            await rejects({ url: v }, 'invalid opt.url: must be an absolute URL', v)
        }
    })

    it('steps: 非陣列、元素非一般物件、元素之各鍵無效或讀取拋錯即拒', async function () {
        for (let [label, v] of [['str', 'ZZMARKER'], ['obj', { 0: { run() {} }, length: 1 }], ['num', 5], ['false', false], ['empty', ''], ['fun', () => []], ['revoked', revoked()]]) {
            //規則: opt.steps 給了而非陣列即拒, 不得改為預設步驟
            await rejects({ steps: v }, mArrS, `steps ${label}`)
        }
        await rejects(getterOf('steps'), mArrS, 'steps getter')
        let ok = { name: 'a', run: () => {} }
        for (let [label, v] of [['null', null], ['undefined', undefined], ['str', 'ZZMARKER'], ['fun', () => {}], ['arr', []], ['inst', new Inst()], ['revoked', revoked()]]) {
            //規則: 每步為一般物件, 以索引定位
            await rejects({ steps: [ok, v] }, 'invalid opt.steps[1]: must be a readable object', `step ${label}`)
        }
        //規則: 稀疏陣列之空位視為無效之步
        await rejects({ steps: new Array(1) }, 'invalid opt.steps[0]: must be a readable object', 'step hole')
        for (let [label, v] of [['str', 'ZZMARKER'], ['obj', {}], ['true', true], ['zero', 0]]) {
            //規則: run 給了而非函數即拒(不得略過該步之動作)
            await rejects({ steps: [ok, ok, { run: v }] }, 'invalid opt.steps[2].run: must be a function', `run ${label}`)
        }
        await rejects({ steps: [getterOf('run')] }, 'invalid opt.steps[0].run: must be a function', 'run getter')
        for (let [label, v] of [['obj', { ZZMARKER: 1 }], ['true', true], ['arr', ['ZZMARKER']]]) {
            //規則: name 為字串或數字
            await rejects({ steps: [{ name: v }] }, 'invalid opt.steps[0].name: must be a string or a number', `name ${label}`)
        }
        await rejects({ steps: [getterOf('name')] }, 'invalid opt.steps[0].name: must be a string or a number', 'name getter')
        for (let [label, v] of [['neg', -1], ['nan', NaN], ['inf', Infinity], ['big', 2147483648], ['str', 'ZZMARKER'], ['obj', {}], ['true', true]]) {
            //規則: waitMs 為 0~2147483647 之毫秒數(逾此者計時器溢位而立即到期)
            await rejects({ steps: [{ waitMs: v }] }, 'invalid opt.steps[0].waitMs: must be a number of milliseconds from 0 to 2147483647', `waitMs ${label}`)
        }
        await rejects({ steps: [getterOf('waitMs')] }, 'invalid opt.steps[0].waitMs: must be a number of milliseconds from 0 to 2147483647', 'waitMs getter')
    })

    it('steps 有效者照舊: 各鍵可省略; name 為數字或空字串; run 以該步為 this; 各值於啟動前只讀一次', async function () {
        let selves = []
        let given = []
        let nRead = 0
        let st = {
            name: 7,
            waitMs: 5,
            run(o) {
                selves.push(this)
                given.push(o)
            },
        }
        let once = Object.defineProperty({}, 'run', {
            enumerable: true,
            get() {
                nRead++
                return () => {
                    throw new Error('x')
                }
            },
        })
        let a = await run({ steps: [st, {}, { name: '', waitMs: null, run: null }, once] })
        //規則: run 以該步物件為 this 呼叫
        assert.equal(selves.length, 1)
        assert.equal(selves[0], st)
        //規則: run 傳入 {page, context, url}(jsdoc 之 opt.steps)
        assert.deepStrictEqual(Object.keys(given[0]).sort(), ['context', 'page', 'url'])
        assert.equal(given[0].page, a.page)
        assert.equal(await given[0].context.newPage(), a.page)
        assert.equal(given[0].url, U)
        //規則: 未給 waitMs(undefined、null)或 0 者不等待
        assert.deepStrictEqual(a.seen.waits, [5])
        //規則: 名稱為空者以序號為名; 失敗之步記於 failedSteps
        assert.deepStrictEqual(a.r.failedSteps, ['S4_4'])
        assert.equal(nRead, 1)
        let f = await run({ steps: [{ name: 7, run: () => Promise.reject(new Error('x')) }, { name: '', run: () => Promise.reject(new Error('x')) }] })
        assert.deepStrictEqual(f.r.failedSteps, ['S1_7', 'S2_2'])
        //規則: 空陣列為不執行任何步驟
        let e = await run({ steps: [] })
        assert.deepStrictEqual([e.r.nReqs, e.r.failedSteps, e.seen.waits], [0, [], []])
        for (let v of [undefined, null]) {
            //規則: 未給(undefined、null)取預設: 開啟 opt.url 後等 10 秒
            let d = await run({ steps: v })
            assert.deepStrictEqual(d.seen.waits, [10000], String(v))
        }
    })

    it('origins: 非陣列、元素非來源之標準寫法或讀取拋錯即拒; 有效者決定記錄之來源', async function () {
        for (let [label, v] of [['str', 'http://ZZMARKER'], ['obj', {}], ['num', 5], ['false', false], ['set', new Set([U])], ['revoked', revoked()]]) {
            //規則: opt.origins 給了而非陣列即拒(字串會以子字串比對而誤收他來源)
            await rejects({ origins: v }, mArrO, `origins ${label}`)
        }
        await rejects(getterOf('origins'), mArrO, 'origins getter')
        for (let [label, v] of [['num', 5], ['empty', ''], ['null', null], ['slash', `${U}/`], ['path', `${U}/ZZMARKER`], ['upper', 'HTTP://A.B'], ['port', 'http://a.b:80'], ['host', 'ZZMARKER'], ['url', new URL(U)]]) {
            //規則: 元素須為來源之標準寫法(以 === 比對, 其餘寫法永不相符而靜默記不到任何請求)
            await rejects({ origins: [U, v] }, mOrigin(1), `origin ${label}`)
        }
        await rejects({ origins: new Array(2) }, mOrigin(0), 'origin hole')

        let emit = [`${U}/a`, 'https://other.test:8443/b', 'http://third.test/c']
        let paths = (x) => x.j.reqs.map((q) => q.path).sort()
        for (let v of [undefined, null]) {
            //規則: 未給(undefined、null)為 opt.url 之來源
            assert.deepStrictEqual(paths(await run({ origins: v }, emit)), ['/a'], String(v))
        }
        //規則: 只記錄 opt.origins 內之來源; 空陣列為皆不記錄
        assert.deepStrictEqual(paths(await run({ origins: ['https://other.test:8443', 'http://third.test'] }, emit)), ['/b', '/c'])
        assert.deepStrictEqual(paths(await run({ origins: [] }, emit)), [])
        //規則: 不透明來源(如 file:)之標準寫法為 'null'
        assert.deepStrictEqual(paths(await run({ url: 'file:///x.html', origins: ['null'] }, ['file:///d', `${U}/a`])), ['/d'])
        assert.deepStrictEqual(paths(await run({ url: 'file:///x.html' }, ['file:///d', `${U}/a`])), ['/d'])
    })

    it('interceptXhrBody: 非布林或讀取拋錯即拒; false 不攔截, 未給者攔截', async function () {
        for (let [label, v] of [['str', 'false'], ['zero', 0], ['one', 1], ['empty', ''], ['obj', {}]]) {
            //規則: 決定是否改寫頁面之 XMLHttpRequest, 給了而非布林即拒
            await rejects({ interceptXhrBody: v }, 'invalid opt.interceptXhrBody: must be a boolean', label)
        }
        await rejects(getterOf('interceptXhrBody'), 'invalid opt.interceptXhrBody: must be a boolean', 'getter')
        for (let [v, n] of [[false, 0], [true, 1], [undefined, 1], [null, 1]]) {
            let a = await run({ interceptXhrBody: v })
            assert.deepStrictEqual([a.seen.exposed, a.seen.inits], [n, n], String(v))
        }
    })

    it('viewport: 非一般物件、寬高非正整數或讀取拋錯即拒; 有效者原值傳入, 未給者 1600x900', async function () {
        let bad = [['num', 5], ['str', 'ZZMARKER'], ['arr', [10, 10]], ['false', false], ['empty', {}], ['noH', { width: 10 }], ['noW', { height: 10 }], ['zero', { width: 0, height: 10 }], ['neg', { width: 10, height: -1 }], ['dec', { width: 10.5, height: 10 }], ['numstr', { width: '10', height: 10 }], ['inst', new Inst()], ['revoked', revoked()], ['getW', getterOf('width', { height: 10 })], ['getH', getterOf('height', { width: 10 })]]
        for (let [label, v] of bad) {
            //規則: 視窗大小決定網頁之版面與發出之請求, 給了而無效即拒
            await rejects({ viewport: v }, mView, label)
        }
        await rejects(getterOf('viewport'), mView, 'getter')
        for (let [v, want] of [[{ width: 800, height: 600 }, { width: 800, height: 600 }], [{ width: 1, height: 1 }, { width: 1, height: 1 }], [undefined, { width: 1600, height: 900 }], [null, { width: 1600, height: 900 }]]) {
            let a = await run({ viewport: v })
            assert.deepStrictEqual(a.seen.contexts, [{ viewport: want }], JSON.stringify(v))
        }
    })

    it('fpBase、diff: 無效或讀取拋錯即拒; 未給或空字串者不比對', async function () {
        for (let [label, v] of [['num', 5], ['blank', '  '], ['nul', 'ZZMARKER\0'], ['obj', {}], ['false', false]]) {
            //規則: 決定是否比對與比對之對象, 給了而無效即拒(不得靜默不比對)
            await rejects({ fpBase: v }, `invalid opt.fpBase: ${mPath}`, `fpBase ${label}`)
        }
        await rejects(getterOf('fpBase'), `invalid opt.fpBase: ${mPath}`, 'fpBase getter')
        for (let [label, v] of [['num', 5], ['str', 'ZZMARKER'], ['arr', []], ['false', false], ['fun', () => {}], ['inst', new Inst()], ['revoked', revoked()]]) {
            await rejects({ diff: v }, 'invalid opt.diff: must be a readable object', `diff ${label}`)
        }
        await rejects(getterOf('diff'), 'invalid opt.diff: must be a readable object', 'diff getter')
        for (let key of ['keyOf', 'skip']) {
            for (let [label, v] of [['str', 'ZZMARKER'], ['num', 5], ['false', false]]) {
                //規則: keyOf、skip 決定比對之口徑, 給了而非函數即拒(於擷取之前, 不待寫檔後才發現)
                await rejects({ diff: { [key]: v } }, `invalid opt.diff.${key}: must be a function`, `diff.${key} ${label}`)
            }
            await rejects({ diff: getterOf(key) }, `invalid opt.diff.${key}: must be a function`, `diff.${key} getter`)
        }

        let fpBase = path.join(fd, 'base.json')
        fs.writeFileSync(fpBase, JSON.stringify({ reqs: [{ stage: 'S1_1', path: '/a' }, { stage: 'S1_1', path: '/poll' }] }), 'utf8')
        for (let v of ['', undefined, null, path.join(fd, 'none.json')]) {
            //規則: 未給、空字串或檔案不存在(首次擷取)者不比對
            assert.equal((await run({ fpBase: v }, [`${U}/a`])).r.diff, null, String(v))
        }
        for (let v of [undefined, null, {}, { keyOf: null, skip: undefined }]) {
            //規則: diff 與其各鍵未給取預設(以 path 比對, 皆比對)
            assert.deepStrictEqual((await run({ fpBase, diff: v }, [`${U}/a`])).r.diff, { nBase: 2, nNow: 1, added: [], removed: ['S1 | /poll'] }, JSON.stringify(v))
        }
        let d = await run({ fpBase, diff: { keyOf: (q) => `k${q.path}`, skip: (q) => q.path === '/poll' } }, [`${U}/b`])
        assert.deepStrictEqual(d.r.diff, { nBase: 1, nNow: 1, added: ['S1 | k/b'], removed: ['S1 | k/a'] })
    })

    it('headless、browserChannel、executablePath: 無效或讀取拋錯即拒(不改啟動其他瀏覽器); 給 launchBrowser 者不讀', async function () {
        for (let [label, v] of [['str', 'false'], ['zero', 0], ['obj', {}]]) {
            //規則: 決定啟動何種瀏覽器, 給了而無效即拒(w-playwright 視無效值為未給而改用預設)
            await rejects({ headless: v }, 'invalid opt.headless: must be a boolean', `headless ${label}`, false)
        }
        await rejects(getterOf('headless'), 'invalid opt.headless: must be a boolean', 'headless getter', false)
        for (let [label, v] of [['num', 5], ['str', 'ZZMARKER'], ['blank', ' '], ['case', 'MsEdge'], ['false', false], ['arr', ['msedge']]]) {
            await rejects({ browserChannel: v }, mChannel, `channel ${label}`, false)
        }
        await rejects(getterOf('browserChannel'), mChannel, 'channel getter', false)
        for (let [label, v] of [['num', 5], ['blank', '  '], ['nul', 'ZZMARKER\0'], ['false', false]]) {
            await rejects({ executablePath: v }, `invalid opt.executablePath: ${mPath}`, `exe ${label}`, false)
        }
        await rejects(getterOf('executablePath'), `invalid opt.executablePath: ${mPath}`, 'exe getter', false)

        //規則: 給了 launchBrowser 則不使用(亦不讀)此三鍵
        let o = {}
        for (let k of ['headless', 'browserChannel', 'executablePath']) getterOf(k, o)
        assert.equal((await run(o)).r.nReqs, 0)

        //規則: 未給(undefined、null)或空字串者取預設: 無頭、不指定通道與執行檔
        for (let v of [undefined, null]) {
            let seen = []
            let restore = wpw.setBrowserTypeForTest({
                launch: async (x) => {
                    seen.push(x)
                    return fakeBrowser().browser
                },
            })
            try {
                await captureConsole(() => capture(path.join(fd, `dft${++seq}.json`), { url: U, steps: [], headless: v, browserChannel: v ?? '', executablePath: v === null ? '' : v }))
            }
            finally {
                restore()
            }
            assert.deepStrictEqual(seen.map((x) => [x.headless, x.channel, x.executablePath]), [[true, undefined, undefined]], String(v))
        }
    })

    it('diffCapture: opt 非一般物件、keyOf 或 skip 無效即拒, 未給取預設', function () {
        let base = [{ stage: 'S1', path: '/a' }]
        for (let [label, v] of [['num', 5], ['arr', []], ['inst', new Inst()], ['revoked', revoked()]]) {
            //規則: 比對之口徑無效即拒, 不改用預設
            assert.throws(() => diffCapture(base, base, v), { message: 'invalid opt: must be a readable object' }, label)
        }
        for (let key of ['keyOf', 'skip']) {
            for (let o of [{ [key]: 'ZZMARKER' }, { [key]: false }, getterOf(key)]) {
                assert.throws(() => diffCapture(base, base, o), { message: `invalid opt.${key}: must be a function` }, key)
            }
        }
        for (let v of [undefined, null, {}, { keyOf: null, skip: undefined }]) {
            assert.deepStrictEqual(diffCapture(base, [{ stage: 'S1', path: '/b' }], v), { nBase: 1, nNow: 1, added: ['S1 | /b'], removed: ['S1 | /a'] })
        }
    })

})


describe('capture: 瀏覽器介面之錯誤(固定文字加錯誤碼, 原始錯誤保留於 cause)', function () {
    this.timeout(30000)

    let fd = path.resolve('./test/_tmp/capture_err')
    let U = 'http://127.0.0.1:8099'

    before(function () {
        fs.rmSync(fd, { recursive: true, force: true })
        fs.mkdirSync(fd, { recursive: true })
    })

    after(function () {
        fs.rmSync(fd, { recursive: true, force: true })
        assert.ok(!fs.existsSync(fd))
    })

    //native, 訊息含本機路徑之原生錯誤
    let native = (props = {}) => Object.assign(new Error('browser failed at C:\\ZZMARKER\\chrome.exe --user-data-dir=C:\\ZZMARKER'), props)

    //fakes, 假瀏覽器, over 改寫 page、context、browser 之介面
    let fakes = (over = {}) => {
        let page = Object.assign(new EventEmitter(), { exposeFunction: async () => {}, addInitScript: async () => {}, waitForTimeout: async () => {} }, over.page)
        let context = { newPage: async () => page, ...over.context }
        let st = { closed: 0 }
        let browser = {
            newContext: async () => context,
            close: async () => {
                st.closed++
            },
            ...over.browser,
        }
        return { browser, page, st }
    }

    let fail = (err) => async () => {
        throw err
    }

    //errOf, 執行一次並回傳拒絕之錯誤; 斷言未寫結果、主控台不帶原文
    let errOf = async (opt) => {
        let fpOut = path.join(fd, 'out.json')
        let err = null
        let con = await captureConsole(async () => {
            err = await capture(fpOut, { url: U, steps: [], ...opt }).then(() => null, (e) => e)
        })
        assert.ok(err)
        assert.ok(!fs.existsSync(fpOut))
        assert.ok(!`${con.out}${con.err}`.includes('ZZMARKER'))
        return err
    }

    it('啟動瀏覽器失敗(預設啟動點): 帶 w-playwright 之 code, cause 為其原錯誤; 注入之 launchBrowser 自拋者原樣', async function () {
        let restore = wpw.setBrowserTypeForTest({ launch: fail(native()) })
        let err
        try {
            err = await errOf({})
        }
        finally {
            restore()
        }
        //規則: 啟動失敗之訊息為固定文字加錯誤碼, 不印可能含本機路徑之原文; 原始錯誤以 cause 保留
        assert.equal(err.message, '啟動瀏覽器失敗(E_LAUNCH)')
        assert.equal(err.code, 'E_LAUNCH')
        assert.ok(err.cause instanceof Error)
        assert.equal(err.cause.code, 'E_LAUNCH')

        restore = wpw.setBrowserTypeForTest({ launch: fail(new Error('browserType.launch: Executable doesn\'t exist at C:\\ZZMARKER\\chrome-headless-shell.exe')) })
        try {
            err = await errOf({})
        }
        finally {
            restore()
        }
        //規則: 受管瀏覽器缺檔者另附安裝之方法
        assert.equal(err.message, '啟動瀏覽器失敗(E_BROWSER_MISSING): 未安裝受管瀏覽器, 請先執行 await wpw.ensureChromium()')
        assert.equal(err.code, 'E_BROWSER_MISSING')

        let own = new Error('使用方自拋')
        //規則: 使用方注入之函數自拋之錯誤原樣拋出
        assert.equal(await errOf({ launchBrowser: fail(own) }), own)
    })

    it('準備瀏覽器頁面、等待步驟完成、關閉瀏覽器之失敗: 固定文字加錯誤碼, cause 為原錯誤, 並關閉瀏覽器', async function () {
        let cases = [
            ['準備瀏覽器頁面', (e) => ({ browser: { newContext: fail(e) } })],
            ['準備瀏覽器頁面', (e) => ({ context: { newPage: fail(e) } })],
            ['準備瀏覽器頁面', (e) => ({ page: { exposeFunction: fail(e) } })],
            ['準備瀏覽器頁面', (e) => ({ page: { addInitScript: fail(e) } })],
            ['等待步驟完成', (e) => ({ page: { waitForTimeout: fail(e) } })],
            ['關閉瀏覽器', (e) => ({ browser: { close: fail(e) } })],
        ]
        for (let [i, [what, over]] of cases.entries()) {
            for (let [props, why] of [[{}, '未知原因'], [{ code: 'ECONNRESET' }, 'ECONNRESET']]) {
                let e0 = native(props)
                let f = fakes(over(e0))
                let err = await errOf({ launchBrowser: async () => f.browser, steps: [{ waitMs: 1 }] })
                //規則: 瀏覽器介面之錯誤為「<動作>失敗(<錯誤碼, 無則未知原因>)」, 原始錯誤保留於 cause, 錯誤碼保留於 code
                assert.equal(err.message, `${what}失敗(${why})`, `${i}`)
                assert.equal(err.cause, e0, `${i}`)
                assert.equal(err.code, props.code, `${i}`)
                assert.equal('code' in err, !!props.code, `${i}`)
                //規則: 失敗時仍關閉瀏覽器
                if (what !== '關閉瀏覽器') assert.equal(f.st.closed, 1, `${i}`)
            }
        }
    })

    it('處理請求完成事件之失敗: 瀏覽器介面者以固定文字包裝; classify、maskUrl 自拋者原樣', async function () {
        let good = () => ({
            url: () => `${U}/a`,
            resourceType: () => 'xhr',
            response: async () => ({ status: () => 200, body: async () => Buffer.from('ok'), headers: () => ({}) }),
            headers: () => ({}),
            postDataBuffer: () => null,
            timing: () => ({ responseEnd: 5, requestStart: 1 }),
            method: () => 'GET',
        })
        let withReq = async (over, opt = {}) => {
            let f = fakes()
            let err = await errOf({ launchBrowser: async () => f.browser, steps: [{ run: () => f.page.emit('requestfinished', { ...good(), ...over }) }], ...opt })
            assert.equal(f.st.closed, 1)
            return err
        }
        for (let key of ['url', 'resourceType', 'response', 'headers', 'postDataBuffer', 'timing', 'method']) {
            let e0 = native()
            let err = await withReq({
                [key]: () => {
                    throw e0
                },
            })
            //規則: 事件處理中瀏覽器介面之錯誤不印原文, 以 cause 保留
            assert.equal(err.message, '處理請求完成事件失敗(未知原因)', key)
            assert.equal(err.cause, e0, key)
        }
        let e1 = native()
        let err1 = await withReq({
            response: async () => ({
                status: () => {
                    throw e1
                },
                body: async () => Buffer.from('ok'),
                headers: () => ({}),
            }),
        })
        assert.deepStrictEqual([err1.message, err1.cause], ['處理請求完成事件失敗(未知原因)', e1])
        for (let key of ['classify', 'maskUrl']) {
            let own = new Error(`使用方自拋 ${key}`)
            //規則: 使用方注入之函數自拋之錯誤原樣拋出
            assert.equal(await withReq({}, {
                [key]: () => {
                    throw own
                },
            }), own, key)
        }
    })

})
