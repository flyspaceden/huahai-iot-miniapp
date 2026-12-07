// 首次微信登录：填姓名手机号并短信验证。
const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const path = require('node:path')

function load(farm, wxStub = {}) {
  let definition
  global.Page = def => { definition = def }
  global.wx = { showToast() {}, reLaunch() {}, ...wxStub }
  const target = path.resolve(__dirname, '../miniprogram/pages/bindPhone/index.js')
  const original = Module._load
  Module._load = function (request, parent, ...rest) {
    if (request === '../../services/farm') return farm
    return original.call(this, request, parent, ...rest)
  }
  try { delete require.cache[target]; require(target) } finally { Module._load = original }
  const page = { ...definition, data: JSON.parse(JSON.stringify(definition.data)) }
  page.setData = function (patch) { Object.assign(this.data, patch) }
  return page
}

const field = (page, name, value) => page.input({ currentTarget: { dataset: { field: name } }, detail: { value } })

test('先发验证码再完成，带上姓名、手机号、验证码和编号', async () => {
  const posts = []
  const farm = { displayError: e => e.message, api: { post: async (p, body) => { posts.push([p, body]); return p === '/me/phone/codes' ? { challenge_id: 'c'.repeat(40), phone: '+86139****0001' } : { phone_verified: true } } } }
  const page = load(farm)
  field(page, 'phone', '13900000001')
  await page.sendCode()
  if (page.timer) clearInterval(page.timer)
  assert.equal(page.data.sentTo, '+86139****0001')
  field(page, 'name', '示例成员甲')
  field(page, 'code', '123456')
  await page.save()
  assert.deepEqual(posts[1], ['/me/phone', { phone: '13900000001', challenge_id: 'c'.repeat(40), code: '123456', display_name: '示例成员甲' }])
})

test('手机号、姓名、验证码有误时直接提示，不发请求', async () => {
  const posts = []
  const page = load({ displayError: e => e.message, api: { post: async (...a) => { posts.push(a) } } })
  field(page, 'phone', '1234')
  await page.sendCode()
  assert.equal(page.data.error, '请填写正确的 11 位手机号')
  field(page, 'phone', '13900000001')
  field(page, 'name', '新用户')
  await page.save()
  assert.equal(page.data.error, '请填写姓名')
  field(page, 'name', '李四')
  await page.save()
  assert.equal(page.data.error, '请先获取验证码')
  assert.equal(posts.length, 0)
})

test('服务端错误原样提示（如号码已被使用）', async () => {
  const page = load({ displayError: e => e.message, api: { post: async () => { throw new Error('这个手机号已经被其他人使用，请换一个号码或联系公司负责人') } } })
  field(page, 'phone', '13900000001')
  await page.sendCode()
  assert.match(page.data.error, /已经被其他人使用/)
})

function bindFarm(response, logins, posts = []) {
  return { displayError: e => e.message, session: { login: value => logins.push(value) }, api: { post: async (p, body) => { posts.push([p, body]); return p === '/me/phone/codes' ? { challenge_id: 'c'.repeat(40), phone: '+86139****0001' } : response } } }
}
async function fillAndSave(page) {
  field(page, 'phone', '13900000001'); await page.sendCode(); if (page.timer) clearInterval(page.timer)
  field(page, 'name', '示例成员甲'); field(page, 'code', '123456'); await page.save()
}

test('save with session replaces token and relaunches with from=bind', async () => {
  const logins = [], urls = [], session = { access_token: 'new-token', token_type: 'Bearer', user: { user_id: 'u1', display_name: '李四', version: 1 }, organization_id: null, scope_kind: 'IDENTITY' }
  const page = load(bindFarm({ phone_verified: true, session }, logins), { reLaunch: o => urls.push(o.url) })
  const realSetTimeout = global.setTimeout; global.setTimeout = fn => { fn(); return 0 }
  try { await fillAndSave(page) } finally { global.setTimeout = realSetTimeout }
  assert.deepEqual(logins, [session])
  assert.deepEqual(urls, ['/pages/login/index?from=bind'])
})

test('save without session keeps token', async () => {
  const logins = [], urls = []
  const page = load(bindFarm({ phone_verified: true }, logins), { reLaunch: o => urls.push(o.url) })
  const realSetTimeout = global.setTimeout; global.setTimeout = fn => { fn(); return 0 }
  try { await fillAndSave(page) } finally { global.setTimeout = realSetTimeout }
  assert.deepEqual(logins, [])
  assert.deepEqual(urls, ['/pages/login/index'])
})

test('claimed session is accepted by the real session.login (backend /auth/wechat shape)', async () => {
  const { createSession } = require('../miniprogram/services/session')
  const store = {}
  const real = createSession({ getStorageSync: k => store[k], setStorageSync: (k, v) => { store[k] = v } })
  const session = { access_token: 'new-token', token_type: 'Bearer', user: { user_id: 'u1', display_name: '李四', version: 1 }, organization_id: null, scope_kind: 'IDENTITY' }
  const urls = []
  const page = load({ displayError: e => e.message, session: real, api: { post: async p => p === '/me/phone/codes' ? { challenge_id: 'c'.repeat(40), phone: 'x' } : { phone_verified: true, session } } }, { reLaunch: o => urls.push(o.url) })
  const realSetTimeout = global.setTimeout; global.setTimeout = fn => { fn(); return 0 }
  try { await fillAndSave(page) } finally { global.setTimeout = realSetTimeout }
  assert.equal(real.snapshot().userId, 'u1')
  assert.equal(real.snapshot().token, 'new-token')
  assert.deepEqual(urls, ['/pages/login/index?from=bind'])
})

