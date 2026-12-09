// AI 会员：总览换算、普通成员只看总览、收费服务暂不可用不算出错、被拒绝时的入口、会员接口 403 不算授权失效。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path')
const { farm, failure } = require('./production-page-harness')
const m = require('../miniprogram/services/membership')

const flush = async () => { for (let i = 0; i < 40; i++) await Promise.resolve() }
const ROOT = path.join(__dirname, '../miniprogram')

// 装总览页（照 koi-monthly.test.cjs 的写法）
function overviewPage(handler) {
  const h = farm(handler)
  const routes = []
  const wx = { navigateTo: x => routes.push(x.url), showToast() {} }
  let def
  const filename = path.join(ROOT, 'membership/index/index.js')
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { Page: x => { def = x }, wx, console, require: name => name.endsWith('/farm') ? h.f : require(path.resolve(path.dirname(filename), name)) })
  const p = { ...def, data: structuredClone(def.data) }
  p.setData = values => { Object.assign(p.data, values) }
  return { ...h, p, routes }
}

test('总览换算：快到期提示天数、额度紧张变色、不给百分比时不显示', () => {
  const v = m.overviewView({ status: 'EXPIRING', days_left: 5, percent: 86, warn: true, expires_at: '2027-01-08T00:00:00+08:00', resets_at: '2026-12-14T00:00:00+08:00' }, Date.parse('2026-12-08T00:00:00+08:00'))
  assert.equal(v.statusText, '已开通')
  assert.match(v.expiresText, /5 天/)
  assert.equal(v.percent, 86)
  assert.equal(v.percentTone, 'warn')
  assert.equal(v.warnText, '本周额度即将用完')
  assert.equal(v.resetText, '周一 0 点重置')
  assert.equal(m.overviewView({ status: 'ACTIVE', days_left: 30, percent: null }, Date.now()).percent, null)
  assert.equal(m.fenText(123450), '1,234.50 元')
})

test('test_member_sees_overview_only：普通成员只拿总览，不显示办理按钮也不发办理类请求', async () => {
  const h = overviewPage(url => url === '/ai-membership' ? { status: 'ACTIVE', days_left: 40, percent: 47, warn: false, can_manage: false, unavailable: false } : { items: [] })
  await h.p.onShow(); await flush()
  assert.equal(h.p.data.canManage, false)
  assert.equal(h.p.data.error, '')
  assert.deepEqual(h.requests.map(r => r.method + ' ' + r.path), ['GET /ai-membership'])
  const wxml = fs.readFileSync(path.join(ROOT, 'membership/index/index.wxml'), 'utf8')
  assert.match(wxml, /开通、续费、加量由公司管理员办理/)
})

test('test_unavailable_is_not_an_error：收费服务暂时不可用时显示看不到状态，不报错、不退出登录', async () => {
  const h = overviewPage(url => url === '/ai-membership' ? { status: null, unavailable: true, can_manage: true, pending_orders: null } : { items: [] })
  await h.p.onShow(); await flush()
  assert.equal(h.p.data.unavailable, true)
  assert.equal(h.p.data.error, '')
  assert.ok(h.f.session.snapshot().userId)
  const wxml = fs.readFileSync(path.join(ROOT, 'membership/index/index.wxml'), 'utf8')
  assert.match(wxml, /暂时看不到会员状态/)
})

test('被拒绝时的入口；会员接口的 403 不算公司授权失效', async () => {
  assert.match(m.denialEntry('AI_QUOTA_EXHAUSTED', true).url, /kind=ADDON/)
  assert.deepEqual(m.denialEntry('AI_NOT_ENTITLED', true), { text: '去开通', url: '/membership/open/index' })
  assert.equal(m.denialEntry('AI_NOT_ENTITLED', false).url, '')
  assert.equal(m.denialEntry('OTHER', true), null)

  const h = farm(url => { if (url === '/ai-membership/orders') throw failure('SCOPE_FORBIDDEN', 403); return { items: [] } })
  await assert.rejects(h.f.api.get('/ai-membership/orders'), e => e.status === 403)
  // 存 bootstrap 时会写一条 authorization-blocked=false，所以看取值而不是看有没有这个键
  assert.ok(![...h.stored].some(([k, v]) => k.includes('authorization-blocked') && v))
})
