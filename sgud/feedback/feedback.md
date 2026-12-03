# 回饋(feedback)

只增不改:處置結果(已通報、已修、不採納)另記一列並寫明承接哪一列.欄位:日期、類別、對象、內容、依據.

| 日期 | 類別 | 對象 | 內容 | 依據 |
| --- | --- | --- | --- | --- |
| 2026-11-13 | 全域技能 | role-coder-for-test | 建議於 §1 第 6 條(包裝套到 N 個呼叫點須逐點接線測試)補一段「以真實瀏覽器為接縫時,修前紅與變異驗證不得啟動瀏覽器」之作法:①修前紅:先並存安裝新包裝、寫接線測試,再以空的 `PLAYWRIGHT_BROWSERS_PATH` 跑——仍直接引用舊套件者找不到執行檔而失敗,不會起任何瀏覽器;②測試用 `executablePath` 一律指向不存在之檔,接線失效時以執行檔優先而缺檔失敗,連通道(如 msedge)轉傳案也不會起真瀏覽器;③變異(改回直接引用、刪參數轉傳)亦在空瀏覽器路徑下跑.此作法使「修前不得啟動真瀏覽器」之紀律與「修前須先紅」並存;各使用端遷移輪會重複遇到 | `test/unit-capture.test.mjs`〈啟動經 w-playwright(接線)〉;修前紅 log `tmp/quiet-run/20261113-144956-pm-ss-red.log`(5 紅、0 啟動,登入錯誤次數 0→0);變異 log `…-pm-ss-mut1/mut2/mut3.log`;`sgud/exp/experience.md` 2026-11-13 條 |
| 2026-11-13 | 自有套件 | w-playwright | 低優先提案:提供不啟動瀏覽器的「受管瀏覽器是否已安裝」探測(如 `findManagedChromium({ kind })` 回路徑或 `''`,與 `findSystemChrome` 對稱),供使用端測試在未安裝時 `this.skip()` 並印出 `ensureChromium()` 提示;現況只有 `findSystemChrome`(系統 Chrome/Edge),使用 headless shell 的測試在未安裝時只能以 `E_BROWSER_MISSING` 失敗或自行 `ensureChromium()`(後者會連網下載).是否需要由主責判斷 | `test/unit-capture.test.mjs`〈實擷〉3 案需受管 headless shell;w-playwright `README.md` API 表僅有 `findSystemChrome`(讀 `src/findSystemChrome.mjs:24-35`) |
| 2026-12-04 | 自有套件 | wsemi | 缺「把指定時刻(`Date` 或毫秒)格式化為本機時間字串」之函數:`now2str`／`nowms2str`／`nowDay2str`／`now2strp` 只取「現在」.使用端需要「本機時間字串」與「同一時刻之 UTC 戳記」時只能直接用 dayjs.建議增設(收 `Date`／毫秒、無效回 `''`、固定 ASCII 數字) | `src/WScanStress.mjs` 結果資料夾名(改用 `dayjs(d).locale('en')`);`sgud/rule/rulebook.md` R17 |
| 2026-12-04 | 自有套件 | wsemi | `now*2str*` 系(及以 dayjs `format` 之格式化函數)受使用端 dayjs 全域語系影響:掛 `preParsePostFormat` 並設 `ar` 後回傳阿拉伯文數字(`nowDay2str()` 得 `٢٠٢٦-٠٦-٣٠`);`Z` 偏移經 dayjs 捨入至 15 分,字串解析回時刻於歷史時區偏離(Africa/Monrovia 1970 差 30 秒).建議固定 `.locale('en')`,並於 README 註明偏移之限制 | 以子行程實測(`env.TZ`、假時鐘);`test/unit-dateTime.test.mjs` 之全域語系案與 Africa/Monrovia 案 |
| 2026-12-04 | 全域技能 | dispatch-codex | 〈必要預設值〉之 `resolveProviders`＋`pick`／`patch` 範例只示範取條目,未接著示範呼叫 `dispatchAiFallback(prompt, { providers, cwd, timeoutMs, … })`.誤寫成三個參數時 `cwd`、`timeoutMs`、`onStdout` 全被忽略而無任何訊息,派工以預設 300 秒中止.建議補完整呼叫範例 | 本輪外審第一次派工:`result.errorType` 為 `timeout`(`TIMEOUT after 300s`)、`stdout.log` 0 位元組;`dispatchAiFallback.mjs` 之簽名 `(prompt, opt = {})` |
