const assert=require('node:assert/strict'),test=require('node:test')
const {farm,page,deferred,failure}=require('./production-page-harness')
const {read,analysisView}=require('../miniprogram/services/water-analysis')

const OK = { status: 'OK', level: 'LOW', analyzed_at: '2026-11-27T07:00:00Z', fraction_text: '6.5%', conclusion: '结论', advice: '建议',
  limitation: '由水温、pH、溶氧推算，不是探头实测。', inputs: [{ label: '水温', value_text: '20.2 ℃', observed_at: '2026-11-27T07:00:00Z' }], fraction_hours: [],
  items: [
    { key: 'tan', label: '氨氮', unit: 'mg/L', grade: 'ROUGH', value_text: '0.2', low_text: '0.1', high_text: '0.4' },
    { key: 'no2', label: '亚硝酸盐', unit: 'mg/L', grade: 'ROUGH', value_text: '0.05', low_text: '0.01', high_text: '0.10' },
    { key: 'nh3', label: '有毒氨（非离子氨）', unit: 'mg/L', grade: 'ROUGH', value_text: '0.013', extra_text: '占氨氮 6.5%' },
    { key: 'tan_limit', label: '氨氮警戒线', unit: 'mg/L', grade: 'FIRM', value_text: '0.31' }] };
const NO_DATA = { status: 'NO_DATA', level: null, analyzed_at: '2026-11-28T02:35:00Z', limitation: OK.limitation, inputs: [], fraction_hours: [],
  items: OK.items.map(({ key, label, unit, grade }) => ({ key, label, unit, grade })) };

const pond={unit_id:'pond-a',name:'一号塘',unit_type:'POND',station_id:'station-a',group_id:'group-a'}
const flush=async()=>{for(let i=0;i<16;i++)await Promise.resolve()}
const overview=units=>({scope:'COMPANY',scope_label:'授权范围',business_date:'2026-11-27',generated_at:'2026-11-27T00:00:00Z',coverage:{selected_unit_count:units.length},modules:{},units:{items:units,has_more:false}})
const row={...pond,alerts:{state:'AVAILABLE',total:0,items:[]},telemetry:{state:'AVAILABLE',items:[]},production:{state:'AVAILABLE',active_cycle_count:1,today_feed_kg:null},photos:{state:'AVAILABLE',today_count:0}}
function setup(water,{permissions=['iot.telemetry.read'],unit=pond}={}){
 const h=farm(url=>url.startsWith('/overview?')?overview([{...row,...unit}]):url.endsWith('/water-analysis')?water():{items:[]})
 const boot={member:{permissions},units:[unit]};h.f.session.save('bootstrap',boot)
 const p=page('unit',h.f);p.onLoad({unit_id:unit.unit_id});return {h,p}
}
const waterCalls=h=>h.requests.filter(x=>x.path.endsWith('/water-analysis'))

