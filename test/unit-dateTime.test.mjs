//
// unit: 日期與時間字串(帳本 R17), 以子行程指定時區(env.TZ)並固定「現在」(test/tools/dateChild.mjs)
//
// 對應規則(src/WScanStress.mjs 之 jsdoc 之 fdOut、README〈Options〉之回傳說明, toolg/genBinManifest.mjs 之 opt.date):
//   結果資料夾名之 <時間> 為本機時間 YYYY-MM-DD_HHmm(年份四位數、ASCII 數字), meta.json 之 time 預設為同一時刻之 UTC(ISO 8601, 毫秒);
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
        ['America/New_York', 240, '2026-11-01T05:30:00.000Z', '2026-11-01_0130', '夏令重疊之第一次 01:30'],
        ['America/New_York', 300, '2026-11-01T06:30:00.000Z', '2026-11-01_0130', '夏令重疊之第二次 01:30'],
        ['UTC', 0, '0099-06-15T10:20:30.004Z', '0099-06-15_1020', '年份固定四位數'],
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
