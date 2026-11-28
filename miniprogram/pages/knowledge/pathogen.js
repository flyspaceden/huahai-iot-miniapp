const f = require('../../services/farm')
const same = scope => { const now = f.session.snapshot(); return now.userId === scope.userId && now.organizationId === scope.organizationId && now.generation === scope.generation }
// 与平台网页一致的免责声明全文；后端未返回时兜底。
const DISCLAIMER = '以上用药为参考建议，不构成诊疗处方。用药前请核对药品说明书，并咨询执业兽医；处方药须凭执业兽医处方使用。因用药产生的后果由使用者自行承担，平台不承担法律责任。'
const TYPE_NAMES = { CHEMICAL: '化学药', TCM: '中药', VACCINE: '疫苗', DISINFECTANT: '消毒剂' }
const STATUS_NAMES = { APPROVED_DRUGS: '有国家批准用药', VACCINE_PREVENTION: '以预防为主', NO_APPROVED_DRUG: '暂无国家批准的针对性药物', NOT_IN_FISH: '食品安全风险，不在鱼体用药' }
const DETAIL_FIELDS = ['dose', 'course', 'withdrawal', 'not_for', 'notes']
const list = value => Array.isArray(value) ? value : []
// 后端 hosts/signs 是字符串，兼容数组。
const text = value => Array.isArray(value) ? value.filter(item => typeof item === 'string' && item).join('、') : typeof value === 'string' ? value : ''
// 只显示来源标题；locator 含长文件名和校验值，不给养殖户看。
const basisText = basis => list(basis).map(item => item && typeof item.title === 'string' ? item.title : '').filter(Boolean)
function drugView(drug, detail) {
  const view = { name: drug.name || '', typeName: TYPE_NAMES[drug.type] || '', prescription: drug.prescription === true, applies_to: drug.applies_to || '', indication: String(drug.indication || '').replace(/^用于[：:]?/, ''), basis: basisText(drug.basis) }
  // 开关关闭时即使后端多给了字段也不放进页面。
  if (detail) DETAIL_FIELDS.forEach(key => { if (drug[key]) view[key] = drug[key] })
  return view
}
Page({
  data: { id: '', entry: null, images: [], current: 0, drugs: [], detailEnabled: false, status: '', statusName: '', summary: '', prevention: [], basis: [], banned: [], guide: null, disclaimer: DISCLAIMER, error: '', loading: false, denied: false },
  onLoad(query) { let id = query && typeof query.id === 'string' ? query.id : ''; try { id = decodeURIComponent(id) } catch (_) {} this.pathogenId = id },
  onShow() { this.hidden = false; return this.reload() },
  onHide() { this.hidden = true; this.sequence = (this.sequence || 0) + 1 },
  onUnload() { this.onHide() },
  async reload() {
    const sequence = this.sequence = (this.sequence || 0) + 1
    if (!f.requireCompany(this)) return
    this.setData({ id: this.pathogenId || '', entry: null, images: [], drugs: [], error: '', loading: false, denied: !f.permissions()['iot.knowledge.read'] })
    if (this.data.denied) return
    const scope = f.session.snapshot(), active = () => !this.hidden && sequence === this.sequence && same(scope)
    this.setData({ loading: true })
    try {
      const result = await f.api.get('/knowledge')
      if (!active()) return
      const pathogens = result && result.pathogens
      const entry = pathogens && list(pathogens.entries).find(item => item && item.id === this.data.id)
      if (!entry) throw new Error('没有找到这条病害资料，请返回列表重新选择。')
      const detail = pathogens.detail_enabled === true, guide = pathogens.drug_guide || {}, treatment = entry.treatment || {}
      this.setData({
        entry: { id: entry.id, name: entry.name, latin: entry.latin || '', hosts: text(entry.hosts), signs: Array.isArray(entry.signs) ? entry.signs.filter(item => typeof item === 'string' && item) : [], signsText: Array.isArray(entry.signs) ? '' : text(entry.signs), confirmation: entry.confirmation || '' },
        images: list(entry.images).map(image => ({ file: image.file, caption: image.caption || '', credit: image.credit || '未注明', license: image.license || '未注明', source_url: image.source_url || '', url: '', failed: false })),
        current: 0, detailEnabled: detail, status: treatment.status || '', statusName: treatment.status === 'VACCINE_PREVENTION' && list(treatment.drugs).some(drug => drug && drug.type === 'VACCINE') ? '有国家批准疫苗' : STATUS_NAMES[treatment.status] || '', summary: treatment.summary || '',
        drugs: list(treatment.drugs).map(drug => drugView(drug, detail)), prevention: list(treatment.prevention), basis: basisText(treatment.basis),
        // basis 新后端为 [{id,title,locator}]；旧后端是来源 id，不显示。
        banned: list(guide.banned).map(item => ({ name: item.name || '', basis: basisText(item.basis).join('；') })),
        guide: { version: guide.version || '', reviewed_on: guide.reviewed_on || '', edition: guide.mingbaizhi_edition || '' },
        disclaimer: typeof guide.disclaimer === 'string' && guide.disclaimer ? guide.disclaimer : DISCLAIMER })
      wx.setNavigationBarTitle && wx.setNavigationBarTitle({ title: entry.name })
      // 图片先占位，逐张下载后替换；失败的保持占位，不影响文字。
      this.data.images.forEach((image, index) => {
        f.knowledgeMedia.load(image.file, scope).then(url => { if (active()) this.setData({ ['images[' + index + '].url']: url }) }, () => { if (active()) this.setData({ ['images[' + index + '].failed']: true }) })
      })
    } catch (error) { if (active()) f.error(this, error) }
    finally { if (active()) this.setData({ loading: false }) }
  },
  swipe(e) { this.setData({ current: e.detail.current }) },
  preview(e) {
    const index = Number(e.currentTarget.dataset.index), urls = this.data.images.map(image => image.url).filter(Boolean), image = this.data.images[index]
    if (!image || !image.url) return
    wx.previewImage({ current: image.url, urls })
  },
  back() { wx.navigateBack({ delta: 1, fail: () => f.route('/pages/knowledge/index') }) }
})
