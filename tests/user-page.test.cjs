// “我的”页整理：身份卡显示职责、手机号未验证去验证、姓名被别人改过自动读最新、退出要确认并清掉上一位的资料、扫码取消/没相机权限。
const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '../miniprogram')
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }

function load(farm, wxStub = {}) {
  let definition
  const saved = { Page: global.Page, wx: global.wx }
  global.Page = def => { definition = def }
  global.wx = { showToast() {}, navigateTo() {}, showModal() {}, scanCode() {}, ...wxStub }
  const target = path.join(ROOT, 'pages/user/index.js')
  const original = Module._load
  Module._load = function (request, parent, ...rest) {
    if (/\/services\/farm$/.test(request)) return farm
    return original.call(this, request, parent, ...rest)
  }
  try { delete require.cache[target]; require(target) } finally { Module._load = original; global.Page = saved.Page }
  const page = { ...definition, data: JSON.parse(JSON.stringify(definition.data)), hidden: false }
  page.setData = function (patch) { Object.assign(this.data, patch) }
  return page
}

function farmStub({ member = { role_code: 'MANAGER', is_company_permission_owner: false, permissions: [] }, me = { user_id: 'me', display_name: '王场长', version: 2, phone_masked: '+86138****0000' }, queue = [], patch } = {}) {
  let scope = { authMode: 'WECHAT_BEARER', userId: 'me', organizationId: 'org1', generation: 1, company: { name: '华海' } }
  const routes = [], calls = []
  const farm = {
    routes, calls, me,
    setScope: s => { scope = s },
    config: {},
    session: { snapshot: () => ({ ...scope }), publicSnapshot: () => ({ ...scope }), load: (k, d) => k === 'bootstrap' ? { member } : d, matches: () => true, subscribe: () => () => {} },
    tab() {}, permissions: () => ({}), uuid: () => 'cmd',
    queue: { list: () => queue, subscribe: () => () => {} },
    sessionExpired: () => false, error: (p, e) => p.setData({ error: e.message }), displayError: e => e.message,
    api: {
      get: async p => { calls.push('GET ' + p); if (p === '/me') return farm.me; if (p === '/me/member-authority') return { kind: 'NONE' }; return {} },
      patch: async (p, body) => { calls.push('PATCH ' + p); if (patch) return patch(body); return {} },
      post: async () => ({}),
    },
    logout: async () => { scope = { authMode: 'WECHAT_BEARER', userId: '', organizationId: '', generation: scope.generation + 1 }; return { localExitSucceeded: true, serverExitSucceeded: true } },
    loginRoot: (page, e) => routes.push(['loginRoot', e && e.message]),
    route: url => routes.push(url),
  }
  return farm
}

test('身份卡显示职责：场长 / 公司超级管理员；认不出的职责不显示；没手机号时去验证', async () => {
  const nav = []
  const farm = farmStub({ me: { user_id: 'me', display_name: '', version: 1 } })
  const page = load(farm, { navigateTo: o => nav.push(o.url) })
  await page.reload()
  assert.equal(page.data.roleText, '场长')
  assert.equal(page.data.phoneState, 'NONE')
  page.verifyPhone()
  assert.deepEqual(nav, ['/pages/bindPhone/index'], '验证走绑定模式，不带 mode=change')

  const owner = load(farmStub({ member: { role_code: 'MANAGER', is_company_permission_owner: true } }))
  await owner.reload(); assert.equal(owner.data.roleText, '公司超级管理员'); assert.equal(owner.data.phoneState, 'VERIFIED'); assert.equal(owner.data.phoneText, '138****0000')
  const unknown = load(farmStub({ member: { role_code: 'SOMETHING_NEW' } }))
  await unknown.reload(); assert.equal(unknown.data.roleText, '')

  const wxml = fs.readFileSync(path.join(ROOT, 'pages/user/index.wxml'), 'utf8')
  assert.match(wxml, /未填写姓名/); assert.doesNotMatch(wxml, /现场记录员|'已登录'|已验证的手机号/)
  assert.match(wxml, /未验证，点这里验证/)
})

