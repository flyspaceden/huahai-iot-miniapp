// 确认登录电脑后台：主流程。
const test = require('node:test')
const assert = require('node:assert/strict')
const { page } = require('./page-harness')
const { parseScanned } = require('../miniprogram/services/qr-login')

function make(post, extra = {}) {
  const calls = []
  const f = { session: { authReady: () => extra.ready !== false }, displayError: e => e.message, api: { post: async (p, b, o) => { calls.push(p); return post(p, b, o) } } }
  const wx = { navigateBack() { calls.push('back') }, switchTab() { calls.push('tab') }, navigateTo(o) { calls.push('nav:' + o.url) } }
  const p = page('qrLogin', f, wx)
  return { p, calls }
}
const ok = p => p.endsWith('/scan') ? { status: 'SCANNED', display_name: '示例成员甲' } : { status: 'X' }

test('带 scene 进入：扫码并显示姓名；确认后显示成功', async () => {
  const { p, calls } = make(ok)
  p.onLoad({ scene: 'AB12CD34' }); await p.onShow()
  assert.equal(calls[0], '/me/qr-login/AB12CD34/scan')
  assert.equal(p.data.state, 'confirm'); assert.equal(p.data.name, '示例成员甲')
  await p.confirm()
  assert.equal(calls[1], '/me/qr-login/AB12CD34/confirm'); assert.equal(p.data.state, 'done')
})

test('取消调用 cancel', async () => {
  const { p, calls } = make(ok)
  p.onLoad({ code: 'AB12CD34' }); await p.onShow(); await p.cancel()
  assert.ok(calls.includes('/me/qr-login/AB12CD34/cancel'))
})

test('409 提示二维码已失效；403 给出加入公司入口', async () => {
  let a = make(() => { throw Object.assign(new Error('x'), { status: 409 }) })
  a.p.onLoad({ code: 'AB12CD34' }); await a.p.onShow()
  assert.equal(a.p.data.message, '二维码已失效，请在电脑上刷新')
  let b = make(() => { throw Object.assign(new Error('请先在小程序里加入公司'), { status: 403 }) })
  b.p.onLoad({ code: 'AB12CD34' }); await b.p.onShow()
  assert.equal(b.p.data.state, 'notAllowed'); assert.equal(b.p.data.message, '请先在小程序里加入公司')
})

test('未登录先去登录，回来后继续扫码', async () => {
  const state = { ready: false }
  const { p, calls } = make(ok)
  p.ready = () => state.ready
  p.onLoad({ code: 'AB12CD34' }); await p.onShow()
  assert.equal(p.data.state, 'needLogin'); assert.deepEqual(calls, ['nav:/pages/login/index'])
  state.ready = true; await p.onShow()
  assert.equal(p.data.state, 'confirm')
})

test('识别扫到的内容', () => {
  assert.equal(parseScanned({ result: 'huahai-login:AB12CD34' }), 'AB12CD34')
  assert.equal(parseScanned({ path: 'pages/qrLogin/index?scene=AB12CD34' }), 'AB12CD34')
  assert.equal(parseScanned({ result: 'https://example.com' }), '')
})

test('我的页扫到登录码跳到确认页，其他内容提示', () => {
  const fs = require('node:fs')
  const src = fs.readFileSync(require('node:path').join(__dirname, '../miniprogram/pages/user/index.js'), 'utf8')
  assert.match(src, /scanLogin/); assert.match(src, /这不是电脑后台登录二维码/)
  assert.match(fs.readFileSync(require('node:path').join(__dirname, '../miniprogram/pages/bindPhone/index.wxml'), 'utf8'), /type="nickname"/)
})

test('未登录：记下短码并去登录；登录后自动回到确认页（同一个短码，只用一次）', async () => {
  const store = {}; const launched = []
  global.wx = { setStorageSync: (k, v) => { store[k] = v }, getStorageSync: k => store[k], removeStorageSync: k => { delete store[k] } }
  const { p, calls } = make(ok, { ready: false })
  p.onLoad({ scene: 'AB12CD34' }); await p.onShow()
  assert.equal(store.pendingQrLogin.code, 'AB12CD34')
  const login = page('login', { session: { authReady: () => true }, query: v => '?code=' + v.code, config: {} }, { reLaunch: o => launched.push(o.url) })
  assert.equal(login.resumeQr(), true)
  assert.deepEqual(launched, ['/pages/qrLogin/index?code=AB12CD34'])
  assert.equal(login.resumeQr(), false)
  delete global.wx
})

test('昵称审核回调不会清空姓名（输入框只绑 bindinput）', () => {
  const fs = require('node:fs'), path = require('node:path')
  const wxml = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/bindPhone/index.wxml'), 'utf8')
  assert.doesNotMatch(wxml, /bindnicknamereview/)
  assert.match(wxml, /type="nickname"[^>]*bindinput="input"/)
})

test('确认页提醒只在本人扫码时确认；未登录时显示“正在带你登录…”，退回来才给按钮', async () => {
  const fs = require('node:fs'), path = require('node:path')
  const wxml = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/qrLogin/index.wxml'), 'utf8')
  assert.match(wxml, /只有你本人刚在电脑上扫码时才点确认；不是你操作的请点取消/)
  assert.match(wxml, /正在带你登录…/)
  const { p, calls } = make(ok, { ready: false })
  p.onLoad({ code: 'AB12CD34' }); await p.onShow()
  assert.equal(p.data.redirecting, true); assert.deepEqual(calls, ['nav:/pages/login/index'])
  await p.onShow()
  assert.equal(p.data.redirecting, false); assert.equal(p.data.state, 'needLogin')
  assert.deepEqual(calls, ['nav:/pages/login/index'], '退回来不再强拉去登录页')
})
