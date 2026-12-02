// 品种病虫害详情（作物与罗非鱼通用）：读 /knowledge/species/{key}，按条目 id 取一条。
// 每次读取记下账号/公司快照和序号；切换公司或离开页面后，迟到的结果和图片一律丢弃。
const f = require('../../services/farm')
const speciesKnowledge = require('../../services/species-knowledge')
const same = scope => { const now = f.session.snapshot(); return now.userId === scope.userId && now.organizationId === scope.organizationId && now.generation === scope.generation }
const decode = value => { let text = typeof value === 'string' ? value : ''; try { text = decodeURIComponent(text) } catch (_) {} return text }
const EMPTY = { kind: '', speciesName: '', entry: null, notice: null, images: [], current: 0, detailEnabled: false, status: '', statusName: '', summary: '', drugs: [], prevention: [], banned: [], bannedNote: '', guide: null, sources: [] }
// 读取中 / 失败时底部免责声明：罗非鱼用鱼药那句（同病原详情页），作物用作物那句。
const disclaimerOf = key => key === 'tilapia' ? speciesKnowledge.FISH_DISCLAIMER : speciesKnowledge.CROP_DISCLAIMER

Page({
  data: { ...EMPTY, disclaimer: speciesKnowledge.CROP_DISCLAIMER, error: '', loading: false, denied: false },
  onLoad(query) { this.speciesKey = decode(query && query.species); this.entryId = decode(query && query.id); this.setData({ disclaimer: disclaimerOf(this.speciesKey) }) },
  onShow() { this.hidden = false; return this.reload() },
  onHide() { this.hidden = true; this.sequence = (this.sequence || 0) + 1 },
  onUnload() { this.onHide() },
  async reload() {
    const sequence = this.sequence = (this.sequence || 0) + 1
    if (!f.requireCompany(this)) return
    this.setData({ ...EMPTY, disclaimer: disclaimerOf(this.speciesKey), error: '', loading: false, denied: !f.permissions()['iot.knowledge.read'] })
    if (this.data.denied) return
    const scope = f.session.snapshot(), active = () => !this.hidden && sequence === this.sequence && same(scope)
    if (!speciesKnowledge.DETAIL_KEYS.includes(this.speciesKey)) return this.setData({ error: '没有找到这个品种的资料，请返回列表重新选择。' })
    this.setData({ loading: true })
    try {
      const guide = await speciesKnowledge.fetch(f.api, this.speciesKey)
      if (!active()) return
      const view = speciesKnowledge.detailView(guide, this.entryId)
      if (!view) throw new Error('没有找到这条病虫害资料，请返回列表重新选择。')
      this.setData({ ...view, current: 0 })
      wx.setNavigationBarTitle && wx.setNavigationBarTitle({ title: view.entry.name })
      // 图片先占位，逐张下载后替换；失败的保持占位，不影响文字。
      view.images.forEach((image, index) => {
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
