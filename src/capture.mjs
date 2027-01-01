// 擷取:以瀏覽器(經 w-playwright 啟動之 Chromium 系瀏覽器)依使用方注入之步驟操作網頁, 記錄網頁送往各服務之請求, 作為組成情境(scenario)之依據;
// 網頁改版後重新擷取, 並與上次之擷取結果比對. 本模組不含任何特定系統之登入或編碼: 登入狀態由 opt.prepare 注入, 請求本體由 opt.decode 解讀
//
// 請求本體: 網頁以 XMLHttpRequest 送出 Blob 或 ArrayBuffer 時, playwright 之 postDataBuffer 取不到, 故於頁面內攔截 XMLHttpRequest.send 讀出本體回傳,
//   並加標頭 X-Cap-Id 供對應(編號於整次擷取內唯一, 本體用完即刪, 見 capBody.mjs; opt.interceptXhrBody 為 false 時不攔截; 跨來源之請求加標頭會觸發預檢, 須伺服器允許該標頭)
import getOptReader from 'wsemi/src/getOptReader.mjs'
import chkPath from 'wsemi/src/chkPath.mjs'
import getErrorMessage from 'wsemi/src/getErrorMessage.mjs'
import isPlainObj from 'wsemi/src/isPlainObj.mjs'
import fsExists from 'wsemi/src/fsExists.mjs'
import fsReadJson from 'wsemi/src/fsReadJson.mjs'
import fsWriteTextAtomic from 'wsemi/src/fsWriteTextAtomic.mjs'
import fsChkFileTarget from 'wsemi/src/fsChkFileTarget.mjs'
import fsGetAbsPath from 'wsemi/src/fsGetAbsPath.mjs'
import wpw from 'w-playwright'
import { codeOf, writeError } from './scenario.mjs'
import { initCapBody, genCapBodies } from './capBody.mjs'


const isfun = (v) => typeof v === 'function'

//originOf, 網址之來源(不透明來源如 file: 為 'null'), 非絕對網址回 ''
const originOf = (v) => {
    try {
        return new URL(v).origin
    }
    catch {
        return ''
    }
}

//isOrigin, 是否為來源之標準寫法(以 === 比對, 帶路徑、尾斜線、大寫或預設埠者永不相符, 故不收); 'null' 為不透明來源
const isOrigin = (v) => typeof v === 'string' && v !== '' && (v === 'null' || originOf(v) === v)

//isPathOrEmpty, 路徑字串, 空字串為未給(同各路徑鍵之預設值)
const isPathOrEmpty = (v) => v === '' || chkPath(v, 'path', { nonBlank: true }) === ''
const PATH_DESC = 'an empty string or a non-blank path string without NUL characters'

//isChannelOrEmpty, 通道以 w-playwright 之判定為準(其不收者視為未給而改用受管瀏覽器, 且不提示), 空字串為未給
const isChannelOrEmpty = (v) => v === '' || wpw.getChromiumLaunchOptions({ channel: v }).channel === v


//readStep, 嚴格讀取 opt.steps 之一步 {name, run, waitMs}(皆可省略); run 仍以該步物件為 this 呼叫
const readStep = (st, i) => {
    const at = `opt.steps[${i}]`
    const rs = getOptReader('w-scan-stress capture', st, { name: at })
    if (rs.opt !== 'object') throw new Error(`invalid ${at}: must be a readable object`)
    const run = rs.strict('run', undefined, isfun, 'a function')
    return {
        name: rs.strict('name', '', (v) => typeof v === 'string' || typeof v === 'number', 'a string or a number'),
        run: run ? (o) => run.call(st, o) : undefined,
        waitMs: rs.strictNum('waitMs', 0, { use: 'timer' }, 'a number of milliseconds from 0 to 2147483647'),
    }
}


