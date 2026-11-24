// 第五期：登录记录、红点、退出其他电脑、设置登录密码。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')

function loadTabBar(farm) {
  let def
  global.Component = d => { def = d }
  global.wx = {}
  const target = path.resolve(__dirname, '../miniprogram/custom-tab-bar/index.js')
  const original = Module._load
  Module._load = function (request, ...rest) {
    if (request === '../services/farm') return farm
    if (request === '../services/permissions') return { visibleTabs: () => [] }
    return original.call(this, request, ...rest)
  }
  try { delete require.cache[target]; require(target) } finally { Module._load = original }
  const bar = { ...def.methods, data: JSON.parse(JSON.stringify(def.data)) }
  bar.setData = function (p) { Object.assign(this.data, p) }
  return bar
}
function loadPage(route, farm, wx = {}) {
  let def
  global.Page = d => { def = d }
  global.wx = wx
  const target = path.resolve(__dirname, '../miniprogram/pages', route, 'index.js')
  const original = Module._load
  Module._load = function (request, ...rest) { return request.endsWith('/services/farm') ? farm : original.call(this, request, ...rest) }
  try { delete require.cache[target]; require(target) } finally { Module._load = original }
  const page = { ...def, data: JSON.parse(JSON.stringify(def.data)) }
  page.setData = function (p) { Object.assign(this.data, p) }
  return page
}

test('login_alert_count>0 时“我的”出现红点，为 0 时不出现', async () => {
  const farm = { session: { snapshot: () => ({ userId: 'u1' }) }, api: { get: async () => ({ login_alert_count: 2 }) } }
  const bar = loadTabBar(farm)
  await bar.refreshAlert(true)
  assert.equal(bar.data.loginAlertCount, 2)
  const wxml = fs.readFileSync(path.join(__dirname, '../miniprogram/custom-tab-bar/index.wxml'), 'utf8')
  assert.match(wxml, /loginAlertCount>0/)
  bar.setAlert(0)
  assert.equal(bar.data.loginAlertCount, 0)
})

test('登录记录页读取 GET /me/logins 并列出方式、设备、新电脑', async () => {
  const calls = []
  const farm = { displayError: e => e.message, api: { get: async (p, o) => { calls.push([p, o]); return { items: [{ login_id: 'a', occurred_at: '2026-11-24T08:30:00Z', method: 'SMS', device_label: 'Chrome · Windows', ip_masked: '1.2.*.*', is_new_device: true, active: true }] } } } }
  const page = loadPage('account/logins', farm)
  await page.onShow()
  assert.equal(calls[0][0], '/me/logins')
  assert.equal(page.data.items.length, 1)
  assert.equal(page.data.items[0].method, '短信')
  assert.equal(page.data.items[0].isNew, true)
})

test('退出其他电脑：确认后才调用 sign-out，并刷新列表', async () => {
  const calls = []
  let confirm = false
  const farm = { displayError: e => e.message, api: { get: async p => { calls.push('GET ' + p); return { items: [] } }, post: async p => { calls.push('POST ' + p); return { revoked: 1 } } } }
  const page = loadPage('account/logins', farm, { showToast() {}, showModal: o => { if (confirm) return o.success({ confirm: true }); o.success({ confirm: false }) } })
  page.signOutOthers(); await Promise.resolve()
  assert.deepEqual(calls, [])
  confirm = true
  page.signOutOthers(); await new Promise(r => setTimeout(r, 0))
  assert.deepEqual(calls, ['POST /me/computers/sign-out', 'GET /me/logins'])
})

test('设密码：少于 8 位或两次不一致不提交，8 位以上调用接口', async () => {
  const posts = []
  const farm = { displayError: e => e.message, api: { post: async (p, b) => { posts.push([p, b]); return { ok: true } } } }
  const page = loadPage('account/password', farm)
  const set = (field, value) => page.input({ currentTarget: { dataset: { field } }, detail: { value } })
  set('password', 'abc1234'); set('again', 'abc1234')
  await page.save()
  assert.equal(posts.length, 0); assert.equal(page.data.error, '密码至少 8 位')
  set('password', 'abcd1234'); set('again', 'abcd12345')
  await page.save()
  assert.equal(posts.length, 0)
  set('again', 'abcd1234')
  await page.save()
  assert.deepEqual(posts[0], ['/me/password', { password: 'abcd1234' }])
  assert.equal(page.data.done, true)
})

test('设密码 403 PASSWORD_NOT_ALLOWED 提示先验证手机号并加入公司', async () => {
  const farm = { displayError: e => e.message, api: { post: async () => { throw Object.assign(new Error('x'), { status: 403, reason_code: 'PASSWORD_NOT_ALLOWED' }) } } }
  const page = loadPage('account/password', farm)
  page.setData({ password: 'abcd1234', again: 'abcd1234' })
  await page.save()
  assert.equal(page.data.error, '请先验证手机号并加入公司')
})

test('登录记录：按钮叫“退出所有电脑”，确认里说明包括正在用的电脑，行里不显示 IP', async () => {
  let content = ''
  const farm = { displayError: e => e.message, api: { get: async () => ({ items: [{ login_id: 'a', occurred_at: '2026-11-24T08:30:00Z', method: 'QR', device_label: 'Chrome · Windows', ip_masked: '1.2.*.*' }] }), post: async () => ({}) } }
  const page = loadPage('account/logins', farm, { showToast() {}, showModal: o => { content = o.content; o.success({ confirm: false }) } })
  await page.onShow()
  assert.equal(page.data.items[0].ip, undefined)
  page.signOutOthers()
  assert.match(content, /包括你正在用的电脑/)
  const wxml = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/account/logins/index.wxml'), 'utf8')
  assert.match(wxml, /退出所有电脑/); assert.doesNotMatch(wxml, /退出其他电脑|请点下方|item\.ip/)
  assert.match(wxml, /wx:if="\{\{!loading && !error && items\.length\}\}"/)
})

test('设密码：显示登录账号手机号；密码含空格时不提交', async () => {
  const posts = []
  const farm = { displayError: e => e.message, api: { get: async () => ({ phone: '+86138****0000', phone_verified: true }), post: async (p, b) => { posts.push([p, b]); return { ok: true } } } }
  const page = loadPage('account/password', farm)
  await page.onLoad()
  assert.equal(page.data.phone, '138****0000')
  page.setData({ password: 'abcd 1234', again: 'abcd 1234' })
  await page.save()
  assert.equal(page.data.error, '密码不能含空格'); assert.equal(posts.length, 0)
  const wxml = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/account/password/index.wxml'), 'utf8')
  assert.match(wxml, /你的登录账号是手机号/); assert.match(wxml, /不能含空格/)
})
