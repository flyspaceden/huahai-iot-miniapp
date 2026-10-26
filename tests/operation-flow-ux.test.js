const assert = require('node:assert/strict'), test = require('node:test'), fs = require('node:fs')
const { farm, page, input } = require('./production-page-harness')
const choose = value => ({ detail: { value: String(value) } }), click = dataset => ({ currentTarget: { dataset: dataset || {} } })
function renderCallbacks(p) { const callbacks = [], setData = p.setData; p.setData = (values, callback) => { setData(values); if (callback) callbacks.push(callback) }; return () => callbacks.splice(0).forEach(fn => fn()) }

test('规则及候选连续换步回到表单顶部，保留输入且不产生保存；离页回调不滚动其他页面', async () => {
  for (const route of ['alertRuleEdit', 'alertImportCandidate']) {
    const h = farm(), scrolls = [], p = page(route, h.f, { pageScrollTo: value => scrolls.push(value) }); p.onLoad({}); p.hidden = false; p.loadedGeneration = h.f.session.snapshot().generation; p.sequence = 1
    const flush = renderCallbacks(p); p.setData({ definition: { title: '未保存的输入', unit_ids: ['a'] } }); p.next(); flush(); assert.equal(p.data.step, 1); assert.equal(scrolls[0].scrollTop, 0); assert.equal(p.data.definition.title, '未保存的输入')
    p.back(); flush(); assert.equal(p.data.step, 0); p.back(); flush(); assert.equal(p.data.step, 0); assert.equal(scrolls.length, 2)
    p.next(); p.onHide(); flush(); assert.equal(scrolls.length, 2); assert.equal(h.requests.length, 0)
  }
})

test('基线新版本取消恢复已保存值和依据，不修改固定版本、不提交或重读', async () => {
  const original = { baseline_id: 'fixed', unit_id: 'a', metric_code: 41204, value: '1200', unit: 'μS/cm', provenance: '已确认原依据', version: 3, status: 'CONFIRMED', valid_from: '2026-10-22T00:00:00Z', valid_until: '2026-11-22T00:00:00Z' }
  const h = farm(path => path === '/alert-baselines' ? { items: [original], permissions: { can_edit_baselines: true }, unit_options: [{ unit_id: 'a', name: '1号塘', base_name: '基地' }], metric_options: [{ code: 41204, label: '电导率', unit: 'μS/cm' }] } : { items: [original] })
  h.permissions(['iot.alert_baselines.edit']); const p = page('alertBaselineEdit', h.f); p.onLoad({ id: 'fixed' }); await p.reload(); const count = h.requests.length; p.editCandidate(); p.input(input('value', '900')); p.input(input('provenance', '未保存的新依据')); p.cancelVersion()
  assert.equal(p.data.makingVersion, false); assert.equal(p.data.value, '1200'); assert.equal(p.data.provenance, '已确认原依据'); assert.equal(p.data.baseline.version, 3); assert.equal(p.data.baseline.status, 'CONFIRMED'); assert.equal(h.requests.length, count)
  p.editCandidate(); p.setData({ pending: true }); p.cancelVersion(); assert.equal(p.data.makingVersion, true)
})

