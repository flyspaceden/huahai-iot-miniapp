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
