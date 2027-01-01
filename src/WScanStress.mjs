// WScanStress:壓力測試之函式化入口(作法比照 w-scan-vulnerability、w-scan-dep)。
// 本套件不含任何特定系統之請求: 使用方以依賴注入提供情境(scenario, 請求之動線)與 session(各虛擬使用者之登入狀態),
// 本套件負責 k6 之取得、逐級施壓、安全閘、資源記錄、遮蔽與報告。
// 流程:
//   0) 檢核 opt(須給情境; 格式、數值有誤即拋錯, 不下載 k6、不取 session、不建立結果資料夾); 系統時間無法組成結果資料夾名者同樣於此拋錯
//   1) 取得 k6(經 ensureBins 依 bin/manifest.json 自快取、鏡像或 k6 官方發布之版本標籤網址取得並校驗; 或使用指定之執行檔), 並確認可執行
//   2) 以 opt.getSessions 取得各虛擬使用者之 session, 以 opt.buildScenario(或 opt.scenario)取得情境並檢查格式, 寫入清單檔(結束即刪)
//   3) 依同時在線人數逐級執行 k6, 每級記錄整機與指定行程之處理器、記憶體; 任一級觸發安全閘即不再加壓
//   4) 以 opt.releaseSessions 釋放 session(如登出; 取得 session 後之任何失敗亦釋放), 產製文字報告
// session 之值(含清單檔內即 k6 讀到之值)於 k6 輸出寫入 k6.log 與印到主控台前、meta.json、report.txt 皆遮蔽為 <鍵>
// 結果落 fdOut/<時間>_<標籤>/: meta.json、各級 vusNNN/(或 smoke/)之 summary.json、sys.json、k6.log, 以及 report.txt。
// 僅支援 Windows(k6 之 Windows 版; 依埠找行程經 wsemi 之 execProcessPortPids(netstat、Get-NetTCPConnection), 行程之資源經 wsemi 之 execProcessList 取得)。
import fs from 'node:fs'
import os from 'node:os'
import { join, basename, parse } from 'node:path'
import fsGetAbsPath from 'wsemi/src/fsGetAbsPath.mjs'
import date2str from 'wsemi/src/date2str.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import isobj from 'wsemi/src/isobj.mjs'
import isPlainObj from 'wsemi/src/isPlainObj.mjs'
import chkPath from 'wsemi/src/chkPath.mjs'
import delay from 'wsemi/src/delay.mjs'
import fsWriteTextAtomic from 'wsemi/src/fsWriteTextAtomic.mjs'
import fsDeleteFileSafe from 'wsemi/src/fsDeleteFileSafe.mjs'
import fsExists from 'wsemi/src/fsExists.mjs'
import fsReadJson from 'wsemi/src/fsReadJson.mjs'
import getErrorMessage from 'wsemi/src/getErrorMessage.mjs'
import getClearPathName from 'wsemi/src/getClearPathName.mjs'
import { normOpt } from './config.mjs'
import ensureBins from './ensureBins.mjs'
import { validateScenario, summarizeScenario, countMissingKeys, stringifySessions, collectSecrets, maskSecrets, maskDeep, maskFile, releaseAll, writeError, errReason } from './scenario.mjs'
import { locateK6Script, k6Version, runK6, gateTriggered } from './k6.mjs'
import startSysSampler from 'w-sysmonitor/src/startSysSampler.mjs'
import { snapProcs, listSnapErrors, toSysSample } from './procStat.mjs'
import { buildReport } from './report.mjs'
import { objOf } from './fmt.mjs'


//jsonOf, 值之JSON表示(Date為ISO字串, 帶toJSON者依其結果); 無法轉為JSON(循環參照、BigInt、取值拋錯)或無JSON表示者回null
const jsonOf = (v) => {
    try {
        return JSON.parse(JSON.stringify(v))
    }
    catch {
        return null
    }
}


/**
 * 決定未能釋放之session之存檔內容與位置，既有檔案之內容不遺失
 *
 * 檔案不存在者直接寫入；內容為JSON陣列者新內容接於其後；內容不合格或讀不到者不覆寫，改存同夾加序號之新檔(<檔名>_2<副檔名>起，取第一個不存在者)；為資料夾者照原路徑寫入而失敗，由呼叫端改存下一個目標
 *
 * @param {String} fp 輸入存檔路徑字串
 * @param {Array} pending 輸入未能釋放之session陣列
 * @returns {Object} 回傳{fp,rows,note}，note為附於日誌之說明(不帶路徑)
 */
