// 平台：设备目录按游标读全再在本机搜；最近采样自动接着读；操作记录按条件分批取、动作有中文名；返回停在原处，换账号清空。
const test = require('node:test'), assert = require('node:assert/strict'), Module = require('node:module'), path = require('node:path')

function load(name, routes) {
  const calls = [], scope = { authMode: 'IAM_COOKIE', userId: 'a1', adminUserId: 'a1', organizationId: '', generation: 1 }
  const reply = async url => { calls.push(url); const key = Object.keys(routes).find(key => url.startsWith(key)); if (!key) throw new Error('没有这个假接口 ' + url); return routes[key](new URL('http://x' + url).searchParams) }
  const farm = { config: {}, uuid: () => 'cmd', displayError: e => e.message, requirePlatform: async () => true, route: url => calls.push('去 ' + url), session: { publicSnapshot: () => ({ ...scope }) }, adminAuth: { requestAdmin: reply, requestAdminPage: reply, requestFarmCompany: (_, url) => reply(url) } }
  let definition
  global.Page = value => { definition = value }
  global.wx = { getStorageSync() {}, setStorageSync() {}, removeStorageSync() {}, pageScrollTo() {} }
  const original = Module._load, root = path.resolve(__dirname, '../miniprogram/platform')
  Module._load = function (request, ...rest) { return /services\/farm$/.test(request) ? farm : original.call(this, request, ...rest) }
  try { for (const file of ['shared.js', name + '/index.js']) delete require.cache[path.join(root, file)]; require(path.join(root, name, 'index.js')) } finally { Module._load = original }
  const page = { ...definition, data: structuredClone(definition.data) }
  page.setData = function (patch) { for (const [key, value] of Object.entries(patch)) { const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.'); let at = this.data; for (const part of parts.slice(0, -1)) at = at[part]; at[parts.at(-1)] = structuredClone(value) } }
  return { page, calls, scope }
}
const change = (list, detail) => ({ currentTarget: { dataset: { list } }, detail })
const ORG = { organization_id: 'o1', name: '海湾水产', status: 'ACTIVE', version: 1 }

test('设备接入：一批不足数也接着读到游标没了，按塘名认数字排，能搜；返回停在原处，换账号清空', async () => {
  const rows = Array.from({ length: 70 }, (_, i) => ({ equipment_id: 'g' + i, name: '网关 ' + i, technical_sync: { status: 'SYNCED' }, discrepancy: { state: 'CLEAR' }, current_deployment: { unit_code: 'A' + (70 - i), unit_name: (70 - i) + ' 号塘' } }))
  const { page, calls, scope } = load('devices', { '/organizations/o1': () => ORG, '/collection/equipment': q => { const at = Number(q.get('cursor') || 0); return { items: rows.slice(at, at + 7), has_more: at + 7 < 70, next_cursor: at + 7 < 70 ? String(at + 7) : null } } })
  page.onLoad({ org: 'o1' }); await page.onShow()
  assert.deepEqual([page.data.list.bar.total, page.data.list.items[0].location, page.data.list.items[1].location, page.data.reading], ['70 台', 'A1 1 号塘', 'A2 2 号塘', ''])
  page.onReachBottom(); page.open({ currentTarget: { dataset: { id: 'g69' } } }); assert.match(calls.at(-1), /device\/index\?org=o1&target=g69&kind=GATEWAY/)
  page.onHide(); await page.onShow(); assert.equal(page.data.list.items.length, 40)
  page.changeList(change('list', { type: 'search', value: '33号' })); assert.deepEqual(page.data.list.items.map(row => row.id), ['g37'])
  page.onHide(); scope.generation = 2; const back = page.onShow(); assert.equal(page.data.list.items.length, 0); await back
})

test('设备详情：本设备的采样在后一批也找得到，时间按中国时间显示', async () => {
  const { page } = load('device', { '/organizations/o1': () => ORG,
    '/collection/equipment/gateways/g1': () => ({ equipment_id: 'g1', gateway_id: 'g1', kind: 'GATEWAY', name: '网关', technical_sync: {}, channels: [], current_deployment: { unit_id: 'u1', station_id: 's1' } }),
    '/telemetry/latest': q => q.get('cursor') ? { items: [{ gateway_id: 'g1', telemetry_id: 't1', value: 7, observed_at: '2025-03-04T18:30:00Z' }], has_more: false } : { items: [{ gateway_id: 'other', telemetry_id: 't0' }], has_more: true, next_cursor: 'c1' } })
  page.onLoad({ org: 'o1', target: 'g1' }); await page.onShow(); await page.loadSamples()
  assert.deepEqual([page.data.samples.length, page.data.samples[0].at, page.data.sampleState], [1, '2025年3月5日 02:30', ''])
})

test('操作记录：分批取、按操作人和结果筛、最早在前；名字和动作是中文', async () => {
  const { page, calls } = load('system', { '/system/health': () => [], '/users': () => ({ items: [{ user_id: 'a1', login_name: 'zhang', display_name: '张三' }], has_more: false }), '/organizations': () => ({ items: [ORG], has_more: false }),
    '/audit-logs': q => Array.from({ length: Number(q.get('offset')) ? 5 : 20 }, (_, i) => ({ event_id: q.get('offset') + '-' + i, action: i ? 'station.update' : 'gateway.revoke', actor_hint: 'a1', organization_id: 'o1', result: 'SUCCESS', occurred_at: '2025-12-01T00:00:00Z' })) })
  page.onLoad({}); await page.onShow(); await page.pickTab({ detail: { values: { tab: 'audit' } } }); await new Promise(done => setImmediate(done))
  assert.deepEqual(page.data.audit.items.slice(0, 2).map(row => row.action), ['永久撤销网关', '修改基地'])
  assert.equal(page.data.audit.items[0].line, '2025年12月1日 08:00 · 张三（zhang） · 海湾水产')
  await page.onReachBottom(); assert.equal(page.data.audit.foot.text, '已经到底了')
  await page.changeList(change('audit', { type: 'pick', values: { actor: 'a1', result: 'FAILED' } })); await page.changeList(change('audit', { type: 'sort', value: 'old' }))
  assert.equal(calls.filter(url => url.startsWith('/audit-logs')).at(-1), '/audit-logs?limit=20&offset=0&actor=a1&result=FAILED&oldest_first=true')
})
