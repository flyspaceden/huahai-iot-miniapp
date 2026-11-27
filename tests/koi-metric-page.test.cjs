// 锦鲤指标详情页：时间范围切换、当天分析、关联指标、改预警线 / 去填数按钮。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path')
const { farm, deferred } = require('./production-page-harness')

const flush = async () => { for (let i = 0; i < 24; i++) await Promise.resolve() }
const PERMS = ['iot.telemetry.read', 'iot.alerts.read', 'iot.alerts.configure']
const ROOT = path.join(__dirname, '../miniprogram')

const item = (key, name, extra = {}) => ({ key, name, unit: 'mg/L', group: 'core', kind: 'PROBE', state: 'OK', state_text: '', level: 'OK', value: 6.8, value_text: '6.8', source: 'PROBE', observed_at: '2026-11-25T06:00:00Z', manual_allowed: false, channel: { gateway_id: 'g1', channel_id: 'c1' }, ...extra })
function detail(key = 'do', range = '1d', extra = {}) {
  return {
    indicator: { key, name: key === 'do' ? '溶解氧' : '水温', unit: 'mg/L', group: 'core', kind: 'PROBE' },
    current: item(key, key === 'do' ? '溶解氧' : '水温'),
    bands: [{ level: 'GREAT', low: 8, high: null }, { level: 'OK', low: 6, high: 8 }, { level: 'WARN', low: 5, high: 6 }, { level: 'DANGER', low: null, high: 5 }],
    alert_line: { low: 5, high: null },
    range,
    series: [{ t: '2026-11-25T00:00:00Z', v: 6.5 }, { t: '2026-11-25T06:00:00Z', v: 6.8 }],
    manual_points: [],
    day_stats: { min: { v: 5.8, t: '2026-11-24T21:10:00Z' }, max: { v: 8.4, t: '2026-11-25T07:20:00Z' }, mean: 7, spread: 2.6, vs_prev_hour: -0.2, vs_yesterday: 0.3, vs_last_week: null },
    related: [item('temp', '水温', { unit: '℃', value_text: '22.1' }), item('ph', 'pH', { unit: '', value_text: '7.4', level: 'GREAT' })],
    texts: { intro: '水里溶解的氧气。', effect: '缺氧会浮头。', action: '开增氧机。' },
    alert_target: { gateway_id: 'g1', channel_id: 'c1' },
    can_configure_alert: true,
    ...extra,
  }
}

// 装一个分包页面：farm 换成测试桩，其余 require 走真实文件。
function load(handler) {
  const boot = { organization: { business_type: 'KOI' }, member: { permissions: PERMS }, units: [{ unit_id: 'p1', name: '一号池' }] }
  const h = farm(handler)
  h.f.session.save('bootstrap', boot)
  const titles = []
  const filename = path.join(ROOT, 'koi/metric/index.js')
  let def
  const platform = { setNavigationBarTitle: x => titles.push(x.title), pageScrollTo() {}, showToast() {}, navigateTo: x => h.routes.push(x.url) }
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { Page: x => { def = x }, wx: platform, console, require: name => name.endsWith('/farm') ? h.f : require(path.resolve(path.dirname(filename), name)) })
  const p = def
  p.data = structuredClone(p.data)
  p.setData = (values, cb) => { Object.assign(p.data, values); if (cb) cb() }
  return { ...h, p, titles }
}
const indicatorCalls = h => h.requests.filter(r => r.path.includes('/koi/indicators/')).map(r => r.path)

test('进入时请求最近一天，切到最近七天后请求 7d', async () => {
  const h = load(url => detail(url.includes('/indicators/temp') ? 'temp' : 'do', (url.match(/range=(\w+)/) || [])[1]))
  h.p.onLoad({ unit_id: 'p1', key: 'do' }); h.p.onShow(); await flush()
  assert.deepEqual(indicatorCalls(h), ['/units/p1/koi/indicators/do?range=1d'])
  const d = h.p.data
  assert.equal(d.range, '1d')
  assert.equal(d.valueText, '6.8')
  assert.equal(d.levelText, '正常')
  assert.equal(d.rangeText, '优秀：8 以上 · 正常：6–8 · 低于 5 危险')
  assert.equal(d.stats.length, 6)
  assert.equal(d.stats[0].label, '最低值（05:10）')
  assert.equal(d.stats[4].value, '下降 0.2')
  assert.equal(d.stats[5].value, '上升 0.3')
  assert.equal(d.related.length, 2)
  assert.equal(d.texts.length, 3)
  assert.equal(d.showAlertButton, true)
  assert.equal(d.showManualButton, false)
  assert.deepEqual(h.titles.at(-1), '一号池 · 溶解氧')

  h.p.pickRange({ currentTarget: { dataset: { range: '7d' } } }); await flush()
  assert.equal(indicatorCalls(h).at(-1), '/units/p1/koi/indicators/do?range=7d')
  assert.equal(h.p.data.range, '7d')
})