const planPending = (fp, pending) => {
    const r = fsReadJson(fp)
    if (r.state === 'missing' || r.error?.code === 'EISDIR') return { fp, rows: pending, note: '' }
    if (Array.isArray(r.success)) return { fp, rows: [...r.success, ...pending], note: `(接於檔內原有之 ${r.success.length} 個之後)` }
    const { dir, name, ext } = parse(fp)
    let i = 2
    while (fsExists(join(dir, `${name}_${i}${ext}`))) i++
    return { fp: join(dir, `${name}_${i}${ext}`), rows: pending, note: `之同夾新檔(檔名加 _${i}; 原檔內容非 JSON 陣列或無法讀取, 未覆寫)` }
}


/**
 * 存未能釋放之session(含session之值)，依序嘗試各目標，第一個成功者即止
 *
 * 以wsemi之fsWriteTextAtomic寫入(先寫暫存檔再取代目標，不就地改寫既有檔案；上層資料夾自動建立)；既有檔案之處置見planPending
 *
 * @param {Array} pending 輸入未能釋放之session陣列
 * @param {Array} targets 輸入候選之存檔目標陣列，每項{fp,at}，fp為路徑字串，at為日誌中指稱該目標之說明(不帶路徑)
 * @param {Function} log 輸入訊息輸出函數
 * @returns {String} 回傳實際存檔之路徑字串，皆失敗則回傳''
 */
const savePending = (pending, targets, log) => {
    for (const { fp, at } of targets) {
        let ok = false
        let msg = ''
        let pl = null
        try {
            pl = planPending(fp, pending)
            const r = fsWriteTextAtomic(pl.fp, stringifySessions(pl.rows))
            ok = !r.error
            msg = ok ? '' : errReason(r.error)
        }
        catch (e) {
            msg = getErrorMessage(e) //序列化失敗(如循環參照); 讀寫檔之函數不拋錯, 訊息不帶路徑
        }
        if (ok) {
            log(`未能釋放 ${pending.length} 個, 已存於${at}${pl.note}, 請另行處理後刪除`)
            return pl.fp
        }
        log(`未能釋放之 session 無法存於${at}: ${msg}`)
    }
    log('未能釋放之 session 皆無法存檔: 流程成功時可由回傳值之 pending 取得, 流程失敗(reject)時即遺失, 請自行處理')
    return ''
}


