// 真实微信登录：登录成功后会话从“未登录”变为新用户，后续步骤不能被当作“账号已切换”静默丢弃。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path')

function fixture({ phone, phoneError } = {}) {
  let page
  const navigations = [], calls = []
  // 可变会话：登录前为空，f.session.login 后换成新用户（与真实 session.login 行为一致）。
  let current = { authMode: '', userId: undefined, organizationId: '', generation: 1 }
  const f = {
    config: {}, displayLabels: {}, displayError: e => e.message, takeLoginNotice: () => '', error: (p, e) => p.setData({ error: e.message }), sessionExpired: () => false,
    query: v => '?' + Object.entries(v).map(([k, x]) => k + '=' + x).join('&'), route() {},
    session: {
      snapshot: () => ({ ...current }), publicSnapshot: () => ({ ...current }), matches: () => true, loadJoinDraft: () => ({}), saveJoinDraft() {},
      authReady: () => true,
      login(result) { current = { authMode: 'WECHAT_BEARER', userId: result.user.user_id, organizationId: '', generation: current.generation + 1 } },
    },
    api: {
      get: async p => {
        calls.push(['get', p])
        if (p === '/me/phone') { if (phoneError) throw phoneError; return phone }
        return { items: [], has_more: false }
      },
      post: async (p, body) => { calls.push(['post', p, body]); return { user: { user_id: 'u-new' }, access_token: 't' } },
    },
  }
  const wx = { showToast() {}, login: o => o.success({ code: 'wx-code' }), navigateTo: o => navigations.push(o.url), reLaunch: o => navigations.push(o.url) }
  const filename = path.join(__dirname, '../miniprogram/pages/login/index.js')
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { Page: v => { page = v }, wx, setTimeout, clearTimeout, console, require: name => name.endsWith('/farm') ? f : name.endsWith('/qr-login') ? { takePending: () => '' } : require(path.resolve(path.dirname(filename), name)) })
  page.data = structuredClone(page.data); page.setData = v => Object.assign(page.data, v); page.hidden = false
  page.search = async () => {}
  return { page, navigations, calls }
}
const tap = { currentTarget: { dataset: {} } }

test('首次微信登录需要验证手机号时跳到验证页', async () => {
  const { page, navigations } = fixture({ phone: { binding_required: true } })
  await page.login(tap)
  assert.deepEqual(navigations, ['/pages/bindPhone/index'])
  assert.equal(page.data.loading, false)
})

test('已验证手机号的微信登录进入已登录状态（不再显示微信登录按钮）', async () => {
  const { page, calls } = fixture({ phone: { binding_required: false } })
  await page.login(tap)
  assert.equal(page.data.session.userId, 'u-new')
  assert.ok(calls.some(c => c[0] === 'get' && c[1].startsWith('/me/companies')))
  assert.equal(page.data.error, '')
})

test('登录后查询手机号失败时显示错误而不是静默回到登录按钮', async () => {
  const { page } = fixture({ phoneError: Object.assign(new Error('网络异常'), { status: 502 }) })
  await page.login(tap)
  assert.equal(page.data.error, '网络异常')
})
