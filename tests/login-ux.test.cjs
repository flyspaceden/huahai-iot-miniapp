// 登录页易用性改动：微信登录后自动进入唯一公司、换公司失败不丢原公司、未验证手机号的提示、
// 申请错误就近显示、手机号未验证时清掉申请命令、扫码待办在普通回到登录页时也能继续。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path')

function fixture({ companies = [], applications = [], phone = { phone_verified: true, phone: '+86139****0001' }, post, scope: initial, pendingQr = '', draft: initialDraft = {}, stations = async () => ({ items: [] }) } = {}) {
  let page, draft = structuredClone(initialDraft)
  let current = initial || { authMode: 'WECHAT_BEARER', userId: 'u1', organizationId: '', generation: 1 }
  const calls = [], routes = [], navigations = [], toasts = [], titles = [], modals = []
  const f = {
    config: {}, displayLabels: {}, uuid: () => 'command-1', displayError: e => e.message, takeLoginNotice: () => '', error: (p, e) => p.setData({ error: e.message }), sessionExpired: () => false,
    query: v => '?' + Object.entries(v).map(([k, x]) => k + '=' + x).join('&'), route: url => routes.push(url),
    queue: { list: () => [{ state: 'PENDING' }, { state: 'SYNCED' }, { state: 'FAILED' }] },
    session: {
      snapshot: () => ({ ...current }), publicSnapshot: () => ({ ...current }), matches: () => true, authReady: () => true,
      loadJoinDraft: () => draft, saveJoinDraft: value => { draft = structuredClone(value) },
      login(result) { current = { authMode: 'WECHAT_BEARER', userId: result.user.user_id, organizationId: '', generation: current.generation + 1 } },
      clearCompany() { calls.push(['clearCompany']); current = { ...current, organizationId: '', generation: current.generation + 1 } },
      select(result, company) { calls.push(['select', company.organization_id]); current = { ...current, organizationId: company.organization_id, generation: current.generation + 1 } },
      save() {},
    },
    api: {
      get: async p => {
        calls.push(['get', p])
        if (p === '/me/phone') return phone
        if (p.startsWith('/me/companies')) return { items: companies, has_more: false }
        if (p.startsWith('/me/join-requests')) return { items: applications, has_more: false }
        if (p.endsWith('/join-stations')) return stations()
        return {}
      },
      post: async (p, body) => { calls.push(['post', p, body]); return post ? post(p, body) : { user: { user_id: 'u-new' }, access_token: 't' } },
    },
  }
  const wx = {
    login: o => o.success({ code: 'wx-code' }), navigateTo: o => navigations.push(o.url), reLaunch: o => navigations.push(o.url),
    showToast: o => toasts.push(o.title), showModal: o => { modals.push(o.content); o.success({ confirm: false }) }, pageScrollTo() {}, setNavigationBarTitle: o => titles.push(o.title),
  }
  const filename = path.join(__dirname, '../miniprogram/pages/login/index.js')
  let pending = pendingQr
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { Page: v => { page = v }, wx, console, require: name => name.endsWith('/farm') ? f : name.endsWith('/qr-login') ? { takePending: () => { const code = pending; pending = ''; return code } } : require(path.resolve(path.dirname(filename), name)) })
  page.data = structuredClone(page.data); page.setData = v => Object.assign(page.data, v); page.hidden = false
  page.search = async () => {}
  return { page, calls, routes, navigations, toasts, titles, modals, get draft() { return draft }, current: () => current }
}
const co = (id, status = 'ACTIVE') => ({ organization_id: id, name: id, status })
const tap = { currentTarget: { dataset: {} } }

test('微信登录成功后只有一家正常公司：直接进入', async () => {
  const fx = fixture({ companies: [co('a')], scope: { authMode: 'WECHAT_BEARER', userId: '', organizationId: '', generation: 1 } })
  await fx.page.login(tap)
  assert.deepEqual(fx.calls.filter(c => c[0] === 'post').map(c => c[1]), ['/auth/wechat', '/auth/company-context'])
  assert.deepEqual(fx.routes, ['/pages/home/index'])
  assert.equal(fx.page.data.pageTitle, '我的公司')
})

test('从“我的”进来换公司（不是刚登录）：一家公司也不自动进入', async () => {
  const fx = fixture({ companies: [co('a')], scope: { authMode: 'WECHAT_BEARER', userId: 'u1', organizationId: 'a', generation: 1 } })
  fx.page.onLoad({}); await fx.page.reload()
  assert.deepEqual(fx.routes, [])
  assert.deepEqual(fx.titles.at(-1), '我的公司')
})

test('换公司失败：保留原公司，不先清掉，提示“切换失败，请重试”', async () => {
  const fx = fixture({ companies: [co('a'), co('b')], scope: { authMode: 'WECHAT_BEARER', userId: 'u1', organizationId: 'a', generation: 1 }, post: () => { throw Object.assign(new Error('网络不可用'), { status: 503 }) } })
  await fx.page.reload()
  await fx.page.select({ currentTarget: { dataset: { id: 'b' } } })
  assert.equal(fx.current().organizationId, 'a')
  assert.ok(!fx.calls.some(c => c[0] === 'clearCompany'))
  assert.match(fx.page.data.error, /^切换失败，请重试/)
  assert.equal(fx.page.data.loading, false)
})

