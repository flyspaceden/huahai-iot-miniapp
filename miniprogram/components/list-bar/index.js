// 长列表的工具条：一行搜索 + 筛选 + 排序；选了什么用小标签摆出来，点一下就去掉。条件从底部弹出来选。
// 画什么由 services/list-view.js 算好放在 bar 里；这里只管点选，改动用 change 交回去。
const { SEARCH_FILTER_DELAY } = require('../../services/input-draft')
// 一组选项先摆这么多，再多就先搜名字
const SHOWN = 12
const today = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)

Component({
  properties: { bar: { type: Object, value: { visible: false } } },
  data: { text: '', panel: '', groups: [], today: '' },
  observers: {
    // 外面真的换了搜索词（清空、恢复）才改输入框；自己正打的字不回写，免得被冲掉、打断输入法
    bar(bar) {
      const q = (bar && bar.q) || ''
      if (q === (this.known || '')) return
      this.known = q
      if (q !== (this.typed || '').trim()) this.write(q)
    },
  },
  lifetimes: { attached() { this.typed = this.typed || '' }, detached() { this.drop(); this.close() } },
  pageLifetimes: { hide() { this.close() } },
  methods: {
    // 输入框里是用户打的字、data 里还是旧值时，直接写成同一个旧值不会重画，先对齐再改
    write(value) { this.drop(); this.setData({ text: this.typed || '' }); this.typed = value; this.setData({ text: value }) },
    drop() { if (this.timer) { clearTimeout(this.timer); this.timer = null } },
    send(detail) { this.triggerEvent('change', detail) },
    typing(e) {
      this.typed = (e.detail && e.detail.value) || ''
      this.drop()
      this.timer = setTimeout(() => this.search(), SEARCH_FILTER_DELAY)
    },
    search() { this.drop(); if ((this.typed || '').trim() !== (this.properties.bar.q || '')) this.send({ type: 'search', value: this.typed }) },
    clearText() { this.write(''); this.search() },
    pickTab(e) {
      const { key, value } = e.currentTarget.dataset, tab = this.properties.bar.tabs.find(item => item.key === key)
      if (tab && tab.value !== value) this.send({ type: 'pick', values: { [key]: value } })
    },
    dropChip(e) { this.send({ type: 'pick', values: { [e.currentTarget.dataset.key]: '' } }) },
    clear() { this.write(''); this.send({ type: 'clear' }) },
    retry() { this.send({ type: 'retry' }) },

    // ———— 底部面板 ————
    cover(open) {
      if (open && !this.tabBar) {
        const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [], page = pages[pages.length - 1]
        this.tabBar = page && typeof page.getTabBar === 'function' ? page.getTabBar() : null
      }
      if (this.tabBar && this.tabBar.setPickerOpen) this.tabBar.setPickerOpen(this, open)
      if (!open) this.tabBar = null
    },
    openFilter() { this.cover(true); this.setData({ panel: 'filter', today: today(), groups: this.properties.bar.groups.map(group => this.lay(group, group.value, '')) }) },
    openSort() { this.cover(true); this.setData({ panel: 'sort' }) },
    close() { if (this.data.panel) this.setData({ panel: '', groups: [] }); this.cover(false) },
    noop() {},
    // 一组选项怎么摆：多的先给前几个，已选的总在；time 额外给起止两天
    lay(group, value, word) {
      const { from, to } = group.kind === 'time' && String(value).includes('~') ? (([a, b]) => ({ from: a, to: b }))(value.split('~')) : { from: '', to: '' }
      const many = group.options.length > SHOWN, text = word.trim().toLowerCase()
      const found = text ? group.options.filter(option => option.label.toLowerCase().includes(text)) : group.options
      const top = found.slice(0, SHOWN), kept = many && value && !top.some(option => option.value === value) ? group.options.filter(option => option.value === value) : []
      return { ...group, all: group.options, value, word, many, options: kept.concat(top), more: found.length - top.length, none: many && !found.length, from, to }
    },
    relay(key, change) {
      const index = this.data.groups.findIndex(group => group.key === key), group = this.data.groups[index]
      if (group) this.setData({ ['groups[' + index + ']']: this.lay({ ...group, options: group.all || group.options }, change.value === undefined ? group.value : change.value, change.word === undefined ? group.word : change.word) })
    },
    // 再点一下已选的就是不限
    pick(e) {
      const { key, value } = e.currentTarget.dataset, group = this.data.groups.find(item => item.key === key)
      if (group) this.relay(key, { value: group.value === value ? '' : value })
    },
    find(e) { this.relay(e.currentTarget.dataset.key, { word: (e.detail && e.detail.value) || '' }) },
    pickDay(e) {
      const { key, end } = e.currentTarget.dataset, group = this.data.groups.find(item => item.key === key), day = e.detail && e.detail.value
      if (!group || !/^\d{4}-\d{2}-\d{2}$/.test(day || '')) return
      let from = end === 'from' ? day : group.from, to = end === 'to' ? day : group.to
      // 选反了就换过来，不报错
      if (from && to && from > to) [from, to] = [to, from]
      this.relay(key, { value: from + '~' + to })
    },
    reset() { this.setData({ groups: this.data.groups.map(group => this.lay({ ...group, options: group.all }, '', '')) }) },
    confirm() {
      const now = Object.fromEntries(this.properties.bar.groups.map(group => [group.key, group.value]))
      const values = Object.fromEntries(this.data.groups.map(group => [group.key, group.value]))
      this.close()
      if (Object.keys(values).some(key => values[key] !== (now[key] || ''))) this.send({ type: 'pick', values })
    },
    pickSort(e) {
      const { key } = e.currentTarget.dataset
      this.close()
      if (key !== this.properties.bar.sort) this.send({ type: 'sort', value: key })
    },
  },
})
