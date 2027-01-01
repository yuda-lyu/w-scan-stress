// 假 k6(供主控台遮蔽與接線測試; 不發任何請求): 模擬 k6 之輸出形式——讀清單檔(MANIFEST)之第 1 個 session, 把各值印到 stdout、stderr
//   version : 印版本後結束
//   run     : stdout 印一列(值被切在兩塊之間), 兩塊之間 stderr 印一列 Request Failed(值經兩層跳脫, 同 k6 之 logrus 輸出),
//             stdout 最後印一段無換行之尾列; OUT 給予時寫一份安全閘全通過之 summary.json
// stdout 首列為真 k6 自己固定印出之腳本位置(k6 v2.4.0 實測), 供主控台之完整輸出檢查
import fs from 'node:fs'


const args = process.argv.slice(2)

if (args[0] === 'version') {
    process.stdout.write('k6 v0.0.0 (fake)\n')
}
else {
    const mf = JSON.parse(fs.readFileSync(process.env.MANIFEST, 'utf8'))
    const ss = mf.sessions[0]
    const entries = Object.entries(ss)
    process.stdout.write(`        script: ${args[1]}\n`)
    const all = entries.map(([k, v]) => `${k}=${v}`).join('&')
    const half = Math.floor(all.length / 2)
    const wait = () => new Promise((resolve) => setTimeout(resolve, 100))
    //stdout 之一列分兩塊, 中間插入 stderr 之一列(各隔 100ms, 使父行程依序收到)
    process.stdout.write(`fake url ?${all.slice(0, half)}`)
    await wait()
    //兩次 esc 模擬 Go 之 %q 與 logrus 之引號(引號與反斜線各跳脫兩層)
    const esc = (s) => JSON.stringify(String(s)).slice(1, -1)
    process.stderr.write(`time="2026-01-01T00:00:00+08:00" level=warning msg="Request Failed" error="Get ${esc(esc(`"http://127.0.0.1:1/x?${all}"`))}: refused"\n`)
    await wait()
    process.stdout.write(`${all.slice(half)} end\n`)
    process.stdout.write(`tail ${entries.map(([, v]) => v).join(' ')}`) //無換行之尾列
    //FAKE_K6_SLEEP_MS: 多留指定之毫秒, 供父行程之每秒取樣取得樣本
    if (process.env.FAKE_K6_SLEEP_MS) await new Promise((resolve) => setTimeout(resolve, Number(process.env.FAKE_K6_SLEEP_MS)))
    if (process.env.OUT) {
        const th = { thresholds: { 'rate<=1': { ok: true } } }
        const metrics = { http_req_failed: th, app_errors: th, http_req_duration: th }
        //FAKE_K6_NAME: 另列一個以第 1 個 session 值為名稱之分組(模擬使用方以 session 值組請求名稱)
        if (process.env.FAKE_K6_NAME) metrics[`http_req_duration{name:${entries[0][1]}}`] = { values: { 'count': 1, 'avg': 1, 'med': 1, 'p(95)': 1, 'max': 1 } }
        fs.writeFileSync(process.env.OUT, JSON.stringify({ metrics }), 'utf8')
    }
}
