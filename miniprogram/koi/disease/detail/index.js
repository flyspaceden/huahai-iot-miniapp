// 锦鲤病害详情：版式同水产病原详情页（图片、基本情况、怎么确认、处置步骤、用药参考、预防、禁用药、依据、免责声明），
// 另加上报提示、鱼池风险来源行、观赏鱼用药说明；用药永远没有休药期一栏。
// 参数：id（条目）、risk（从鱼池风险提示进来时带的那句话，可缺）。
const f = require('../../../services/farm')
const koiDisease = require('../../../services/koi-disease')
const { displayError } = require('../../../services/labels')
const same = scope => { const now = f.session.snapshot(); return now.userId === scope.userId && now.organizationId === scope.organizationId && now.generation === scope.generation }
const param = value => { let text = typeof value === 'string' ? value : ''; try { text = decodeURIComponent(text) } catch (_) {} return text.trim() }

Page({
  data: { id: '', riskLine: '', entry: null, images: [], current: 0, drugs: [], detailEnabled: false, status: '', statusName: '', summary: '', prevention: [], basis: [], banned: [], bannedOpen: false, guide: null,
    drugNote: koiDisease.DRUG_NOTE, disclaimer: koiDisease.DISCLAIMER, loading: false, error: '', errorDetail: '', missing: false, denied: false },
  onLoad(query = {}) {
    this.diseaseId = param(query.id)
    // 风险提示是一句话，过长截断，免得撑坏版面。
    const risk = param(query.risk).slice(0, 120)
    this.setData({ riskLine: risk ? '来自鱼池风险提示：' + risk : '' })
  },
  onShow() { this.hidden = false; return this.reload() },
  onHide() { this.hidden = true; this.sequence = (this.sequence || 0) + 1 },
  onUnload() { this.onHide() },
  async reload() {
    const sequence = this.sequence = (this.sequence || 0) + 1
    if (!f.requireCompany(this)) return
    this.setData({ id: this.diseaseId || '', entry: null, images: [], drugs: [], banned: [], bannedOpen: false, error: '', errorDetail: '', missing: false, loading: false, denied: !f.permissions()['iot.knowledge.read'] })
    if (this.data.denied) return
    const scope = f.session.snapshot(), active = () => !this.hidden && sequence === this.sequence && same(scope)
    this.setData({ loading: true })
    try {
      const guide = await koiDisease.fetch(f)
      if (!active()) return
      const view = koiDisease.entryView(guide, this.data.id)
      if (!view) { this.setData({ missing: true }); return }
      this.setData({ ...view, current: 0 })
      wx.setNavigationBarTitle && wx.setNavigationBarTitle({ title: view.entry.name })
      // 图片先占位，逐张下载后替换；失败的保持占位，不影响文字。
      view.images.forEach((image, index) => {
        f.knowledgeMedia.load(image.file, scope).then(url => { if (active()) this.setData({ ['images[' + index + '].url']: url }) }, () => { if (active()) this.setData({ ['images[' + index + '].failed']: true }) })
      })
    } catch (error) {
      if (!active()) return
      // 旧后端没有这个接口（404）时不显示“资源不存在”，只说暂不可用。
      this.setData({ error: '病害知识暂不可用', errorDetail: error && error.status === 404 ? '' : displayError(error) })
      if (error && error.reason_code === 'AUTH_REQUIRED') f.error(this, error)
    } finally { if (active()) this.setData({ loading: false }) }
  },
  swipe(e) { this.setData({ current: e.detail.current }) },
  preview(e) {
    const index = Number(e.currentTarget.dataset.index), urls = this.data.images.map(image => image.url).filter(Boolean), image = this.data.images[index]
    if (!image || !image.url) return
    wx.previewImage({ current: image.url, urls })
  },
  toggleBanned() { this.setData({ bannedOpen: !this.data.bannedOpen }) },
  back() { wx.navigateBack({ delta: 1, fail: () => f.route('/koi/disease/index') }) },
})