test('session.login failure after claim falls back to plain login relaunch, no error shown', async () => {
  const urls = []
  const farm = bindFarm({ phone_verified: true, session: { bad: true } }, [])
  farm.session.login = () => { throw new Error('身份服务未返回有效用户和会话') }
  const page = load(farm, { reLaunch: o => urls.push(o.url) })
  const realSetTimeout = global.setTimeout; global.setTimeout = fn => { fn(); return 0 }
  try { await fillAndSave(page) } finally { global.setTimeout = realSetTimeout }
  assert.equal(page.data.error, '')
  assert.deepEqual(urls, ['/pages/login/index'])
})

test('409 PHONE_BELONGS_TO_OTHER message is shown', async () => {
  const msg = '这个手机号已属于另一位用户，请联系管理员'
  const page = load({ displayError: e => e.message, api: { post: async p => { if (p === '/me/phone/codes') return { challenge_id: 'c'.repeat(40), phone: 'x' }; throw Object.assign(new Error(msg), { status: 409, reason_code: 'PHONE_BELONGS_TO_OTHER' }) } } })
  field(page, 'phone', '13900000001'); await page.sendCode(); if (page.timer) clearInterval(page.timer)
  field(page, 'name', '示例成员甲'); field(page, 'code', '123456'); await page.save()
  assert.equal(page.data.error, msg)
  assert.equal(page.data.saving, false)
})

test('更换手机号模式：不填姓名，提交走 /me/phone/change 而不是 /me/phone', async () => {
  const posts = [], toasts = []
  const farm = { displayError: e => e.message, api: { post: async (p, body) => { posts.push([p, body]); return p === '/me/phone/codes' ? { challenge_id: 'c'.repeat(40), phone: '+86139****0002' } : { phone_masked: '+86139****0002', phone_verified: true } } } }
  const page = load(farm, { showToast: o => toasts.push(o.title), navigateBack() {} })
  page.onLoad({ mode: 'change' }); assert.equal(page.data.mode, 'change')
  field(page, 'phone', '13900000002')
  await page.sendCode(); if (page.timer) clearInterval(page.timer)
  field(page, 'code', '654321')
  const realTimeout = global.setTimeout; global.setTimeout = fn => { fn(); return 0 }
  try { await page.save() } finally { global.setTimeout = realTimeout }
  assert.deepEqual(posts[1], ['/me/phone/change', { phone: '13900000002', challenge_id: 'c'.repeat(40), code: '654321' }])
  assert.deepEqual(toasts, ['已更换为 139****0002'])
  const wxml = require('node:fs').readFileSync(path.resolve(__dirname, '../miniprogram/pages/bindPhone/index.wxml'), 'utf8')
  assert.doesNotMatch(wxml, /验证器/)
})

test('更换手机号：新号属于别人时原样显示服务端原因，不跳走', async () => {
  const farm = { displayError: e => e.message, api: { post: async p => { if (p === '/me/phone/codes') return { challenge_id: 'c'.repeat(40), phone: '+86139****0002' }; throw Object.assign(new Error('这个手机号已经被其他人使用'), { status: 409, reason_code: 'PHONE_BELONGS_TO_OTHER' }) } } }
  const page = load(farm)
  page.onLoad({ mode: 'change' }); field(page, 'phone', '13900000002'); await page.sendCode(); if (page.timer) clearInterval(page.timer)
  field(page, 'code', '654321'); await page.save()
  assert.match(page.data.error, /已经被其他人使用/); assert.equal(page.data.saving, false)
})

test('更换手机号：标题改为“更换手机号”，显示当前手机号（遮掩）', async () => {
  const titles = []
  const farm = { displayError: e => e.message, api: { get: async p => (p === '/me/phone' ? { phone: '+86138****0000', phone_verified: true } : {}), post: async () => ({}) } }
  const page = load(farm, { setNavigationBarTitle: o => titles.push(o.title) })
  await page.onLoad({ mode: 'change' })
  assert.deepEqual(titles, ['更换手机号'])
  assert.equal(page.data.currentPhone, '138****0000')
  const wxml = require('node:fs').readFileSync(path.resolve(__dirname, '../miniprogram/pages/bindPhone/index.wxml'), 'utf8')
  assert.match(wxml, /当前手机号/); assert.match(wxml, /验证并继续/)
})

test('发过验证码后改了手机号：旧验证码作废，必须重新获取', async () => {
  const posts = []
  const page = load(bindFarm({ phone_verified: true }, [], posts))
  field(page, 'phone', '13900000001'); await page.sendCode(); if (page.timer) clearInterval(page.timer)
  assert.ok(page.data.challengeId)
  field(page, 'phone', '13900000002')
  assert.equal(page.data.challengeId, ''); assert.equal(page.data.sentTo, '')
  field(page, 'name', '示例成员甲'); field(page, 'code', '123456'); await page.save()
  assert.equal(page.data.error, '请先获取验证码')
  assert.equal(posts.filter(p => p[0] === '/me/phone').length, 0)
})
