// 真实 Page/服务经内存 wx 回调运行；不访问 HTTP、数据库、设备或外部提供方。
const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const { farm, page, failure, deferred } = require('./production-page-harness')

const sampled = '2026-10-17T04:27:56.512+00:00'
const later = '2026-10-17T05:27:56.512+00:00'
const unit = { unit_id: 'monitor-pond', station_id: 'monitor-base', name: '监测塘' }
const workUnit = { unit_id: 'work-pond', station_id: 'work-base', name: '当前作业塘' }
const channel = (number, value) => ({ gateway_id: 'gw-' + number, channel_id: 'do' + number, point_name: '测点' + number, point_id: 'point-' + number, physical_asset_id: null, asset_id: 'probe-' + number, metric_code: 41206, value, unit: 'mg/L', observed_at: sampled, source_type: 'TEST_GENERATOR', quality: 'SUSPECT', calibration_state: 'UNVERIFIED' })
const mark = () => ({ currentTarget: { dataset: { channel: 'gw-1:do1' } } })

function setup({ time = sampled, zones = { 'monitor-base': 'Asia/Shanghai', 'work-base': 'America/New_York' } } = {}) {
  const snapshot = { items: [channel(2, '7.1'), channel(1, '4.2')] }
  snapshot.items.forEach(row => { row.observed_at = time })
  const h = farm(url => {
    if (url.endsWith('/iot/snapshot')) return snapshot
    if (url.includes('/iot/channels?')) return { unit_id:unit.unit_id,station_id:unit.station_id,read_only:true,complete:true,items:snapshot.items.map(row=>({...row,name:'溶解氧',first_observed_at:sampled,last_observed_at:later,read_only:true})) }
    if (url.includes('/iot/series?')) { const q=new URL(url,'https://test.invalid').searchParams,row=snapshot.items.find(item=>item.gateway_id===q.get('gateway_id')&&item.channel_id===q.get('channel_id'));return {unit_id:unit.unit_id,station_id:unit.station_id,read_only:true,sampling:'LAST_OBSERVATION_PER_BUCKET',items:[{...row,observed_at:time,value:'4.2'}]} }
    if (url.includes('/alerts')) return { items: [{ alert_id: url.includes('cursor=') ? 'alert-2' : 'alert-1', title: '合成预警', triggered_at: url.includes('cursor=') ? later : time }], has_more: !url.includes('cursor='), next_cursor: 'alerts-next' }
    if (url.includes('/advice')) return { items: [{ advice_id: url.includes('cursor=') ? 'advice-2' : 'advice-1', content: '参考建议', valid_until: url.includes('cursor=') ? later : time }], has_more: !url.includes('cursor='), next_cursor: 'advice-next' }
    if (url.endsWith('/water-monitor')) return { state: 'AVAILABLE', saved_at: time, source_time: time, items: [{ event_id: 'water-1', triggered_at: time, resolved_at: time, evidence: { observed_at: time, channel_id: 'do1' } }] }
    return { items: [] }
  })
  h.f.session.save('bootstrap', { member: { permissions: ['iot.telemetry.read', 'iot.alerts.read', 'iot.advice.read'] }, units: [unit, workUnit], stations: [{ station_id: unit.station_id, name: '监测基地' }, { station_id: workUnit.station_id, name: '作业基地' }], business_timezones: zones })
  h.f.setUnit(workUnit)
  return { ...h, snapshot }
}

function shanghai(view, expected = '2026-10-17 12:27') {
  assert.equal(view.time_text, expected)
  assert.equal(view.time_basis, '基地时间 · 北京时间')
}

