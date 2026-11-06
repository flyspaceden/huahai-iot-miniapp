// 真实Page/服务+内存wx；不访问微信、HTTP、设备或数据库。
const assert=require('node:assert/strict'),test=require('node:test'),fs=require('node:fs')
const {farm,page,deferred,failure}=require('./production-page-harness')
const unit={unit_id:'pond-a',station_id:'base-a',name:'一号塘'}
const first='2026-11-05T00:00:00Z',last='2026-11-05T01:00:00Z'
const source=(extra={})=>({gateway_id:'gateway',channel_id:'do',point_id:'point',metric_code:41206,
 physical_asset_id:null,asset_id:'old-probe',unit:'mg/L',name:'溶解氧',read_only:true,
 first_observed_at:first,last_observed_at:last,...extra})
const catalog=items=>({unit_id:unit.unit_id,station_id:unit.station_id,read_only:true,complete:true,items})
const series=(selected,value='4.2')=>({unit_id:unit.unit_id,station_id:unit.station_id,read_only:true,
 sampling:'LAST_OBSERVATION_PER_BUCKET',items:[{...selected,value,observed_at:last}]})
const click=()=>({currentTarget:{dataset:{channel:'gateway:do'}}})
const choose=index=>({detail:{value:index}})
const flush=async()=>{for(let i=0;i<16;i++)await Promise.resolve()}

function setup(sources=[source(),source({physical_asset_id:'physical',asset_id:'new-probe'})]){
 const h=farm(url=>url.endsWith('/iot/snapshot')?{items:[{...sources[0]||source(),value:'4.2',observed_at:last}]}:
  url.includes('/iot/channels?')?catalog(sources):url.includes('/iot/series?')?series(sources[0]):{items:[]})
 h.f.session.save('bootstrap',{member:{permissions:['iot.telemetry.read']},units:[unit],business_timezones:{'base-a':'Asia/Shanghai'}})
 h.f.setUnit(unit)
 const p=page('alertResources',h.f);p.onLoad({unit_id:unit.unit_id})
 return{...h,p,sources}
}

test('同网关通道的多来源不取首项，显式选择分别查询，目录与趋势使用同一24小时',async()=>{
 const h=setup();await h.p.reload();await h.p.trend(click())
 assert.equal(h.p.data.sources.length,2);assert.equal(h.p.data.sourceIndex,-1)
 assert(!h.requests.some(row=>row.path.includes('/iot/series?')))
 for(let index=0;index<2;index++){
  h.respond(()=>series(h.sources[index],String(index)))
  await h.p.sourceChanged(choose(index))
  const request=h.requests.at(-1),q=new URL(request.path,'https://local.invalid').searchParams
  const exact=JSON.parse(q.get('source'))
  assert.equal(exact.physical_asset_id,index===0?null:'physical')
  assert.equal(exact.asset_id,h.sources[index].asset_id)
  assert.equal(exact.point_id,'point');assert.equal(exact.metric_code,41206)
  assert.equal(exact.unit,'mg/L');assert.equal(q.get('buckets'),'48')
  const dir=new URL(h.requests.find(row=>row.path.includes('/iot/channels?')).path,'https://local.invalid').searchParams
  assert.equal(dir.get('gateway_id'),'gateway');assert.equal(dir.get('channel_id'),'do')
  assert.equal(q.get('time_from'),dir.get('time_from'));assert.equal(q.get('time_to'),dir.get('time_to'))
  assert.equal(Date.parse(q.get('time_to'))-Date.parse(q.get('time_from')),24*3600000)
  assert.equal(h.p.data.points.length,1);assert.equal(h.p.data.points[0].value,String(index))
 }
 assert(h.requests.every(row=>row.method==='GET'));assert.equal(h.f.queue.list().length,0)
})

test('空资产与空单位通过JSON原样传输，不变成字符串null或漏字段',async()=>{
 for(const value of [null,'','null']){
  const selected=source({point_id:null,asset_id:value,unit:value}),h=setup([selected]);await h.p.reload();await h.p.trend(click())
  const q=new URL(h.requests.at(-1).path,'https://local.invalid').searchParams,exact=JSON.parse(q.get('source'))
  assert.equal(exact.point_id,null);assert.equal(exact.asset_id,value);assert.equal(exact.unit,value);assert.equal(exact.physical_asset_id,null)
  assert.deepEqual(Object.keys(exact).sort(),['asset_id','channel_id','gateway_id','metric_code','physical_asset_id','point_id','unit'])
  assert.equal(h.p.data.points.length,1);assert(h.p.data.sources[0].label.includes('未登记实物'))
 }
})

