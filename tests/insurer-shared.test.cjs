// 保险分包公共底子：页面工厂遇到身份失效退回登录页且只跳一次；接口一律走身份级；授权种类和到期文字。
const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const path = require('node:path')
const file = path.resolve(__dirname, '../miniprogram/insurer/shared.js')

function load({ get = async () => ({}) } = {}) {
  let current = { userId: 'u1', organizationId: '', generation: 1, insurer: { insurer_id: 'i1', name: '保险公司甲' } }
  const calls = [], launches = [], roots = []
  const f = {
    displayError: e => e.message || '读取失败',
    loginRoot: page => roots.push(page),
    session: { snapshot: () => ({ ...current }), setInsurer(value) { current = { ...current, insurer: value } } },
    api: {
      get: async (p, o) => { calls.push(['get', p, o]); return get(p) }, post: async (p, d, o) => { calls.push(['post', p, d, o]); return {} },
      patch: async (p, d, o) => { calls.push(['patch', p, d, o]); return {} }, request: async (p, o) => { calls.push(['request', p, o]); return {} },
    },
  }
  global.wx = { reLaunch: o => launches.push(o.url), hideHomeButton() {} }
  const original = Module._load
  Module._load = function (request, parent, ...rest) { if (request === '../services/farm') return f; return original.call(this, request, parent, ...rest) }
  let shared
  try { delete require.cache[file]; shared = require(file) } finally { Module._load = original }
  return { shared, f, calls, launches, roots, current: () => current }
}
function mount(definition) {
  const page = { ...definition, data: JSON.parse(JSON.stringify(definition.data)) }
  page.setData = function (patch) { Object.assign(this.data, patch) }
  return page
}

test('保险首页读到 404 就退回登录页，不来回跳', async () => {
  const fx = load({ get: async () => { throw { statusCode: 404 } } })
  const page = mount(fx.shared.define({ groups: [] }, async ctx => { ctx.set({ groups: await ctx.api.get('/home') }) }))
  assert.equal(page.data.loading, false); assert.equal(page.data.error, '')
  await page.onShow()
  assert.equal(fx.current().insurer, null)
  assert.deepEqual(fx.launches, ['/pages/login/index'])
  assert.equal(fx.roots.length, 0)
})

test('跨公司预警接口 404 也说明已不是保险人员；单塘预警 404 只是这一项看不到', async () => {
  const fx = load({ get: async () => { throw { statusCode: 404 } } })
  const page = mount(fx.shared.define({ items: [] }, async ctx => { ctx.set({ items: await ctx.api.get('/alerts?state=open') }) }))
  await page.onShow()
  assert.deepEqual(fx.launches, ['/pages/login/index'])
  const other = load({ get: async () => { throw { statusCode: 404 } } })
  const unit = mount(other.shared.define({ items: [] }, async ctx => { ctx.set({ items: await ctx.api.get('/units/u1/alerts?state=open') }) }))
  await unit.onShow()
  assert.deepEqual(other.launches, [])
  assert.notEqual(unit.data.error, '')
})

test('api 一律走身份级', async () => {
  const fx = load()
  await fx.shared.api(fx.f).get('/home')
  await fx.shared.api(fx.f).post('/units/p1/media/a1/access', { x: 1 })
  await fx.shared.api(fx.f).patch('/me', { alert_push: false })
  await fx.shared.api(fx.f).remove('/me/alert-channels/wechat-oa')
  assert.deepEqual(fx.calls, [['get', '/insurer/home', { company: false }], ['post', '/insurer/units/p1/media/a1/access', { x: 1 }, { company: false }],
    ['patch', '/insurer/me', { alert_push: false }, { company: false }], ['request', '/insurer/me/alert-channels/wechat-oa', { method: 'DELETE', company: false }]])
  assert.equal(fx.shared.HOME, '/insurer/home/index')
})

test('has 和 untilText', () => {
  const { shared } = load()
  assert.equal(shared.has({ categories: ['PROFILE'] }, 'ALERTS'), false)
  assert.equal(shared.has({ categories: ['PROFILE', 'ALERTS'] }, 'ALERTS'), true)
  assert.equal(shared.untilText({ valid_until: '2027-11-16' }), '可查看到 2027-11-16')
  assert.equal(shared.POND_ONLY, undefined)
})

test('supports：塘口六类、地块有读数、设备、预警、种植记录、报告和检测资料；档案、照片、天气对所有单元都可用', () => {
  const { shared: s } = load()
  assert.deepEqual([...s.UNIT_CATEGORIES.POND].sort(), ['AI', 'ALERTS', 'DEVICES', 'DOCUMENTS', 'READINGS', 'RECORDS'])
  assert.deepEqual([...s.UNIT_CATEGORIES.FIELD].sort(), ['ALERTS', 'DEVICES', 'DOCUMENTS', 'READINGS', 'RECORDS'])
  assert.equal(s.supports({ unit_type: 'FIELD' }, 'READINGS'), true)
  assert.equal(s.supports({ unit_type: 'FIELD' }, 'DOCUMENTS'), true)
  assert.equal(s.supports({ unit_type: 'FIELD' }, 'ALERTS'), true)
  assert.equal(s.supports({ unit_type: 'FIELD' }, 'RECORDS'), true)
  assert.equal(s.supports({ unit_type: 'FIELD' }, 'AI'), false)
  assert.equal(s.supports({ unit_type: 'POND' }, 'DOCUMENTS'), true)
  assert.equal(s.supports({ unit_type: 'FIELD' }, 'PHOTOS'), true)
  assert.equal(s.supports({ unit_type: 'COOP' }, 'READINGS'), false)
  assert.equal(s.supports({ unit_type: 'COOP' }, 'WEATHER'), true)
})
