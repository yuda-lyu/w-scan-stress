//產生bin/manifest.json(外部執行檔規格M1~M3: sha256與大小不手寫, 廠商檔以廠商公告之checksums核對)
//本套件為主幹模式(mode為floating, 主控帳本G10登記: 壓測工具須保持新版), 唯一之外部執行檔為廠商檔k6.exe(grafana/k6 Windows版zip內之k6.exe, 不鏡像入repo, 規格S3)
//用法:
//  node toolg/genBinManifest.mjs               查grafana/k6最新版 → 下載Windows zip與checksums檔 → 核對 → 寫入bin/manifest.json
//  node toolg/genBinManifest.mjs --tag v2.3.0  指定版本(不查最新版)
//  node toolg/genBinManifest.mjs --dry         乾跑: 同樣查詢、下載、核對, 但不寫bin/manifest.json, 只印出結果與相對現行清單之差異
//流程(規格U2、U3): 本工具 → 跑測試(npm test) → 與程式一併推GitHub主幹即生效(執行時取主幹清單); npm包內之基準清單於下次發布時隨包更新
//清單之網址為版本標籤之資產網址(/releases/download/<tag>/…), 不得為releases/latest(規格M2); 暫存於./tmp/genBinManifest/(結束時刪除)
//連線: 取版本資訊與checksums時連不上、傳輸中斷或單次逾時(60秒, 含讀完本體)者自動重試(至多3次, 經wsemi pmRetry), 仍失敗即中止並於訊息帶錯誤碼
//  (取自fetch之cause, 如ECONNRESET; 逾時為ETIMEDOUT); HTTP錯誤狀態不重試
//外部程式(解壓)一律非同步執行(經wsemi execCli): 同步執行(execFileSync)會停住事件迴圈, 期間已被對方關閉之連線無從得知, 下一個請求沿用它即失敗
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import execCli from 'wsemi/src/execCli.mjs'
import fsDownloadFileVerify from 'wsemi/src/fsDownloadFileVerify.mjs'
import fsGetBinManifestEntry from 'wsemi/src/fsGetBinManifestEntry.mjs'
import fsEnsureBins from 'wsemi/src/fsEnsureBins.mjs'
import fsIsSameFile from 'wsemi/src/fsIsSameFile.mjs'
import nowDay2str from 'wsemi/src/nowDay2str.mjs'
import pmRetry from 'wsemi/src/pmRetry.mjs'


//---- 廠商檔之設定(只改這段) ----

//vendor, 廠商檔: repo為GitHub儲存庫, name為清單之檔名, zipOf與sumsOf為該版本之Windows zip與checksums檔之資產檔名, exeName為zip內要取出之執行檔檔名
let vendor = {
    repo: 'grafana/k6',
    name: 'k6.exe',
    exeName: 'k6.exe',
    zipOf: (tag) => `k6-${tag}-windows-amd64.zip`,
    sumsOf: (tag) => `k6-${tag}-checksums.txt`,
}

//---- 以下不需修改 ----

let TAG_RE = /^v\d+\.\d+\.\d+$/

//tarProg, Windows為內建tar.exe(bsdtar, 須支援zip; Git Bash之tar為GNU tar不可用), 其他系統為bsdtar
let tarProg = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'bsdtar'

let HEADERS = { 'User-Agent': 'w-scan-stress-genBinManifest', 'Accept': 'application/vnd.github+json' }


/**
 * 解析廠商公告之checksums檔(每行為`<sha256>  <檔名>`)
 *
 * @param {String} text 輸入checksums檔之文字
 * @returns {Map} 回傳以資產檔名為鍵、小寫sha256為值之Map，同名而雜湊不同者拋錯
 */
function parseChecksums(text) {
    let m = new Map()
    for (let line of String(text).split(/\r?\n/)) {
        let r = /^([0-9a-fA-F]{64}) [ *](.+)$/.exec(line.trim())
        if (r === null) {
            continue
        }
        let sha = r[1].toLowerCase()
        if (m.has(r[2]) && m.get(r[2]) !== sha) {
            throw new Error(`checksums lists ${r[2]} twice with different sha256`)
        }
        m.set(r[2], sha)
    }
    return m
}


