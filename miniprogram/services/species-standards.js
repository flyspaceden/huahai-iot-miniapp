// 鱼种阶段目录（只读）：记录放苗/补苗时选择生长阶段用。旧版鱼种标准编辑页已随旧预警下线。
const text = value => typeof value === 'string' ? value : ''
// 新版预警上线后后端停用此接口：返回空列表 + upgrade_required，按“没有阶段目录”处理，不报错。
function catalog(value) {
  if (value && value.upgrade_required === true) return { retired: true, version: 0, standards: [], species_options: [], metric_options: [], permissions: {} }
  if (!value || !Number.isSafeInteger(value.version) || !Array.isArray(value.standards) || !Array.isArray(value.species_options) || !Array.isArray(value.metric_options) || !value.permissions) throw new Error('鱼种标准未完整读取，请重试')
  if (value.standards.some(row => !text(row.standard_id) || !text(row.species_id) || !text(row.stage_name) || !Array.isArray(row.limits)) || value.species_options.some(row => !text(row.species_id) || !text(row.name))) throw new Error('鱼种或阶段资料不完整，请重试')
  return value
}
module.exports = { catalog }