test('姓名被别人先改了：自动读最新姓名并显示，只给一个按钮，不显示版本号', async () => {
  const farm = farmStub({ patch: () => { throw Object.assign(new Error('本人资料已有新版'), { status: 409 }) } })
  const page = load(farm)
  await page.reload()
  page.toggleName(); assert.equal(page.data.nameOpen, true)
  farm.me = { user_id: 'me', display_name: '李场长', version: 3 }
  await page.save({ detail: { value: { nickname: '王二' } } })
  await flush()
  assert.equal(page.data.profileConflict, true)
  assert.equal(page.data.profileConflictReady, true)
  assert.equal(page.data.profileRemoteName, '李场长')
  assert.equal(page.data.nickname, '李场长', '输入框换成最新姓名')
  assert.equal(page.data.me.version, 3, '下次保存带最新版本')
  page.confirmProfileConflict()
  assert.equal(page.data.profileConflict, false)
  const wxml = fs.readFileSync(path.join(ROOT, 'pages/user/index.wxml'), 'utf8')
  assert.match(wxml, /姓名刚被别人改过，已更新为“\{\{profileRemoteName\}\}”，如需再改请重新填写/)
  assert.doesNotMatch(wxml, /第\{\{profileRemoteVersion\}\}版|放弃输入并重读/)
})

test('退出登录：先确认；有没上传的记录时说清楚会保留；退出后清掉上一位的手机号、红点、提醒状态', async () => {
  let modal = null
  const farm = farmStub({ queue: [{ state: 'LOCAL_ONLY' }, { state: 'FAILED' }, { state: 'SYNCED' }] })
  const page = load(farm, { showModal: o => { modal = o } })
  let barAlert = null
  page.getTabBar = () => ({ setAlert: n => { barAlert = n } })
  await page.reload()
  page.setData({ loginAlertCount: 2, alertChannels: { remainingText: '还能收 3 条提醒' }, oa: { state: 'BOUND' } })
  page.confirmLogout()
  assert.match(modal.content, /还有 2 条记录没上传，退出后会保留在本机/)
  modal.success({ confirm: false }); await flush()
  assert.equal(farm.routes.length, 0, '取消就不退出')
  modal.success({ confirm: true }); await flush()
  assert.deepEqual(farm.routes, [['loginRoot', undefined]])
  assert.equal(page.data.phoneText, ''); assert.equal(page.data.loginAlertCount, 0); assert.deepEqual(page.data.oa, {}); assert.deepEqual(page.data.alertChannels, {}); assert.equal(page.data.roleText, '')
  assert.equal(barAlert, 0)

  const failing = farmStub(); failing.logout = async () => { throw Object.assign(new Error('x'), { localExitSucceeded: false }) }
  const p2 = load(failing); await p2.logout()
  assert.equal(p2.data.error, '退出没有成功，请再试一次。退出完成前先别关掉小程序。')
  const wxml = fs.readFileSync(path.join(ROOT, 'pages/user/index.wxml'), 'utf8')
  assert.match(wxml, /bindtap="confirmLogout">退出登录</); assert.doesNotMatch(wxml, /锁定本机资料/)
})

test('扫码登录电脑后台：自己取消不提示；没给相机权限时说去微信设置里打开', () => {
  let fail, modal = null, toast = null
  const page = load(farmStub(), { scanCode: o => { fail = o.fail }, showModal: o => { modal = o }, showToast: o => { toast = o } })
  page.scanLogin(); fail({ errMsg: 'scanCode:fail cancel' })
  assert.equal(modal, null); assert.equal(toast, null)
  page.scanLogin(); fail({ errMsg: 'scanCode:fail auth deny' })
  assert.match(modal.content, /请在微信设置里允许使用相机/)
})

test('“我的”页没有公司管理入口；人员管理只留一个；复制电脑后台网址收在电脑后台登录里', () => {
  const wxml = fs.readFileSync(path.join(ROOT, 'pages/user/index.wxml'), 'utf8')
  assert.doesNotMatch(wxml, /pages\/company\/index|>公司管理</)
  assert.equal((wxml.match(/>人员管理</g) || []).length, 1)
  assert.match(wxml, /bindtap="togglePc"[^\n]*电脑后台登录[^\n]*loginAlertCount>0/)
  assert.match(wxml, /bindtap="copyBackend"[^\n]*复制电脑后台网址/)
  assert.match(wxml, />增加提醒次数</); assert.doesNotMatch(wxml, /多攒几次/)
  assert.doesNotMatch(wxml, /负责人|公司管理员/)
})
