// 读数单位：空白或写“—”“-”的（如土壤pH，指标表里单位是“—”）当没有单位，页面不在数值后面印出来。
// 保险首页卡片、塘 / 地块详情的读数和气象站实测共用。
const NO_UNIT = ['—', '-', '–']
function unitText(value) {
  const t = typeof value === 'string' ? value.trim() : ''
  return NO_UNIT.includes(t) ? '' : t
}
module.exports = { unitText }
