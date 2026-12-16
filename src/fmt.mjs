// 文字報告(report.mjs)與兩次結果對照(compare.mjs)共用之小函數(內部模組, 不對外匯出, README 與 dist 之入口皆不引用)

//g, 取彙總 metrics 中某指標之某統計值(無則 null)
export const g = (m, k, s) => (m[k] && m[k].values) ? m[k].values[s] : null

//ms, 毫秒值之文字(無值為 -, 1 秒以上以秒表示)
export const ms = (v) => (v === null || v === undefined) ? '-' : (v >= 1000 ? (v / 1000).toFixed(2) + 's' : Math.round(v) + 'ms')

//pad、padL, 字串靠左、靠右補空白至指定寬度
export const pad = (s, n) => String(s).padEnd(n)
export const padL = (s, n) => String(s).padStart(n)