test('已停用的公司标出来且不能进入', async () => {
  const fx = fixture({ companies: [co('a', 'SUSPENDED'), co('b')] })
  await fx.page.reload()
  assert.equal(fx.page.data.companies[0].stopped, true)
  await fx.page.select({ currentTarget: { dataset: { id: 'a' } } })
  assert.ok(!fx.calls.some(c => c[0] === 'post'))
})

test('还没验证手机号：显示“请先验证手机号”，不自动进入公司', async () => {
  const fx = fixture({ companies: [co('a')], phone: { binding_required: true, phone_verified: false } })
  fx.page.onLoad({ from: 'bind' }); await fx.page.reload()
  assert.equal(fx.page.data.phoneRequired, true)
  assert.deepEqual(fx.routes, [])
  fx.page.goBindPhone()
  assert.deepEqual(fx.navigations, ['/pages/bindPhone/index'])
})

test('扫电脑二维码后才登录：验证手机号后普通回到登录页（没有 from=bind）也会回到确认页', async () => {
  const fx = fixture({ companies: [co('a')], pendingQr: 'AB12CD34' })
  await fx.page.reload()
  assert.deepEqual(fx.navigations, ['/pages/qrLogin/index?code=AB12CD34'])
})

test('有待批准的申请：“我的申请”排在搜索前面', async () => {
  const fx = fixture({ applications: [{ request_id: 'r1', organization_id: 'c', status: 'PENDING', version: 1 }] })
  await fx.page.reload()
  assert.equal(fx.page.data.appsFirst, true)
  const wxml = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/login/index.wxml'), 'utf8')
  assert.match(wxml, /apps-first/); assert.doesNotMatch(wxml, /暂无申请/)
})

test('申请表错误显示在提交按钮旁边，不放到顶部', async () => {
  const fx = fixture()
  await fx.page.reload()
  Object.assign(fx.page.data, { results: [{ organization_id: 'c', name: '海丰' }], applicationsReady: true })
  await fx.page.chooseJoinCompany({ currentTarget: { dataset: { id: 'c' } } })
  fx.page.data.applicantName = ''
  await fx.page.apply({ currentTarget: { dataset: { id: 'c' } } })
  assert.equal(fx.page.data.joinError, '请填写申请人姓名'); assert.equal(fx.page.data.joinErrorAt, 'form'); assert.equal(fx.page.data.error, '')
  assert.ok(fx.toasts.includes('请填写申请人姓名'))
})

test('申请时服务端说要先验证手机号：清掉这次提交命令，验证完回来不会卡在“再试一次”', async () => {
  const fx = fixture({ post: () => { throw Object.assign(new Error('请先填写并验证手机号，再申请加入公司'), { status: 409, reason_code: 'PHONE_REQUIRED' }) } })
  await fx.page.reload()
  Object.assign(fx.page.data, { results: [{ organization_id: 'c', name: '海丰' }], applicationsReady: true })
  await fx.page.chooseJoinCompany({ currentTarget: { dataset: { id: 'c' } } })
  fx.page.data.applicantName = '示例成员甲'
  await fx.page.apply({ currentTarget: { dataset: { id: 'c' } } })
  assert.deepEqual(fx.navigations, ['/pages/bindPhone/index'])
  assert.equal(fx.draft.command, null)
  assert.equal(fx.page.data.joinPending, false)
})

test('基地列表读失败：就近给“重新读取基地”，重读成功后可以选基地', async () => {
  let fail = true
  const fx = fixture({ stations: async () => { if (fail) throw Object.assign(new Error('网络不可用'), { status: 503 }); return { items: [{ station_id: 's1', name: '东平基地' }, { station_id: 's2', name: '西平基地' }] } } })
  await fx.page.reload()
  Object.assign(fx.page.data, { results: [{ organization_id: 'c', name: '海丰' }], applicationsReady: true })
  await fx.page.chooseJoinCompany({ currentTarget: { dataset: { id: 'c' } } })
  assert.equal(fx.page.data.stationsError, true); assert.equal(fx.page.data.joinErrorAt, 'form'); assert.equal(fx.page.data.error, '')
  fail = false
  await fx.page.retryJoinStations()
  assert.equal(fx.page.data.stationsError, false); assert.equal(fx.page.data.joinStations.length, 2); assert.equal(fx.page.data.joinError, '')
  assert.match(fs.readFileSync(path.join(__dirname, '../miniprogram/pages/login/index.wxml'), 'utf8'), /bindtap="retryJoinStations"[^>]*>重新读取基地/)
})

test('退出登录先确认，并说出没同步的记录条数', async () => {
  const fx = fixture({ scope: { authMode: 'WECHAT_BEARER', userId: 'u1', organizationId: 'a', generation: 1 } })
  await fx.page.confirmLogout()
  assert.match(fx.modals[0], /还有 2 条记录没有同步/)
  const wxml = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/login/index.wxml'), 'utf8')
  assert.match(wxml, /退出登录/); assert.doesNotMatch(wxml, /切换账号/); assert.doesNotMatch(wxml, /负责人/)
})
