// 服务号提醒绑定：我的页状态（未开通/可绑定/已绑定·未关注）、绑定走 web-view、解绑要确认、回到页面刷新；web-view 只开本站 https 地址。
const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '../miniprogram')
const oa = require('../miniprogram/services/oa-binding')
const alerts = require('../miniprogram/services/alerts')
const API = 'https://iot-admin.example.com/api/iot/farm/v1'

function load(route, farm, wxStub = {}) {
  let definition
  const saved = { Page: global.Page, wx: global.wx }
  global.Page = def => { definition = def }
  global.wx = { showToast() {}, navigateTo() {}, showModal() {}, setNavigationBarTitle() {}, ...wxStub }
  const target = path.join(ROOT, route + '.js')
  const original = Module._load
  Module._load = function (request, parent, ...rest) {
    if (/\/services\/farm$/.test(request)) return farm
    return original.call(this, request, parent, ...rest)
  }
  try { delete require.cache[target]; require(target) } finally { Module._load = original; global.Page = saved.Page }
  const page = { ...definition, data: JSON.parse(JSON.stringify(definition.data)) }
  page.setData = function (patch) { Object.assign(this.data, patch) }
  return page
}

function farmStub(handler) {
  const calls = []
  let scope = { userId: 'me', organizationId: 'org1', generation: 1 }
  const respond = async (method, p, data) => { calls.push({ method, path: p, data }); return handler(method, p, data) }
  return {
    calls, setScope: s => { scope = s },
    config: { apiBaseUrl: API },
    session: { snapshot: () => scope, load: (k, d) => d },
    permissions: () => ({ 'iot.alerts.read': true }),
    displayError: e => e.message,
    api: { get: p => respond('GET', p), post: (p, data) => respond('POST', p, data), request: (p, { method = 'GET', data } = {}) => respond(method, p, data) },
    alerts: { noteChannels() {} },
  }
}

test('oaView: off / unbound / bound / bound but not following; old backend shape still works', () => {
  assert.deepEqual(oa.oaView(null), { state: '', text: '', warn: false, adminNotice: '' })
  assert.deepEqual(oa.oaView({ miniapp: {} }), { state: '', text: '', warn: false, adminNotice: '' })
  assert.equal(oa.oaView({ wechat_oa: { enabled: false, bound: false } }).state, 'OFF')
  assert.equal(oa.oaView({ wechat_oa: { enabled: false } }).text, '服务号暂未开通')
  assert.equal(oa.oaView({ wechat_oa: { enabled: true, bound: false } }).state, 'UNBOUND')
  assert.deepEqual(oa.oaView({ wechat_oa: { enabled: true, bound: true, subscribed: true } }), { state: 'BOUND', text: '已绑定', warn: false, adminNotice: '' })
  const unfollowed = oa.oaView({ wechat_oa: { enabled: true, bound: true, subscribed: false } })
  assert.equal(unfollowed.state, 'BOUND'); assert.equal(unfollowed.warn, true); assert.match(unfollowed.text, /请先关注服务号/)
  assert.equal(oa.oaView({ oa: { configured: false, bound: false } }).state, 'OFF')
  assert.equal(oa.oaView({ oa: { configured: true, bound: true } }).state, 'BOUND')
  // 本塘提醒页的接收人说明也认新字段
  assert.equal(alerts.channelsView({ wechat_oa: { enabled: true, bound: true } }).oaText, '服务号已绑定')
  assert.equal(alerts.channelsView({ wechat_oa: { enabled: false, bound: false } }).oaText, '服务号未开通')
})

test('safeUrl only allows https on the API host', () => {
  assert.equal(oa.safeUrl('https://iot-admin.example.com/api/iot/farm/v1/oa/bind?token=t1', API), 'https://iot-admin.example.com/api/iot/farm/v1/oa/bind?token=t1')
  assert.equal(oa.safeUrl('https://IOT-ADMIN.example.com/x', API), 'https://IOT-ADMIN.example.com/x')
  assert.equal(oa.safeUrl('http://iot-admin.example.com/x', API), '')
  assert.equal(oa.safeUrl('https://evil.example.com/x', API), '')
  assert.equal(oa.safeUrl('https://iot-admin.example.com.evil.cn/x', API), '')
  assert.equal(oa.safeUrl('', API), '')
  assert.equal(oa.safeUrl('https://iot-admin.example.com/x', ''), '')
})