test('单一来源自动读取，空目录不发series也不伪造缺测零值',async()=>{
 for(const sources of [[source()],[]]){
  const h=setup(sources);await h.p.reload();await h.p.trend(click())
  assert.equal(h.p.data.sourcesLoading,false);assert.equal(h.p.data.trendLoading,false)
  assert.equal(h.requests.filter(row=>row.path.includes('/iot/series?')).length,sources.length)
  assert.equal(h.p.data.points.length,sources.length);assert.equal(h.p.data.trendError,'')
 }
})

test('仅监测权限的冷深链从授权snapshot或目录补齐基地，不依赖本地结构目录',async()=>{
 for(const snapshotContext of [true,false]){
  const selected=source(),h=setup([selected]),boot={member:{permissions:['iot.telemetry.read']},units:[],business_timezones:{'base-a':'Asia/Shanghai'}}
  h.f.session.save('bootstrap',boot);h.f.session.save('directory',{units:[],stations:[]})
  const work={unit_id:'work-pond',station_id:'work-base'};h.f.setUnit(work)
  h.respond(url=>url.endsWith('/iot/snapshot')?{...(snapshotContext?{unit_id:unit.unit_id,station_id:unit.station_id,read_only:true}:{}),items:[{...selected,value:'4.2',observed_at:last}]}:
   url.includes('/iot/channels?')?catalog([selected]):url.includes('/iot/series?')?series(selected):{items:[]})
  await h.p.reload()
  assert.equal(h.p.data.unit.station_id,snapshotContext?unit.station_id:undefined)
  await h.p.trend(click())
  assert.equal(h.p.data.unit.station_id,unit.station_id);assert.equal(h.p.data.sources.length,1)
  assert.equal(h.p.data.points.length,1);assert.equal(h.p.data.points[0].observedTime.time_basis,'基地时间 · 北京时间')
  assert.equal(h.p.data.trendError,'');assert.equal(h.requests.filter(row=>row.path.includes('/iot/series?')).length,1)
  assert(h.requests.every(row=>row.method==='GET'&&/\/iot\/(snapshot|channels|series)/.test(row.path)))
  assert.deepEqual(h.f.session.load('bootstrap'),boot);assert.deepEqual(h.f.selectedUnit(),work)
 }
})

test('授权响应补齐上下文仍拒绝错塘、已知基地冲突及后续目录series换基地',async()=>{
 for(const patch of [{unit_id:'other-pond'},{station_id:'other-base'},{read_only:false}]){
  const h=setup([source()]);h.respond(()=>({...catalog([source()]),...patch}))
  await h.p.reload();assert.equal(h.p.data.channels.length,0);assert.match(h.p.data.error,/不匹配/)
 }
 for(const stage of ['catalog','series']){
  const h=setup([source()]);h.respond(url=>url.endsWith('/iot/snapshot')?{...catalog([source()]),items:[{...source(),value:'4.2',observed_at:last}]}:
   url.includes('/iot/channels?')?{...catalog([source()]),...(stage==='catalog'?{station_id:'other-base'}:{})}:
   {...series(source()),station_id:'other-base'})
  await h.p.reload();await h.p.trend(click())
  assert.match(h.p.data.trendError,/不匹配/);assert.equal(h.p.data.points.length,0)
  assert.equal(h.p.data.unit.station_id,unit.station_id)
 }
})

test('快速切来源后迟到结果不得覆盖，切换期间清旧曲线',async()=>{
 const h=setup(),old=deferred();await h.p.reload();await h.p.trend(click())
 h.respond(()=>old.promise);const pending=h.p.sourceChanged(choose(0));await flush()
 assert.equal(h.p.data.trendLoading,true);assert.equal(h.p.data.points.length,0)
 h.respond(()=>series(h.sources[1],'9'));await h.p.sourceChanged(choose(1))
 old.resolve(series(h.sources[0],'1'));await pending
 assert.equal(h.p.data.sourceIndex,1);assert.equal(h.p.data.points[0].value,'9');assert.equal(h.p.data.trendLoading,false)
})

test('切公司、塘、重读或隐藏后迟到目录/趋势不复活旧资料',async()=>{
 for(const stage of ['catalog','series'])for(const change of ['company','unit','reload','hide']){
  const h=setup(),old=deferred();await h.p.reload()
  if(stage==='series')await h.p.trend(click())
  h.respond(()=>old.promise)
  const pending=stage==='catalog'?h.p.trend(click()):h.p.sourceChanged(choose(0));await flush()
  if(change==='company')h.f.session.select({}, {organization_id:'company-b'})
  else if(change==='unit')h.p.setData({unit:{...unit,unit_id:'pond-b'}})
  else if(change==='reload'){h.respond(()=>({items:[]}));await h.p.reload()}
  else h.p.onHide()
  h.p.setData({sources:[{label:'新资料'}],points:[{value:'新读数'}]})
  old.resolve(stage==='catalog'?catalog(h.sources):series(h.sources[0]));await pending
  assert.equal(h.p.data.sources[0].label,'新资料',stage+' '+change)
  assert.equal(h.p.data.points[0].value,'新读数',stage+' '+change)
 }
})