//MAX_ATTEMPTS, 連不上或傳輸中斷時之最多嘗試次數(含首次; 間隔預設為pmRetry之預設: 1秒、2秒, 測試以opt.retryDelayMs縮短)
let MAX_ATTEMPTS = 3


//REQUEST_TIMEOUT_MS, 取版本資訊與checksums之單次請求時限(毫秒, 含讀完本體); 資產下載之時限由fsDownloadFileVerify自理
let REQUEST_TIMEOUT_MS = 60000


//EXTRACT_TIMEOUT_MS, 列出與解出壓縮檔之時限(毫秒)
let EXTRACT_TIMEOUT_MS = 120000


//isTimeout, 單次請求逾時: AbortSignal.timeout中止fetch或讀本體時拋名稱為TimeoutError之DOMException
function isTimeout(err) {
    return !!err && err.name === 'TimeoutError'
}


//isNetErr, 是否為連線失敗(重試之對象): 逾時, 或fetch之連不上(fetch failed)與讀本體時中斷(terminated)——皆為TypeError且cause帶錯誤碼。
//網址不合法、不支援之協定亦拋TypeError, 但無cause.code或訊息不同, 不重試; HTTP錯誤狀態非TypeError, 不重試
function isNetErr(err) {
    if (isTimeout(err)) {
        return true
    }
    return err instanceof TypeError && (err.message === 'fetch failed' || err.message === 'terminated') && typeof (err.cause && err.cause.code) === 'string'
}


//netCodeOf, 連線失敗之錯誤碼(如ECONNRESET、UND_ERR_SOCKET; 逾時為ETIMEDOUT); 僅用於isNetErr為真者
function netCodeOf(err) {
    return isTimeout(err) ? 'ETIMEDOUT' : err.cause.code
}


//getText, 取文字(上限1MB), 非2xx即拋錯; 連線失敗(含讀本體中斷、單次逾時)時整個請求重來, 次數用盡則以錯誤碼組訊息(原錯誤置於cause)
async function getText(fetch, url, opt = {}) {
    let log = opt.log || (() => {})
    let popt = { maxAttempts: MAX_ATTEMPTS, shouldRetry: (r) => r.status === 'rejected' && isNetErr(r.reason), onRetry: (r, n) => log(`network error (code ${netCodeOf(r.reason)}), retry ${n}/${MAX_ATTEMPTS - 1}: ${url}`) }
    if (opt.retryDelayMs !== undefined) {
        popt.delayMs = opt.retryDelayMs
    }
    let t = ''
    try {
        t = await pmRetry(async () => {
            let res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
            if (!res.ok) {
                throw new Error(`HTTP ${res.status}: ${url}`)
            }
            return await res.text()
        }, popt)
    }
    catch (err) {
        if (isNetErr(err)) {
            throw new Error(`network error (code ${netCodeOf(err)}) after ${MAX_ATTEMPTS} attempts: ${url}`, { cause: err })
        }
        throw err
    }
    if (t.length > 1024 * 1024) {
        throw new Error(`response larger than 1MB: ${url}`)
    }
    return t
}


//runTar, 非同步執行tar並回傳stdout, 失敗拋錯(訊息帶離開碼或逾時, 與stderr之前段)
async function runTar(args, cwd) {
    let r = await execCli(tarProg, args, { cwd, timeoutMs: EXTRACT_TIMEOUT_MS })
    if (!r.ok) {
        throw new Error(`extract failed (${r.failReason === 'timeout' ? 'timeout' : `code ${r.code}`}): ${String(r.stderr || '').trim().slice(0, 200)}`)
    }
    return r.stdout
}


