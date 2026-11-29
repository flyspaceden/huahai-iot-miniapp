// 保险人员“我的”页“预警提醒”一块的显示：总开关、微信服务号一行、小程序提醒一行。
// 入参是接口 GET /insurer/me/alert-channels 的 Channels：
//   {alert_push, oa:{available, bound, subscribed, bound_at}, miniapp:{available, template_ids, remaining}}
// 通道没配置（available 不为真）时对应一行不显示。
function templateIds(raw) {
  const mini = raw && raw.miniapp
  return mini && Array.isArray(mini.template_ids) ? mini.template_ids.filter(id => typeof id === 'string' && id.trim()) : []
}

// warn：提示文字用警示色。已绑定但没关注也给“解除绑定”（比如绑错了微信，要能解开重绑）。
function oaRow(oa) {
  if (!oa || oa.available !== true) return { show: false, text: '', action: '', warn: false }
  if (oa.bound !== true) return { show: true, text: '未绑定', action: 'bind', warn: false }
  if (oa.subscribed === false) return { show: true, text: '已绑定，但没有关注服务号，收不到提醒', action: 'unbind', warn: true }
  return { show: true, text: '已绑定', action: 'unbind', warn: false }
}

function channelsView(raw) {
  const value = raw && typeof raw === 'object' ? raw : {}
  const mini = value.miniapp || {}
  const remaining = Math.max(0, Math.floor(Number(mini.remaining) || 0))
  return {
    pushOn: value.alert_push === true,
    oa: oaRow(value.oa),
    miniapp: { show: mini.available === true && templateIds(value).length > 0, text: '还可以提醒 ' + remaining + ' 次' },
  }
}

module.exports = { channelsView, templateIds }
