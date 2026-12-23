// 保险“报告”页（底部第三项）：每个承保基地一张卡片，新的报告在前，先露最近 3 份，点“展开全部”看其余的；可按类型、年份筛。
// 只读：每行“查看”（系统文档查看，不带保存菜单）和“下载”（带保存 / 转发菜单）。
const s = require('../shared')
const { createList, listEvents, blank } = require('../../services/list-view')
const v = require('./view')
const reportFiles = require('../report-files')
const HINT = '打开后点右上角，可以保存到手机或转发'
const failText = error => (s.f.displayError ? s.f.displayError(error) : '') || '读取失败，请重试'
// 报告已撤下、授权已收回：接口一律 404。
const gone = error => Number(error && (error.status || error.statusCode) || 0) === 404 || !!error && error.reason_code === 'RESOURCE_NOT_FOUND'

// opening 单独放：正在打开的那一份不会因为筛选、展开重画丢了状态
const base = s.define({ list: blank(), opening: '' }, async function (ctx) {
  this.list.wait()
  const groups = v.reportGroups(await ctx.api.get('/ai-reports'))
  if (!ctx.active()) return
  this.count = groups.reduce((sum, group) => sum + group.reports.length, 0)
  const years = Array.from(new Set(groups.flatMap(group => group.reports.flatMap(report => report.years)))).sort().reverse()
  this.list.options('year', years.map(year => ({ value: year, label: year + ' 年' })))
  this.list.set(groups)
})

Page({
  ...base,
  ...listEvents,
  onLoad() {
    this.expanded = new Set()
    // 类型和年份要落在同一份报告上：数一组时先按另一组筛过
    const has = (group, key, field) => group.reports.filter(report => v.matches(report, { ...this.list.values, [key]: '' })).flatMap(report => report[field])
    const self = this
    this.list = createList(this, 'list', {
      name: '报告', unit: '个基地', batch: 10, id: 'key', search: '搜基地', scope: s.scopeKey, empty: v.EMPTY,
      get always() { return self.count > 8 },
      text: group => [group.title, group.sub],
      filters: [
        { key: 'kind', label: '类型', options: v.KINDS, of: group => has(group, 'kind', 'kind') },
        { key: 'year', label: '年份', of: group => has(group, 'year', 'years') },
      ],
      view: group => v.groupView(group, this.list.values, this.expanded.has(group.key)), reload: () => this.reload(),
    })
  },
  onReachBottom() { return this.list.more() },
  toggle(e) {
    const { key } = e.currentTarget.dataset
    if (!this.expanded.delete(key)) this.expanded.add(key)
    this.list.patch(key, {})
  },
  onShow() {
    if (this.viewing) { this.viewing = false; return }
    if (typeof wx.hideHomeButton === 'function') { try { wx.hideHomeButton() } catch (_) {} }
    return base.onShow.call(this)
  },
  // 打开 PDF 时微信会先 onHide 再 onShow：带着 viewing 标记的这一对不算离开页面，不整页重读。
  onHide() { if (this.viewing) return; return base.onHide.call(this) },
  onUnload() { this.viewing = false; return base.onHide.call(this) },
  // 打开系统预览前设标记；预览没打开（调用失败或抛错）就立即清掉。
  present(open) {
    this.viewing = true
    return new Promise((resolve, reject) => {
      const fail = error => { this.viewing = false; reject(error) }
      try { open(resolve, fail) } catch (error) { fail(error) }
    })
  },
  view(e) { return this.openReport(e.currentTarget.dataset.id, false) },
  download(e) { return this.openReport(e.currentTarget.dataset.id, true) },

  async openReport(reportId, withMenu) {
    const ctx = this.ctx
    if (!ctx || !reportId || this.data.opening) return
    ctx.set({ opening: reportId })
    try {
      const filePath = await reportFiles.download(s.f, String(reportId), { active: ctx.active })
      if (!ctx.active()) return
      // 下载：打开前提示一次怎么保存（同一次进入页面只提示一次）。
      if (withMenu && !this.hinted) {
        this.hinted = true
        await new Promise(resolve => wx.showModal({ title: '下载报告', content: HINT, showCancel: false, confirmText: '知道了', complete: resolve }))
        if (!ctx.active()) return
      }
      await this.present((resolve, reject) => wx.openDocument({ filePath, fileType: 'pdf', showMenu: withMenu, success: resolve, fail: () => reject(new Error('报告无法打开，请重试')) }))
    } catch (error) {
      if (!ctx.active() || error && error.reason_code === 'CONTEXT_CHANGED') return
      if (gone(error)) {
        wx.showToast({ title: '这份报告现在看不到了，已刷新列表', icon: 'none' })
        this.setData({ opening: '' })
        return this.reload()
      }
      wx.showToast({ title: failText(error), icon: 'none' })
    } finally {
      if (this.data.opening === reportId) this.setData({ opening: '' })
    }
  },
})