test('首页目标探头优先且不丢其它探头，精确趋势与上海时间不改变原始时间/作业塘', async () => {
  const h = setup(), p = page('alertResources', h.f)
  p.onLoad({ unit_id: unit.unit_id, gateway_id: 'gw-1', channel_id: 'do1' })
  await p.reload()
  assert.deepEqual(Array.from(p.data.channels, row => row.key), ['gw-1:do1', 'gw-2:do2'])
  assert.deepEqual(Array.from(p.data.snapshot.items, row => row.channel_id), ['do2', 'do1'])
  assert.equal(p.data.selectedChannel, 'gw-1:do1')
  assert.equal(p.data.selectedChannelLabel, '测点1 · 溶解氧')
  shanghai(p.data.channels[0].observedTime)
  shanghai(p.data.points[0].observedTime)
  assert.equal(p.data.channels[0].observed_at, sampled)
  assert.equal(p.data.points[0].observed_at, sampled)
  assert.equal(p.data.points[0].time, sampled)
  assert.equal(h.snapshot.items[1].observed_at, sampled)
  assert.equal(p.data.channels[0].qualityLabel, '数据待复核')
  assert.equal(p.data.channels[0].calibrationLabel, '标定待核验')
  const series = h.requests.filter(row => row.path.includes('/iot/series?'))
  assert.equal(series.length, 1)
  const route = new URL(series[0].path, 'http://page.invalid')
  assert.equal(route.pathname, '/units/monitor-pond/iot/series')
  assert.equal(route.searchParams.get('gateway_id'), 'gw-1')
  assert.equal(route.searchParams.get('channel_id'), 'do1')
  assert.equal(h.f.selectedUnit().unit_id, workUnit.unit_id)
  assert(h.requests.every(row => row.method === 'GET'))
})

test('无初始目标保留服务顺序，手动切换趋势只改所选标题且不重新排序', async () => {
  const h = setup(), p = page('alertResources', h.f)
  p.onLoad({ unit_id: unit.unit_id }); await p.reload()
  assert.deepEqual(Array.from(p.data.channels, row => row.key), ['gw-2:do2', 'gw-1:do1'])
  assert.equal(p.data.selectedChannel, '')
  assert.equal(p.data.selectedChannelLabel, '')
  assert(!h.requests.some(row => row.path.includes('/iot/series?')))
  await p.trend(mark())
  assert.equal(p.data.selectedChannelLabel, '测点1 · 溶解氧')
  await p.trend({ currentTarget: { dataset: { channel: 'gw-2:do2' } } })
  assert.equal(p.data.selectedChannelLabel, '测点2 · 溶解氧')
  assert.deepEqual(Array.from(p.data.channels, row => row.key), ['gw-2:do2', 'gw-1:do1'])
})

test('分开的预警/建议及参考页仍保留目标基地时间、分页和原值', async () => {
  const h=setup(), pages={}
  for(const view of ['records','advice','reference']){const current=page('alertResources',h.f);current.onLoad({unit_id:unit.unit_id,view});await current.reload();pages[view]=current}
  const p=pages.records,a=pages.advice,w=pages.reference
  shanghai(p.data.alerts[0].triggeredTime);shanghai(a.data.advice[0].validUntilTime)
  for(const name of ['savedTime','sourceTime'])shanghai(w.data.waterMonitor[name])
  for(const name of ['triggeredTime','resolvedTime','observedTime'])shanghai(w.data.waterMonitor.items[0][name])
  assert.equal(w.data.waterMonitor.saved_at,sampled);assert.equal(w.data.waterMonitor.source_time,sampled);assert.equal(w.data.waterMonitor.items[0].evidence.observed_at,sampled)
  await p.loadHistory({currentTarget:{dataset:{kind:'alerts'}}});await a.loadHistory({currentTarget:{dataset:{kind:'advice'}}})
  assert.equal(p.data.alerts.length,2);assert.equal(a.data.advice.length,2);shanghai(p.data.alerts[1].triggeredTime,'2026-10-17 13:27');shanghai(a.data.advice[1].validUntilTime,'2026-10-17 13:27')
  assert.equal(p.data.alerts[0].triggered_at,sampled);assert.equal(p.data.alerts[1].triggered_at,later);assert.equal(a.data.advice[1].valid_until,later)
  const wxml=fs.readFileSync(require.resolve('../miniprogram/pages/alertResources/index.wxml'),'utf8')
  for(const binding of ['item.triggeredTime.time_text','item.validUntilTime.time_text','item.observedTime.time_text','waterMonitor.savedTime.time_text','waterMonitor.sourceTime.time_text','item.resolvedTime.time_text','selectedChannelLabel'])assert(wxml.includes(binding),binding+' must actually be displayed')
  for(const raw of ['{{item.triggered_at','{{item.valid_until','{{item.observed_at','{{waterMonitor.saved_at','来源时间 {{waterMonitor.source_time','解除 {{item.resolved_at','来源采样 {{item.evidence.observed_at','{{item.time}}'])assert(!wxml.includes(raw),raw+' must not remain visible')
})

