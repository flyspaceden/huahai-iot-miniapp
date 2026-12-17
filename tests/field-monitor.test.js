const assert=require('node:assert/strict'),test=require('node:test')
const {observedView,seriesPoints,deviceRows}=require('../miniprogram/services/field-monitor')

const NOW=Date.parse('2026-12-05T15:00:00+08:00')
const AGO_90_MIN=new Date(NOW-90*60000).toISOString()

test('气象实测：七项、没更新的写多久以前、雨量中断有说明', () => {
  const v = observedView({ configured: true, items: [
    { code: 'air_temp', label: '气温', value_text: '23.4', unit: '℃', observed_at: new Date(NOW).toISOString(), state: 'AVAILABLE' },
    { code: 'wind_speed', label: '风速', value_text: '2.1', unit: 'm/s', observed_at: AGO_90_MIN, state: 'STALE' },
    { code: 'pressure', label: '气压', value_text: null, unit: 'hPa', observed_at: null, state: 'NO_DATA' },
    { code: 'rain_24h', label: '近 24 小时雨量', value_text: '12.6', unit: 'mm', observed_at: new Date(NOW).toISOString(), state: 'AVAILABLE', incomplete: true }] }, NOW)
  assert.deepEqual(v.rows.map(r => [r.label, r.valueText, r.note]), [
    ['气温', '23.4', ''], ['风速', '2.1', '1 小时前'], ['气压', '无数据', ''], ['近 24 小时雨量', '12.6', '数据有中断，实际可能更多']])
  assert.equal(v.rows[2].unit, '')
})

test('气象站带二氧化碳时跟在后面多一格', () => {
  const at = new Date(NOW).toISOString()
  const v = observedView({ configured: true, items: [
    { code: 'light', label: '光照强度', value_text: '90', unit: 'lux', observed_at: at, state: 'AVAILABLE' },
    { code: 'co2', label: '二氧化碳', value_text: '757', unit: 'ppm', observed_at: at, state: 'AVAILABLE' }] }, NOW)
  assert.deepEqual(v.rows.map(r => [r.key, r.label, r.valueText, r.unit]), [['light', '光照强度', '90', 'lux'], ['co2', '二氧化碳', '757', 'ppm']])
})

// rpx 会向下取整成整像素：430 宽时 8rpx→4px、16rpx→9px，“一半减 8rpx”的两格加间距比一行多 1 像素，第二格被挤到下一行。
test('气象格子用固定两列，不靠百分比减 rpx 凑宽度', () => {
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '../miniprogram/components/weather-observed/index.wxss'), 'utf8')
  assert.match(css, /\.wo-grid\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/)
  assert.ok(!/calc\(50% ?- ?\d+rpx\)/.test(css))
})

test('没配气象站', () => {
  assert.equal(observedView({ configured: false, items: [] }).empty, '这个基地还没有气象站')
})

test('曲线只取这一项的读数；设备每台一行', () => {
  const ok = { source_type: 'DEVICE', quality: 'GOOD' }
  const series = { items: [
    { ...ok, metric_code: 41302, value: '24.1' }, { ...ok, metric_code: 41301, value: '18.0' }, { ...ok, metric_code: 41302, value: null }, { ...ok, metric_code: 41302, value: '25.3' }] }
  assert.deepEqual(seriesPoints(series, 41302), [24.1, 25.3])
  // 只要设备上报的合格读数：演练数据和待复核的点都不画
  assert.deepEqual(seriesPoints({ items: [{ ...ok, value: '1' }, { source_type: 'TEST_GENERATOR', quality: 'GOOD', value: '2' }, { source_type: 'DEVICE', quality: 'SUSPECT', value: '3' }] }), [1])
  const rows = deviceRows({ items: [{ device_id: 'd1', kind: 'GATEWAY', name: '一号盒子', data_status: 'OFFLINE', data_status_label: '离线', last_data_at: AGO_90_MIN }] }, NOW)
  assert.deepEqual(rows.map(r => [r.name, r.statusText, r.tone]), [['一号盒子', '离线', 'crit']])
  assert.match(rows[0].lastText, /^最后数据 /)
})

test('首页和详情卡片：地块土壤四项有中文名兜底', () => {
  const {unitView}=require('../miniprogram/services/overview')
  const v=unitView({telemetry:{state:'AVAILABLE',items:[41301,41302,41303,41304].map(metric_code=>({metric_code,value_text:'1',state:'AVAILABLE'}))}})
  assert.deepEqual(v.readings.map(r=>r.label),['土壤温度','土壤湿度','土壤电导率','土壤pH'])
})