//readDiffOpt, 嚴格讀取比對之設定: keyOf、skip 決定比對之口徑
const readDiffOpt = (rd) => ({
    keyOf: rd.strict('keyOf', (r) => r.func || r.path, isfun, 'a function'),
    skip: rd.strict('skip', () => false, isfun, 'a function'),
})


/**
 * 包裝瀏覽器介面(w-playwright、Playwright)之錯誤
 *
 * 訊息為「<動作>失敗(<錯誤碼>)」，不帶原文(可能含本機路徑與瀏覽器之命令列)；原始錯誤保留於cause，錯誤碼保留於code，無錯誤碼者為「未知原因」；受管瀏覽器缺檔(E_BROWSER_MISSING)另附安裝之方法
 *
 * @param {String} what 輸入動作名稱字串(如'啟動瀏覽器')
 * @param {*} err 輸入原始錯誤
 * @returns {Error} 回傳錯誤物件
 */
const browserError = (what, err) => {
    const code = codeOf(err)
    const hint = code === 'E_BROWSER_MISSING' ? ': 未安裝受管瀏覽器, 請先執行 await wpw.ensureChromium()' : ''
    const e = new Error(`${what}失敗(${code || '未知原因'})${hint}`, { cause: err })
    if (code) e.code = code
    return e
}

//inBrowser, 執行一次瀏覽器介面之呼叫, 其錯誤以 browserError 包裝
const inBrowser = async (what, fun) => {
    try {
        return await fun()
    }
    catch (err) {
        throw browserError(what, err)
    }
}


//queryNameOf, 查詢字串一段之參數名(解碼後; 供判定是否遮蔽)
const queryNameOf = (seg) => [...new URLSearchParams(seg.split('=')[0]).keys()].join('')


/**
 * 預設之網址遮蔽：查詢參數名含token、key、secret、password、auth者改為<masked>
 *
 * 只改寫命中之參數值(同名多個者全部)，路徑、參數名與其餘查詢字串逐字保留(不重新編碼)；無值之參數(如?token)無值可遮，原樣保留；不含片段(#之後)
 *
 * @param {URL} u 輸入網址物件，以其href可解析為絕對網址判定(其他執行環境所建之網址物件亦收)
 * @returns {String} 回傳路徑與查詢字串
 * @throws {Error} u非物件或其href無法解析為絕對網址時拋錯(invalid u: must be a URL object)
 */
export function maskUrlDef(u) {
    const href = u !== null && typeof u === 'object' ? u.href : ''
    if (!originOf(href)) throw new Error('invalid u: must be a URL object')
    const v = new URL(href)
    const segs = v.search.slice(1).split('&').map((seg) => {
        const i = seg.indexOf('=')
        return i >= 0 && /token|key|secret|password|auth/i.test(queryNameOf(seg)) ? `${seg.slice(0, i)}=<masked>` : seg
    })
    return v.pathname + (v.search ? `?${segs.join('&')}` : '')
}


//ckReqs, 檢核請求紀錄之陣列, 有誤回傳訊息, 無誤回傳''
const ckReqs = (v, name) => {
    if (!Array.isArray(v)) return `invalid ${name}: must be an array`
    const i = Array.from(v).findIndex((r) => !isPlainObj(r))
    return i >= 0 ? `invalid ${name}[${i}]: must be an object` : ''
}


/**
 * 比對兩次擷取之各階段請求，階段以序號(S1、S2…)比對，請求以opt.keyOf取鍵
 *
 * @param {Array} reqsBase 輸入上次之請求陣列
 * @param {Array} reqs 輸入本次之請求陣列
 * @param {Object} [opt={}] 輸入設定物件
 * @param {Function} [opt.keyOf] 輸入請求之比對鍵函數，傳入請求紀錄，預設取r.func或r.path
 * @param {Function} [opt.skip] 輸入不比對之請求判斷函數(如輪詢)，傳入請求紀錄回傳布林值，預設皆比對
 * @returns {Object} 回傳{nBase,nNow,added,removed}
 * @throws {Error} reqsBase、reqs非陣列或元素非一般物件，或opt非一般物件，或keyOf、skip給了而非函數或讀取拋錯時拋錯(兩鍵決定比對之口徑，不改用預設)
 */
