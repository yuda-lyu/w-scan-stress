//
// unit: 相對路徑於呼叫當時定案(R19): 呼叫後切換工作目錄不影響讀寫位置; 回傳值仍為原字串
//   子行程於資料夾 A 呼叫後立即切到放有同名檔之資料夾 B(本行程不切換工作目錄); 不啟動瀏覽器、不需真 k6、不發請求
//
import { strict as assert } from 'assert'
import fs from 'fs'
import path from 'path'
import { spawnSync } from 'child_process'


const fdt = path.resolve('./test/_tmp/cwdPaths')


describe('相對路徑於呼叫當時定案', function () {
    this.timeout(60000)

    let run = (mode, seedA, seedB) => {
        const a = path.join(fdt, mode, 'a')
        const b = path.join(fdt, mode, 'b')
        for (const [fd, seed] of [[a, seedA], [b, seedB]]) {
            fs.mkdirSync(fd, { recursive: true })
            for (const [name, c] of Object.entries(seed)) fs.writeFileSync(path.join(fd, name), c, 'utf8')
        }
        const fpRes = path.join(fdt, mode, 'result.json')
        const env = { ...process.env, W_BIN_OFFLINE: '1', W_BIN_CACHE: path.join(fdt, 'empty-cache') }
        const r = spawnSync(process.execPath, ['test/tools/cwdChild.mjs', mode, a, b, fpRes], { encoding: 'utf8', windowsHide: true, env })
        assert.equal(r.status, 0, r.stdout + r.stderr)
        return { a, b, res: JSON.parse(fs.readFileSync(fpRes, 'utf8')) }
    }
    let read = (fd, name) => fs.readFileSync(path.join(fd, name), 'utf8')

    before(function () {
        fs.rmSync(fdt, { recursive: true, force: true })
    })

    after(function () {
        fs.rmSync(fdt, { recursive: true, force: true })
        assert.ok(!fs.existsSync(fdt))
    })

    it('capture: fpOut、opt.fpBase、opt.executablePath 皆以呼叫當時之工作目錄為準', function () {
        const { a, b, res } = run('capture', { 'base.json': '{"reqs":[]}' }, { 'base.json': '{}', 'out.json': 'B-old' })
        //規則: 結果寫在呼叫當時之資料夾, 之後之工作目錄內同名檔不動
        assert.ok(JSON.parse(read(a, 'out.json')).reqs)
        assert.equal(read(b, 'out.json'), 'B-old')
        //規則: 基準讀呼叫當時之資料夾(B 之基準不合格式, 讀到它則 diff 為 null)
        assert.ok(res.diff !== null && res.diff.nBase === 0, JSON.stringify(res))
        //規則: 交給啟動瀏覽器之執行檔路徑為絕對路徑
        assert.equal(res.exe, path.join(a, 'browser.exe'))
        //規則: 回傳值仍為原字串
        assert.equal(res.fpOut, 'out.json')
    })

    it('WScanStress: fdOut、opt.k6Path、opt.fpPending 皆以呼叫當時之工作目錄為準', function () {
        const { a, b, res } = run('stress', { 'k6.exe': 'fake' }, { 'pending.json': '["B-old"]' })
        //規則: 未能釋放之 session(含其值)寫在呼叫當時之資料夾, 不寫進之後之工作目錄
        assert.equal(res.nPending, 1)
        assert.deepEqual(JSON.parse(read(a, 'pending.json')), [{ token: 'TOKEN-cwd-0123456789' }])
        assert.equal(read(b, 'pending.json'), '["B-old"]')
        //規則: 結果資料夾亦然
        assert.ok(res.fdRun.startsWith(path.join(a, 'out') + path.sep), res.fdRun)
        assert.ok(!fs.existsSync(path.join(b, 'out')))
    })

})
