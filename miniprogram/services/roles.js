// 只看大屏：说明“只能在电脑或大屏上看大屏”；服务端标记 editable:false 但可分配，所以这里不按 editable 过滤。
// 职责清单：从服务端读取；读取失败时使用内置 6 个可选职责，页面照常可用。
// 公司超级管理员不在成员职责选择中出现；养殖员排第一，作为最小权限的默认项。
const fallback = [
  { code: 'FARMER', name: '养殖员' },
  { code: 'MANAGER', name: '场长' },
  { code: 'TECHNICIAN', name: '技术员' },
  { code: 'WAREHOUSE', name: '仓管员' },
  { code: 'EQUIPMENT', name: '设备员' },
  { code: 'OBSERVER', name: '只看' },
  { code: 'SCREEN_VIEWER', name: '只看大屏' }
]
const allNames = Object.assign({ COMPANY_ADMIN: '公司超级管理员' }, ...fallback.map(r => ({ [r.code]: r.name })))
function normalize(result) {
  const rows = result && Array.isArray(result.items) ? result.items : null
  if (!rows) return fallback.slice()
  const list = []
  for (const row of rows) {
    const code = row && row.role_code
    if (typeof code !== 'string' || code === 'COMPANY_ADMIN' || list.some(r => r.code === code)) continue
    list.push({ code, name: typeof row.name === 'string' && row.name ? row.name : allNames[code] || '' })
  }
  const valid = list.filter(r => r.name)
  if (!valid.length) return fallback.slice()
  const first = valid.findIndex(r => r.code === 'FARMER')
  return first > 0 ? [valid[first]].concat(valid.filter((r, i) => i !== first)) : valid
}
async function load(api) {
  try { return normalize(await api.get('/role-definitions')) } catch (error) { return fallback.slice() }
}
const nameOf = (code, list = fallback) => (list.find(r => r.code === code) || {}).name || allNames[code] || '职责待核对'
module.exports = { fallback, normalize, load, nameOf }
