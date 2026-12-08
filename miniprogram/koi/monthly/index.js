// 锦鲤月度报告列表：每月 1 号自动生成上个月的报告；已生成的点开看 PDF。
// 谁能看由后端判定（404 = 没有查看权限）。每次读取记下账号/公司快照和序号，账号或公司切换后旧结果一律丢弃。
const f = require('../../services/farm')
const km = require('../../services/koi-monthly')
const { displayError } = require('../../services/labels')

Page({
  data: { items: [], canDownload: false, loading: false, loaded: false, error: '', errorDetail: '', denied: false, opening: '' },
  onShow() { this.hidden = false; return this.reload() },
  onHide() { this.hidden = true; this.sequence = (this.sequence || 0) + 1 },
  onUnload() { this.gone = true; this.onHide() },
  async reload() {
    const sequence = this.sequence = (this.sequence || 0) + 1
    if (!f.requireCompany(this)) return
    const scope = f.session.snapshot(), active = () => !this.hidden && !this.gone && sequence === this.sequence && f.session.matches(scope)
    this.setData({ loading: true, error: '', errorDetail: '', denied: false })
    try {
      const v = km.view(await km.fetch(f.api, scope.organizationId))
      if (!active()) return
      this.listScope = scope
      this.setData({ items: v.items, canDownload: v.canDownload, loaded: true })
    } catch (error) {
      if (!active()) return
      if (error && error.status === 404) this.setData({ items: [], canDownload: false, loaded: false, denied: true, error: '没有查看权限' })
      else this.setData({ error: '月度报告暂时读不到', errorDetail: displayError(error) })
      if (error && error.reason_code === 'AUTH_REQUIRED') f.error(this, error)
    } finally { if (active()) this.setData({ loading: false }) }
  },
  // 点已生成的一行：能下载时用 DOWNLOAD 并带分享菜单，否则只看（VIEW）；打开中不可重复点
  async open(e) {
    const month = e && e.currentTarget && e.currentTarget.dataset.month
    const item = this.data.items.find(x => x.month === month)
    const scope = f.session.snapshot()
    if (!item || !item.openable || this.data.opening || this.hidden || this.gone || !this.listScope || !f.session.matches(this.listScope)) return
    const canDownload = this.data.canDownload === true, purpose = canDownload ? 'DOWNLOAD' : 'VIEW'
    const token = this.openToken = (this.openToken || 0) + 1
    const mine = () => !this.gone && token === this.openToken && f.session.matches(scope)
    const active = () => mine() && !this.hidden
    this.setData({ opening: month, error: '', errorDetail: '' })
    try {
      const file = await f.files.download(item.assetId, { purpose, scope, active })
      if (!active()) return
      await new Promise((resolve, reject) => wx.openDocument({ filePath: file, fileType: 'pdf', showMenu: canDownload, success: resolve, fail: () => reject(Error('报告暂时打不开，请稍后重试')) }))
    } catch (error) {
      if (!active()) return
      if (error && error.reason_code === 'AUTH_REQUIRED') f.error(this, error)
      else this.setData({ error: '报告暂时打不开', errorDetail: displayError(error) })
    } finally { if (mine()) this.setData({ opening: '' }) }
  },
})