test('快速连点时只采用最后一次请求的结果', async () => {
  const waits = {}
  const h = load(url => { const r = url.match(/range=(\w+)/)[1]; if (r === '1d') return detail('do', r); waits[r] = deferred(); return waits[r].promise })
  h.p.onLoad({ unit_id: 'p1', key: 'do' }); h.p.onShow(); await flush()
  h.p.pickRange({ currentTarget: { dataset: { range: '3d' } } }); await flush()
  h.p.pickRange({ currentTarget: { dataset: { range: '30d' } } }); await flush()
  waits['30d'].resolve(detail('do', '30d', { series: [{ t: '2026-11-01T00:00:00Z', v: 7 }] })); await flush()
  waits['3d'].resolve(detail('do', '3d', { series: [] })); await flush()
  assert.equal(h.p.data.range, '30d')
  assert.equal(h.p.data.series.length, 1)
})

test('day_stats 为空时 stats 为空数组；不能配预警时不显示改预警线；手工指标显示去填数', async () => {
  const h = load(() => detail('kh', '1d', { day_stats: null, can_configure_alert: false, can_submit_manual: true, alert_target: null, series: [], manual_points: [{ t: '2026-11-25T01:00:00Z', v: 120 }],
    indicator: { key: 'kh', name: 'KH', unit: 'mg/L', group: 'manual', kind: 'MANUAL' }, current: item('kh', 'KH', { kind: 'MANUAL', source: 'MANUAL', manual_allowed: true, state: 'NOT_MEASURED', state_text: '还没测', level: null, value: null, value_text: null }) }))
  h.p.onLoad({ unit_id: 'p1', key: 'kh' }); h.p.onShow(); await flush()
  const d = h.p.data
  // 页面在 vm 里运行，数组跨上下文，按形状比较。
  assert.ok(Array.isArray(d.stats)); assert.equal(d.stats.length, 0)
  assert.equal(d.showAlertButton, false)
  assert.equal(d.showManualButton, true)
  assert.equal(d.valueText, '—')
  assert.equal(d.levelText, '还没测')
  h.p.openManual()
  assert.equal(h.routes.at(-1), '/koi/manual/index?unit_id=p1&key=kh')
})

test('比上周同一天有值时多一格；点关联指标换到那个指标', async () => {
  const h = load(url => detail(url.includes('/indicators/temp') ? 'temp' : 'do', '1d', { day_stats: { ...detail().day_stats, vs_last_week: 0, vs_prev_hour: null } }))
  h.p.onLoad({ unit_id: 'p1', key: 'do' }); h.p.onShow(); await flush()
  assert.equal(h.p.data.stats.length, 7)
  assert.equal(h.p.data.stats[4].value, '—')
  assert.equal(h.p.data.stats[6].label, '比上周同一天')
  assert.equal(h.p.data.stats[6].value, '持平')
  h.p.openRelated({ currentTarget: { dataset: { key: 'temp' } } }); await flush()
  assert.equal(indicatorCalls(h).at(-1), '/units/p1/koi/indicators/temp?range=1d')
  assert.equal(h.p.data.key, 'temp')
})

test('改预警线跳本塘读数与提醒页', async () => {
  const h = load(() => detail())
  h.p.onLoad({ unit_id: 'p1', key: 'do' }); h.p.onShow(); await flush()
  h.p.openAlert()
  assert.equal(h.routes.at(-1), '/pages/alerts/pond/index?unit_id=p1&gateway_id=g1&channel_id=c1')
})

test('app.json 登记 koi 分包；页面用了曲线组件', () => {
  const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'))
  assert.ok(app.subPackages.some(s => s.root === 'koi' && s.pages.includes('metric/index') && s.pages.includes('manual/index')))
  const json = JSON.parse(fs.readFileSync(path.join(ROOT, 'koi/metric/index.json'), 'utf8'))
  assert.equal(json.usingComponents['koi-chart'], '/components/koi-chart/index')
  assert.match(fs.readFileSync(path.join(ROOT, 'components/koi-chart/index.wxml'), 'utf8'), /这段时间没有数据/)
})

test('去填数：没有提交权限或缺 can_submit_manual 字段时不显示', async () => {
  const manual = extra => detail('kh', '1d', { day_stats: null, series: [], indicator: { key: 'kh', name: 'KH', unit: 'mg/L', group: 'manual', kind: 'MANUAL' },
    current: item('kh', 'KH', { kind: 'MANUAL', source: 'MANUAL', manual_allowed: true }), ...extra })
  for (const extra of [{ can_submit_manual: false }, {}]) {
    const h = load(() => manual(extra))
    h.p.onLoad({ unit_id: 'p1', key: 'kh' }); h.p.onShow(); await flush()
    assert.equal(h.p.data.showManualButton, false)
    h.p.openManual()
    assert.ok(!h.routes.some(r => r.startsWith('/koi/manual/')))
  }
  // 有权限但指标不能手工填（探头指标）也不显示。
  const h = load(() => detail('do', '1d', { can_submit_manual: true }))
  h.p.onLoad({ unit_id: 'p1', key: 'do' }); h.p.onShow(); await flush()
  assert.equal(h.p.data.showManualButton, false)
})