export function diffCapture(reqsBase, reqs, opt = {}) {
    const msg = ckReqs(reqsBase, 'reqsBase') || ckReqs(reqs, 'reqs')
    if (msg) throw new Error(msg)
    const { keyOf: keyOfReq, skip } = readDiffOpt(getOptReader('w-scan-stress diffCapture', opt))
    const keyOf = (r) => `${String(r.stage).split('_')[0]} | ${keyOfReq(r)}`
    const sb = new Set(reqsBase.filter((r) => !skip(r)).map(keyOf))
    const sn = new Set(reqs.filter((r) => !skip(r)).map(keyOf))
    return {
        nBase: sb.size,
        nNow: sn.size,
        added: [...sn].filter((k) => !sb.has(k)),
        removed: [...sb].filter((k) => !sn.has(k)),
    }
}


//capIdOf, 請求之本體編號(capBody.mjs 所加之標頭), 無者為 ''(重新導向後之請求, 瀏覽器介面不提供該標頭, 故亦無)
const capIdOf = (req) => req.headers()['x-cap-id'] || ''


/**
 * 以瀏覽器擷取網頁操作時所發出之請求
 *
 * 依序執行opt.steps，每步為一個階段(S1_<名稱>、S2_<名稱>…)，期間完成之請求記入該階段；步驟失敗時印出訊息並繼續後續步驟，失敗之階段記於failedSteps；
 * 只記錄opt.origins內之來源，其中XHR與fetch視為服務之請求逐筆記錄，其餘(網頁、腳本、樣式、圖片等)只計數
 *
 * 瀏覽器一律經w-playwright之launchChromium啟動(命令列恆含停用AutofillAiWalletPrivatePasses之守門參數，避免Windows上Chromium每次啟動即使目前使用者之錯誤密碼次數加1)；
 * 預設用Playwright受管之headless shell，缺檔時reject帶code為E_BROWSER_MISSING之錯誤(不自動下載)，請先執行`await wpw.ensureChromium()`(`import wpw from 'w-playwright'`)；
 * 內網或無法下載受管瀏覽器時，以opt.browserChannel使用本機已安裝之Chrome('chrome')或Edge('msedge')(須自行安裝；w-playwright已驗之版本見其README〈驗證狀態〉，未列者不視為已證)，或以opt.executablePath指定瀏覽器；
 * 離線時以環境變數PLAYWRIGHT_BROWSERS_PATH指向預先複製之受管瀏覽器資料夾(須在載入本模組前設定)
 *
 * opt各鍵一律嚴格讀取：未給(undefined、null)取預設，給了而無效或讀取拋錯即以'invalid opt.<鍵>: must …'(陣列帶索引，不帶傳入之值)拒絕，先於啟動瀏覽器與寫檔；給了opt.launchBrowser則不讀opt.headless、opt.browserChannel、opt.executablePath
 *
 * 瀏覽器介面之錯誤(啟動、準備頁面、處理請求完成事件、等待、關閉)以「<動作>失敗(<錯誤碼，無則未知原因>)」拋出，不帶原文(可能含本機路徑)，原始錯誤保留於cause；使用方注入之函數自拋之錯誤原樣拋出
 *
 * @param {String} fpOut 輸入擷取結果(JSON)之輸出路徑字串，內容為{time,url,nStatic,failedSteps,reqs}；非字串、空字串、純空白或含NUL者於啟動瀏覽器前reject(結果以原子寫入，寫入失敗保留舊檔且不留暫存檔)
 * @param {Object} opt 輸入設定物件，須為一般物件(只讀自有屬性)
 * @param {String|URL} opt.url 輸入網頁網址字串(須為絕對網址)或URL物件，必填
 * @param {Array} [opt.steps] 輸入步驟陣列，每步為一般物件{name,run,waitMs}(皆可省略)，name為字串或數字，run為函數，傳入{page,context,url}，執行完等待waitMs毫秒(0~2147483647)，空陣列為不執行任何步驟，預設[{name:'entry',run:開啟opt.url,waitMs:10000}]
 * @param {Function} [opt.prepare] 輸入開始前之準備函數，傳入{page,context,url}(如寫入登入狀態)
 * @param {Array} [opt.origins] 輸入記錄之來源陣列，各元素須為來源之標準寫法(如'https://example.com:8080'，不帶路徑與尾斜線)，預設[opt.url之來源]
 * @param {Function} [opt.classify] 輸入請求之服務分類函數，傳入{url,resourceType}，回傳服務鍵名、'static'(只計數)或''(不記錄)，預設XHR與fetch為'api'
 * @param {Function} [opt.decode] 輸入請求之解讀函數，傳入{method,url,reqBody,resBody,resHeaders,status}，回傳併入紀錄之欄位物件(如{func,args,rows})，不得回傳登入狀態之值
 * @param {Function} [opt.maskUrl] 輸入網址之遮蔽函數，傳入網址物件回傳紀錄之路徑字串，預設maskUrlDef；給了而非函數或讀取拋錯即拒絕(其他函數鍵prepare、classify、decode、launchBrowser同)
 * @param {Boolean} [opt.interceptXhrBody=true] 輸入是否攔截XMLHttpRequest之二進位本體布林值
 * @param {String} [opt.fpBase=''] 輸入上次之擷取結果路徑字串，給予則比對各階段之請求，空字串為未給，檔案不存在(如首次擷取)則不比對
 * @param {Object} [opt.diff] 輸入比對之設定物件{keyOf,skip}，同diffCapture之opt
 * @param {Boolean} [opt.headless=true] 輸入是否無頭執行瀏覽器布林值
 * @param {String} [opt.browserChannel=''] 輸入使用本機瀏覽器之通道字串，須為w-playwright支援者，例如'chrome'、'msedge'，空字串為未給
 * @param {String} [opt.executablePath=''] 輸入瀏覽器執行檔路徑字串，空字串為未給
 * @param {Function} [opt.launchBrowser] 輸入啟動瀏覽器之函數，回傳playwright之Browser(或其Promise)，給予則不使用opt.headless、opt.browserChannel、opt.executablePath，擷取結束時關閉之；注入者須經w-playwright之launchChromium啟動(例如`() => wpw.launchChromium({ headless: true })`)，未經其啟動之瀏覽器不含守門參數
 * @param {Object} [opt.viewport={width:1600,height:900}] 輸入視窗大小物件，width與height皆須為正整數
 * @returns {Promise} 回傳Promise，resolve回傳{fpOut,nReqs,nStatic,failedSteps,diff}，failedSteps為失敗步驟之階段名稱陣列，diff為與上次之比對(未給opt.fpBase則為null)，reject回傳錯誤；預設啟動瀏覽器失敗時訊息為「啟動瀏覽器失敗(<錯誤碼>)」並帶w-playwright之code(如E_BROWSER_MISSING、E_ENV、E_LOGON_GUARD、E_LAUNCH)，cause為其原錯誤
 */
