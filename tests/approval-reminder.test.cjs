// 有人申请加入：底部“我的”出红点；首页公司名下出现“N 人申请加入”提醒条，点了去人员管理。
const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const fs = require('node:fs'), path = require('node:path')

const scope = { userId: 'u1', organizationId: 'org1', generation: 1 }
function farmWith(pending, kind = 'STATION_MANAGER') {
  return {
    session: { snapshot: () => ({ ...scope }), companyReady: () => true, matches: () => true },
    api: { get: async p => p === '/me' ? { login_alert_count: 0 } : { kind, can_adjust: false, station_ids: ['s1'], pending_count: pending, assignable_roles: [] } },
  }
}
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

test('有待批准的申请时“我的”出红点；没有管人权限时不出', async () => {
  const bar = loadTabBar(farmWith(2))
  await bar.refreshAlert(true)
  assert.equal(bar.data.approvalCount, 2)
  const wxml = fs.readFileSync(path.join(__dirname, '../miniprogram/custom-tab-bar/index.wxml'), 'utf8')
  assert.match(wxml, /loginAlertCount>0 \|\| approvalCount>0/)
  const none = loadTabBar(farmWith(3, 'NONE'))
  await none.refreshAlert(true)
  assert.equal(none.data.approvalCount, 0)
})

test('首页提醒条：有待批准时显示，点了去人员管理', () => {
  const wxml = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/home/index.wxml'), 'utf8')
  assert.match(wxml, /wx:if="\{\{approvalCount > 0\}\}"[^>]*bindtap="openApprovals"/)
  const js = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/home/index.js'), 'utf8')
  assert.match(js, /openApprovals\(\) \{ f\.route\('\/people\/list\/index'\) \}/)
  assert.match(js, /this\.loadApprovals\(\); return this\.reload\(\)/)
})