test('基地独立记录与参考入口按显式基地转换，不冒用作业塘',async()=>{
 const h=setup()
 for(const view of ['records','reference']){const p=page('alertResources',h.f);p.onLoad({station_id:unit.station_id,view});await p.reload();assert.equal(p.data.stationOnly,true);if(view==='records')shanghai(p.data.alerts[0].triggeredTime);else shanghai(p.data.waterMonitor.savedTime)}
 assert(h.requests.every(row=>row.path.startsWith('/stations/monitor-base/')));assert(!h.requests.some(row=>row.path.includes('/iot/')));assert.equal(h.f.selectedUnit().unit_id,workUnit.unit_id)
})

test('缺失基地时区、非法或缺失时间保原值和未知提示，不回退手机纽约时间', async () => {
  for (const options of [{ zones: {} }, { time: '2026-02-30T04:27:00+00:00' }, { time: null }]) {
    const h = setup(options), p = page('alertResources', h.f)
    p.onLoad({ unit_id: unit.unit_id, gateway_id: 'gw-1', channel_id: 'do1' }); await p.reload()
    const raw = Object.hasOwn(options, 'time') ? options.time : sampled
    const views=[p.data.channels[0].observedTime,p.data.points[0].observedTime]
    for(const task of ['records','advice','reference']){const other=page('alertResources',h.f);other.onLoad({unit_id:unit.unit_id,view:task});await other.reload();views.push(task==='records'?other.data.alerts[0].triggeredTime:task==='advice'?other.data.advice[0].validUntilTime:other.data.waterMonitor.savedTime)}
    for (const view of views) {
      assert.equal(view.time_text, raw || '')
      assert.equal(view.time_basis, raw ? '原始时间 · 时区或时间无法转换' : '')
      assert(!view.time_basis.includes('手机时间'))
    }
    assert.equal(p.data.channels[0].observed_at, raw)
    assert.equal(p.data.points[0].observed_at, raw)
  }
})

test('当前401在整页/分页/趋势三条真实API路径清旧监测数据，但保留本机原命令', async () => {
  for (const path of ['reload', 'history', 'trend']) {
    const h = setup(), p = page('alertResources', h.f)
    p.onLoad({ unit_id: unit.unit_id,view:path==='history'?'records':'monitor' }); await p.reload(); await p.trend(mark())
    const command = h.f.queue.add({ path: '/production/events', payload: { event_type: 'OBSERVATION', unit_id: unit.unit_id, occurred_at: sampled } })
    const queueKey = h.f.session.key('queue:v1'), originalQueue = structuredClone(h.stored.get(queueKey))
    const generation = h.f.session.snapshot().generation
    h.respond(() => { throw failure('AUTH_REQUIRED', 401) })
    if (path === 'reload') await p.reload()
    else if (path === 'history') await p.loadHistory({ currentTarget: { dataset: { kind: 'alerts' } } })
    else await p.trend(mark())
    const session = h.f.session.snapshot()
    assert.equal(session.generation, generation + 1, path)
    assert(!session.userId && !session.organizationId && !session.token, path)
    assert.equal(p.data.unit, null, path)
    for (const key of ['channels', 'alerts', 'advice', 'points']) assert.equal(p.data[key].length, 0, path + ': ' + key)
    assert.equal(p.data.waterMonitor, null, path)
    assert.equal(p.data.selectedChannel, '', path)
    assert.equal(p.data.selectedChannelLabel, '', path)
    assert.equal(p.data.loading, false, path)
    assert.equal(p.data.alertsLoadingMore, false, path)
    assert.equal(Object.keys(p.data.permissions).length, 0, path)
    assert.deepEqual(h.stored.get(queueKey), originalQueue, path + ': 原命令不可删除或改写')
    assert(originalQueue.some(row => row.id === command.id))
  }
})

