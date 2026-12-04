// 取得本套件之外部執行檔 k6.exe:套件端唯一入口, 實作為 wsemi 之 fsEnsureBins。
// 規格:外部執行檔之存放下載校驗與離線(制式規格)§6 E2;本套件不另寫下載、快取、鏡像、校驗與解壓。
// opt(dspec〈輸入參數之檢測機制〉§4 V4、V8):本入口轉傳之鍵含 fsEnsureBins 之嚴格鍵(cacheDir、mirror、offline、fetch、names 等給了而無效即 E_ARG),
// 屬「有嚴格鍵」之入口:opt 給了而非一般物件或不可讀者拒收, 先於任何下載(寫法同 w-scan-dep);一般物件之 opt 只取其自有屬性轉傳, 轉傳之鍵由下游檢測。
// floatingManifestUrl 會改變清單之信任錨, 不轉傳呼叫端之值亦不讀其值;pkgRoot 固定為本套件根
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import fsEnsureBins from 'wsemi/src/fsEnsureBins.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'


//pkgRoot, 本套件根目錄(以本檔位置推得, 不依賴工作目錄; src/與dist/皆位於套件根之下一層)
let pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')


//NOT_FORWARDED, 不轉傳之鍵
const NOT_FORWARDED = new Set(['floatingManifestUrl', 'pkgRoot'])


//errOpt, opt 非一般物件或不可讀: 訊息同 getOptReader 之 rd.strict(不帶值), 帶 code 與 step 同 fsEnsureBins 之引數錯誤
const errOpt = () => {
    const err = new Error('invalid opt: must be a readable object')
    err.code = 'E_ARG'
    err.step = 'argument'
    return err
}


//forwardOpt, 取呼叫端 opt 之自有屬性(不含 NOT_FORWARDED)為新物件: 逐鍵複製描述子, 使每個鍵只由下游讀取一次;
//存取器仍以呼叫端之 opt 為 this 取值(否則依 this 判斷之值改變, 如離線設定失效)
const forwardOpt = (rd, opt) => {
    const fwd = {}
    if (rd.opt !== 'object') return fwd
    try {
        for (const k of Reflect.ownKeys(opt)) {
            if (typeof k !== 'string' || NOT_FORWARDED.has(k)) continue
            const d = Object.getOwnPropertyDescriptor(opt, k)
            if (d === undefined) continue
            if (d.get !== undefined) {
                const get = d.get
                d.get = () => get.call(opt)
            }
            Object.defineProperty(fwd, k, d)
        }
    }
    catch {
        throw errOpt()
    }
    return fwd
}


/**
 * 取得本套件之外部執行檔k6.exe: 首次使用時自k6官方發布(版本標籤之資產網址，zip)下載(或自鏡像取得)並解出，以bin/manifest.json之SHA-256與大小校驗，之後自快取取得(亦校驗)
 *
 * 規格: 外部執行檔之存放下載校驗與離線(制式規格)§6；實作為wsemi之fsEnsureBins，本套件不另寫下載、快取、鏡像、校驗與解壓。
 * 本套件為主幹模式：執行時先取GitHub主幹之bin/manifest.json(最新清單)，取不到時用npm包內之基準清單。
 * 環境變數：W_BIN_CACHE、W_BIN_MIRROR、W_BIN_OFFLINE，見README〈外部執行檔〉
 *
 * @param {Object} [opt={}] 輸入設定物件，undefined或null視為未給；須為一般物件，非一般物件或不可讀時reject帶code為E_ARG之Error(invalid opt: must be a readable object)；其自有屬性交wsemi之fsEnsureBins(names、cacheDir、mirror、offline、onProgress等)，floatingManifestUrl不轉傳，pkgRoot固定為本套件根
 * @returns {Promise} 回傳Promise，resolve回傳{ [檔名]: 絕對路徑 }，reject回傳帶code之Error(E_ARG、E_OFFLINE_MISSING、E_HASH_MISMATCH、E_EXTRACT等)
 * @example
 * import ensureBins from 'w-scan-stress/src/ensureBins.mjs'
 *
 * async function test() {
 *
 *     //部署前預先取得(連網機器設W_BIN_CACHE=<資料夾>後執行，該資料夾即可作為離線鏡像W_BIN_MIRROR)
 *     let bins = await ensureBins()
 *
 *     console.log('bins', bins)
 *     // bins { 'k6.exe': 'D:\\xxx\\node_modules\\w-scan-stress\\bin-cache\\<sha256>\\k6.exe' }
 * }
 * test()
 *     .catch((err) => {
 *         console.log('catch', err)
 *     })
 *
 */
async function ensureBins(opt) {
    const rd = getOptReader('w-scan-stress ensureBins', opt)
    if (rd.opt === 'invalid' || rd.opt === 'unreadable') throw errOpt()
    const fwd = forwardOpt(rd, opt)
    fwd.pkgRoot = pkgRoot
    return fsEnsureBins('bin/manifest.json', fwd)
}


export default ensureBins