test('当前401/403清目录、来源选择和曲线；无查看权限不发目录请求',async()=>{
 for(const stage of ['catalog','series'])for(const status of [401,403]){
  const h=setup();await h.p.reload();if(stage==='series')await h.p.trend(click())
  h.respond(()=>{throw failure(status===401?'AUTH_REQUIRED':'SCOPE_FORBIDDEN',status)})
  await(stage==='catalog'?h.p.trend(click()):h.p.sourceChanged(choose(0)))
  assert.equal(h.p.data.unit,null);assert.equal(h.p.data.sources.length,0);assert.equal(h.p.data.points.length,0)
  assert.equal(h.p.data.sourceIndex,-1);assert.equal(h.p.data.trendLoading,false)
 }
 const h=setup();await h.p.reload();h.permissions([]);const before=h.requests.length;await h.p.trend(click())
 assert.equal(h.requests.length,before);assert.equal(h.p.data.unit,null)
})

test('目录不完整/重复/外塘拒绝，返回别的来源不显示，空结果保留空状态',async()=>{
 for(const bad of [{...catalog([source()]),complete:false},{...catalog([source()]),unit_id:'other'},catalog([source(),source()]),catalog([{...source(),physical_asset_id:undefined}])]){
  const h=setup();await h.p.reload();h.respond(()=>bad);await h.p.trend(click())
  assert.match(h.p.data.trendError,/未完整|不匹配/);assert.equal(h.p.data.sources.length,0)
 }
 const h=setup();await h.p.reload();await h.p.trend(click())
 h.respond(()=>series(h.sources[1]));await h.p.sourceChanged(choose(0))
 assert.match(h.p.data.trendError,/来源不匹配/);assert.equal(h.p.data.points.length,0)
 h.respond(()=>({...series(h.sources[0]),items:[]}));await h.p.sourceChanged(choose(0))
 assert.equal(h.p.data.trendLoaded,true);assert.equal(h.p.data.points.length,0);assert.equal(h.p.data.trendError,'')
})

test('来源选择复用大字号控件并具备加载空错误状态，不增加时间选择器',()=>{
 const config=require('../miniprogram/pages/alertResources/index.json')
 assert.equal(config.usingComponents['large-selector'],'/components/large-selector/index')
 const html=fs.readFileSync(require.resolve('../miniprogram/pages/alertResources/index.wxml'),'utf8')
 const selector=html.match(/<large-selector\b(?:"[^"]*"|[^">])*>/)[0]
 assert(selector.includes('title="选择历史来源"'));assert(selector.includes('bindchange="sourceChanged"'))
 for(const text of ['正在读取历史来源','正在读取趋势','最近24小时没有可用历史来源','重新读取来源'])assert(html.includes(text))
 assert(!html.includes('<picker'));assert(!html.includes('<date-only-picker'));assert(!html.includes('<time-only-picker'))
})

test('点击读数在渲染后滚到趋势，切公司/塘/离页后的旧回调不滚动',async()=>{
 const previous=global.wx
 try{
  for(const change of ['current','company','unit','hide']){
   const h=setup(),held=deferred(),scrolls=[];await h.p.reload()
   global.wx={pageScrollTo:value=>scrolls.push(value)}
   const apply=h.p.setData;let rendered
   h.p.setData=(values,callback)=>{apply(values);if(callback)rendered=callback}
   h.respond(()=>held.promise);const pending=h.p.trend(click());await flush()
   assert.equal(scrolls.length,0);assert.equal(typeof rendered,'function')
   if(change==='company')h.f.session.select({}, {organization_id:'company-b'})
   else if(change==='unit')h.p.setData({unit:{...unit,unit_id:'pond-b'}})
   else if(change==='hide')h.p.onHide()
   rendered()
   assert.equal(scrolls.length,change==='current'?1:0,change)
   if(change==='current')assert.equal(scrolls[0].selector,'#monitor-history-trend')
   held.resolve(catalog(h.sources));await pending
  }
  const html=fs.readFileSync(require.resolve('../miniprogram/pages/alertResources/index.wxml'),'utf8')
  assert(html.includes('id="monitor-history-trend"'))
 }finally{if(previous===undefined)delete global.wx;else global.wx=previous}
})
