//
// unit: 日期與時間字串(帳本 R17), 以子行程指定時區(env.TZ)並固定「現在」(test/tools/dateChild.mjs)
//
// 對應規則(src/WScanStress.mjs 之 jsdoc 之 fdOut、README〈Options〉之回傳說明, toolg/genBinManifest.mjs 之 opt.date):
//   結果資料夾名之 <時間> 為本機時間 YYYY-MM-DD_HHmm(年份四位數、ASCII 數字, 格式同 wsemi 之 date2str), meta.json 之 time 預設為同一時刻之 UTC(ISO 8601, 毫秒);
//   時間無法如此表示者(無效, 或換算後之本機年份超出 0000～9999)於取得 k6 與 session 之前拒絕, 不建立任何資料夾;
//   清單工具之查得日預設為本機今日 YYYY-MM-DD
// 期望值皆手算; 每案先斷言子行程之 getTimezoneOffset() 與期望相符, 確認時區確已生效(不然各案會以主機時區假綠)
//
import { strict as assert } from 'assert'
import fs from 'fs'
import path from 'path'
import { execFile } from 'child_process'
import { fileURLToPath } from 'url'
import { makeZip } from './tools/binFixtures.mjs'


const fd = path.resolve('./test/_tmp/dateTime')
const fpChild = fileURLToPath(new URL('./tools/dateChild.mjs', import.meta.url))


//run, 啟動子行程(工作目錄為本案之暫存夾, 內有扮 k6 之 version、run 腳本), 回傳其回報物件
let nRun = 0
const run = async (tz, cfg) => {
    const fdCase = path.join(fd, `c${++nRun}`)
    fs.mkdirSync(fdCase, { recursive: true })
    fs.writeFileSync(path.join(fdCase, 'version'), 'console.log(\'k6 v0.0.0-fake\')\n', 'utf8')
    fs.writeFileSync(path.join(fdCase, 'run'), 'process.exit(0)\n', 'utf8')
    const stdout = await new Promise((resolve, reject) => {
        execFile(process.execPath, [fpChild, JSON.stringify({ ...cfg, fd: fdCase })], { cwd: fdCase, env: { ...process.env, TZ: tz }, encoding: 'utf8', timeout: 30000, windowsHide: true, maxBuffer: 1024 * 1024 }, (err, so, se) => {
            if (err) {
                reject(new Error(`子行程失敗(${tz}, ${cfg.now}): ${err.message}\n${so}\n${se}`))
            }
            else {
                resolve(so)
            }
        })
    })
    const line = stdout.split(/\r?\n/).find((l) => l.startsWith('DATECHILD '))
    assert.ok(line, `子行程未回報: ${stdout}`)
    return JSON.parse(line.slice('DATECHILD '.length))
}


