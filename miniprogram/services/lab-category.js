// 资质与检测资料：分类、归属层级的常量与纯函数（与后台 admin-web/src/labDocumentCategory.ts 同名同义）
const CATEGORIES = ['QUALIFICATION', 'LAB_REPORT', 'OTHER']
const SCOPES = ['COMPANY', 'STATION', 'UNIT']
const CATEGORY_LABELS = { QUALIFICATION: '资质证照', LAB_REPORT: '检测报告', OTHER: '其他资料' }
const SCOPE_LABELS = { COMPANY: '公司', STATION: '基地', UNIT: '本塘' }
// 文件名猜分类：先资质后检测，都不中为其他
const QUALIFICATION_WORDS = ['执照', '许可', '证书', '资质', '荣誉', '合格证', '养殖证', '登记证']
const LAB_REPORT_WORDS = ['检测', '检验', '报告', '化验', '水质', '药残']

function guessCategory(filename) {
  const name = String(filename || '')
  if (QUALIFICATION_WORDS.some(word => name.includes(word))) return 'QUALIFICATION'
  if (LAB_REPORT_WORDS.some(word => name.includes(word))) return 'LAB_REPORT'
  return 'OTHER'
}
// 默认标题：去掉最后一个扩展名（资质荣誉.pdf → 资质荣誉）
function titleFromFilename(filename) {
  const name = String(filename || ''), dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(0, dot) : name
}
// 过期：当天日期（Asia/Shanghai）晚于有效期才算过期，当天仍有效
function isExpired(validUntil, today) {
  return typeof validUntil === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(validUntil) && typeof today === 'string' && today > validUntil
}
function shanghaiToday(now = Date.now()) { return new Date(now + 8 * 3600 * 1000).toISOString().slice(0, 10) }
// 旧资料没有这些字段：一律视为 检测报告 + 本塘
function categoryOf(value) { return CATEGORIES.includes(value) ? value : 'LAB_REPORT' }
function scopeOf(value) { return SCOPES.includes(value) ? value : 'UNIT' }

module.exports = { CATEGORIES, SCOPES, CATEGORY_LABELS, SCOPE_LABELS, QUALIFICATION_WORDS, LAB_REPORT_WORDS, guessCategory, titleFromFilename, isExpired, shanghaiToday, categoryOf, scopeOf }