test('user page: bind opens web-view with the one-time url; OA_DISABLED greys out; status refreshes on return', async () => {
  let channels = { miniapp: { configured: true, remaining: 3 }, wechat_oa: { enabled: true, bound: false, subscribed: null } }
  let tokenError = null
  const farm = farmStub((method, p) => {
    if (p === '/me/alert-channels') return channels
    if (p === '/me/alert-channels/wechat-oa/bind-token') { if (tokenError) throw tokenError; return { url: API.replace('/api/iot/farm/v1', '') + '/api/iot/farm/v1/oa/bind?token=abc', expires_at: '2026-11-20T10:05:00Z' } }
    return {}
  })
  const navigations = [], toasts = []
  const page = load('pages/user/index', farm, { navigateTo: o => navigations.push(o.url), showToast: o => toasts.push(o.title) })
  await page.loadAlertChannels()
  assert.equal(page.data.oa.state, 'UNBOUND')
  await page.bindOa()
  const post = farm.calls.find(c => c.path === '/me/alert-channels/wechat-oa/bind-token')
  assert.equal(post.method, 'POST')
  assert.deepEqual(navigations, ['/pages/webview/index?url=' + encodeURIComponent('https://iot-admin.example.com/api/iot/farm/v1/oa/bind?token=abc')])
  assert.equal(page.data.oaBusy, false)
  // 在 web-view 里绑好、回到“我的”页：重新读取后显示已绑定（未关注时提示先关注）
  channels = { ...channels, wechat_oa: { enabled: true, bound: true, subscribed: false } }
  await page.loadAlertChannels()
  assert.equal(page.data.oa.state, 'BOUND')
  assert.match(page.data.oa.text, /请先关注服务号/)
  // 服务号未开通：灰色说明，不再给绑定按钮
  channels = { ...channels, wechat_oa: { enabled: true, bound: false } }
  await page.loadAlertChannels()
  tokenError = Object.assign(new Error('服务号未开通'), { status: 409, reason_code: 'OA_DISABLED' })
  await page.bindOa()
  assert.equal(page.data.oa.state, 'OFF')
  assert.equal(toasts.pop(), '服务号暂未开通')
  assert.equal(navigations.length, 1)
  // 后端给了别的站点的地址：不打开
  tokenError = null
  channels = { ...channels, wechat_oa: { enabled: true, bound: false } }
  await page.loadAlertChannels()
  farm.api.post = async () => ({ url: 'https://evil.example.com/bind' })
  await page.bindOa()
  assert.equal(navigations.length, 1)
  assert.equal(toasts.pop(), '绑定地址无效，请稍后重试')
})

test('user page: unbind asks first, then DELETEs and refreshes', async () => {
  let channels = { wechat_oa: { enabled: true, bound: true, subscribed: true } }
  const farm = farmStub((method, p) => {
    if (p === '/me/alert-channels') return channels
    if (p === '/me/alert-channels/wechat-oa' && method === 'DELETE') { channels = { wechat_oa: { enabled: true, bound: false } }; return {} }
    return {}
  })
  let answer = false, modal = null
  const page = load('pages/user/index', farm, { showModal: o => { modal = o; Promise.resolve(o.success({ confirm: answer })) } })
  await page.loadAlertChannels()
  assert.equal(page.data.oa.state, 'BOUND')
  page.unbindOa()
  await new Promise(r => setImmediate(r))
  assert.match(modal.content, /不再发到服务号/)
  assert(!farm.calls.some(c => c.method === 'DELETE'), '取消就不解绑')
  answer = true
  page.unbindOa()
  for (let i = 0; i < 3; i++) await new Promise(r => setImmediate(r))
  assert(farm.calls.some(c => c.method === 'DELETE' && c.path === '/me/alert-channels/wechat-oa'))
  assert.equal(page.data.oa.state, 'UNBOUND')
  assert.equal(page.data.oaBusy, false)
})