/**
 * 查廠商發布、下載Windows zip與checksums檔、核對、解出執行檔，回傳清單物件
 *
 * zip之sha256取自廠商公告之checksums檔(規格M3), 大小取自GitHub API之資產size, 下載經fsDownloadFileVerify逐項校驗; API若附digest則須與checksums一致; 執行檔之sha256與大小為解出後自算
 *
 * @param {Object} opt 輸入設定物件
 * @param {String} opt.pkgName 輸入本套件名稱字串，如'w-scan-stress'
 * @param {String} opt.fdWork 輸入暫存資料夾路徑字串，結束時刪除
 * @param {String} [opt.tag=''] 輸入版本標籤字串，如'v2.3.0'，空字串為查最新版
 * @param {Function} [opt.fetch=globalThis.fetch] 輸入fetch函數(測試注入)
 * @param {String} [opt.date] 輸入記入note之日期字串，預設本機今日(YYYY-MM-DD)
 * @param {Function} [opt.log] 輸入連線失敗重試時之訊息輸出函數
 * @param {Number} [opt.retryDelayMs] 輸入連線失敗重試前之等待毫秒，未給為pmRetry之預設(測試縮短用)
 * @returns {Promise} 回傳Promise，resolve回傳{ tag, manifest }，核對不符或資產缺漏則reject回傳Error
 */
async function genBinManifest(opt) {
    let { pkgName, fdWork, tag = '' } = opt
    let fetch = opt.fetch || globalThis.fetch
    let date = opt.date || nowDay2str() //本機日期(YYYY-MM-DD)
    let api = `https://api.github.com/repos/${vendor.repo}/releases`
    let urlOf = (t, name) => `https://github.com/${vendor.repo}/releases/download/${t}/${name}`

    fs.rmSync(fdWork, { recursive: true, force: true })
    fs.mkdirSync(fdWork, { recursive: true })
    try {

        //廠商發布(版本標籤固定後, 清單網址即為該標籤之資產網址)
        if (tag !== '' && !TAG_RE.test(tag)) {
            throw new Error(`tag must look like v1.2.3: ${tag}`)
        }
        let rel = JSON.parse(await getText(fetch, tag === '' ? `${api}/latest` : `${api}/tags/${tag}`, opt))
        if (!TAG_RE.test(rel.tag_name) || (tag !== '' && rel.tag_name !== tag)) {
            throw new Error(`unexpected tag_name of the release: ${rel.tag_name}`)
        }
        if (rel.draft === true || rel.prerelease === true) {
            throw new Error(`the release ${rel.tag_name} is a draft or a prerelease`)
        }
        tag = rel.tag_name
        let nameZip = vendor.zipOf(tag)
        let nameSums = vendor.sumsOf(tag)
        let assets = Array.isArray(rel.assets) ? rel.assets : []
        let aZip = assets.find((v) => v.name === nameZip)
        let aSums = assets.find((v) => v.name === nameSums)
        if (!aZip || !aSums) {
            throw new Error(`the release ${tag} lacks the asset ${!aZip ? nameZip : nameSums}`)
        }
        if (!Number.isSafeInteger(aZip.size) || aZip.size <= 0) {
            throw new Error(`the asset ${nameZip} has no valid size: ${aZip.size}`)
        }

        //核對: zip之sha256取自廠商公告之checksums檔; API附digest時須一致
        let sums = parseChecksums(await getText(fetch, urlOf(tag, nameSums), opt))
        let sha = sums.get(nameZip)
        if (sha === undefined) {
            throw new Error(`${nameSums} does not list ${nameZip}`)
        }
        let digest = typeof aZip.digest === 'string' ? aZip.digest.toLowerCase() : ''
        if (digest !== '' && digest !== `sha256:${sha}`) {
            throw new Error(`the API digest of ${nameZip} (${digest}) differs from ${nameSums} (sha256:${sha})`)
        }

        //下載(sha256與大小皆須相符才落檔)
        let urlZip = urlOf(tag, nameZip)
        let fpZip = path.join(fdWork, 'asset.zip')
        await fsDownloadFileVerify(urlZip, fpZip, { sha256: sha, size: aZip.size }, { fetch })

        //解出執行檔: 先列出成員, 須恰有一個檔名為執行檔者
        let list = await runTar(['-tf', 'asset.zip'], fdWork)
        let members = list.split(/\r?\n/).filter((v) => v !== '' && !v.endsWith('/') && path.posix.basename(v) === vendor.exeName)
        if (members.length !== 1) {
            throw new Error(`${nameZip} must hold exactly one ${vendor.exeName}: ${JSON.stringify(members)}`)
        }
        let member = members[0]
        let fdX = path.join(fdWork, 'x')
        fs.mkdirSync(fdX)
        await runTar(['-xf', '../asset.zip', '--', member], fdX)
        let eZip = await fsGetBinManifestEntry(fpZip, { name: vendor.name, url: urlZip })
        let eExe = await fsGetBinManifestEntry(path.join(fdX, ...member.split('/')))

        let note = `核對依據: 壓縮檔之sha256與廠商公告之${nameSums}(${urlOf(tag, nameSums)})一致${digest !== '' ? ', 並與GitHub API之digest一致' : ''}, 大小取自GitHub API; 解出之${vendor.exeName}之sha256與大小為下載後自算(規格M3); 查得日${date}`
        let manifest = {
            schema: 1,
            pkg: pkgName,
            mode: 'floating',
            repo: `yuda-lyu/${pkgName}`,
            manifestPath: 'bin/manifest.json',
            files: [
                { ...eZip, extract: { type: 'zip', member, sha256: eExe.sha256, size: eExe.size }, note },
            ],
        }

        //fsEnsureBins之schema檢核: 離線且快取為空資料夾時, 清單有效為E_OFFLINE_MISSING, 無效為E_MANIFEST(不連網)
        let err = await fsEnsureBins(manifest, { pkgRoot: fdWork, cacheDir: path.join(fdWork, 'cache'), mirror: '', offline: true }).then(() => null, (e) => e)
        if (!err || err.code !== 'E_OFFLINE_MISSING') {
            throw new Error(`the generated manifest does not pass the schema check of fsEnsureBins: ${err ? err.message : 'no error'}`)
        }

        return { tag, manifest }
    }
    finally {
        fs.rmSync(fdWork, { recursive: true, force: true })
    }
}


