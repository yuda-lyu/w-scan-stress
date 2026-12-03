// 日期測試之子行程(由 unit-dateTime.test.mjs 以 env.TZ 指定時區啟動; 工作目錄為本案之暫存夾)
// 用法: node test/tools/dateChild.mjs <設定之JSON>{ job, now, stepMs, fd, zip, locale }
//   locale 給了則先把 dayjs 之全域語系改為它(含 preParsePostFormat 外掛), 模擬使用端之設定; 回報 localeSample 供確認已生效
//   只把「無參數之 new Date()」(即「現在」)換成固定值(stepMs 給了則每次呼叫前進), 有參數者與 Date.now() 照舊;
//   再執行被測之函數, 最後印一行 `DATECHILD <JSON>`:
//   job='runFolder': 以本 node 扮 k6(工作目錄內之 version、run 兩個腳本), 實跑 WScanStress 一次 smoke, 回報結果資料夾名與 meta.time
//   job='noteDate' : 以記憶體內之 fetch 扮廠商發布, 執行 toolg/genBinManifest(不給 date), 回報清單之 note
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'


const cfg = JSON.parse(process.argv[2])
const RealDate = globalThis.Date
const base = RealDate.parse(cfg.now)
const calls = []

class FakeDate extends RealDate {
    constructor(...args) {
        if (args.length === 0) {
            const t = base + calls.length * (cfg.stepMs || 0)
            calls.push(t)
            super(t)
        }
        else {
            super(...args)
        }
    }
}
globalThis.Date = FakeDate


//localeSample, 全域語系生效時 dayjs 格式化之年份(非 ASCII 數字), 未改語系為 ''
let localeSample = ''
if (cfg.locale) {
    const { default: dayjs } = await import('dayjs')
    const { default: preParsePostFormat } = await import('dayjs/plugin/preParsePostFormat.js')
    await import(`dayjs/locale/${cfg.locale}.js`)
    dayjs.extend(preParsePostFormat)
    dayjs.locale(cfg.locale)
    localeSample = dayjs(base).format('YYYY')
}


//report, 回報結果; offsetMin 與 tz 供父行程確認時區確已生效
const report = (o) => {
    console.log(`DATECHILD ${JSON.stringify({ offsetMin: new RealDate(base).getTimezoneOffset(), tz: Intl.DateTimeFormat().resolvedOptions().timeZone, localeSample, calls: calls.map((t) => new RealDate(t).toISOString()), ...o })}`)
}


if (cfg.job === 'runFolder') {
    const { default: wss } = await import('../../src/WScanStress.mjs')
    const r = await wss(path.join(cfg.fd, 'out'), {
        scenario: { phases: [{ kind: 'sleep', sec: 1 }] },
        mode: 'smoke',
        label: 't',
        k6Path: process.execPath,
        quiet: true,
    })
    const meta = JSON.parse(fs.readFileSync(path.join(r.fdRun, 'meta.json'), 'utf8'))
    report({ folder: path.basename(r.fdRun), metaTime: meta.time })
}
else if (cfg.job === 'noteDate') {
    const { genBinManifest } = await import('../../toolg/genBinManifest.mjs')
    const zip = fs.readFileSync(cfg.zip)
    const sha = crypto.createHash('sha256').update(zip).digest('hex')
    const TAG = 'v1.2.3'
    const nameZip = `k6-${TAG}-windows-amd64.zip`
    const fetch = async (url) => {
        const u = String(url)
        if (u.endsWith('/releases/latest')) {
            return new Response(JSON.stringify({ tag_name: TAG, draft: false, prerelease: false, assets: [{ name: nameZip, size: zip.length }, { name: `k6-${TAG}-checksums.txt`, size: 100 }] }))
        }
        if (u.endsWith('-checksums.txt')) {
            return new Response(`${sha}  ${nameZip}\n`)
        }
        if (u.endsWith(`/${nameZip}`)) {
            return new Response(zip)
        }
        throw new Error(`unexpected url: ${u}`)
    }
    const r = await genBinManifest({ pkgName: 'w-scan-stress', fdWork: path.join(cfg.fd, 'work'), fetch })
    report({ note: r.manifest.files[0].note })
}
else {
    throw new Error(`unknown job: ${cfg.job}`)
}
