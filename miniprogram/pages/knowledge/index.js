const f = require('../../services/farm')
const { allItems } = require('../../services/pagination')
const same = scope => { const now = f.session.snapshot(); return now.userId === scope.userId && now.organizationId === scope.organizationId && now.generation === scope.generation }
Page({
  data: { items: [], error: '', loading: false, denied: false, sourceExpanded: {} },
  onShow() { this.hidden = false; return this.reload() },
  onHide() { this.hidden = true; this.sequence = (this.sequence || 0) + 1 },
  onUnload() { this.onHide() },
  async reload() {
    const sequence = this.sequence = (this.sequence || 0) + 1
    if (!f.requireCompany(this)) return
    this.setData({ items: [], sourceExpanded: {}, error: '', loading: false, denied: !f.permissions()['iot.knowledge.read'] })
    if (this.data.denied) return
    const scope = f.session.snapshot(), active = () => !this.hidden && sequence === this.sequence && same(scope)
    this.setData({ loading: true })
    try {
      const result = await allItems(f.api, '/knowledge')
      if (active()) this.setData({ items: result.map(item => ({ ...item, facts: Array.isArray(item.facts) ? item.facts : [item.content || '内容待补充'], source_details: Array.isArray(item.source_details) ? item.source_details : [] })) })
    } catch (error) { if (active()) f.error(this, error) }
    finally { if (active()) this.setData({ loading: false }) }
  },
  toggleSources(e) {
    const id = e.currentTarget.dataset.id
    if (!this.data.items.some(item => item.id === id)) return
    this.setData({ sourceExpanded: { ...this.data.sourceExpanded, [id]: !this.data.sourceExpanded[id] } })
  },
  home() { f.route('/pages/home/index') }
})
