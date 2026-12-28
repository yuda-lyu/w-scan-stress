// 擷取(capture.mjs)之請求本體對應(內部模組, 不對外匯出, README 與 dist 之入口皆不引用):
// 頁面內攔截 XMLHttpRequest 之二進位本體, 編上編號(標頭 X-Cap-Id)後回傳; 擷取端依編號對回請求, 用完即刪, 不使大本體積存
import waitFun from 'wsemi/src/waitFun.mjs'


/**
 * 於頁面內執行之初始化腳本：攔截XMLHttpRequest.send，將二進位本體(Blob、ArrayBuffer、型別陣列)交window.__capBody(id,base64)，並加標頭X-Cap-Id供對應
 *
 * 每份文件(含導覽後之新文件與各框架)各執行一次；編號為該文件之隨機前綴加序號，故於整次擷取內唯一。本函數以原始碼送入頁面，不得引用外部之變數
 */
export function initCapBody() {
    const send = XMLHttpRequest.prototype.send
    const prefix = [...crypto.getRandomValues(new Uint8Array(16))].map((v) => v.toString(16).padStart(2, '0')).join('')
    let n = 0
    const toB64 = (u8) => {
        let s = ''
        for (let i = 0; i < u8.length; i += 0x8000) {
            s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000))
        }
        return btoa(s)
    }
    XMLHttpRequest.prototype.send = function(body) {
        try {
            if (body && (body instanceof Blob || body instanceof ArrayBuffer || ArrayBuffer.isView(body))) {
                n++
                const id = `${prefix}-${n}`
                this.setRequestHeader('X-Cap-Id', id)
                if (body instanceof Blob) {
                    body.arrayBuffer().then((ab) => window.__capBody(id, toB64(new Uint8Array(ab))))
                }
                else {
                    const u8 = body instanceof ArrayBuffer ? new Uint8Array(body) : new Uint8Array(body.buffer, body.byteOffset, body.byteLength)
                    window.__capBody(id, toB64(u8))
                }
            }
        }
        catch (err) {}
        return send.call(this, body)
    }
}


/**
 * 建立請求本體之暫存表：頁面回傳之本體依編號暫存，由請求之處理認領(claim)、取用(take)、釋放(release)
 *
 * 釋放後才到之本體直接丟棄；頁面關閉時以prune刪除無人認領者，擷取結束時以close清空且不再接收
 *
 * @param {Object} [opt={}] 輸入設定物件
 * @param {Number} [opt.timeoutMs=2000] 輸入取用時等待本體到達之毫秒數上限
 * @param {Number} [opt.timeInterval=100] 輸入等待時檢查之間隔毫秒數
 * @returns {Object} 回傳{push,claim,take,release,prune,close,count}，count回傳現存本體之數量
 */
export function genCapBodies(opt = {}) {
    const { timeoutMs = 2000, timeInterval = 100 } = opt
    const kp = new Map() //編號 → { buf: 本體或 null, claimed: 是否有請求正在處理, dead: 是否已釋放而本體未到 }
    let closed = false

    const slot = (id) => {
        if (!kp.has(id)) kp.set(id, { buf: null, claimed: false, dead: false })
        return kp.get(id)
    }

    return {
        push: (id, b64) => {
            if (closed) return
            const s = slot(id)
            if (s.dead) kp.delete(id)
            else s.buf = Buffer.from(b64, 'base64')
        },
        claim: (id) => {
            slot(id).claimed = true
        },
        //本體由頁面非同步回傳, 最多等 timeoutMs; 逾時不拋錯而回 null
        take: async (id) => {
            await waitFun(() => slot(id).buf !== null, { timeInterval, timeoutMs }).catch(() => {})
            return slot(id).buf
        },
        release: (id) => {
            const s = slot(id)
            if (s.buf) kp.delete(id)
            else Object.assign(s, { claimed: false, dead: true })
        },
        prune: () => {
            for (const [id, s] of kp) {
                if (!s.claimed) kp.delete(id)
            }
        },
        close: () => {
            closed = true
            kp.clear()
        },
        count: () => [...kp.values()].filter((s) => s.buf).length,
    }
}
