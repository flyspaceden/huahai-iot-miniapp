// 保险端预警状态的唯一换算（塘详情、预警列表和详情共用，shared.js 也导出它）。
// 只有四种文字，不出现处理人或处理过程；已结束的预警不按严重程度上色（已恢复 ok、已关闭 muted）。
// 不依赖 services/farm，页面的显示换算文件（view.js）可以直接引用。
function alertState(alert) {
  const a = alert || {}
  if (a.condition === 'ACTIVE') {
    return {
      text: a.handling && a.handling !== 'NONE' ? '养殖方处理中' : '进行中',
      tone: a.severity === 'CRITICAL' ? 'crit' : 'warn',
    }
  }
  return a.condition === 'RECOVERED' ? { text: '已恢复', tone: 'ok' } : { text: '已结束', tone: 'muted' }
}

module.exports = { alertState }
