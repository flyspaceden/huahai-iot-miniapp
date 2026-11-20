// 服务号提醒绑定（默认关闭，平台配置服务号后开启）。
// 接口与“我的通知方式”同在 /organizations/{公司} 下（绑定按公司记录），经 f.api 自动拼前缀：
//   GET    /me/alert-channels                     → wechat_oa: { enabled, bound, subscribed }（旧后端为 oa: { configured, bound }）
//   POST   /me/alert-channels/wechat-oa/bind-token → { url, expires_at }；未开通 409 OA_DISABLED
//   DELETE /me/alert-channels/wechat-oa           → 解绑
// 绑定页在 web-view 里打开：小程序后台必须把绑定页所在域名配成“业务域名”，否则 web-view 打不开。
const BASE = '/me/alert-channels/wechat-oa'
const { clock } = require('./alerts')

// 管理员解除了本人的服务号绑定（wechat_oa.unbound_by_admin_at，重新绑定后后端清空）：未绑定时提示一句；字段缺失按没有处理。
function adminNotice(oa, now) {
  if (!oa || oa.bound === true || typeof oa.unbound_by_admin_at !== 'string' || !oa.unbound_by_admin_at) return ''
  const when = clock(oa.unbound_by_admin_at, now)
  return '你的服务号提醒已被管理员解除' + (when ? '（' + when + '）' : '')
}

// 我的页“服务号提醒”一行：OFF 未开通（灰）/ UNBOUND 可绑定 / BOUND 已绑定（未关注时提示先关注）；读不到就不显示（state 为空）。
function oaView(value, now = Date.now()) {
  const oa = value && (value.wechat_oa || (value.oa && { enabled: value.oa.configured, bound: value.oa.bound }))
  if (!oa || typeof oa !== 'object') return { state: '', text: '', warn: false, adminNotice: '' }
  const notice = adminNotice(oa, now)
  if (oa.enabled !== true) return { state: 'OFF', text: '服务号暂未开通', warn: false, adminNotice: notice }
  if (oa.bound !== true) return { state: 'UNBOUND', text: '未绑定，绑定后预警也会发到服务号', warn: false, adminNotice: notice }
  if (oa.subscribed === false) return { state: 'BOUND', text: '已绑定 · 请先关注服务号，否则收不到消息', warn: true, adminNotice: '' }
  return { state: 'BOUND', text: '已绑定', warn: false, adminNotice: '' }
}

// web-view 只打开与业务接口同一站点的 https 地址，防止被拼进来的任意链接借用本页。
function safeUrl(url, apiBaseUrl) {
  const host = value => { const m = /^https:\/\/([^/?#]+)/i.exec(String(value || '')); return m ? m[1].toLowerCase() : '' }
  const target = host(url), own = host(apiBaseUrl)
  return target && own && target === own ? String(url) : ''
}

const api = {
  bindToken: f => f.api.post(BASE + '/bind-token', {}),
  unbind: f => f.api.request(BASE, { method: 'DELETE' }),
}

function errorText(f, error) {
  if (error && error.reason_code === 'OA_DISABLED') return '服务号暂未开通'
  return f.displayError(error)
}

module.exports = { oaView, safeUrl, api, errorText }