async function capture(fpOut, opt = {}) {
    //必須參數 fpOut 為寫入目標: 無效即拒(非字串、空字串、純空白、含 NUL), 先於啟動瀏覽器
    const msgFpOut = chkPath(fpOut, 'fpOut', { nonBlank: true })
    if (msgFpOut) throw new Error(msgFpOut)
    //寫不進去者(為資料夾、唯讀、上層是檔案、保留名等)亦先拒, 免操作完網頁才失敗; 判定同其後之原子寫入(wsemi fsChkFileTarget)
    const msgTar = fsChkFileTarget(fpOut, 'fpOut', { atomic: true })
    if (msgTar) throw new Error(msgTar)
    //各路徑於任何等待之前定案為絕對路徑(呼叫端其後切換工作目錄不影響); 先以原字串檢測再轉, 回傳值與訊息仍用原字串
    const fpOutAbs = fsGetAbsPath(fpOut)
    //opt 經 getOptReader: undefined、null 視為未給; 只讀自有屬性, 每鍵只讀一次
    const rd = getOptReader('w-scan-stress capture', opt).assertOpt()
    const urlIn = rd.read('url')
    const url = urlIn instanceof URL ? urlIn.href : urlIn
    if (typeof url !== 'string' || !url) throw new Error('invalid opt.url: must be a non-empty string or URL')
    if (!originOf(url)) throw new Error('invalid opt.url: must be an absolute URL')
    //函數鍵給了而非函數或讀取拋錯即拒絕(maskUrl改用預設之遮蔽可能把使用方欲遮之值寫入結果; 其餘改用預設即靜默改變擷取行為)
    const maskUrl = rd.strict('maskUrl', maskUrlDef, isfun, 'a function')
    const classify = rd.strict('classify', ({ resourceType }) => (resourceType === 'xhr' || resourceType === 'fetch') ? 'api' : 'static', isfun, 'a function')
    const prepare = rd.strict('prepare', undefined, isfun, 'a function')
    const decode = rd.strict('decode', undefined, isfun, 'a function')
    const launchBrowser = rd.strict('launchBrowser', undefined, isfun, 'a function')
    //其餘各鍵決定執行方式(steps、interceptXhrBody、viewport、headless、browserChannel、executablePath)或資料口徑(origins、fpBase、diff), 給了而無效或讀取拋錯亦拒絕, 皆先於啟動瀏覽器與寫檔
    //陣列鍵經 strictArr: 檢核時即取副本, 稀疏之空位為 undefined, 各元素只讀一次
    const origins = rd.strictArr('origins', undefined, {}, 'an array of origins') || [originOf(url)]
    origins.forEach((v, i) => {
        if (!isOrigin(v)) throw new Error(`invalid opt.origins[${i}]: must be an origin such as 'https://example.com:8080'`)
    })
    const stepsIn = rd.strictArr('steps', undefined, {}, 'an array of step objects')
    const steps = stepsIn ? stepsIn.map(readStep) : [{ name: 'entry', run: ({ page }) => page.goto(url, { waitUntil: 'domcontentloaded' }), waitMs: 10000 }]
    const isbol = (v) => typeof v === 'boolean'
    const intercept = rd.strict('interceptXhrBody', true, isbol, 'a boolean')
    let viewport = { width: 1600, height: 900 }
    rd.strict('viewport', undefined, (v) => {
        if (!isPlainObj(v)) return false
        viewport = { width: v.width, height: v.height }
        return [viewport.width, viewport.height].every((n) => Number.isInteger(n) && n > 0)
    }, 'an object whose width and height are positive integers')
    const fpBase = rd.strict('fpBase', '', isPathOrEmpty, PATH_DESC)
    const fpBaseAbs = fpBase ? fsGetAbsPath(fpBase) : ''
    const diffIn = rd.strict('diff', undefined, isPlainObj, 'a readable object')
    const diffOpt = readDiffOpt(getOptReader('w-scan-stress capture', diffIn, { name: 'opt.diff' }))

    let browser
    let closeBrowser = () => browser.close()
    if (launchBrowser) {
        browser = await launchBrowser.call(opt)
    }
    else {
        const lo = { headless: rd.strict('headless', true, isbol, 'a boolean') }
        const channel = rd.strict('browserChannel', '', isChannelOrEmpty, 'an empty string or a channel supported by w-playwright such as \'chrome\' or \'msedge\'')
        const executablePath = rd.strict('executablePath', '', isPathOrEmpty, PATH_DESC)
        if (channel) lo.channel = channel
        if (executablePath) lo.executablePath = fsGetAbsPath(executablePath)
        browser = await inBrowser('啟動瀏覽器', () => wpw.launchChromium(lo))
        //自行啟動者限時關閉, 卡住即結束其行程(主行程識別碼於卡住之後取不到, 故啟動後隨即取得); 使用方注入者可能連到他機, 不結束其行程
        const pid = await wpw.getBrowserPid(browser)
        closeBrowser = async () => {
            const r = await wpw.closeBrowser(browser, { pid })
            //closed、killed、gone 皆已無該瀏覽器, 擷取結果照用; 其餘(結束不了或無從確認)為關閉失敗
            if (!['closed', 'killed', 'gone'].includes(r)) throw new Error(`close browser: ${r}`)
            if (r !== 'closed') console.log('瀏覽器未於時限內關閉, 已結束其行程')
        }
    }
    const reqs = []
    const nStatic = {}
    const failedSteps = []
    const bodies = genCapBodies()
    try {
        const context = await inBrowser('準備瀏覽器頁面', () => browser.newContext({ viewport }))
        const page = await inBrowser('準備瀏覽器頁面', () => context.newPage())

        //請求本體之攔截
        if (intercept) {
            await inBrowser('準備瀏覽器頁面', () => page.exposeFunction('__capBody', bodies.push))
            await inBrowser('準備瀏覽器頁面', () => page.addInitScript(initCapBody))
            //無人會再取用之本體即刪: 請求失敗者, 以及頁面關閉時未有請求正在處理者
            page.on('requestfailed', (req) => {
                const id = capIdOf(req)
                if (id) bodies.release(id)
            })
            page.on('close', bodies.prune)
        }

        if (prepare) await prepare.call(opt, { page, context, url })

        let stage = ''
        const t0 = Date.now()
        const pending = []
        const errs = []
        let accepting = true
        //withBody, 處理一個請求, 期間認領其被攔截之本體(takeBody 取用), 處理完(含不記錄與失敗者)即釋放
        const withBody = async (req, fun) => {
            const id = capIdOf(req)
            if (!id) return fun(async () => null)
            bodies.claim(id)
            try {
                return await fun(() => bodies.take(id))
            }
            finally {
                bodies.release(id)
            }
        }
        page.on('requestfinished', (req) => {
            if (!accepting) return
            //階段與時點於事件發生當下擷取: 之後的 await 期間流程可能已進入下一個階段
            const stageAt = stage
            const tAt = Date.now() - t0
            //byUser, 是否正在呼叫使用方注入之函數(classify、maskUrl): 其自拋之錯誤原樣拋出, 其餘為瀏覽器介面之錯誤, 以固定文字包裝
            let byUser = false
            //工作建立當下即接上錯誤處理(先記下, 收尾時統一拋出), 不留暫時未被處理的 rejected Promise
            pending.push(withBody(req, async (takeBody) => {
                const u = new URL(req.url())
                if (!origins.includes(u.origin)) return
                const resourceType = req.resourceType()
                byUser = true
                const svc = classify({ url: u, resourceType })
                byUser = false
                if (!svc) return
                if (svc === 'static') {
                    nStatic[stageAt] = (nStatic[stageAt] || 0) + 1
                    return
                }
                const res = await req.response()
                const resBody = res ? await res.body().catch(() => Buffer.alloc(0)) : Buffer.alloc(0)
                const reqBody = await takeBody() || req.postDataBuffer() || Buffer.alloc(0)
                const tm = req.timing()
                const method = req.method()
                byUser = true
                const pathMasked = maskUrl(u)
                byUser = false
                const q = {
                    stage: stageAt,
                    t: tAt,
                    svc,
                    method,
                    path: pathMasked,
                    status: res ? res.status() : 0,
                    reqBytes: reqBody.length,
                    resBytes: resBody.length,
                    ms: tm && tm.responseEnd > 0 ? Math.round(tm.responseEnd - tm.requestStart) : null,
                }
                if (decode) {
                    try {
                        Object.assign(q, await decode.call(opt, { method: q.method, url: u, reqBody, resBody, resHeaders: res ? res.headers() : {}, status: q.status }) || {})
                    }
                    catch (err) {
                        q.decodeError = getErrorMessage(err)
                    }
                }
                reqs.push(q)
            }).catch((err) => {
                errs.push(byUser ? err : browserError('處理請求完成事件', err))
            }))
        })

        //依序執行各步
        for (let i = 0; i < steps.length; i++) {
            const st = steps[i]
            stage = `S${i + 1}_${st.name || i + 1}`
            try {
                if (st.run) await st.run({ page, context, url })
            }
            catch (err) {
                failedSteps.push(stage)
                //步驟名稱與網址為輸入值, 以索引定位; 預設步驟(page.goto)之訊息帶網址, 只取網路錯誤代碼; 使用方步驟之訊息為其自拋之文字
                const msg = getErrorMessage(err).split('\n')[0]
                console.log(`步驟 steps[${i}] 失敗: ${stepsIn ? msg : (/net::ERR_[A-Z0-9_]+/.exec(msg)?.[0] ?? '無法開啟 opt.url')}`)
            }
            if (st.waitMs > 0) await inBrowser('等待步驟完成', () => page.waitForTimeout(st.waitMs))
        }
        //排空事件工作: 等待期間可能又有請求完成而新增工作, 依序各等一次(等候之總數與請求數成正比)直到不再增加, 之後不再接收
        for (let i = 0; i < pending.length; i++) await pending[i]
        accepting = false
        if (errs.length > 0) throw errs[0]
    }
    finally {
        bodies.close()
        await inBrowser('關閉瀏覽器', closeBrowser)
    }

    //上次之結果須在寫入 fpOut 之前讀取: fpBase 與 fpOut 為同一檔案時, 先寫會覆寫基準而與自己比對
    let reqsBase = null
    if (fpBaseAbs && fsExists(fpBaseAbs)) {
        const r = fsReadJson(fpBaseAbs)
        const base = r.success
        const why = r.error || (base ? '' : '內容為空') || (isPlainObj(base) && ckReqs(base.reqs, 'reqs') === '' ? '' : '內容不符擷取結果之格式')
        if (why) {
            console.log(`無法讀取 opt.fpBase 指定之上次擷取結果, 不比對: ${getErrorMessage(why).split('\n')[0]}`)
        }
        else {
            reqsBase = base.reqs
        }
    }

    reqs.sort((a, b) => a.t - b.t)
    //擷取結果原子寫入(先寫同夾暫存檔再改名取代): fpBase 與 fpOut 為同一檔時, 寫到一半失敗不致同時失去基準與本次結果
    const w = fsWriteTextAtomic(fpOutAbs, JSON.stringify({ time: new Date().toISOString(), url: maskUrl(new URL(url)), nStatic, failedSteps, reqs }, null, 1))
    if (w.error) throw writeError('擷取結果(fpOut)', w.error)
    console.log(`擷取 ${reqs.length} 個請求(不含只計數者), 已存至 fpOut${failedSteps.length ? `; 失敗之步驟: ${failedSteps.length} 個(見結果之 failedSteps)` : ''}`)

    let diff = null
    if (reqsBase) {
        diff = diffCapture(reqsBase, reqs, diffOpt)
        console.log(`與上次比對(各階段之請求): 上次 ${diff.nBase} 項, 本次 ${diff.nNow} 項${diff.added.length || diff.removed.length ? '' : ', 一致'}`)
        for (const k of diff.added) console.log('  + 新增: ' + k)
        for (const k of diff.removed) console.log('  - 移除: ' + k)
    }
    return { fpOut, nReqs: reqs.length, nStatic, failedSteps, diff }
}


export default capture
