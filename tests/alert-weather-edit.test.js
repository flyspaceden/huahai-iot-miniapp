const assert = require('node:assert/strict'), test = require('node:test'), fs = require('node:fs')
const { farm, page, deferred, offline, failure } = require('./production-page-harness')
const { createRuleCenter } = require('../miniprogram/services/rule-center')
const choose = value => ({ detail: { value: String(value) } })
const configRight = ['iot.weather.configure']
const source = version => ({ station_id: 'base-a', station_name: '海湾基地', version, permissions: { can_configure: true, can_read_weather: false }, point_options: [{ point_id: 'point-a', name: '本基地气象站' }], observed: { state: 'NOT_CONFIGURED', point_ids: [], items: [] }, forecast: { state: 'NOT_CONFIGURED', provider: null, batches: [] }, issues: [] })
function setup(write) {
  let version = 3
  const h = farm((path, method, body) => {
    if (path === '/weather-source-options') return { items: [{ station_id: 'base-a', name: '海湾基地', source_version: version }] }
    if (path.endsWith('/weather-sources') && method === 'GET') return source(version)
    if (path.endsWith('/weather-sources') && method === 'PUT') return write ? write(path, body, value => { version = value }) : { station_id: 'base-a', version: ++version }
    throw failure()
  })
  h.permissions(configRight); return h
}
async function edit(h) { const p = page('alertWeatherEdit', h.f); p.onLoad({}); await p.onShow(); await p.station(choose(0)); p.provider(choose(1)); p.input({ detail: { value: '已核对基地气象来源' } }); return p }

test('必要元数据方法只访问独立options、sources和PUT，不带公司路径或天气事实请求', async () => {
  const calls = [], api = createRuleCenter({ get: async path => calls.push({ path }), request: async (path, options) => calls.push({ path, ...options }) })
  const body = { client_command_id: 'fixed-command', expected_version: 3, provider: null, observed_point_ids: ['point-a'], reason: '核对' }
  await api.weatherSourceOptions(); await api.weatherSources('base/a'); await api.saveWeatherSources('base/a', body)
  assert.deepEqual(calls.map(row => row.path), ['/weather-source-options', '/stations/base%2Fa/weather-sources', '/stations/base%2Fa/weather-sources']); assert.equal(calls[2].method, 'PUT'); assert.deepEqual(calls[2].data, body)
})

test('基线edit或confirm-only能读取必要列表，设置和我的入口包含独立动作', async () => {
  for (const permission of ['iot.alert_baselines.edit', 'iot.alert_baselines.confirm']) {
    const h = farm(() => ({ items: [], unit_options: [], metric_options: [], permissions: { can_edit_baselines: permission.endsWith('.edit'), can_confirm_baselines: permission.endsWith('.confirm') } })); h.permissions([permission]); const p = page('alertSources', h.f); p.onLoad({}); await p.reload(); assert.equal(p.data.tab, 'baselines'); assert.equal(p.data.error, ''); assert.deepEqual(h.requests.map(row => row.path), ['/alert-baselines'])
  }
  for (const path of ['alertSettings/index.wxml', 'user/index.wxml']) { const text = fs.readFileSync(require.resolve('../miniprogram/pages/' + path), 'utf8'); for (const permission of ['iot.alert_baselines.edit', 'iot.alert_baselines.confirm', 'iot.weather.configure']) assert(text.includes("permissions['" + permission + "']"), path) }
})

test('只有规则编辑和基线动作权时加载已确认固定版本，不要求baseline.read', async () => {
  for (const kind of ['edit', 'confirm']) {
    const h = farm(path => path === '/alert-rules' ? { items: [], unit_options: [], metric_options: [], permissions: { can_edit: true, ['can_' + kind + '_baselines']: true } } : path === '/alert-baselines' ? { items: [{ baseline_id: 'fixed' }] } : { items: [{ baseline_id: 'fixed', version: 2, status: 'CONFIRMED', unit_id: 'pond-a', value: '4', unit: 'mg/L' }] }); h.permissions(['iot.alert_rules.edit', 'iot.alert_baselines.' + kind]); const p = page('alertRuleEdit', h.f); p.onLoad({}); await p.reload(); assert.equal(p.data.error, ''); assert.equal(p.data.baselines[0].version, 2); assert(h.requests.some(row => row.path === '/alert-baselines/fixed/versions')); assert(!h.requests.some(row => /weather|telemetry/.test(row.path)))
  }
})

