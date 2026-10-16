const f = require('../../services/farm')
const recordActions = ['stock', 'supplement', 'transfer', 'harvest', 'mortality', 'feed', 'close_cycle', 'observation']
const same = scope => { const now = f.session.snapshot(); return now.userId === scope.userId && now.organizationId === scope.organizationId && now.generation === scope.generation }
Page({
  data: { session: {}, unit: null, events: [], pending: 0, error: '', loading: false, recordsReadable: false, canRecord: false },
  onShow() { this.hidden = false; f.tab(this, 0); return this.reload() },
  onHide() { this.hidden = true; this.sequence = (this.sequence || 0) + 1 },
  onUnload() { this.onHide() },
  async reload() {
    const sequence = this.sequence = (this.sequence || 0) + 1
    if (!f.requireCompany(this)) return
    const scope = f.session.snapshot(), unit = f.selectedUnit(), cachedPermissions = f.permissions()
    const active = () => !this.hidden && sequence === this.sequence && same(scope) && (f.selectedUnit() || {}).unit_id === (unit || {}).unit_id
    this.setData({ unit, workspace: null, events: [], pending: f.queue.list().filter(x => x.state !== 'SYNCED').length, error: '', loading: true, recordsReadable: false, canRecord: recordActions.some(action => cachedPermissions['production.' + action]) })
    try {
      const boot = await f.api.get('/bootstrap')
      if (!active()) return
      f.session.save('bootstrap', boot)
      const permissions = f.permissionState(boot)
      this.setData({ bootstrap: boot, permissions, recordsReadable: !!permissions['production.read'], canRecord: recordActions.some(action => permissions['production.' + action]) })
      if (unit && permissions['production.read']) {
        const [workspace, result] = await Promise.all([f.api.get('/units/' + unit.unit_id + '/workspace'), f.api.get('/production/events' + f.query({ unit_id: unit.unit_id }))])
        if (!active()) return
        const events = f.items(result).slice(0, 8).map(item => ({ ...item, timeLabel: item.occurred_at ? new Date(item.occurred_at).toLocaleString('zh-CN', { hour12: false }) : '时间未提供' }))
        this.setData({ workspace, events })
      }
    } catch (error) {
      if (!active()) return
      if (error.reason_code === 'SCOPE_FORBIDDEN' || error.reason_code === 'RESOURCE_NOT_FOUND') { f.setUnit(null); this.setData({ unit: null, loading: false }) }
      f.error(this, error)
    } finally { if (active()) this.setData({ loading: false }) }
  },
  go(e) { f.route(e.currentTarget.dataset.url) },
  async capture() {
    if (!f.requireCompany(this) || this.capturing) return
    const scope = f.session.snapshot(); this.capturing = true
    try {
      await f.capturePhotos()
      if (!same(scope) || this.hidden) return
      this.setData({ pending: f.queue.list().filter(x => x.state !== 'SYNCED').length })
      f.route('/pages/gallery/index'); f.queue.synchronize().catch(() => {})
    } catch (error) { if (same(scope) && !this.hidden && !String(error.errMsg || '').includes('cancel')) f.error(this, error) }
    finally { this.capturing = false }
  }
})
