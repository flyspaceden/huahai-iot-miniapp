// 保险“报告”页（底部第三项）：每个承保基地的 AI 分析报告，按月度 / 季度 / 年度分开列。
// 只读：每行“查看”（系统文档查看，不带保存菜单）和“下载”（带保存 / 转发菜单）。
const s = require('../shared')
const v = require('./view')
const reportFiles = require('../report-files')
const HINT = '打开后点右上角，可以保存到手机或转发'
const failText = error => (s.f.displayError ? s.f.displayError(error) : '') || '读取失败，请重试'
// 报告已撤下、授权已收回：接口一律 404。
const gone = error => Number(error && (error.status || error.statusCode) || 0) === 404 || !!error && error.reason_code === 'RESOURCE_NOT_FOUND'

const base = s.define({ groups: [], empty: '', opening: '' }, async function (ctx) {
  ctx.set(v.reportsView(await ctx.api.get('/ai-reports')))
})

Page({
  ...base,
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
