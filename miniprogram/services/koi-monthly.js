// 锦鲤月度报告：列表接口封装 + 列表显示换算（纯函数，便于测试）。
// 路径不带 /organizations/，由 services/api.js 按当前会话自动加公司前缀；谁能看由后端判定（没权限返回 404），这里不判断角色。
const STATE_TEXT = { READY: '已生成', PENDING: '生成中', EMPTY: '本月没有数据，未生成报告', FAILED: '生成失败' }

// "2026-11" → "2026 年 11 月"；格式不对返回空串
function title(month) {
  const m = /^(\d{4})-(\d{2})$/.exec(typeof month === 'string' ? month : '')
  return m ? m[1] + ' 年 ' + Number(m[2]) + ' 月' : ''
}

// 接口结果 → 页面要的样子；只有“已生成”且带文件编号的行能点开
function view(raw) {
  const items = (raw && Array.isArray(raw.items) ? raw.items : []).filter(x => x && title(x.month)).map(x => {
    const state = typeof x.state === 'string' ? x.state : ''
    const assetId = typeof x.asset_id === 'string' && x.asset_id ? x.asset_id : ''
    return { month: x.month, title: title(x.month), state, stateText: STATE_TEXT[state] || '生成中', assetId, openable: state === 'READY' && !!assetId }
  })
  return { canDownload: !!(raw && raw.can_download === true), items }
}

// GET /organizations/{organizationId}/koi/monthly-reports；公司前缀由 api 按当前会话加，这里只要求已选公司
function fetch(api, organizationId) {
  if (!organizationId) return Promise.reject(Object.assign(new Error('请先登录并选择公司'), { reason_code: 'AUTH_REQUIRED' }))
  return api.get('/koi/monthly-reports')
}

module.exports = { view, fetch, title, STATE_TEXT }
