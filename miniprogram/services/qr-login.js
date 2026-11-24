// 扫码登录电脑后台：把扫到的内容（文本二维码或小程序码）解析成短码。
const PREFIX = /^HUAHAI-LOGIN:([A-Za-z0-9]{8})$/i
const decode = value => { try { return decodeURIComponent(String(value || '')) } catch (_) { return String(value || '') } }
const fromScene = scene => { const text = decode(scene).trim(); const m = /^(?:(?:c|code)=)?([A-Za-z0-9]{8})$/.exec(text); return m ? m[1] : '' }
function parseScanned(res) {
  const result = String((res && res.result) || '').trim()
  const direct = PREFIX.exec(result)
  if (direct) return direct[1]
  const path = String((res && res.path) || result)
  if (/pages\/qrLogin\/index/.test(path)) {
    const q = /[?&](?:scene|code)=([^&]*)/.exec(path)
    return q ? fromScene(q[1]) : ''
  }
  return ''
}
module.exports = { parseScanned, fromScene }