test('测点编辑时不会因另选塘或测点而丢输入，取消后保留原档案再允许选择', async () => {
  const point = { point_id: 'p', name: '溶氧测点', metric_codes: [41206], attribution_state: 'RESOLVED', version: 0, current_profile: null }
  const h = farm(path => path === '/alert-point-options' ? { unit_options: [{ unit_id: 'a', station_id: 'base', name: '1号塘', base_name: '基地' }, { unit_id: 'b', station_id: 'base', name: '2号塘', base_name: '基地' }], permissions: { can_read: true, can_configure: true } } : { unit_id: 'a', business_timezone: 'Asia/Shanghai', timezone_version: 1, points: [point], changes: [], permissions: { can_configure: true }, depth_reference: 'WATER_SURFACE_DOWN', depth_unit: 'm' })
  h.permissions(['iot.alert_points.read', 'iot.alert_points.configure']); const scrolls = [], p = page('alertPoints', h.f, { pageScrollTo: value => scrolls.push(value) }); p.onLoad({ unit_id: 'a' }); await p.reload(); const flush = renderCallbacks(p); p.point(choose(0)); p.edit(click()); flush(); assert.equal(scrolls[0].selector, '#point-profile-form')
  p.input(input('depth_m', '0.5')); const count = h.requests.length; await p.unit(choose(1)); p.point(choose(0)); assert.equal(p.data.unitId, 'a'); assert.equal(p.data.form.depth_m, '0.5'); assert.equal(h.requests.length, count); p.cancel(); assert.equal(p.data.form, null); assert.equal(p.data.selected.current, null)
})

test('气象修改先取消再切基地，取消恢复已保存来源且不发请求，未知结果不能取消', async () => {
  const source = { station_id: 'a', version: 2, permissions: { can_configure: true }, point_options: [{ point_id: 'p', name: '气象站' }], observed: { point_ids: ['p'] }, forecast: { provider: 'TENCENT_LOCATION' } }
  const h = farm(path => path === '/weather-source-options' ? { items: [{ station_id: 'a', name: '东基地' }, { station_id: 'b', name: '西基地' }] } : source); h.permissions(['iot.weather.configure']); const p = page('alertWeatherEdit', h.f); p.onLoad({ station_id: 'a' }); await p.reload(); p.provider(choose(0)); p.points({ detail: { value: [] } }); p.input({ detail: { value: '尚未保存' } }); const count = h.requests.length
  await p.station(choose(1)); assert.equal(p.data.stationId, 'a'); assert.equal(h.requests.length, count); p.cancelChanges(); assert.equal(p.data.provider, 'TENCENT_LOCATION'); assert.deepEqual(Array.from(p.data.pointIds), ['p']); assert.equal(p.data.reason, ''); assert.equal(p.data.dirty, false); assert.equal(h.requests.length, count)
  p.provider(choose(0)); p.setData({ pending: true }); p.cancelChanges(); assert.equal(p.data.dirty, true); assert.equal(p.data.provider, null)
})

test('生效前显示实际适用塘和时长，字段标签保留，重复条件标题移除', () => {
  const source = fs.readFileSync(require.resolve('../miniprogram/pages/alertRuleEdit/index.wxml'), 'utf8'); assert(source.includes('rc-preview-targets')); assert(source.includes('wx:if="{{item.checked}}"')); assert(source.includes('definition.sustain_seconds')); assert(source.includes('definition.recovery_seconds')); assert(source.includes('规则名称')); assert(source.includes('适用塘口')); assert(source.includes('数据来源')); assert(source.includes('比较值')); assert(!source.includes('<view class="rc-heading">{{item.title}}</view><large-selector'))
})

test('实际阶段准确时间用日期和时分选择，未选完整不补零点；原始秒与微秒不因渲染丢失', () => {
  const h = farm(); h.permissions(['iot.alerts.species_configure']); const p = page('sourceStages', h.f); p.onLoad({ unit_id: 'a' }); p.hidden = false; p.loadedGeneration = h.f.session.snapshot().generation; p.sequence = 1; p.ordinaryScope = h.f.session.snapshot()
  const source = { entry_id: 'entry', species_id: 'fish', species_name: '鱼', changes: [] }; p.value = { business_timezone: 'Asia/Shanghai', timezone_version: 1, standard_options: [] }; p.sourceRows = [source]; p.setData({ value: { canManage: true }, unitId: 'a' })
  const form = { entryId: 'entry', speciesId: 'fish', operation: 'CREATE', standardId: null, active: true, precision: 'INSTANT', effectiveAt: '', timezoneVersion: 1 }; p.showForm(form)
  p.instantTime(input('instantDate', '2026-10-20')); assert.equal(p.data.form.effectiveAt, ''); p.instantTime(input('instantTime', '09:30')); assert.equal(p.data.form.effectiveAt, '2026-10-20T01:30:00Z'); assert.equal(h.requests.length, 0)
  const exact = '2026-10-20T09:30:13.123456+08:00'; p.showForm({ ...form, effectiveAt: exact }); assert.equal(p.data.instantDate, '2026-10-20'); assert.equal(p.data.instantTime, '09:30'); assert.equal(p.data.form.effectiveAt, exact); p.instantTime(input('instantTime', '09:30')); assert.equal(p.data.form.effectiveAt, exact); p.instantTime(input('instantTime', '09:45')); assert.equal(p.data.form.effectiveAt, '2026-10-20T01:45:13.123456Z')
  p.cancel(); assert.equal(p.data.form, null); assert.equal(h.requests.length, 0); assert.equal(source.changes.length, 0)
})