/**
 * 壓力測試
 *
 * 以k6依使用方注入之情境(請求之動線)，由多位虛擬使用者逐級增加同時在線人數施壓(封閉模型)，量測各請求分組與計時階段之回應時間，並記錄整機與指定行程之處理器、記憶體，結果與文字報告輸出至指定資料夾，僅支援Windows(非Windows之平台於任何下載、寫檔、取session之前以'operating system is not windows'拒絕，import不拋錯)
 *
 * opt只讀一般物件之自有屬性，每鍵只讀一次，undefined、null之鍵視為未給；mode、levels、ramp、dur、gap、batchPerHost、gate(及其子鍵)、label、fpPending、procPorts、k6Path、offline與情境、session之函數給了而無效或讀取拋錯即拒絕，quiet、labels、meta非預期者視為未給(meta為一般物件而無法轉為JSON者即拒絕)。拒絕訊息格式為'invalid opt.<鍵>: must …'(陣列帶索引)，訊息與主控台輸出不帶傳入之值與使用者路徑
 *
 * 情境之格式見src/k6Scenario.js之說明：phases依序執行，requests階段之steps依序執行、同一步之請求並行，可設timer記錄該階段所需之時間；stay階段停留指定秒數並依every週期發出請求(以開始時刻加t秒為準，輪到某秒時已超過該秒者略過該秒之請求)；請求以{{變數}}代入各虛擬使用者之session，二進位本體以base64給予(共用或各虛擬使用者各自)
 *
 * 須登入之系統，由使用方以opt.getSessions為每位虛擬使用者各取得登入狀態(如令牌)，結束時以opt.releaseSessions釋放(如登出)；本套件只負責代入與遮蔽，不涉及任何登入機制。取得session後任何失敗(情境格式、k6執行等)皆會釋放；opt.releaseSessions拋錯或回傳非陣列時視為全部未能釋放。執行中以Ctrl+C等方式強制終止本行程時，session不會釋放，結果資料夾內.manifest.json(含session之值)亦會留存，須自行處理
 *
 * k6：k6.exe不含於npm包，首次使用時經ensureBins依bin/manifest.json取得並校驗(SHA-256與大小)：先查快取，再查環境變數W_BIN_MIRROR之鏡像，最後自k6官方發布(版本標籤之資產網址)下載；本套件為主幹模式，執行時先取GitHub主幹之最新清單，取不到時用包內基準清單。快取預設為套件根之bin-cache/，可由W_BIN_CACHE改位置；以opt.offline(或W_BIN_OFFLINE=1)不連網，或以opt.k6Path指定執行檔而不取得。詳見README〈外部執行檔〉。k6腳本不引用網路上之函式庫
 *
 * @class
 * @param {String} fdOut 輸入輸出資料夾路徑字串，每次執行於其下建立<時間>_<標籤>之結果資料夾(同名已存在者再加_2等序號)，<時間>為本機時間YYYY-MM-DD_HHmm(取自wsemi之date2str之年月日時分：偏移含秒之歷史地方平時取最接近之整分後換算，故可能與主機時鐘差1分鐘)，meta.json之time預設為同一時刻之UTC(ISO 8601)；系統時間無效，或換算後之本機年份超出0000~9999時，於取得k6、取session與建立結果資料夾之前reject；非字串、空字串、純空白(含全形空白)或含NUL字元者於讀opt、取得k6、取session與建立資料夾之前reject(要寫目前工作目錄須明給'.')
 * @param {Object} opt 輸入設定物件
 * @param {Function} [opt.buildScenario] 輸入產生情境之函數，傳入{sessions,nVus}，回傳情境物件(或其Promise)，與opt.scenario擇一給予
 * @param {Object} [opt.scenario] 輸入情境物件，與opt.buildScenario擇一給予
 * @param {Function} [opt.getSessions] 輸入取得session之函數，傳入虛擬使用者數n，回傳n個session物件(一般物件，類別實例不收)之陣列(或其Promise)，各session之值(字串與數值，含BigInt)以{{鍵}}代入請求，鍵名可為大括號以外之任意字元(前後空白不修剪)，預設不使用session
 * @param {Function} [opt.releaseSessions] 輸入釋放session之函數，傳入session陣列，回傳未能釋放者之陣列(或其Promise，全部釋放則為空陣列)，未能釋放者存於opt.fpPending；拋錯或回傳非陣列(含未回傳值)時視為全部未能釋放
 * @param {String} [opt.fpPending] 輸入未能釋放之session之存檔路徑字串(含session之值，宜置於不入版控之處)，預設結果資料夾之sessions_pending.json；非字串、空字串、純空白或含NUL者即拒；該檔已存在且內容為JSON陣列者接於其後，內容不合格或讀不到者不覆寫而改存同夾加序號之新檔(<檔名>_2<副檔名>起)，無法寫入時改存結果資料夾之sessions_pending.json；多個行程同時寫入同一檔者不保證不互相覆蓋
 * @param {String} [opt.mode='level'] 輸入模式字串，'level'為逐級，'smoke'為1位虛擬使用者走1趟(驗證情境與系統一致)；其他值(含大小寫不同、前後空白、空字串、非字串)即拒絕，不施壓
 * @param {Array} [opt.levels=[10,25,50,75,100,150,200]] 輸入逐級之同時在線人數陣列(正整數，不得重複)；opt.mode為'smoke'時不使用，但給了仍照同一規則檢核，無效即拒
 * @param {String} [opt.ramp='30s'] 輸入每級之爬升時間字串(k6之時間格式，如30s、3m、1m30s)
 * @param {String} [opt.dur='3m'] 輸入每級之持續時間字串(k6之時間格式，如30s、3m、1m30s)
 * @param {Number} [opt.gap=30] 輸入級間休息秒數(非負數)；gap×1000超過計時器上限2147483647者視為未給而取預設
 * @param {Number} [opt.batchPerHost=6] 輸入同一批請求對同一主機之並行連線數
 * @param {Object} [opt.gate] 輸入安全閘與門檻之覆寫，鍵同config.mjs之GATE{failRate,appErrRate,p95Ms,timeout,nameP95Ms}，須為一般物件(類別實例、Map等不收)且不得有其他鍵(即拒)，子鍵為null或undefined者取預設
 * @param {String} [opt.label=''] 輸入結果資料夾之標籤字串，不得含路徑分隔、檔名禁用字元或控制字元，尾端不得為點或空白，至多100字元，預設由模式與級距組成(級距相接，逾100字元者改為首級-末級-級數)
 * @param {String} [opt.k6Path=''] 輸入指定之k6執行檔路徑字串(不收.cmd、.bat)，給予則不經ensureBins取得；非字串即拋錯
 * @param {Boolean} [opt.offline=false] 輸入是否不連網(只用快取與W_BIN_MIRROR鏡像內已備之k6)布林值，true等同環境變數W_BIN_OFFLINE=1；非布林值即拋錯
 * @param {*} [opt.fdTools] 已移除之選項，給予即拋錯(k6存於快取，改以環境變數W_BIN_CACHE指定，或以opt.k6Path指定執行檔)
 * @param {Object} [opt.procPorts={}] 輸入記錄資源之行程鍵名對埠號物件(依埠找監聽之行程，經wsemi之execProcessPortPids，同一埠有多個行程監聽時取PID最小者)，例如{api:8000,auth:8001}；無人監聽者sys.json為null，查詢失敗者為{error}並印於日誌、列於報告；鍵名不得為__proto__
 * @param {Object} [opt.labels={}] 輸入報告中請求分組、計時與行程之顯示名稱物件，例如{login:'登入',api:'主服務'}
 * @param {Object|Function} [opt.meta={}] 輸入附加於meta.json之使用方資訊物件，或於取得session與情境後產生之函數(傳入{sessions,scenario}，回傳物件或其Promise)，不得含session之值；以其JSON表示寫入(Date為ISO字串，帶toJSON者依其結果)，直接給物件而無法轉為JSON(循環參照、BigInt)者即拒
 * @param {Boolean} [opt.quiet=false] 輸入是否不將k6之輸出顯示於主控台布林值(一律寫入k6.log)；顯示時session之值遮蔽為<鍵>
 * @param {Boolean} [opt.debug=false] 輸入是否於可省略之opt鍵(gap超過上限、quiet、labels、meta)非預期而改用預設時輸出警告布林值，須恰為true才生效
 * @param {Function} [opt.funLog] 輸入警告輸出函數，格式為(msg,{fn,reason,key})=>{}，僅opt.debug為true時使用，未給則用console.warn
 * @returns {Promise} 回傳Promise，resolve回傳{fdRun,report,levels,pending}，fdRun為結果資料夾，report為文字報告，levels為各級之{vus,code,gate}，pending為未能釋放之session，reject回傳錯誤訊息
 * @example
 *
 * import wss from 'w-scan-stress'
 * import startDemoServer from './test/tools/demoServer.mjs' //示範用之服務, 實際使用時換成受測之系統
 *
 *
 * async function test() {
 *
 *     let fdOut = './test/output'
 *
 *     //示範服務: 帳號 demo 密碼 demo-pass 登入取得令牌, 其餘 API 須帶令牌
 *     let demo = await startDemoServer({ port: 8090 })
 *     let url = demo.url
 *
 *     let r = await wss(fdOut, {
 *
 *         //getSessions, 每位虛擬使用者各自登入, 回傳各自之變數(以 {{token}} 代入請求)
 *         getSessions: async (n) => {
 *             let ss = []
 *             for (let i = 0; i < n; i++) {
 *                 let res = await fetch(`${url}/api/login`, { method: 'POST', body: JSON.stringify({ account: 'demo', password: 'demo-pass' }) })
 *                 let j = await res.json()
 *                 ss.push({ token: j.msg.token })
 *             }
 *             return ss
 *         },
 *
 *         //releaseSessions, 結束時逐一登出, 回傳未能登出者
 *         releaseSessions: async (ss) => {
 *             let pending = []
 *             for (let s of ss) {
 *                 let res = await fetch(`${url}/api/logout`, { method: 'POST', headers: { Authorization: `Bearer ${s.token}` } }).catch(() => null)
 *                 if (!res || res.status !== 200) pending.push(s)
 *             }
 *             return pending
 *         },
 *
 *         //buildScenario, 每位虛擬使用者每趟之動線
 *         buildScenario: () => {
 *             let auth = { Authorization: 'Bearer {{token}}' }
 *             let ok = { status: [200], json: [{ path: 'state', equals: 'success' }] }
 *             return {
 *                 bodies: { q: Buffer.from('示範之二進位本體').toString('base64') },
 *                 phases: [
 *                     {
 *                         //進入頁面: 先取登入者, 再並行取清單與查詢, 記錄所需之時間(enter_page)
 *                         kind: 'requests',
 *                         name: 'enter',
 *                         timer: 'enter_page',
 *                         steps: [
 *                             [{ name: 'profile', url: `${url}/api/profile`, headers: auth, check: ok }],
 *                             [
 *                                 { name: 'list', url: `${url}/api/list`, headers: auth, check: ok },
 *                                 { name: 'query', method: 'POST', url: `${url}/api/query`, headers: { ...auth, 'Content-Type': 'application/octet-stream' }, body: { ref: 'q' }, check: ok },
 *                             ],
 *                         ],
 *                     },
 *                     {
 *                         //停留: 10 秒, 每 2 秒輪詢
 *                         kind: 'stay',
 *                         name: 'stay',
 *                         sec: 10,
 *                         ticks: [{ every: 2, reqs: [{ name: 'poll', url: `${url}/api/poll`, headers: auth, check: ok }] }],
 *                     },
 *                 ],
 *             }
 *         },
 *
 *         //procPorts, 記錄資源之行程(依埠找監聽之行程)
 *         procPorts: { demo: 8090 },
 *
 *         //labels, 報告中之顯示名稱
 *         labels: { enter_page: '進入頁面', profile: '取登入者', list: '取清單', query: '查詢', poll: '輪詢', demo: '示範服務' },
 *
 *         //mode, 'smoke'為1位虛擬使用者走1趟, 先驗證情境與系統一致; 逐級施壓則改給 levels(如 [10, 25, 50])
 *         mode: 'smoke',
 *
 *     }).finally(() => demo.close()) //結束(含失敗)皆關閉示範服務
 *     console.log(r.fdRun)
 *     // => 'D:\\...\\test\\output\\2026-10-18_1911_smoke'
 *
 *     // 產出於fdRun:
 *     //   meta.json 本次參數、情境之摘要與測試機
 *     //   smoke/(逐級時為各級之vusNNN/) summary.json k6之彙總, sys.json 整機與各行程之資源, k6.log k6之輸出(session之值已遮蔽)
 *     //   report.txt 文字報告(各級總覽、計時、各分組p95對照與各級明細)
 *     // k6.exe不在fdOut: 首次使用時經ensureBins取得並校驗，存於套件根之bin-cache/(可由W_BIN_CACHE改位置)
 *
 * }
 * test()
 *     .catch((err) => {
 *         console.log(err)
 *     })
 *
 */
