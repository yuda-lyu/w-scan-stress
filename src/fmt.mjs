// 文字報告(report.mjs)與兩次結果對照(compare.mjs)共用之小函數(內部模組, 不對外匯出, README 與 dist 之入口皆不引用)
import isPlainObj from 'wsemi/src/isPlainObj.mjs'


//own, 取物件之自有鍵之值, 無此自有鍵或 o 非物件回 undefined(以外來文字為鍵查表者一律經此: 直接取值會讀到 toString、constructor 等繼承之成員)
export const own = (o, k) => (o !== null && o !== undefined && Object.hasOwn(o, k)) ? o[k] : undefined

//isNum, 是否為有限數字
export const isNum = (v) => typeof v === 'number' && Number.isFinite(v)

//objOf, 一般物件原樣回傳, 其餘(結果檔內容不符格式)回空物件
export const objOf = (v) => isPlainObj(v) ? v : {}

//labelOf, 取 labels(meta.json 或使用方所給)中某鍵之顯示名稱(數字 0 為 '0'), 未給或非文字、數字者為 ''
export const labelOf = (labels, k) => {
    const v = own(labels, k)
    return typeof v === 'string' || isNum(v) ? String(v) : ''
}

//valsOf, 取彙總 metrics 中某指標之統計值物件(無該指標或格式不符為空物件)
const valsOf = (m, k) => objOf(objOf(own(m, k)).values)

//thsOf, 取彙總 metrics 中某指標之門檻結果 [[<門檻式>, <結果物件>], ...](無或格式不符者不列)
export const thsOf = (m, k) => Object.entries(objOf(objOf(own(m, k)).thresholds)).filter(([, r]) => isPlainObj(r))

//g, 取彙總 metrics 中某指標之某統計值(無或非有限數字為 null)
export const g = (m, k, s) => {
    const v = own(valsOf(m, k), s)
    return isNum(v) ? v : null
}

//ms, 毫秒值之文字(無值為 -, 1 秒以上以秒表示)
export const ms = (v) => (v === null || v === undefined) ? '-' : (v >= 1000 ? (v / 1000).toFixed(2) + 's' : Math.round(v) + 'ms')

//pad、padL, 字串靠左、靠右補空白至指定寬度
export const pad = (s, n) => String(s).padEnd(n)
export const padL = (s, n) => String(s).padStart(n)