test('阶段准确时间遇夏令时歧义保留未确定状态并开放完整时间，未知命令不能取消', () => {
  const h = farm(); h.permissions(['iot.alerts.species_configure']); const p = page('sourceStages', h.f); p.onLoad({ unit_id: 'a' }); p.hidden = false; p.loadedGeneration = h.f.session.snapshot().generation; p.sequence = 1; p.value = { business_timezone: 'America/New_York', timezone_version: 1, standard_options: [] }; p.sourceRows = [{ entry_id: 'entry', species_id: 'fish', changes: [] }]; p.setData({ value: { canManage: true }, unitId: 'a' })
  p.showForm({ entryId: 'entry', speciesId: 'fish', operation: 'CREATE', precision: 'INSTANT', effectiveAt: '', timezoneVersion: 1 }); p.instantTime(input('instantDate', '2026-11-01')); p.instantTime(input('instantTime', '01:30')); assert.equal(p.data.form.effectiveAt, ''); assert.match(p.data.error, /两次/); assert.equal(p.data.showFullTime, true)
  p.setData({ pending: true }); p.cancel(); assert(p.data.form); p.instantTime(input('instantTime', '02:30')); assert.equal(p.data.instantTime, '01:30'); assert.equal(h.requests.length, 0)
})

test('阶段日期落在DST歧义后再改唯一时分，仍保留原秒微秒；不会被中间日期或时分阻断', () => {
  const clock = require('../miniprogram/services/record-time'), raw = '2026-10-31T01:30:13.123456-04:00'
  assert.equal(clock.replaceDateTime(raw, '2026-11-01', '02:30', 'America/New_York'), '2026-11-01T07:30:13.123456Z')
  assert.equal(clock.replaceDateTime('2026-03-08T01:30:13.123456-05:00', '2026-03-09', '02:30', 'America/New_York'), '2026-03-09T06:30:13.123456Z')
  const h = farm(); h.permissions(['iot.alerts.species_configure']); const p = page('sourceStages', h.f); p.onLoad({ unit_id: 'a' }); p.hidden = false; p.loadedGeneration = h.f.session.snapshot().generation; p.sequence = 1; p.value = { business_timezone: 'America/New_York', timezone_version: 1, standard_options: [] }; p.sourceRows = [{ entry_id: 'entry', species_id: 'fish', changes: [] }]; p.setData({ value: { canManage: true }, unitId: 'a' })
  p.showForm({ entryId: 'entry', speciesId: 'fish', operation: 'CORRECT', precision: 'INSTANT', effectiveAt: raw, timezoneVersion: 1 }); p.instantTime(input('instantDate', '2026-11-01')); assert.equal(p.data.form.effectiveAt, ''); assert.match(p.data.error, /两次/); p.instantTime(input('instantTime', '02:30')); assert.equal(p.data.form.effectiveAt, '2026-11-01T07:30:13.123456Z'); assert.equal(p.data.error, ''); assert.equal(h.requests.length, 0)
})
