const f = require('../../services/farm')
const { allItems } = require('../../services/pagination')
const speciesKnowledge = require('../../services/species-knowledge')
const recognition = require('../../services/recognition')
const NO_RECOGNITION = { show: false, canCreate: false, canList: false, open: false }
const STORAGE_KEY = 'knowledge_species'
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
// 鱼类通用按 category 筛选、搜名称和学名；其他品种按 categoryId 筛选、搜名称和副标题（别名或学名）。
function filter(entries, category, query) {
  const text = String(query || '').trim().toLowerCase()
  const match = item => [item.name, item.latin, item.sub].some(value => typeof value === 'string' && value.toLowerCase().includes(text))
  return entries.filter(item => (category === 'all' || (item.categoryId !== undefined ? item.categoryId : item.category) === category) && (!text || match(item)))
}
// 上次选的品种；读不到本机存储时当作没选过。
function storedSpecies() { try { return typeof wx !== 'undefined' && wx.getStorageSync ? wx.getStorageSync(STORAGE_KEY) : '' } catch (_) { return '' } }
function saveSpecies(key) { try { if (typeof wx !== 'undefined' && wx.setStorageSync) wx.setStorageSync(STORAGE_KEY, key) } catch (_) {} }
Page({
  data: { items: [], error: '', loading: false, denied: false, sourceExpanded: {}, tab: 'feed', showTabs: false, category: 'all', query: '', categories: [], pathogens: [], filtered: [], showSpecies: false, speciesOptions: [], species: 'fish', speciesLoading: false, speciesError: '', recognition: NO_RECOGNITION },
  onShow() { this.hidden = false; return this.reload() },
  onHide() { this.hidden = true; this.sequence = (this.sequence || 0) + 1 },
  onUnload() { this.onHide() },
  async reload() {
    const sequence = this.sequence = (this.sequence || 0) + 1
    if (!f.requireCompany(this)) return
    this.setData({ items: [], sourceExpanded: {}, error: '', loading: false, pathogens: [], filtered: [], categories: [], speciesError: '', speciesLoading: false, denied: !f.permissions()['iot.knowledge.read'] })
    if (this.data.denied) return
    const scope = f.session.snapshot(), active = () => !this.hidden && sequence === this.sequence && same(scope)
    this.setData({ loading: true, recognition: NO_RECOGNITION })
    // AI 识别入口：本地有识别权限码才读配置（与 /knowledge 同时发）；显示什么只看配置里的 caps。
    // 旧后端（404）或读取失败时不显示入口，知识页其余照常。
    if (recognition.mayAsk(f.permissions())) {
      recognition.getConfig(f.api).then(config => {
        if (!active() || !config) return
        const canCreate = config.caps.create, canList = config.caps.create || config.caps.review
        this.setData({ recognition: { show: canCreate || canList, canCreate, canList, open: config.enabled } })
      }, () => {})
    }
    // 品种清单与 /knowledge 同时读；旧后端（404）或读取失败时不显示品种选择，页面同现在。
    const catalog = speciesKnowledge.list(f.api).catch(() => null)
    try {
      // 病害资料只在第一页返回，记下第一页原始结果。
      let first
      const result = await allItems({ get: async url => { const value = await f.api.get(url); if (first === undefined) first = value; return value } }, '/knowledge')
      if (!active()) return
      const list = pathogenList(first && first.pathogens), species = await catalog
      if (!active()) return
      // 只有鱼类通用一项时不显示品种选择。
      const options = species && species.items.some(item => item.key !== 'fish') ? (species.items.some(item => item.key === 'fish') ? species.items : [{ key: 'fish', name: '鱼类通用' }, ...species.items]).map(item => ({ key: item.key, name: item.name })) : []
      const remembered = storedSpecies(), selected = options.some(item => item.key === remembered) ? remembered : 'fish'
      this.fish = list
      // 同一公司再次进入时保留上次所选页签。
      const hasPathogens = !!list || options.length > 0
      const tab = hasPathogens ? (this.data.showTabs && this.data.tab === 'feed' ? 'feed' : 'pathogens') : 'feed'
      this.setData({ items: result.map(item => ({ ...item, facts: Array.isArray(item.facts) ? item.facts : [item.content || '内容待补充'], source_details: Array.isArray(item.source_details) ? item.source_details : [] })),
        showTabs: hasPathogens, tab, showSpecies: options.length > 0, speciesOptions: options, species: selected })
      if (selected === 'fish') this.applyFish()
      else await this.loadSpecies(selected)
    } catch (error) { if (active()) f.error(this, error) }
    finally { if (active()) this.setData({ loading: false }) }
  },
  // 鱼类通用：用 /knowledge 里的现有病原库数据。
  applyFish() {
    this.speciesSequence = (this.speciesSequence || 0) + 1
    const list = this.fish
    const category = list && list.categories.some(item => item.id === this.data.category) ? this.data.category : 'all'
    this.setData({ speciesLoading: false, speciesError: '', category, categories: list ? list.categories : [], pathogens: list ? list.entries : [], filtered: list ? filter(list.entries, category, this.data.query) : [] })
  },
  // 其他品种：读 /knowledge/species/{key}；切换品种、公司或离开页面后，迟到的结果一律丢弃。
  async loadSpecies(key) {
    const sequence = this.speciesSequence = (this.speciesSequence || 0) + 1, pageSequence = this.sequence, scope = f.session.snapshot()
    const active = () => !this.hidden && sequence === this.speciesSequence && pageSequence === this.sequence && same(scope) && this.data.species === key
    this.setData({ speciesLoading: true, speciesError: '', categories: [], pathogens: [], filtered: [] })
    try {
      const guide = await speciesKnowledge.fetch(f.api, key)
      if (!active()) return
      const view = speciesKnowledge.listView(guide), entries = view.entries.map(item => ({ ...item, thumbUrl: '' }))
      const category = view.categories.some(item => item.id === this.data.category) ? this.data.category : 'all'
      this.setData({ category, categories: view.categories, pathogens: entries, filtered: filter(entries, category, this.data.query) })
      // 缩略图逐张下载；失败的保持占位，不影响列表。
      entries.forEach(item => {
        if (!item.thumb) return
        f.knowledgeMedia.load(item.thumb, scope).then(url => {
          if (!active()) return
          const at = this.data.filtered.findIndex(row => row.id === item.id), all = this.data.pathogens.findIndex(row => row.id === item.id), values = {}
          if (all >= 0) values['pathogens[' + all + '].thumbUrl'] = url
          if (at >= 0) values['filtered[' + at + '].thumbUrl'] = url
          this.setData(values)
        }, () => {})
      })
    } catch (error) {
      if (!active()) return
      this.setData({ speciesError: '品种知识暂不可用，请稍后重新读取。' })
      if (error && error.reason_code === 'AUTH_REQUIRED') f.error(this, error)
    } finally { if (active()) this.setData({ speciesLoading: false }) }
  },
  selectSpecies(e) {
    const key = e.currentTarget.dataset.key
    if (!this.data.showSpecies || !this.data.speciesOptions.some(item => item.key === key)) return
    saveSpecies(key)
    // 换品种时清空搜索词，分类回到全部。
    this.setData({ species: key, query: '', category: 'all' })
    if (key === 'fish') return this.applyFish()
    return this.loadSpecies(key)
  },
  retrySpecies() { if (this.data.species !== 'fish') return this.loadSpecies(this.data.species) },
  openSpecies(e) {
    const id = e.currentTarget.dataset.id, key = this.data.species
    if (key === 'fish' || !this.data.pathogens.some(item => item.id === id)) return
    f.route('/pages/knowledge/species?species=' + encodeURIComponent(key) + '&id=' + encodeURIComponent(id))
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
    if (this.data.species !== 'fish' || !this.data.pathogens.some(item => item.id === id)) return
    f.route('/pages/knowledge/pathogen?id=' + encodeURIComponent(id))
  },
  toggleSources(e) {
    const id = e.currentTarget.dataset.id
    if (!this.data.items.some(item => item.id === id)) return
    this.setData({ sourceExpanded: { ...this.data.sourceExpanded, [id]: !this.data.sourceExpanded[id] } })
  },
  // 拍照识别：带上当前品种；开关关着时只提示
  openRecognitionCreate() {
    const value = this.data.recognition
    if (!value.canCreate) return
    if (!value.open) return wx.showToast({ title: 'AI 识别暂未开放', icon: 'none' })
    f.route('/recognition/create/index?species=' + encodeURIComponent(this.data.species))
  },
  // 识别记录：开关关着时记录仍可看
  openRecognitionRecords() { if (this.data.recognition.canList) f.route('/recognition/records/index') },
  home() { f.route('/pages/home/index') }
})
