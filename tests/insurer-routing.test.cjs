// 保险身份分流：登录页按 GET /me 的 insurer 字段直接进保险首页；冷启动不落到“我的公司”页；保险分包页面文件齐全。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path')
const root = path.join(__dirname, '../miniprogram')
const HOME = '/insurer/home/index'

function loginPage({ me, insurer = null } = {}) {
  let page
  const navigations = [], calls = []
  let current = { authMode: 'WECHAT_BEARER', userId: 'u1', organizationId: '', generation: 1, insurer }
  const f = {
    config: {}, displayLabels: {}, displayError: e => e.message, takeLoginNotice: () => '', error: (p, e) => p.setData({ error: e.message }), sessionExpired: () => false,
    query: v => '?' + Object.entries(v).map(([k, x]) => k + '=' + x).join('&'), route() {},
    session: {
      snapshot: () => ({ ...current }), publicSnapshot: () => ({ ...current }), matches: () => true, loadJoinDraft: () => ({}), saveJoinDraft() {}, authReady: () => true,
      setInsurer(value) { current = { ...current, insurer: value } },
    },
    api: {
      get: async (p, o) => {
        calls.push([p, o])
        if (p === '/me') return me
        if (p === '/me/phone') return { binding_required: false }
        return { items: [], has_more: false }
      },
    },
  }
  const wx = { showToast() {}, navigateTo: o => navigations.push(o.url), reLaunch: o => navigations.push(o.url), hideHomeButton() {}, setNavigationBarTitle() {} }
  const filename = path.join(root, 'pages/login/index.js')
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { Page: v => { page = v }, wx, setTimeout, clearTimeout, console, getCurrentPages: () => [page], require: name => name.endsWith('/farm') ? f : name.endsWith('/qr-login') ? { takePending: () => '' } : require(path.resolve(path.dirname(filename), name)) })
  page.data = structuredClone(page.data); page.setData = v => Object.assign(page.data, v); page.hidden = false
  page.search = async () => {}
  return { page, f, navigations, calls }
}

test('登录后是保险人员就直接进保险首页', async () => {
  const { page, f, navigations, calls } = loginPage({ me: { user_id: 'u1', insurer: { insurer_id: 'i1', name: '保险公司甲' } } })
  await page.reload()
  assert.deepEqual(navigations, [HOME])
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), ['/me', { company: false }])
  assert.ok(!calls.some(c => c[0].startsWith('/me/companies')))
  assert.equal(f.session.snapshot().insurer.name, '保险公司甲')
})

test('不再是保险人员时清掉标记并留在登录页', async () => {
  const { page, f, navigations, calls } = loginPage({ me: { user_id: 'u1', insurer: null }, insurer: { insurer_id: 'i1', name: '保险公司甲' } })
  await page.reload()
  assert.equal(f.session.snapshot().insurer, null)
  assert.ok(!navigations.includes(HOME))
  assert.ok(calls.some(c => c[0].startsWith('/me/companies')), '按原流程读公司列表')
})

test('冷启动时保险人员不落到我的公司页', () => {
  const store = {}, launches = []
  global.wx = {
    getStorageSync: k => k.endsWith(':session:v1') ? { authMode: 'WECHAT_BEARER', userId: 'u1', token: 't', organizationId: '', insurer: { insurer_id: 'i1', name: '保险公司甲' } } : store[k],
    setStorageSync: (k, v) => { store[k] = v }, removeStorageSync: k => { delete store[k] }, reLaunch: o => launches.push(o.url),
  }
  const file = path.join(root, 'services/farm.js')
  delete require.cache[file]
  const f = require(file)
  f.loginRoot({})
  assert.deepEqual(launches, [HOME])
})

test('保险分包的页面文件齐全', () => {
  const app = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'))
  const sub = app.subPackages.find(item => item.root === 'insurer')
  assert.ok(sub, 'app.json 有 insurer 分包')
  assert.deepEqual(sub.pages, ['home/index', 'unit/index', 'alerts/index', 'alerts/detail/index', 'reports/index', 'me/index'])
  for (const page of sub.pages) for (const ext of ['js', 'json', 'wxml']) assert.ok(fs.existsSync(path.join(root, 'insurer', page + '.' + ext)), page + '.' + ext)
})
