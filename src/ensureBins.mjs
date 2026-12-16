// 取得本套件之外部執行檔 k6.exe:套件端唯一入口, 實作為 wsemi 之 fsEnsureBins。
// 規格:外部執行檔之存放下載校驗與離線(制式規格)§6 E2;本套件不另寫下載、快取、鏡像、校驗與解壓。
// opt(dspec〈輸入參數之檢測機制〉§4 V4、V8):原樣交 fsEnsureBins 之 callerOpt, 由其一處完成檢測與取鍵(含嚴格鍵 cacheDir、mirror、offline、fetch、names 等給了而無效即 E_ARG;
// opt 給了而非一般物件或不可讀者拒收, 先於任何下載)。pkgRoot、floatingManifestUrl 會改變套件根與清單之信任錨, 以及 Node 內建模組之注入鍵(path、fs、crypto、Readable、pipeline、spawn)皆不讀其值、不採用;pkgRoot 固定為本套件根
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import fsEnsureBins from 'wsemi/src/fsEnsureBins.mjs'


//pkgRoot, 本套件根目錄(以本檔位置推得, 不依賴工作目錄; src/與dist/皆位於套件根之下一層)
let pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')


/**
 * 取得本套件之外部執行檔k6.exe: 首次使用時自k6官方發布(版本標籤之資產網址，zip)下載(或自鏡像取得)並解出，以bin/manifest.json之SHA-256與大小校驗，之後自快取取得(亦校驗)
 *
 * 規格: 外部執行檔之存放下載校驗與離線(制式規格)§6；實作為wsemi之fsEnsureBins，本套件不另寫下載、快取、鏡像、校驗與解壓。
 * 本套件為主幹模式：執行時先取GitHub主幹之bin/manifest.json(最新清單)，取不到時用npm包內之基準清單。
 * 環境變數：W_BIN_CACHE、W_BIN_MIRROR、W_BIN_OFFLINE，見README〈外部執行檔〉
 *
 * @param {Object} [opt={}] 輸入設定物件，undefined或null視為未給；原樣交wsemi之fsEnsureBins之callerOpt，由其一處完成檢測與取鍵：須為一般物件，非一般物件或不可讀時reject帶code為E_ARG之Error(invalid opt: must be a readable object，step為argument)，先於任何下載；其自有字串鍵屬性(含存取器，以呼叫端之opt為this，每鍵只讀一次；names、cacheDir、mirror、offline、fetch無效即E_ARG，onProgress、onTrace與maxAttempts等數值鍵無效則視為未給)視同直接給在fsEnsureBins之opt；pkgRoot、floatingManifestUrl、callerOpt、path、fs、crypto、Readable、pipeline、spawn九個鍵不讀其值、不採用(信任錨與Node內建模組之注入鍵，只由本套件決定)，pkgRoot固定為本套件根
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
    //opt原樣交callerOpt, 由wsemi統一檢測與取鍵(pkgRoot、floatingManifestUrl與Node內建模組之注入鍵等會改變套件根或清單信任錨者不採用)
    return fsEnsureBins('bin/manifest.json', { pkgRoot, callerOpt: opt })
}


export default ensureBins