test('旧公司/重新登录/新一轮请求/隐藏后的迟到401不得清空更新后的页面', async () => {
  for (const change of ['company', 'login', 'reload', 'trend', 'hidden']) {
    const h = setup(), p = page('alertResources', h.f), held = deferred()
    p.onLoad({ unit_id: unit.unit_id }); await p.reload()
    const bootstrap = h.f.session.load('bootstrap', {})
    h.respond(() => held.promise)
    const pending = p.trend(mark())
    for (let i = 0; i < 4; i++) await Promise.resolve()
    if (change === 'company') h.f.session.select({}, { organization_id: 'company-b', name: '新公司' })
    if (change === 'login') {
      h.f.session.login({ user: { user_id: 'page-user' }, access_token: 'new-page-token' })
      h.f.session.select({}, { organization_id: 'company-a', name: '重新登录公司' })
    }
    if (change === 'company' || change === 'login') h.f.session.save('bootstrap', bootstrap)
    if (change === 'hidden') p.onHide()
    else {
      h.respond(() => ({ items: [] }))
      if (change === 'trend') await p.trend({ currentTarget: { dataset: { channel: 'gw-2:do2' } } })
      else await p.reload()
    }
    p.setData({ channels: [{ key: 'new-data' }], alerts: [{ alert_id: 'new-alert' }], waterMonitor: { state: 'AVAILABLE', unit_id: 'new-unit' }, selectedChannel: 'new-channel', selectedChannelLabel: '新测点' })
    held.reject(failure('AUTH_REQUIRED', 401)); await pending
    assert.equal(p.data.channels[0].key, 'new-data', change)
    assert.equal(p.data.alerts[0].alert_id, 'new-alert', change)
    assert.equal(p.data.waterMonitor.unit_id, 'new-unit', change)
    assert.equal(p.data.selectedChannel, 'new-channel', change)
    assert.equal(p.data.selectedChannelLabel, '新测点', change)
    if (change === 'company' || change === 'login') assert(h.f.session.snapshot().userId && h.f.session.snapshot().token, change + ': 旧401不可注销新会话')
  }
})


test('旧预警入口明确历史并保留原状态，只读原接口且不影响新中心记录', async () => {
  const h = setup(), original = { alert_id: 'legacy-open', title: '原低氧记录', status: 'OPEN', actual_scope: 'UNIT', source_type: 'DEVICE', triggered_at: sampled }
  const before = JSON.stringify(original)
  h.respond(url => {
    assert.equal(url, '/units/' + unit.unit_id + '/alerts')
    return { items: [original], has_more: false }
  })
  const p = page('alertResources', h.f)
  p.onLoad({ unit_id: unit.unit_id, view: 'records' }); await p.reload()
  assert.equal(p.data.alerts[0].status, 'OPEN')
  assert.equal(p.data.alerts[0].source_type, 'DEVICE')
  assert.equal(JSON.stringify(original), before)
  assert.deepEqual(h.requests.map(row => [row.method, row.path]), [['GET', '/units/' + unit.unit_id + '/alerts']])
  assert.equal(h.f.queue.list().length, 0)
  const legacy = fs.readFileSync(require.resolve('../miniprogram/pages/alertResources/index.wxml'), 'utf8')
  const entry = fs.readFileSync(require.resolve('../miniprogram/pages/aiDetection/index.wxml'), 'utf8')
  assert.match(entry, /data-view="records"[^>]*>历史预警记录<\/button>/)
  assert(legacy.includes("view==='records'?'历史预警记录'"))
  const records = legacy.split('<block wx:if="{{view===\'records\'}}">')[1].split('</block>')[0]
  assert(records.includes('原状态：{{item.status'))
  assert(records.includes('暂无历史预警记录'))
  assert(records.includes('加载更多历史记录'))
  assert(entry.includes("centerStatus==='ACTIVE'?'暂无进行中预警':'暂无预警记录'"))
  assert(!entry.includes('原状态：'))
})