async function WScanStress(fdOut, opt = {}) {
    const log = (m) => console.log(m)

    //僅支援 Windows: 先於任何下載、寫檔、取 session(k6 之 Windows 版, 他平台下載後才以解壓錯誤失敗, 看不出是平台問題)
    if (process.platform !== 'win32') throw new Error('operating system is not windows')

    //必須參數 fdOut 為寫入目標: 非字串、空字串、純空白、含 NUL、任一段為 Windows 保留名或以點、空白結尾(建出之資料夾檔案總管與多數工具刪不掉或指到他處)即拒,
    //先於讀 opt、取得 k6、取 session、建立資料夾
    const msgFdOut = chkPath(fdOut, 'fdOut', { nonBlank: true, winName: true })
    if (msgFdOut) throw new Error(msgFdOut)

    //0) opt, 固定之情境先檢查格式(不下載 k6、不取 session)
    //opt 經 getOptReader: undefined、null 視為未給; 只讀自有屬性, 每鍵只讀一次(檢核之值即使用之值)
    //已移除之 opt.fdTools 明確拒絕(同 w-scan-dep), 免舊呼叫端以為預放之 k6 仍被沿用; 非一般物件之 opt 由首個嚴格讀取拒絕
    const rd = getOptReader('w-scan-stress WScanStress', opt, { removed: { fdTools: 'opt.k6Path or env W_BIN_CACHE' } })
    const isfun = (v) => typeof v === 'function'
    const buildScenario = rd.strict('buildScenario', undefined, isfun, 'a function')
    const getSessions = rd.strict('getSessions', undefined, isfun, 'a function')
    const releaseSessions = rd.strict('releaseSessions', undefined, isfun, 'a function')
    //scenario 之內容由 validateScenario 檢查(buildScenario 給了則不使用 scenario), 此處只拒絕讀取拋錯
    const scenario = rd.strict('scenario', undefined, () => true, 'a readable object')
    if (!buildScenario && !scenario) throw new Error('invalid opt.scenario: must be an object when opt.buildScenario is not given')
    if (!buildScenario) validateScenario(scenario)
    const { mode, levels, ramp, dur, gap, batchPerHost, gate, label, procPorts } = normOpt(opt, rd)
    //各路徑於任何等待之前定案為絕對路徑(呼叫端其後切換工作目錄不影響); 皆已先以原字串檢測, 訊息不用轉換後者
    const outDir = fsGetAbsPath(fdOut)
    const quiet = rd('quiet', false, (v) => typeof v === 'boolean', 'a boolean', 'false')
    //k6Path(啟動之執行檔)、offline(是否連網)給了而無效即拒絕, 不改用預設; k6Path 為空字串者視為未給
    const k6Path = rd.strict('k6Path', '', (v) => typeof v === 'string', 'a string')
    const offline = rd.strict('offline', false, (v) => typeof v === 'boolean', 'a boolean')
    const fpPending = rd.read('fpPending')
    const fpPendingAbs = fpPending ? fsGetAbsPath(fpPending) : ''
    const labels = rd('labels', {}, (v) => isPlainObj(v) && jsonOf(v) !== null, 'an object', '{}')
    const metaIn = rd('meta', {}, (v) => typeof v === 'function' || isPlainObj(v), 'an object or a function', '{}')
    //meta 直接給物件者須能寫入 meta.json: 於此拒絕, 不等到取得 session 之後; 由函數產生者於取得時才知, 依其後之失敗處置
    if (typeof metaIn !== 'function' && !isPlainObj(jsonOf(metaIn))) throw new Error('invalid opt.meta: must be an object that can be converted to JSON')

    //結果資料夾名稱含時間(本機時間)避免覆蓋; meta.time 取自同一個 d
    //date2str 回本機時間 'YYYY-MM-DDTHH:mm:ss±HH:mm'(ASCII 數字; 偏移含秒之歷史地方平時取最接近之整分並依之換算), 取至分組成 'YYYY-MM-DD_HHmm';
    //時間無效, 或換算後之本機年份超出 0000～9999(系統時鐘異常)時回 '', 於取得 k6、取 session、建立資料夾之前拋錯
    const d = new Date()
    const tl = date2str(d)
    if (tl === '') throw new Error('系統時間無法表示為結果資料夾名之時間(YYYY-MM-DD_HHmm): 時間無效, 或本機年份超出 0000～9999, 請檢查系統時鐘')
    const ts = tl.slice(0, 16).replace('T', '_').replace(':', '')

    log('════════════════════════════════════════════')
    log(' WScanStress 壓力測試')
    log(`  ${mode === 'smoke' ? '煙霧測試(1 位虛擬使用者走 1 趟)' : `逐級施壓, 共 ${levels.length} 級(各級人數、爬升與持續時間見 meta.json)`}`)
    log('════════════════════════════════════════════')

    //1) k6, 取得後確認可執行(不可執行即於取 session 前拋錯)
    let k6Exe = k6Path ? fsGetAbsPath(k6Path) : ''
    if (k6Exe) {
        if (!fsExists(k6Exe)) throw new Error('invalid opt.k6Path: must be an existing file')
    }
    else {
        //k6.exe 經 ensureBins 取得(快取 → 鏡像 → k6 官方發布之版本標籤網址, 皆以清單之 sha256 與大小校驗); 取不到即於取 session 之前拋錯
        const bins = await ensureBins({
            names: 'k6.exe',
            ...(offline ? { offline: true } : {}),
            onProgress: (p) => {
                if (p.step === 'download') log(`[k6] 下載 ${p.file} ...`)
                else if (p.step === 'extract') log(`[k6] 解壓 ${p.member} ...`)
            },
        })
        k6Exe = bins['k6.exe']
    }
    const k6Ver = await k6Version(k6Exe)
    const fpScript = locateK6Script()

    //結果資料夾於取 session 之前以非遞迴 mkdir 原子保留(同分鐘同標籤之並行呼叫不會共用同一夾), 同標籤者加序號;
    //建立失敗發生在取 session 之前, 不會留下未釋放之 session
    mkdirIn(outDir, 'fdOut 指定之資料夾')
    let fdRun = ''
    for (let i = 1; !fdRun; i++) {
        const fd = join(outDir, i === 1 ? `${ts}_${label}` : `${ts}_${label}_${i}`)
        try {
            fs.mkdirSync(fd)
            fdRun = fd
        }
        catch (err) {
            if (err.code !== 'EEXIST') throw writeError('fdOut 下之結果資料夾', err)
        }
    }
    log(`  結果資料夾: fdOut 下以 ${ts} 起首者(完整路徑為回傳值之 fdRun)`)

    //釋放 ss, 未能釋放者存檔(含 session 之值, 須另行處理)並回傳; opt.fpPending 無法寫入時改存結果資料夾內, 避免 session 遺失
    const releaseAndSave = async (ss, secretsOfSs) => {
        const rest = await releaseAll(releaseSessions, ss, secretsOfSs, log)
        log(`已釋放 ${Math.max(0, ss.length - rest.length)}/${ss.length} 個 session`)
        if (rest.length > 0) {
            const targets = [
                { fp: fpPendingAbs, at: ' opt.fpPending 指定之檔' },
                { fp: join(fdRun, 'sessions_pending.json'), at: '結果資料夾之 sessions_pending.json' },
            ]
            savePending(rest, targets.filter((t, i) => t.fp && targets.findIndex((u) => u.fp === t.fp) === i), log)
        }
        return rest
    }

    //2) session 與情境, 寫入清單檔(含 session 之值, 結束即刪)
    const nVus = Math.max(...levels)
    let sessions = null
    try {
        sessions = getSessions ? await getSessions.call(opt, nVus) : [{}]
        if (!Array.isArray(sessions) || sessions.length === 0) throw new Error('invalid opt.getSessions: must return a non-empty array')
        if (!Array.from(sessions).every(isPlainObj)) throw new Error('invalid opt.getSessions: must return an array of plain objects')
    }
    catch (err) {
        //回傳之陣列混有非一般物件者: 其中之 session 物件(含類別實例)已取得, 仍須釋放(不遮蓋原始錯誤)
        const got = Array.isArray(sessions) ? Array.from(sessions).filter(isobj) : []
        if (releaseSessions && got.length > 0) {
            let sec = []
            try {
                sec = collectSecrets(got)
            }
            catch {
                //session 取值拋錯: 無遮蔽清單仍須釋放
            }
            await releaseAndSave(got, sec)
        }
        try {
            fs.rmdirSync(fdRun) //無未釋放之 session 存檔者為空, 移除
        }
        catch {
            //非空或已被占用則保留
        }
        throw err
    }
    let secrets = []
    const fpMf = join(fdRun, '.manifest.json')
    const fpMeta = join(fdRun, 'meta.json')
    const rLevels = []
    let pending = []
    let meta = null
    //meta.json 原子寫入(wsemi fsWriteTextAtomic: 同夾暫存檔後改名取代), 中途中止不留半份; 回 null 或失敗原因(成敗以 error 判, 不以訊息是否為空判)
    const writeMeta = () => fsWriteTextAtomic(fpMeta, JSON.stringify(maskDeep(meta, secrets), null, 2)).error ?? null
    try {
        //遮蔽清單於 try 內取得(session 取值拋錯亦須釋放)
        secrets = collectSecrets(sessions)
        const sc = validateScenario(buildScenario ? await buildScenario.call(opt, { sessions, nVus }) : scenario)
        const manifest = stringifySessions({ sessions, scenario: sc })
        //清單檔內之值(經 toJSON、取值函數者)即 k6 讀到之值, 併入遮蔽清單
        const mf = JSON.parse(manifest)
        secrets = collectSecrets([...mf.sessions, ...sessions])
        const nMiss = countMissingKeys(mf.sessions, mf.scenario)
        if (nMiss > 0) log(`情境引用而 session 未提供之 {{鍵}} 共 ${nMiss} 個, 該處以原字面送出`)
        //清單檔原子寫入(含 session 之值; 寫入失敗者暫存檔由 wsemi 清除, 清不掉者記錄其路徑; 上層資料夾須已存在, 不重建被外力刪除者); 失敗即拋錯(不帶路徑), 由 finally 釋放 session
        const rMf = fsWriteTextAtomic(fpMf, manifest, { createParent: false })
        for (const x of rMf.leftovers ?? []) log(`無法刪除清單檔之暫存檔 ${basename(x.fp)}(結果資料夾內, 含 session 之值), 請手動刪除: ${errReason(x.error, '刪除失敗')}`)
        if (rMf.error) throw writeError('.manifest.json', rMf.error)

        //meta(不含 session 之值), 使用方之資訊可於取得 session 與情境後產生
        const metaUser = typeof metaIn === 'function' ? await metaIn.call(opt, { sessions, scenario: sc }) : metaIn
        meta = {
            time: d.toISOString(),
            mode,
            levels,
            ramp,
            dur,
            gap,
            batchPerHost,
            gate,
            label,
            scenario: summarizeScenario(sc),
            nSessions: sessions.length,
            procPorts,
            labels,
            k6: k6Ver,
            node: process.version,
            machine: { cpu: os.cpus()[0].model, cores: os.cpus().length, memGb: Math.round(os.totalmem() / 1024 / 1024 / 1024), os: `${os.type()} ${os.release()}` },
            //函數之回傳值與直接給值同一判定(須為一般物件), 其餘視為未給; 本身帶 toJSON 者取其結果(否則該函數併入後會取代整份 meta)
            ...(isPlainObj(metaUser) ? (typeof metaUser.toJSON === 'function' ? objOf(jsonOf(metaUser)) : metaUser) : {}),
        }
        const e1 = writeMeta()
        if (e1) throw writeError('meta.json', e1)

        //3) 逐級
        for (let i = 0; i < levels.length; i++) {
            const vus = levels[i]
            const fdLevel = join(fdRun, mode === 'smoke' ? 'smoke' : `vus${String(vus).padStart(3, '0')}`)
            mkdirIn(fdLevel, `第 ${i + 1} 級之輸出資料夾`)
            const fpSummary = join(fdLevel, 'summary.json')
            log(`\n===== 第 ${i + 1} 級(共 ${levels.length} 級, 人數見 meta.json 之 levels) =====\n`)

            const procBefore = snapProcs(procPorts)
            for (const s of listSnapErrors(procBefore)) log(`施壓前查詢監聽行程失敗(該行程之資源不記錄) ${s}`)
            const sampler = startSysSampler()
            const t0 = Date.now()
            let code = null
            let samples = []
            const fpLog = join(fdLevel, 'k6.log')
            try {
                code = await runK6(k6Exe, fpScript, {
                    MANIFEST: fpMf,
                    MODE: mode,
                    VUS: String(vus),
                    RAMP: ramp,
                    DUR: dur,
                    BATCH_PER_HOST: String(batchPerHost),
                    GATE_FAIL: String(gate.failRate),
                    GATE_APP: String(gate.appErrRate),
                    GATE_P95_MS: String(gate.p95Ms),
                    NAME_P95_MS: String(gate.nameP95Ms),
                    TIMEOUT: gate.timeout,
                    OUT: getClearPathName(fpSummary, { sep: '/' }).path,
                }, fdLevel, quiet, secrets)
            }
            finally {
                samples = sampler.stop().map(toSysSample)
                //k6.log 於成功與失敗(runK6 reject)之路徑皆須遮蔽: 失敗時已落盤之部分日誌亦可能含 session 之值
                try {
                    maskFile(fpLog, secrets)
                }
                catch (err) {
                    //maskFile 之錯誤訊息只帶檔名(readError、writeError), 不帶路徑
                    log(`第 ${i + 1} 級之 k6.log 遮蔽失敗, 其內容可能含 session 之值: ${err.message}`)
                }
            }
            const sec = (Date.now() - t0) / 1000
            const procAfter = snapProcs(procPorts)
            for (const s of listSnapErrors(procAfter)) log(`施壓後查詢監聽行程失敗(該行程之資源不記錄) ${s}`)
            const eSys = fsWriteTextAtomic(join(fdLevel, 'sys.json'), JSON.stringify({ sec, samples, procBefore, procAfter }, null, 1), { createParent: false }).error
            if (eSys) throw writeError('sys.json', eSys)
            const gt = gateTriggered(fpSummary)
            rLevels.push({ vus, code, gate: gt })
            log(`\nk6 結束 exit=${code}(0=全部門檻通過, 99=有門檻未過或被安全閘中止)`)

            if (gt) {
                log('安全閘觸發(或無結果), 不再往上加壓')
                break
            }
            if (i < levels.length - 1) {
                log('級間休息(opt.gap), 待各服務回穩')
                await delay(gap * 1000) //gap 已由 normOpt 限於計時器範圍內
            }
        }
    }
    finally {
        //4) 刪清單檔, 釋放 session; 未能釋放者留檔(含 session 之值), 須另行處理
        //   各項獨立進行: 任一項失敗只記錄, 不阻斷其餘項目(尤其是釋放 session), 也不遮蓋 try 區塊之原始錯誤
        //   清單檔以 wsemi fsDeleteFileSafe 刪除(回結果物件、不拋錯; 不存在者視為成功, 被他行程占用者有上限重試)
        const eDel = fsDeleteFileSafe(fpMf).error
        if (eDel) log(`無法刪除清單檔 .manifest.json(結果資料夾內, 含 session 之值), 請手動刪除: ${errReason(eDel, '刪除失敗')}`)
        if (releaseSessions) {
            pending = await releaseAndSave(sessions, secrets)
        }
        if (meta) {
            //寫入失敗由 writeMeta 之回傳判定; 引數之序列化(含使用方之 meta 值)仍可能同步拋錯, 故須保留 try/catch(不使整輪結果遺失、不遮蓋原始錯誤)
            try {
                meta.nReleased = releaseSessions ? Math.max(0, sessions.length - pending.length) : 0
                const e2 = writeMeta()
                if (e2) log(`無法更新 meta.json: ${errReason(e2)}`)
            }
            catch (err) {
                log(maskSecrets(`無法更新 meta.json: ${getErrorMessage(err)}`, secrets))
            }
        }
    }

    //報告(彙總內之名稱等可能含 session 之值, 遮蔽後存檔與回傳)
    const report = maskSecrets(buildReport(fdRun), secrets)
    const eRep = fsWriteTextAtomic(join(fdRun, 'report.txt'), report, { createParent: false }).error
    if (eRep) throw writeError('report.txt', eRep)
    //主控台之副本不帶結果資料夾之完整路徑(含使用方之 fdOut; report.txt 與回傳之 report 不變)
    log(report.replace(/^資料夾: .*$/m, '資料夾: (路徑見回傳值之 fdRun)'))
    log('════════════════════════════════════════════')
    log(' 完成! 報告: 結果資料夾之 report.txt(路徑見回傳值之 fdRun)')
    log('════════════════════════════════════════════')

    return { fdRun, report, levels: rLevels, pending }
}


//遞迴建立資料夾; 失敗時以固定詞彙加錯誤碼拋出, code 保留(Node 原生訊息含路徑, 規範 V20)
function mkdirIn(fd, what) {
    try {
        fs.mkdirSync(fd, { recursive: true })
    }
    catch (err) {
        throw writeError(what, err)
    }
}


//ensureBins, 以靜態屬性提供(不另加具名匯出, 使UMD打包後default匯出形態不變): 供部署前預先取得k6.exe, 見README〈外部執行檔〉
WScanStress.ensureBins = ensureBins


export default WScanStress