test('analysisView：正常', () => {
  const v = analysisView(OK);
  assert.equal(v.ok, true); assert.equal(v.levelText, '低'); assert.equal(v.levelClass, 'is-low');
  assert.deepEqual(v.cells.map(c => [c.label, c.valueText, c.note]), [['氨氮', '0.2', '范围 0.1–0.4'], ['亚硝酸盐', '0.05', '范围 0.01–0.10']]);
  assert.deepEqual(v.cells.map(c => [c.key, c.unit]), [['tan', 'mg/L'], ['no2', 'mg/L']]);
  assert.deepEqual(v.rows.map(r => r.text), ['0.013 mg/L（占氨氮 6.5%）', '0.31 mg/L']);
  assert.deepEqual(v.rows.map(r => r.label), ['有毒氨（非离子氨）', '氨氮警戒线']);
  assert.equal(v.conclusion, '结论'); assert.equal(v.advice, '建议');
  assert.match(v.analyzedText, /^\d{2}:\d{2} 分析$/);
  assert.deepEqual(v.detail.table.map(r => r.gradeText), ['粗估', '粗估', '粗估', '较准', '较准']);
  assert.equal(v.detail.table.at(-1).label, '有毒氨占比'); assert.equal(v.detail.table.at(-1).valueText, '6.5%');
  assert.deepEqual(v.detail.inputs, [{ label: '水温', text: '20.2 ℃' }]);
  assert.equal(v.detail.limitation, OK.limitation);
  assert.equal(JSON.stringify(v).includes('估算'), false);
});
test('analysisView：中高等级与缺项', () => {
  assert.deepEqual([analysisView({ ...OK, level: 'MEDIUM' }), analysisView({ ...OK, level: 'HIGH' })].map(v => [v.levelText, v.levelClass]), [['中', 'is-medium'], ['高', 'is-high']]);
  const v = analysisView({ ...OK, advice: null, items: OK.items.filter(i => i.key === 'no2' || i.key === 'tan_limit') });
  assert.equal(v.advice, ''); assert.deepEqual(v.cells.map(c => c.key), ['no2']); assert.deepEqual(v.rows.map(r => r.text), ['0.31 mg/L']);
});
test('analysisView：暂无分析与坏结构', () => {
  const v = analysisView(NO_DATA);
  assert.equal(v.ok, false); assert.equal(v.levelText, ''); assert.equal(v.levelClass, '');
  assert.deepEqual(v.cells.map(c => [c.valueText, c.note]), [['—', '暂无分析'], ['—', '暂无分析']]);
  assert.deepEqual(v.rows.map(r => r.text), ['—', '—']);
  assert.equal(v.conclusion, ''); assert.equal(v.advice, '');
  assert.match(v.analyzedText, /^\d{2}:\d{2} 分析$/);
  for (const bad of [null, undefined, {}, { status: 'OK' }, { status: 'X', items: [] }, { status: 'OK', items: [] }, { status: 'X', items: OK.items }]) assert.equal(analysisView(bad), null);
});
test('read：按塘请求分析接口', async () => {
  const calls = [], f = { api: { get: path => { calls.push(path); return Promise.resolve({ water_analysis: OK }) } } };
  assert.deepEqual(await read(f, 'pond a'), { water_analysis: OK }); assert.deepEqual(calls, ['/units/pond%20a/water-analysis']);
});
test('塘口页：有权限的塘才请求，结果写入 waterAnalysis', async () => {
  const {h,p}=setup(()=>({water_analysis:OK}));await p.reload();await flush()
  assert.deepEqual(waterCalls(h).map(x=>x.path),['/units/pond-a/water-analysis']);assert.equal(p.data.waterAnalysis.cells.length,2);assert.equal(p.data.overviewUnit.unit_id,'pond-a')
  p.waterAnalysisDetail();assert.equal(h.routes.at(-1),'/pages/waterAnalysis/index?unit_id=pond-a')
});
test('塘口页：接口返回 null 时不显示卡片', async () => {
  const {p}=setup(()=>({water_analysis:null}));await p.reload();await flush();assert.equal(p.data.waterAnalysis,null)
});
test('塘口页：接口 404 或失败时不显示卡片、不报错，其余数据照常', async () => {
  for (const error of [failure('RESOURCE_NOT_FOUND',404),failure('SCOPE_FORBIDDEN',403),new Error('服务异常')]) {
   const {h,p}=setup(()=>Promise.reject(error));await p.reload();await flush()
   assert.equal(waterCalls(h).length,1);assert.equal(p.data.waterAnalysis,null);assert.equal(p.data.error,'');assert.equal(p.data.overviewError,'');assert.equal(p.data.overviewUnit.unit_id,'pond-a');assert.equal(p.data.unit.unit_id,'pond-a')
  }
});
test('塘口页：没有 iot.telemetry.read 或不是塘时不请求', async () => {
  for (const options of [{permissions:['iot.alerts.read']},{unit:{...pond,unit_type:'COOP'}}]) {
   const {h,p}=setup(()=>({water_analysis:OK}),options);await p.reload();await flush()
   assert.equal(waterCalls(h).length,0);assert.equal(p.data.waterAnalysis,null)
  }
});
test('塘口页：请求返回前页面已隐藏，结果不写入', async () => {
  const held=deferred(),{h,p}=setup(()=>held.promise);const pending=p.reload();await flush()
  assert.equal(waterCalls(h).length,1);p.onHide();held.resolve({water_analysis:OK});await pending;await flush();assert.equal(p.data.waterAnalysis,null)
});
test('塘口页：权限撤销后再次读取不再显示卡片', async () => {
  const {h,p}=setup(()=>({water_analysis:OK}));await p.reload();await flush();assert(p.data.waterAnalysis)
  h.f.session.save('bootstrap',{member:{permissions:['iot.alerts.read']},units:[pond]});await p.reload();await flush();assert.equal(p.data.waterAnalysis,null)
});