test('web-view page opens only safe urls and the pages are registered', () => {
  const farm = farmStub(() => ({}))
  const ok = load('pages/webview/index', farm)
  ok.onLoad({ url: encodeURIComponent('https://iot-admin.example.com/oa/bind?token=x') })
  assert.equal(ok.data.url, 'https://iot-admin.example.com/oa/bind?token=x')
  const bad = load('pages/webview/index', farm)
  bad.onLoad({ url: encodeURIComponent('https://evil.example.com/x') })
  assert.equal(bad.data.url, '')
  assert.match(bad.data.error, /链接无效/)
  const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'))
  assert(app.pages.includes('pages/webview/index'))
  const wxml = fs.readFileSync(path.join(ROOT, 'pages/user/index.wxml'), 'utf8')
  assert.match(wxml, /bindtap="bindOa"/)
  assert.match(wxml, /bindtap="unbindOa"/)
  assert.match(wxml, /oa\.state==='OFF'\?'is-off'/)
})

test('admin unbind notice: shown above 绑定服务号 when unbound_by_admin_at is set and not bound; absent field tolerated', async () => {
  const now = Date.parse('2026-11-20T06:00:00Z')
  const view = oa.oaView({ wechat_oa: { enabled: true, bound: false, subscribed: null, unbound_by_admin_at: '2026-11-19T01:30:00Z' } }, now)
  assert.equal(view.state, 'UNBOUND')
  assert.equal(view.adminNotice, '你的服务号提醒已被管理员解除（11月19日 09:30）')
  assert.equal(oa.oaView({ wechat_oa: { enabled: true, bound: false, unbound_by_admin_at: '2026-11-20T02:05:00Z' } }, now).adminNotice, '你的服务号提醒已被管理员解除（10:05）', '今天只显示时分')
  assert.equal(oa.oaView({ wechat_oa: { enabled: true, bound: false, unbound_by_admin_at: 'bad' } }, now).adminNotice, '你的服务号提醒已被管理员解除', '时间坏了只说事实')
  assert.equal(oa.oaView({ wechat_oa: { enabled: true, bound: false } }, now).adminNotice, '', '字段缺失')
  assert.equal(oa.oaView({ wechat_oa: { enabled: true, bound: false, unbound_by_admin_at: null } }, now).adminNotice, '')
  assert.equal(oa.oaView({ wechat_oa: { enabled: true, bound: true, unbound_by_admin_at: '2026-11-19T01:30:00Z' } }, now).adminNotice, '', '已重新绑定不再提示')
  assert.equal(oa.oaView({ oa: { configured: true, bound: false } }, now).adminNotice, '', '旧后端格式')
  const off = oa.oaView({ wechat_oa: { enabled: false, bound: false, unbound_by_admin_at: '2026-11-19T01:30:00Z' } }, now)
  assert.deepEqual(off, { state: 'OFF', text: '服务号暂未开通', warn: false, adminNotice: '' }, '未开通时只说暂未开通，不提管理员解除')

  const farm = farmStub((method, p) => p === '/me/alert-channels' ? { wechat_oa: { enabled: true, bound: false, unbound_by_admin_at: '2026-11-19T01:30:00Z' } } : {})
  const page = load('pages/user/index', farm)
  await page.loadAlertChannels()
  assert.equal(page.data.oa.state, 'UNBOUND')
  assert.match(page.data.oa.adminNotice, /^你的服务号提醒已被管理员解除（/)
  const wxml = fs.readFileSync(path.join(ROOT, 'pages/user/index.wxml'), 'utf8')
  const notice = wxml.indexOf('{{oa.adminNotice}}'), button = wxml.indexOf('bindtap="bindOa"')
  assert.ok(notice > 0 && notice < button, '提示在“绑定服务号”按钮上方')
})
