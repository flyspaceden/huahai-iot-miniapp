// 保险公司人员分包的公共底子：身份级接口、页面工厂、授权种类和到期文字。
// 保险界面对养殖数据只读：这里不提供任何写入、认领、处理、编辑养殖数据的入口；
// patch / remove 只给“我的”页改本人的提醒设置用。
const f = require('../services/farm')
const { alertState } = require('./alert-state')
const HOME = '/insurer/home/index'
const LOGIN = '/pages/login/index'
// 各类单元开哪几类数据（与后端 insurer_api.py 的 UNIT_CATEGORIES、保险大屏的同名表内容一致）。
// 档案、现场照片、天气对所有单元一直可用，不进这张表；不在表里的类型只有这三类。
const UNIT_CATEGORIES = {
  POND: ['READINGS', 'DEVICES', 'ALERTS', 'AI', 'RECORDS', 'DOCUMENTS'],
  // 第 3 期加了 DOCUMENTS（检测资料和氮磷钾化验值）；第 4 期加 ALERTS（土壤预警 + 所在基地的天气预警）、RECORDS（种植记录）
  FIELD: ['READINGS', 'DEVICES', 'DOCUMENTS', 'ALERTS', 'RECORDS'],
}
const ALWAYS = ['PROFILE', 'PHOTOS', 'WEATHER']
// 读到 404 就说明“已不是保险人员”的接口（这几个对保险人员恒为 200）：其余接口 404 只是这一项看不到。
const IDENTITY_PATHS = ['/me', '/home', '/alerts']
const clone = value => JSON.parse(JSON.stringify(value))
const statusOf = error => Number(error && (error.status || error.statusCode) || 0)

// 保险接口一律走身份级会话（不带公司）：路径前面补 /insurer。
function api(f) {
  return {
    get: path => f.api.get('/insurer' + path, { company: false }),
    post: (path, data) => f.api.post('/insurer' + path, data, { company: false }),
    patch: (path, data) => f.api.patch('/insurer' + path, data, { company: false }),
    remove: path => f.api.request('/insurer' + path, { method: 'DELETE', company: false }),
  }
}

// 不再是保险人员：清掉本机标记，回登录页（登录页会按 /me 重新分流，不会再跳回来）。
function leave(f) {
  try { f.session.setInsurer(null) } catch (_) { /* 本机没存上时登录页读 /me 会再清一次 */ }
  return wx.reLaunch({ url: LOGIN })
}

// 这类单元有没有这类数据（不看授权开没开；开没开用 has）。
function supports(unit, code) {
  if (ALWAYS.includes(code)) return true
  const open = unit && UNIT_CATEGORIES[unit.unit_type]
  return !!open && open.includes(code)
}
function has(unit, code) { return !!unit && Array.isArray(unit.categories) && unit.categories.includes(code) }
// 列表用：账号、保险身份一变就不认旧结果。
function scopeKey() { const now = f.session.snapshot(); return [now.userId, now.generation, now.insurer && now.insurer.insurer_id].join('|') }
function untilText(unit) { return unit && unit.valid_until ? '可查看到 ' + String(unit.valid_until).slice(0, 10) : '' }

// 当前页面的路径和参数（如 /insurer/alerts/detail/index?unit_id=…&alert_id=…）。
function here(page) {
  const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : []
  const top = pages.length ? pages[pages.length - 1] : null
  const route = page && page.route || top && top.route || HOME.slice(1)
  const options = page && page.options || top && top.options || {}
  const keys = Object.keys(options).filter(k => options[k] !== undefined && options[k] !== '')
  return '/' + String(route).replace(/^\//, '') + (keys.length ? '?' + keys.map(k => encodeURIComponent(k) + '=' + encodeURIComponent(options[k])).join('&') : '')
}

// 页面工厂：onShow 时核对是保险人员，再调 loader(ctx)。页面 data 统一有 loading、error；“重试”调 retry。
function define(initial, loader) {
  const defaults = { loading: false, error: '', ...initial }
  return {
    data: clone(defaults),
    onShow() { this.hidden = false; return this.reload() },
    onHide() { this.hidden = true; this.sequence = (this.sequence || 0) + 1 },
    onUnload() { this.onHide() },
    retry() { if (!this.data.loading) return this.reload() },
    async reload() {
      const ticket = this.sequence = (this.sequence || 0) + 1
      const scope = f.session.snapshot()
      // 没登录（比如点开提醒时登录已过期）：去登录页并带上当前页面，登录后认出是保险人员就回到这里。
      if (!scope.userId) { wx.reLaunch({ url: LOGIN + '?insurer_next=' + encodeURIComponent(here(this)) }); return }
      if (!scope.insurer) { f.loginRoot(this); return }
      const same = () => { const now = f.session.snapshot(); return now.userId === scope.userId && now.generation === scope.generation && !!now.insurer && now.insurer.insurer_id === scope.insurer.insurer_id }
      const active = () => !this.hidden && ticket === this.sequence && same()
      // 记下 404 的接口路径（去掉查询参数），用来判断是不是身份本身没了。
      let missing = ''
      const base = api(f)
      const mark = path => error => { if (statusOf(error) === 404) missing = String(path).split('?')[0]; throw error }
      const ctx = {
        active, f,
        set: patch => { if (active()) this.setData(patch) },
        api: { get: path => base.get(path).catch(mark(path)), post: (path, data) => base.post(path, data).catch(mark(path)) },
      }
      this.ctx = ctx
      this.setData({ loading: true, error: '' })
      try { await loader.call(this, ctx) }
      catch (error) {
        if (!active()) return
        if (statusOf(error) === 404 && IDENTITY_PATHS.includes(missing)) { this.setData({ loading: false }); leave(f); return }
        this.setData({ error: f.displayError ? f.displayError(error) : '读取失败，请重试' })
      } finally { if (active()) this.setData({ loading: false }) }
    },
  }
}

module.exports = { f, HOME, UNIT_CATEGORIES, supports, api, define, leave, has, untilText, alertState, scopeKey }
