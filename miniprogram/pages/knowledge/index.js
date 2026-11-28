const f = require('../../services/farm')
const { allItems } = require('../../services/pagination')
const same = scope => { const now = f.session.snapshot(); return now.userId === scope.userId && now.organizationId === scope.organizationId && now.generation === scope.generation }
const ALL = { id: 'all', name: '全部' }
// 病害列表：只取列表需要的字段；旧后端没有 pathogens 时返回 null。
function pathogenList(pathogens) {
  if (!pathogens || !Array.isArray(pathogens.entries)) return null
  const names = {}
  const categories = (Array.isArray(pathogens.categories) ? pathogens.categories : []).filter(item => item && item.id && item.name)
  categories.forEach(item => { names[item.id] = item.name })
  const entries = pathogens.entries.filter(item => item && item.id && item.name).map(item => ({ id: item.id, name: item.name, latin: item.latin || '', category: item.category || '', categoryName: names[item.category] || '', hosts: Array.isArray(item.hosts) ? item.hosts.join('、') : typeof item.hosts === 'string' ? item.hosts : '' }))
  return { categories: [ALL, ...categories], entries }
}
function filter(entries, category, query) {
  const text = String(query || '').trim().toLowerCase()
  return entries.filter(item => (category === 'all' || item.category === category) && (!text || item.name.toLowerCase().includes(text) || item.latin.toLowerCase().includes(text)))
}
Page({
  data: { items: [], error: '', loading: false, denied: false, sourceExpanded: {}, tab: 'feed', showTabs: false, category: 'all', query: '', categories: [], pathogens: [], filtered: [] },
  onShow() { this.hidden = false; return this.reload() },
  onHide() { this.hidden = true; this.sequence = (this.sequence || 0) + 1 },
  onUnload() { this.onHide() },
  async reload() {
    const sequence = this.sequence = (this.sequence || 0) + 1
    if (!f.requireCompany(this)) return
    this.setData({ items: [], sourceExpanded: {}, error: '', loading: false, pathogens: [], filtered: [], categories: [], denied: !f.permissions()['iot.knowledge.read'] })
    if (this.data.denied) return
    const scope = f.session.snapshot(), active = () => !this.hidden && sequence === this.sequence && same(scope)
    this.setData({ loading: true })
    try {
      // 病害资料只在第一页返回，记下第一页原始结果。
      let first
      const result = await allItems({ get: async url => { const value = await f.api.get(url); if (first === undefined) first = value; return value } }, '/knowledge')
      if (!active()) return
      const list = pathogenList(first && first.pathogens)
      // 同一公司再次进入时保留上次所选页签。
      const tab = list ? (this.data.showTabs && this.data.tab === 'feed' ? 'feed' : 'pathogens') : 'feed'
      const category = list && list.categories.some(item => item.id === this.data.category) ? this.data.category : 'all'
      this.setData({ items: result.map(item => ({ ...item, facts: Array.isArray(item.facts) ? item.facts : [item.content || '内容待补充'], source_details: Array.isArray(item.source_details) ? item.source_details : [] })),
        showTabs: !!list, tab, category, categories: list ? list.categories : [], pathogens: list ? list.entries : [], filtered: list ? filter(list.entries, category, this.data.query) : [] })
    } catch (error) { if (active()) f.error(this, error) }
    finally { if (active()) this.setData({ loading: false }) }
  },
  switchTab(e) {
    const tab = e.currentTarget.dataset.tab
    if (!this.data.showTabs || !['pathogens', 'feed'].includes(tab)) return
    this.setData({ tab })
  },
  selectCategory(e) {
    const category = e.currentTarget.dataset.id
    if (!this.data.categories.some(item => item.id === category)) return
    this.setData({ category, filtered: filter(this.data.pathogens, category, this.data.query) })
  },
  inputQuery(e) {
    const query = String(e.detail.value || '')
    this.setData({ query, filtered: filter(this.data.pathogens, this.data.category, query) })
  },
  openPathogen(e) {
    const id = e.currentTarget.dataset.id
    if (!this.data.pathogens.some(item => item.id === id)) return
    f.route('/pages/knowledge/pathogen?id=' + encodeURIComponent(id))
  },
  toggleSources(e) {
    const id = e.currentTarget.dataset.id
    if (!this.data.items.some(item => item.id === id)) return
    this.setData({ sourceExpanded: { ...this.data.sourceExpanded, [id]: !this.data.sourceExpanded[id] } })
  },
  home() { f.route('/pages/home/index') }
})