test('configure-only来源页只读完整基地元数据，不请求实况或预报', async () => {
  const h = setup(), p = page('alertSources', h.f); p.onLoad({ tab: 'weather' }); await p.reload(); await p.station(choose(0)); assert.equal(p.data.canReadWeather, false); assert.equal(p.data.sources.station_id, 'base-a'); assert.equal(p.data.forecast, null); assert.equal(p.data.error, ''); assert(h.requests.every(row => row.path === '/weather-source-options' || row.path.endsWith('/weather-sources')))
})

test('来源页重读目录移除A后清空旧源和选择，不再读A；隐藏事件不触发读取', async () => {
  const h = setup(), p = page('alertSources', h.f); p.onLoad({ tab: 'weather' }); await p.reload(); await p.station(choose(0)); h.respond(path => path === '/weather-source-options' ? { items: [{ station_id: 'base-b', name: '河口基地' }] } : assert.fail('不应读旧基地')); await p.reload(); assert.equal(p.data.stationId, ''); assert.equal(p.data.sources, null); const count = h.requests.length; p.onHide(); await p.station(choose(0)); await p.tab({currentTarget:{dataset:{tab:'baselines'}}}); assert.equal(h.requests.length, count)
})

test('来源编辑仅显式保存PUT，CAS与命令、provider/points/reason完整，不自动预报刷新', async () => {
  const h = setup(), p = await edit(h); p.points({ detail: { value: ['point-a'] } }); assert.equal(h.requests.filter(row => row.method === 'PUT').length, 0); await p.save(); const write = h.requests.find(row => row.method === 'PUT'); assert.deepEqual(Object.keys(write.body).sort(), ['client_command_id', 'expected_version', 'observed_point_ids', 'provider', 'reason']); assert.equal(write.body.expected_version, 3); assert.equal(write.body.provider, 'TENCENT_LOCATION'); assert.deepEqual(write.body.observed_point_ids, ['point-a']); assert.equal(p.data.pending, false); assert.equal(p.data.sources.version, 4); assert.equal(p.data.notice, '气象来源已保存'); assert(!h.requests.some(row => /forecast|\/weather$/.test(row.path))); p.onHide()
})

test('只绑定气象测点可不启用预报，空来源不发写入，不隐含选择第一基地', async () => {
  const h = setup(), p = page('alertWeatherEdit', h.f); p.onLoad({}); await p.reload(); assert.equal(p.data.stationId, ''); assert.equal(p.data.sources, null); await p.station(choose(0)); p.input({ detail: { value: '核对气象测点' } }); await p.save(); assert.match(p.data.error, /至少一个/); assert(!h.requests.some(row => row.method === 'PUT')); p.points({ detail: { value: ['point-a'] } }); await p.save(); assert.equal(h.requests.find(row => row.method === 'PUT').body.provider, null)
})

test('未知回执跨隐藏与返回持久原命令，元数据已升级也重试原expected_version', async () => {
  let first = true; const bodies = [], h = setup((_path, body, version) => { bodies.push(body); if (first) { first = false; version(4); throw offline() } return { station_id: 'base-a', version: 4 } }), p = await edit(h); await p.save(); assert(p.data.pending); const reason = p.data.reason; p.input({ detail: { value: '不能替换' } }); assert.equal(p.data.reason, reason); p.onHide(); const reopened = page('alertWeatherEdit', h.f); reopened.onLoad({}); await reopened.onShow(); assert(reopened.data.pending); assert.equal(reopened.data.sources.version, 4); await reopened.retry(); assert.equal(reopened.data.pending, false); assert.equal(JSON.stringify(bodies[1]), JSON.stringify(bodies[0])); assert.equal(bodies[1].expected_version, 3); reopened.onHide()
})

test('409保留输入，不自动重发；明确读取当前版后使用新CAS和新命令', async () => {
  let first = true; const bodies = [], h = setup((_path, body, version) => { bodies.push(body); if (first) { first = false; version(4); throw failure('VERSION_CONFLICT', 409) } version(5); return { station_id: 'base-a', version: 5 } }), p = await edit(h); await p.save(); assert(p.data.conflict); assert.equal(p.data.pending, false); assert.equal(p.data.reason, '已核对基地气象来源'); const count = h.requests.length; await p.save(); assert.equal(h.requests.length, count); await p.readCurrent(); assert.equal(p.data.sources.version, 4); assert.equal(p.data.provider, 'TENCENT_LOCATION'); assert.equal(p.data.reason, '已核对基地气象来源'); await p.save(); assert.equal(bodies[1].expected_version, 4); assert.notEqual(bodies[1].client_command_id, bodies[0].client_command_id); assert.equal(p.data.sources.version, 5); p.onHide()
})