describe('日期: 結果資料夾名與 meta.time', function () {
    this.timeout(120000)

    before(function () {
        fs.rmSync(path.join(fd), { recursive: true, force: true })
        fs.mkdirSync(fd, { recursive: true })
    })

    after(function () {
        fs.rmSync(fd, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
        assert.ok(!fs.existsSync(fd))
    })

    //[時區, 該時刻之 getTimezoneOffset(分), 現在(UTC), 期望之資料夾時間(本機), 說明]
    const cases = [
        ['Asia/Taipei', -480, '2026-12-31T16:00:00.123Z', '2027-01-01_0000', '跨年(本機已是隔年)'],
        ['UTC', 0, '2026-12-31T16:00:00.123Z', '2026-12-31_1600', '同一時刻於 UTC'],
        ['America/New_York', 300, '2026-12-31T16:00:00.123Z', '2026-12-31_1100', '同一時刻於 UTC-5'],
        ['Asia/Taipei', -480, '2028-02-28T20:30:45.678Z', '2028-02-29_0430', '閏日'],
        ['Pacific/Kiritimati', -840, '2026-03-31T23:59:59.999Z', '2026-04-01_1359', '跨月, UTC+14, 秒與毫秒不進位'],
        ['America/St_Johns', 150, '2026-03-31T23:59:59.999Z', '2026-03-31_2129', '半小時偏移之夏令'],
        ['Asia/Kathmandu', -345, '2026-01-05T01:07:00.000Z', '2026-01-05_0652', '45 分偏移, 月日時補零'],
        ['Asia/Kathmandu', -345, '2026-01-05T01:22:00.000Z', '2026-01-05_0707', '分之個位數補零'],
        ['Africa/Monrovia', 44, '1970-01-01T00:00:00.123Z', '1969-12-31_2315', '歷史時區之非 15 分偏移(-00:44:30), meta.time 仍為實際時刻'],
        //地方平時(偏移含秒)依 date2str: 偏移取最接近之整分(-00:45)後換算, 與主機牆鐘之分可能差 1(跨時、跨日、跨年時隨之進退位); 1972 年後之偏移皆為整分, 無此差
        //本列真牆鐘 23:16:15
        ['Africa/Monrovia', 44, '1970-01-01T00:00:45.000Z', '1969-12-31_2315', '歷史地方平時之偏移取整分後換算(同 date2str)'],
        //本列真牆鐘 1970-01-01 00:00:15
        ['Africa/Monrovia', 44, '1970-01-01T00:44:45.000Z', '1969-12-31_2359', '同上, 跨年時年月日時一併進退位'],
        //本列真牆鐘為年份 -1(23:59:53), 偏移取整分 +08:06 後落入 0000
        ['Asia/Shanghai', -485, '-000001-12-31T15:54:10.000Z', '0000-01-01_0000', '年界依換算後之年份判定(接受側)'],
        //UTC 年份超出 0000～9999 而本機年份在內者接受
        ['America/New_York', 300, '+010000-01-01T01:00:00.000Z', '9999-12-31_2000', 'UTC 為 10000 年而本機仍為 9999'],
        ['America/New_York', 300, '2026-03-08T06:59:59.999Z', '2026-03-08_0159', '夏令跳時前一毫秒'],
        ['America/New_York', 240, '2026-03-08T07:00:00.000Z', '2026-03-08_0300', '夏令跳時(02:00 不存在)'],
        ['America/New_York', 240, '2026-11-01T05:30:00.000Z', '2026-11-01_0130', '夏令重疊之第一次 01:30'],
        ['America/New_York', 300, '2026-11-01T06:30:00.000Z', '2026-11-01_0130', '夏令重疊之第二次 01:30'],
        ['UTC', 0, '0099-06-15T10:20:30.004Z', '0099-06-15_1020', '年份固定四位數'],
        ['UTC', 0, '0000-01-01T00:00:00.000Z', '0000-01-01_0000', '年份下界 0000'],
        ['UTC', 0, '9999-12-31T23:59:59.999Z', '9999-12-31_2359', '年份上界 9999'],
    ]
    for (const [tz, offsetMin, now, folderTime, desc] of cases) {
        it(`${desc}: ${tz} ${now} → ${folderTime}`, async function () {
            const r = await run(tz, { job: 'runFolder', now })
            //前提: 時區確已生效
            assert.equal(r.offsetMin, offsetMin, `TZ=${tz} 未生效(實際 ${r.tz})`)
            //規則: 結果資料夾名為 <本機時間 YYYY-MM-DD_HHmm>_<標籤>
            assert.equal(r.folder, `${folderTime}_t`)
            //規則: meta.time 為同一時刻之 UTC ISO 8601(毫秒); 夏令重疊時段亦保留實際時刻
            assert.equal(r.metaTime, now)
        })
    }

    it('使用端改 dayjs 全域語系(ar, 數字字形不同): 資料夾名仍為 ASCII 數字, meta.time 照常', async function () {
        const r = await run('UTC', { job: 'runFolder', now: '2026-06-30T23:30:00.000Z', locale: 'ar' })
        assert.equal(r.offsetMin, 0, `TZ=UTC 未生效(實際 ${r.tz})`)
        //前提: 全域語系確已生效(同一 dayjs 之格式化已非 ASCII 數字)
        assert.ok(r.localeSample !== '' && r.localeSample !== '2026', `語系未生效: ${r.localeSample}`)
        //規則: 資料夾名之數字固定 ASCII, 不受使用端之全域語系影響
        assert.equal(r.folder, '2026-06-30_2330_t')
        //規則: meta.time 為同一時刻之 UTC ISO 8601
        assert.equal(r.metaTime, '2026-06-30T23:30:00.000Z')
    })

    it('資料夾時間與 meta.time 取自同一時刻: 時鐘每次呼叫前進 1 小時, 兩者仍一致', async function () {
        const r = await run('UTC', { job: 'runFolder', now: '2026-06-30T23:30:00.000Z', stepMs: 3600000 })
        assert.equal(r.offsetMin, 0, `TZ=UTC 未生效(實際 ${r.tz})`)
        //前提: meta.time 取自假時鐘(假時鐘確有作用)
        assert.ok(r.calls.includes(r.metaTime), `meta.time ${r.metaTime} 不在假時鐘之呼叫值 ${r.calls.join(', ')}`)
        //規則: 資料夾名之時間與 meta.time 為同一時刻(本例時區為 UTC, 故兩者之年月日時分相同)
        assert.equal(r.folder, `${r.metaTime.slice(0, 10)}_${r.metaTime.slice(11, 13)}${r.metaTime.slice(14, 16)}_t`)
    })

    //[時區, getTimezoneOffset(無效時間為 null), 現在, 說明]
    const bad = [
        ['UTC', 0, '-000001-12-31T23:59:59.999Z', '本機年份 -1'],
        ['UTC', 0, '+010000-01-01T00:00:00.000Z', '本機年份 10000'],
        ['Asia/Taipei', -480, '9999-12-31T23:59:59.999Z', 'UTC 仍為 9999 而本機已 10000(依本機年份)'],
        ['America/New_York', 296, '0000-01-01T00:00:00.000Z', 'UTC 為 0000 年而本機仍為 -1(依本機年份)'],
        //本列真牆鐘 0000-01-01 00:00:04, 偏移取整分 -05:51 後落入 -1
        ['America/Chicago', 350, '0000-01-01T05:50:40.000Z', '年界依換算後之年份判定(拒絕側)'],
        ['UTC', null, 'not-a-time', '無效時間'],
    ]
    for (const [tz, offsetMin, now, desc] of bad) {
        it(`${desc}: ${tz} ${now} → 拒絕`, async function () {
            const r = await run(tz, { job: 'runReject', now })
            //前提: 時區確已生效(無效時間之偏移為 NaN, 回報為 null, 故另以時區名確認)
            assert.equal(r.tz, tz)
            assert.equal(r.offsetMin, offsetMin, `TZ=${tz} 未生效(實際 ${r.tz})`)
            //規則: 無法表示為 YYYY-MM-DD_HHmm 者拒絕, 訊息指出條件
            assert.ok(r.error.startsWith('Error: 系統時間無法表示') && r.error.includes('0000～9999'), `error=${r.error} folder=${r.folder}`)
            //規則: 拒絕早於取 session 與建立資料夾(不取 session、不建立輸出資料夾)
            assert.equal(r.nGet, 0)
            assert.equal(r.outExists, false)
        })
    }

    //[k6 之給法, 說明]
    const orders = [
        [{ k6Missing: true }, 'k6Path 給不存在之檔'],
        [{ noK6Path: true }, '不給 k6Path 而離線取得(快取為空)'],
    ]
    for (const [k6Cfg, desc] of orders) {
        it(`時間無法表示之拒絕早於 k6 之取得與檢查(${desc}, 仍報時間之錯)`, async function () {
            const r = await run('UTC', { job: 'runReject', now: '+010000-01-01T00:00:00.000Z', ...k6Cfg })
            assert.equal(r.offsetMin, 0, `TZ=UTC 未生效(實際 ${r.tz})`)
            //規則: 先檢查時間, 再取得 k6
            assert.ok(r.error.startsWith('Error: 系統時間無法表示'), r.error)
            assert.equal(r.nGet, 0)
            assert.equal(r.outExists, false)
        })
    }

    it('前提: 不給 k6Path 之離線取得(快取為空)於時間正常時確以 E_OFFLINE_MISSING 失敗', async function () {
        const r = await run('UTC', { job: 'runReject', now: '2026-06-30T23:30:00.000Z', noK6Path: true })
        //前提: 上一案之「不給 k6Path」確會走到取得 k6 之失敗(否則該案無鑑別力)
        assert.ok(r.error !== '' && !r.error.startsWith('Error: 系統時間無法表示') && /k6\.exe/.test(r.error), r.error)
        assert.equal(r.nGet, 0)
    })

})


describe('日期: 清單工具之查得日預設', function () {
    this.timeout(120000)

    const fdZip = path.resolve('./test/_tmp/dateTimeZip')
    let fpZip = ''

    before(function () {
        fs.mkdirSync(fd, { recursive: true })
        const zip = makeZip(path.join(fdZip, 'zip'), { 'k6-v1.2.3-windows-amd64/k6.exe': Buffer.from('MZ-fake-k6-date'.padEnd(3000, '.')) })
        fpZip = path.join(fdZip, 'k6.zip')
        fs.writeFileSync(fpZip, zip)
    })

    after(function () {
        for (const d of [fdZip, fd]) {
            fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
            assert.ok(!fs.existsSync(d))
        }
    })

    //[時區, getTimezoneOffset, 現在(UTC), 期望之本機今日]
    const cases = [
        ['Asia/Taipei', -480, '2026-12-31T16:00:00.000Z', '2027-01-01'],
        ['America/New_York', 300, '2026-12-31T16:00:00.000Z', '2026-12-31'],
        ['Asia/Taipei', -480, '2028-02-28T20:30:00.000Z', '2028-02-29'],
        ['UTC', 0, '0099-06-15T10:00:00.000Z', '0099-06-15'],
    ]
    for (const [tz, offsetMin, now, day] of cases) {
        it(`查得日: ${tz} ${now} → ${day}`, async function () {
            const r = await run(tz, { job: 'noteDate', now, zip: fpZip })
            assert.equal(r.offsetMin, offsetMin, `TZ=${tz} 未生效(實際 ${r.tz})`)
            //規則: opt.date 未給時, note 之查得日為本機今日 YYYY-MM-DD
            assert.ok(r.note.endsWith(`查得日${day}`), r.note)
        })
    }

})