//tagOf, 取清單中k6之版本標籤(清單網址為版本標籤之資產網址)
let tagOf = (manifest) => {
    let r = /\/releases\/download\/(v\d+\.\d+\.\d+)\//.exec((manifest && manifest.files && manifest.files[0] && manifest.files[0].url) || '')
    return r === null ? '' : r[1]
}

//stripNote, 比較用: 去除note(含查得日)
let stripNote = (manifest) => {
    return JSON.stringify({ ...manifest, files: manifest.files.map(({ note, ...o }) => o) }) // eslint-disable-line no-unused-vars
}

let main = async () => {
    let argv = process.argv
    let i = argv.indexOf('--tag')
    let tag = i >= 0 ? String(argv[i + 1] || '') : ''
    let dry = argv.includes('--dry')
    let pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'))
    let fp = 'bin/manifest.json'
    let prev = fs.existsSync(fp) ? JSON.parse(fs.readFileSync(fp, 'utf8')) : null

    let r = await genBinManifest({ pkgName: pkg.name, fdWork: path.resolve('./tmp/genBinManifest'), tag, log: console.log })

    let changed = prev === null || stripNote(prev) !== stripNote(r.manifest)
    console.log(`${vendor.repo}: current manifest ${prev === null ? '(none)' : tagOf(prev) || '(unknown)'} → ${r.tag}, ${changed ? 'CHANGED' : 'unchanged (sha256 and size verified again)'}`)
    for (let f of r.manifest.files) {
        console.log(`  ${f.name}: ${f.url}`)
        console.log(`    archive  sha256 ${f.sha256} (${f.size} bytes)`)
        console.log(`    ${f.extract.member}  sha256 ${f.extract.sha256} (${f.extract.size} bytes)`)
    }
    if (dry) {
        console.log(`dry run: ${fp} not written`)
        return
    }
    fs.mkdirSync(path.dirname(fp), { recursive: true })
    fs.writeFileSync(fp, `${JSON.stringify(r.manifest, null, 2)}\n`)
    console.log(`${fp}: ${r.manifest.files.length} file(s) written`)
}


export { genBinManifest, parseChecksums }

//僅直接以node執行時進入命令列(被測試匯入時不執行); 以是否同一檔判定(wsemi fsIsSameFile), 經目錄連結、8.3短名等別稱執行者亦算
if (fsIsSameFile(fileURLToPath(import.meta.url), process.argv[1])) {
    main().catch((err) => {
        console.log(err)
        process.exit(1)
    })
}