test('跨公司切换丢弃在途回执且不能借旧选择重试，原公司命令隔离保留', async () => {
  const held = deferred(), h = setup(() => held.promise), p = await edit(h); const saving = p.save(); await new Promise(resolve => setImmediate(resolve)); assert(p.data.pending); h.f.session.select({}, { organization_id: 'company-b' }); assert.equal(p.data.sources, null); assert.equal(h.f.session.load('rule-center-weather-command:v1', null), null); held.resolve({ station_id: 'base-a', version: 4 }); await saving; assert.equal(p.data.sources, null); assert.notEqual(p.data.notice, '气象来源已保存'); const count = h.requests.length; await p.retry(); assert.equal(h.requests.length, count); h.f.session.select({}, { organization_id: 'company-a' }); assert(h.f.session.load('rule-center-weather-command:v1', null)); p.onHide()
})

test('无配置动作或不完整基地目录不能写来源，新页注册大字selector与共用触控样式', async () => {
  const h = setup(), p = page('alertWeatherEdit', h.f); h.permissions(['iot.weather.read']); p.onLoad({ station_id: 'base-a' }); await p.reload(); assert.match(p.data.error, /暂无气象来源配置权限/); assert.equal(h.requests.length, 0); await p.save(); assert.equal(h.requests.length, 0)
  h.permissions(configRight); h.respond(() => ({ items: [] })); await p.reload(); assert.equal(p.data.sources, null); assert.equal(p.data.stationId, ''); assert(h.requests.every(row => row.method === 'GET'))
  const app = require('../miniprogram/app.json'), config = require('../miniprogram/pages/alertWeatherEdit/index.json'), wxml = fs.readFileSync(require.resolve('../miniprogram/pages/alertWeatherEdit/index.wxml'), 'utf8'); assert(app.pages.includes('pages/alertWeatherEdit/index')); assert.equal(config.usingComponents['large-selector'], '/components/large-selector/index'); assert(!/<picker\b/.test(wxml)); assert(wxml.includes('继续确认原请求')); assert(fs.readFileSync(require.resolve('../miniprogram/pages/alertWeatherEdit/index.wxss'), 'utf8').includes('rule-center.wxss'))
})

test('409重读A/B目录缩为A时更新大字选项，当前A的选择和原因继续保留', async () => {
  let version = 3, includeB = true
  const h = farm((path, method) => {
    if (path === '/weather-source-options') return { items: [{ station_id: 'base-a', name: '海湾基地' }, ...(includeB ? [{ station_id: 'base-b', name: '河口基地' }] : [])] }
    if (method === 'GET') return source(version)
    version = 4; includeB = false; throw failure('VERSION_CONFLICT', 409)
  }); h.permissions(configRight); const p = await edit(h); assert.equal(p.data.stations.length, 2); await p.save(); assert(p.data.conflict); await p.readCurrent(); assert.equal(p.data.stations.length, 1); assert.equal(p.data.stations[0].station_id, 'base-a'); assert.equal(p.data.stationId, 'base-a'); assert.equal(p.data.stationIndex, 0); assert.equal(p.data.provider, 'TENCENT_LOCATION'); assert.equal(p.data.reason, '已核对基地气象来源'); assert.equal(p.data.conflict, false); p.onHide()
})

test('缺位置证明的依赖409按原提示显示，不冒充CAS冲突或自动重发，可改选已授权气象点', async () => {
  let first = true; const h = setup(() => { if (first) { first = false; throw Object.assign(Error('基地位置证明尚未配置'), { reason_code: 'DEPENDENCY_NOT_READY', status: 409 }) } return { station_id: 'base-a', version: 4 } }), p = await edit(h)
  await p.save(); assert.equal(p.data.pending, false); assert.equal(p.data.conflict, false); assert.equal(p.data.error, '基地位置证明尚未配置'); assert.equal(h.requests.filter(row => row.method === 'PUT').length, 1); p.provider(choose(0)); p.points({ detail: { value: ['point-a'] } }); await p.save(); assert.equal(p.data.pending, false); assert.equal(h.requests.filter(row => row.method === 'PUT').length, 2); assert.equal(h.requests.filter(row => row.method === 'PUT')[1].body.provider, null); assert(!h.requests.some(row => /forecast|\/weather$/.test(row.path))); p.onHide()
})
