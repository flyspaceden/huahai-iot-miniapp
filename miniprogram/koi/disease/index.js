// 锦鲤病害知识列表：按病毒 / 细菌 / 寄生虫 / 真菌分组，每行缩略图 + 名称 + 一句症状，顶部免责声明。
// 每次读取记下账号/公司快照和序号；切换账号或公司后，旧结果和旧缩略图一律丢弃。
const f = require('../../services/farm')
const koiDisease = require('../../services/koi-disease')
const { displayError } = require('../../services/labels')
const same = scope => { const now = f.session.snapshot(); return now.userId === scope.userId && now.organizationId === scope.organizationId && now.generation === scope.generation }

Page({
  data: { groups: [], disclaimer: koiDisease.DISCLAIMER, loading: false, loaded: false, error: '', errorDetail: '', denied: false },
  onShow() { this.hidden = false; return this.reload() },
  onHide() { this.hidden = true; this.sequence = (this.sequence || 0) + 1 },
  onUnload() { this.onHide() },
  async reload() {
    const sequence = this.sequence = (this.sequence || 0) + 1
    if (!f.requireCompany(this)) return
    this.setData({ groups: [], loaded: false, error: '', errorDetail: '', loading: false, denied: !f.permissions()['iot.knowledge.read'] })
    if (this.data.denied) return
    const scope = f.session.snapshot(), active = () => !this.hidden && sequence === this.sequence && same(scope)
    this.setData({ loading: true })
    try {
      const guide = await koiDisease.fetch(f)
      if (!active()) return
      const groups = koiDisease.listView(guide).map(g => ({ ...g, items: g.items.map(item => ({ ...item, thumbUrl: '' })) }))
      const disclaimer = guide && guide.drug_guide && typeof guide.drug_guide.disclaimer === 'string' && guide.drug_guide.disclaimer ? guide.drug_guide.disclaimer : koiDisease.DISCLAIMER
      this.setData({ groups, disclaimer, loaded: true })
      // 缩略图逐张下载；失败的保持占位，不影响列表。
      groups.forEach((g, gi) => g.items.forEach((item, ii) => {
        if (!item.thumb) return
        f.knowledgeMedia.load(item.thumb, scope).then(url => { if (active()) this.setData({ ['groups[' + gi + '].items[' + ii + '].thumbUrl']: url }) }, () => {})
      }))
    } catch (error) {
      if (!active()) return
      // 旧后端没有这个接口（404）时不显示“资源不存在”，只说暂不可用。
      this.setData({ error: '病害知识暂不可用', errorDetail: error && error.status === 404 ? '' : displayError(error) })
      if (error && error.reason_code === 'AUTH_REQUIRED') f.error(this, error)
    } finally { if (active()) this.setData({ loading: false }) }
  },
  open(e) {
    const id = e.currentTarget.dataset.id
    if (!this.data.groups.some(g => g.items.some(item => item.id === id))) return
    f.route('/koi/disease/detail/index?id=' + encodeURIComponent(id))
  },
})