test('切到关联指标时立刻清掉上一个指标的预警目标和按钮，新结果到达前点改预警线不跳转', async () => {
  let wait
  const h = load(url => { if (url.includes('/indicators/temp')) { wait = deferred(); return wait.promise } return detail('do', '1d', { can_submit_manual: true, current: item('do', '溶解氧', { manual_allowed: true }) }) })
  h.p.onLoad({ unit_id: 'p1', key: 'do' }); h.p.onShow(); await flush()
  assert.equal(h.p.data.showAlertButton, true)
  assert.equal(h.p.data.showManualButton, true)
  h.p.openRelated({ currentTarget: { dataset: { key: 'temp' } } }); await flush()
  assert.equal(h.p.data.showAlertButton, false)
  assert.equal(h.p.data.showManualButton, false)
  const before = h.routes.length
  h.p.openAlert()
  assert.equal(h.routes.length, before)
  wait.resolve(detail('temp', '1d', { alert_target: { gateway_id: 'g2', channel_id: 'c9' } })); await flush()
  h.p.openAlert()
  assert.equal(h.routes.at(-1), '/pages/alerts/pond/index?unit_id=p1&gateway_id=g2&channel_id=c9')
})

test('日变化指标默认看最近七天（最近一天没有曲线）；余氯“优秀：0”不写成 0–0', async () => {
  const h = load(url => detail('temp_swing', (url.match(/range=(\w+)/) || [])[1], {
    indicator: { key: 'temp_swing', name: '水温日变化', unit: '℃', group: 'stability', kind: 'DERIVED' },
    bands: [{ level: 'GREAT', low: 0, high: 0 }, { level: 'DANGER', low: 0.5, high: null }],
  }))
  h.p.onLoad({ unit_id: 'p1', key: 'temp_swing' }); h.p.onShow(); await flush()
  assert.deepEqual(indicatorCalls(h), ['/units/p1/koi/indicators/temp_swing?range=7d'])
  assert.equal(h.p.data.range, '7d')
  assert.equal(h.p.data.rangeText, '优秀：0 · 高于 0.5 危险')
  const ph = load(url => detail('ph_swing', (url.match(/range=(\w+)/) || [])[1]))
  ph.p.onLoad({ unit_id: 'p1', key: 'ph_swing' }); ph.p.onShow(); await flush()
  assert.deepEqual(indicatorCalls(ph), ['/units/p1/koi/indicators/ph_swing?range=7d'])
})

test('探头来源切换期间：有 series_notice 时曲线区显示提示，null 或缺字段时照常画曲线', async () => {
  const NOTICE = '探头来源切换中，这段时间的曲线暂不可用'
  const h = load(() => detail('do', '1d', { series: [], series_notice: NOTICE }))
  h.p.onLoad({ unit_id: 'p1', key: 'do' }); h.p.onShow(); await flush()
  assert.equal(h.p.data.seriesNotice, NOTICE)
  for (const extra of [{ series_notice: null }, {}]) {
    const o = load(() => detail('do', '1d', extra))
    o.p.onLoad({ unit_id: 'p1', key: 'do' }); o.p.onShow(); await flush()
    assert.equal(o.p.data.seriesNotice, '')
    assert.equal(o.p.data.series.length, 2)
  }
  // 模板：有提示时显示提示条（app.wxss 的 .ui-feedback）并替换曲线组件和图例。
  const wxml = fs.readFileSync(path.join(ROOT, 'koi/metric/index.wxml'), 'utf8')
  assert.match(wxml, /wx:if="\{\{seriesNotice\}\}" class="ui-feedback[^"]*"><view>\{\{seriesNotice\}\}<\/view>/)
  assert.match(wxml, /wx:else class="km-chart[^>]*>\s*<koi-chart /)
  assert.match(wxml, /wx:if="\{\{!seriesNotice\}\}" class="km-legend"/)
})

test('看板带 source_switching（INFO）notice 时首页提示条用 info 色调显示', () => {
  const koi = require('../miniprogram/services/koi')
  const v = koi.boardView({ notices: [{ key: 'source_switching', level: 'INFO', text: '探头来源切换中，部分曲线暂不可用' }] })
  assert.deepEqual(v.notices.map(n => [n.key, n.tone, n.text]), [['source_switching', 'info', '探头来源切换中，部分曲线暂不可用']])
  assert.match(fs.readFileSync(path.join(ROOT, 'components/koi-home/index.wxml'), 'utf8'), /wx:for="\{\{notices\}\}"[^>]*class="koi-notice koi-notice-\{\{item\.tone\}\}">\{\{item\.text\}\}/)
})
