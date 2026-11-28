const assert=require('node:assert/strict'),test=require('node:test')
const {farm,page,deferred,failure,offline}=require('./production-page-harness')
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
const sameDay=at=>{const d=new Date(at);return new Date(d.getFullYear(),d.getMonth(),d.getDate(),23,59)}
const waterCalls=h=>h.requests.filter(x=>x.path.endsWith('/water-analysis'))

test('analysisView：正常', () => {
  const v = analysisView(OK, sameDay(OK.analyzed_at));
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
  const v = analysisView(NO_DATA, sameDay(NO_DATA.analyzed_at));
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
test('analysisView：不是今天的分析显示日期', () => {
  const d = new Date(OK.analyzed_at), two = n => String(n).padStart(2, '0'), hm = two(d.getHours()) + ':' + two(d.getMinutes())
  assert.equal(analysisView(OK, new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 1)).analyzedText, two(d.getMonth() + 1) + '-' + two(d.getDate()) + ' ' + hm + ' 分析')
  assert.equal(analysisView(OK, new Date(d.getFullYear() + 1, d.getMonth(), d.getDate(), 12)).analyzedText, two(d.getMonth() + 1) + '-' + two(d.getDate()) + ' ' + hm + ' 分析')
  assert.equal(analysisView(OK, sameDay(OK.analyzed_at)).analyzedText, hm + ' 分析')
});
test('analysisView：接口没带 limitation 时用固定句兜底', () => {
  const fixed = '由水温、pH、溶氧推算，不是探头实测。倒藻、连续阴雨、刚换水时误差会变大；用药、换水前请以化验为准。AI 分析结果不触发预警。'
  assert.equal(analysisView({ ...OK, limitation: undefined }).detail.limitation, fixed)
  assert.equal(analysisView({ ...NO_DATA, limitation: '' }).detail.limitation, fixed)
  assert.equal(analysisView(OK).detail.limitation, OK.limitation)
});
test('依据页：首帧为读取中，不闪空状态', () => {
  const h=farm(()=>({items:[]})),p=page('waterAnalysis',h.f);assert.equal(p.data.loading,true);assert.equal(p.data.view,null)
});
function detailPage(water,{permissions=['iot.telemetry.read'],unit=pond}={}){
 const h=farm(url=>url.endsWith('/water-analysis')?water():{items:[]})
 h.f.session.save('bootstrap',{member:{permissions},units:[unit]})
 const p=page('waterAnalysis',h.f);p.onLoad({unit_id:unit.unit_id});return {h,p}
}
test('依据页：加载后显示结果表、用到的读数和限制说明', async () => {
  const {h,p}=detailPage(()=>({water_analysis:OK}));await p.onShow();await flush()
  assert.deepEqual(waterCalls(h).map(x=>x.path),['/units/pond-a/water-analysis'])
  assert.equal(p.data.view.detail.table.length,5);assert.match(p.data.view.detail.limitation,/不是探头实测/)
  assert.deepEqual(p.data.view.detail.inputs,[{label:'水温',text:'20.2 ℃'}]);assert.equal(p.data.unitName,'一号塘')
  assert.equal(p.data.loading,false);assert.equal(p.data.error,'');assert.equal(p.data.offline,false)
});
test('依据页：没有分析时显示空状态', async () => {
  const {p}=detailPage(()=>({water_analysis:null}));await p.onShow();await flush()
  assert.equal(p.data.view,null);assert.equal(p.data.error,'');assert.equal(p.data.loading,false)
});
test('依据页：读取失败显示错误，离线标记离线；返回前已隐藏不写入', async () => {
  let {p}=detailPage(()=>Promise.reject(new Error('服务异常')));await p.onShow();await flush()
  assert.equal(p.data.view,null);assert.equal(p.data.error,'服务异常');assert.equal(p.data.offline,false)
  ;({p}=detailPage(()=>Promise.reject(offline())));await p.onShow();await flush();assert.equal(p.data.offline,true);assert(p.data.error)
  ;({p}=detailPage(()=>Promise.reject(failure('SCOPE_FORBIDDEN',403))));await p.onShow();await flush();assert.equal(p.data.view,null);assert(p.data.error)
  const held=deferred(),r=detailPage(()=>held.promise),pending=r.p.onShow();await flush();r.p.onHide();held.resolve({water_analysis:OK});await pending;await flush();assert.equal(r.p.data.view,null)
});
test('依据页：已在 app.json 登记且四个文件齐全', () => {
  const fs=require('node:fs'),path=require('node:path'),root=path.join(__dirname,'../miniprogram')
  assert(JSON.parse(fs.readFileSync(path.join(root,'app.json'),'utf8')).pages.includes('pages/waterAnalysis/index'))
  for (const ext of ['js','json','wxml','wxss']) assert(fs.existsSync(path.join(root,'pages/waterAnalysis/index.'+ext)),ext)
  const wxml=fs.readFileSync(path.join(root,'pages/waterAnalysis/index.wxml'),'utf8')
  for (const s of ['夜里溶氧掉得快慢，反映塘里每天新产生多少氨氮；白天溶氧涨多少，反映藻类吃掉多少。','有毒氨占比和警戒线由 pH、水温直接算出，按《渔业水质标准》非离子氨 0.02 mg/L 换算。','盐度能减轻亚硝酸盐毒性。','这口塘暂时没有 AI 分析','view.detail.limitation']) assert(wxml.includes(s),s)
  assert.equal(/估算/.test(wxml+fs.readFileSync(path.join(root,'pages/waterAnalysis/index.json'),'utf8')),false)
});
