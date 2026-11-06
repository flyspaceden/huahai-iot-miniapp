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

const moved=()=>source({gateway_id:'old-gateway',channel_id:'old-do',asset_id:'moved-probe'})
function historyReplies(h,current,sources){
 h.respond(url=>url.endsWith('/iot/snapshot')?{unit_id:unit.unit_id,station_id:unit.station_id,read_only:true,items:current}:
  url.includes('/iot/channels?')?catalog(sources):url.includes('/iot/series?')?
   series(JSON.parse(new URL(url,'https://local.invalid').searchParams.get('source')),'8.3'):{items:[]})
}

test('无当前读数仍可打开全塘24小时目录并选择已移出的旧来源，不改当前读数或作业塘',async()=>{
 const sources=[moved(),source({gateway_id:'another-old-gateway',channel_id:'temp',metric_code:41201,name:'水温'})]
 const h=setup(sources),work={unit_id:'work-pond',station_id:'work-base'};h.f.setUnit(work)
 historyReplies(h,[],sources);await h.p.reload();await h.p.viewHistory()
 assert.equal(h.p.data.channels.length,0);assert.equal(h.p.data.sources.length,2);assert.equal(h.p.data.sourceIndex,-1)
 assert.equal(h.p.data.selectedChannel,'');assert.equal(h.p.data.selectedChannelLabel,'本塘历史')
 assert(!h.requests.some(row=>row.path.includes('/iot/series?')))
 const directory=new URL(h.requests.at(-1).path,'https://local.invalid').searchParams
 assert.equal(directory.has('gateway_id'),false);assert.equal(directory.has('channel_id'),false)
 await h.p.sourceChanged(choose(0))
 const request=new URL(h.requests.at(-1).path,'https://local.invalid').searchParams
 assert.equal(request.get('gateway_id'),'old-gateway');assert.equal(request.get('channel_id'),'old-do')
 assert.equal(request.get('time_from'),directory.get('time_from'));assert.equal(request.get('time_to'),directory.get('time_to'))
 assert.equal(Date.parse(request.get('time_to'))-Date.parse(request.get('time_from')),24*3600000)
 assert.equal(h.p.data.points[0].value,'8.3');assert.equal(h.p.data.channels.length,0)
 assert.deepEqual(h.p.data.snapshot.items,[]);assert.deepEqual(h.f.selectedUnit(),work)
 assert(h.requests.every(row=>row.method==='GET'));assert.equal(h.f.queue.list().length,0)
})

test('有当前通道时点卡继续窄查，独立入口仍能查不在snapshot中的已移出来源',async()=>{
 const current={...source(),value:'4.2',observed_at:last},sources=[source(),moved()],h=setup(sources)
 historyReplies(h,[current],sources);await h.p.reload();await h.p.trend(click())
 const narrow=new URL(h.requests.find(row=>row.path.includes('/iot/channels?')).path,'https://local.invalid').searchParams
 assert.equal(narrow.get('gateway_id'),'gateway');assert.equal(narrow.get('channel_id'),'do')
 assert.equal(h.p.data.sources.length,1)
 const before=JSON.stringify(h.p.data.channels)
 await h.p.viewHistory();assert.equal(h.p.data.sources.length,2);assert.equal(h.p.data.sourceIndex,-1)
 await h.p.sourceChanged(choose(1))
 assert.equal(h.p.data.sources[1].gateway_id,'old-gateway');assert.equal(h.p.data.points[0].gateway_id,'old-gateway')
 assert.equal(JSON.stringify(h.p.data.channels),before);assert.equal(h.p.data.snapshot.items[0].value,'4.2')
})

test('独立历史入口保留空目录、错误和全塘重试，不依赖snapshot成功',async()=>{
 const h=setup([])
 h.respond(url=>{if(url.endsWith('/iot/snapshot'))throw failure('SERVICE_UNAVAILABLE',503);return catalog([])})
 await h.p.reload();assert(h.p.data.error);await h.p.viewHistory()
 assert.equal(h.p.data.sources.length,0);assert.equal(h.p.data.points.length,0)
 assert.equal(h.p.data.selectedChannelLabel,'本塘历史');assert.equal(h.p.data.sourcesLoading,false)
 h.respond(()=>{throw failure('READ_UNAVAILABLE',503)});await h.p.viewHistory()
 assert(h.p.data.trendError);assert.equal(h.p.data.unit.unit_id,unit.unit_id)
 historyReplies(h,[],[moved()]);await h.p.retryTrend()
 assert.equal(h.p.data.trendError,'');assert.equal(h.p.data.points[0].gateway_id,'old-gateway')
 assert(h.requests.filter(row=>row.path.includes('/iot/channels?')).every(row=>!new URL(row.path,'https://local.invalid').searchParams.has('gateway_id')))
})

test('仅监测权限冷进入且snapshot没有通道或基地，目录补齐原塘上下文',async()=>{
 const h=setup([moved()]),boot={member:{permissions:['iot.telemetry.read']},units:[],business_timezones:{'base-a':'Asia/Shanghai'}}
 h.f.session.save('bootstrap',boot);h.f.session.save('directory',{units:[],stations:[]})
 h.respond(url=>url.endsWith('/iot/snapshot')?{items:[]}:url.includes('/iot/channels?')?catalog([moved()]):series(moved()))
 await h.p.reload();assert.equal(h.p.data.unit.station_id,undefined)
 await h.p.viewHistory()
 assert.equal(h.p.data.unit.station_id,unit.station_id);assert.equal(h.p.data.points.length,1)
 assert.equal(h.p.data.points[0].observedTime.time_basis,'基地时间 · 北京时间')
 assert.deepEqual(h.f.session.load('bootstrap'),boot)
})

test('全塘和当前通道目录异步互切只接收最后一次请求',async()=>{
 for(const allFirst of [true,false]){
  const sources=[source(),moved()],h=setup(sources),held=deferred();await h.p.reload()
  h.respond(()=>held.promise)
  const pending=allFirst?h.p.viewHistory():h.p.trend(click());await flush()
  historyReplies(h,[source()],sources)
  if(allFirst)await h.p.trend(click());else await h.p.viewHistory()
  const state=JSON.stringify({sources:h.p.data.sources,points:h.p.data.points,selected:h.p.data.selectedChannel})
  held.resolve(catalog(sources));await pending
  assert.equal(JSON.stringify({sources:h.p.data.sources,points:h.p.data.points,selected:h.p.data.selectedChannel}),state)
  assert.equal(h.p.data.sources.length,allFirst?1:2)
 }
})

test('全塘历史切公司、切塘、重读或隐藏后丢弃迟到目录和趋势',async()=>{
 for(const stage of ['catalog','series'])for(const change of ['company','unit','reload','hide']){
  const sources=[source(),moved()],h=setup(sources),held=deferred();historyReplies(h,[],sources);await h.p.reload()
  if(stage==='series')await h.p.viewHistory()
  h.respond(()=>held.promise)
  const pending=stage==='catalog'?h.p.viewHistory():h.p.sourceChanged(choose(1));await flush()
  if(change==='company')h.f.session.select({}, {organization_id:'company-b'})
  else if(change==='unit')h.p.setData({unit:{...unit,unit_id:'pond-b'}})
  else if(change==='reload'){h.respond(()=>({items:[]}));await h.p.reload()}
  else h.p.onHide()
  h.p.setData({sources:[{label:'新资料'}],points:[{value:'新读数'}]})
  held.resolve(stage==='catalog'?catalog(sources):series(sources[1]));await pending
  assert.equal(h.p.data.sources[0].label,'新资料',stage+' '+change)
  assert.equal(h.p.data.points[0].value,'新读数',stage+' '+change)
 }
})

test('全塘历史当前401403及明确资源404清理，普通目录404保留上下文供重试',async()=>{
 for(const stage of ['catalog','series'])for(const status of [401,403,404]){
  const sources=[source(),moved()],h=setup(sources);historyReplies(h,[],sources);await h.p.reload()
  if(stage==='series')await h.p.viewHistory()
  h.respond(()=>{throw failure(status===401?'AUTH_REQUIRED':status===403?'SCOPE_FORBIDDEN':'RESOURCE_NOT_FOUND',status)})
  await(stage==='catalog'?h.p.viewHistory():h.p.sourceChanged(choose(0)))
  assert.equal(h.p.data.unit,null);assert.equal(h.p.data.sources.length,0);assert.equal(h.p.data.points.length,0)
  assert.equal(h.p.data.selectedChannelLabel,'');assert.equal(h.p.data.sourcesLoading,false);assert.equal(h.p.data.trendLoading,false)
 }
 const h=setup([]);await h.p.reload();h.respond(()=>{throw failure('ENDPOINT_MISSING',404)})
 await h.p.viewHistory();assert.equal(h.p.data.unit.unit_id,unit.unit_id);assert(h.p.data.trendError)
 const denied=setup([]);denied.respond(()=>{throw failure('RESOURCE_NOT_FOUND',404)});await denied.p.reload()
 const before=denied.requests.length;await denied.p.viewHistory();assert.equal(denied.p.data.unit,null);assert.equal(denied.requests.length,before)
 const forbidden=setup([]);await forbidden.p.reload();forbidden.permissions([])
 const count=forbidden.requests.length;await forbidden.p.viewHistory();assert.equal(forbidden.requests.length,count);assert.equal(forbidden.p.data.unit,null)
})

test('全塘历史入口不在当前通道循环内且沿用来源选择和原有状态',()=>{
 const html=fs.readFileSync(require.resolve('../miniprogram/pages/alertResources/index.wxml'),'utf8')
 const button=html.match(/<button\b[^>]*bindtap="viewHistory"[^>]*>查看24小时历史<\/button>/)[0]
 assert(!button.includes('channels.length'));assert(!button.includes('wx:for'));assert(button.includes('iot.telemetry.read'))
 assert(html.includes('wx:if="{{selectedChannelLabel}}" id="monitor-history-trend"'))
 assert(html.includes('title="选择历史来源"'));assert(html.includes('最近24小时没有可用历史来源'))
})

test('实时和全塘历史优先展示已登记指标名，短编号不改变精确查询',async()=>{
 const selected=source({channel_id:'83de32f1-097b-47c6-b8ba-63cfeee97b7a',name:'现场溶解氧',metric_code:42901})
 const h=setup([selected]);historyReplies(h,[{...selected,metric_name:selected.name,value:'4.2',observed_at:last}],[selected])
 await h.p.reload();assert.equal(h.p.data.channels[0].metricLabel,'现场溶解氧')
 await h.p.viewHistory()
 assert.match(h.p.data.sources[0].label,/^现场溶解氧（mg\/L） · 盒子 .* \/ 通道 e97b7a/)
 assert(!h.p.data.sources[0].label.includes(selected.channel_id))
 assert.equal(h.p.data.points[0].channel_id,selected.channel_id)
})

test('塘口工作页直接打开监测、建议、参考和来源时均携带所查看的塘',()=>{
 const h=setup(),p=page('unit',h.f)
 h.f.setUnit({unit_id:'different-work-pond'})
 p.setData({unit})
 const html=fs.readFileSync(require.resolve('../miniprogram/pages/unit/index.wxml'),'utf8')
 const routes=[['alertResources','view','monitor'],['alertResources','view','advice'],
  ['alertResources','view','reference'],['pondStandards','mode','sources']]
 for(const [path,field,value] of routes){
  const url='/pages/'+path+'/index'
  assert(html.includes('data-url="'+url+'" data-'+field+'="'+value+'" bindtap="go"'))
  p.go({currentTarget:{dataset:{url,[field]:value}}})
  const result=new URL(h.routes.at(-1),'https://local.invalid')
  assert.equal(result.pathname,url);assert.equal(result.searchParams.get(field),value)
  assert.equal(result.searchParams.get('unit_id'),unit.unit_id)
 }
})

test('来源简称相同时仍按实际指标编号区分，避免用户选错曲线',async()=>{
 const sources=[source(),source({metric_code:42901})],h=setup(sources)
 await h.p.reload();await h.p.viewHistory()
 assert.match(h.p.data.sources[0].label,/指标 41206$/)
 assert.match(h.p.data.sources[1].label,/指标 42901$/)
 h.respond(()=>series(sources[1]));await h.p.sourceChanged(choose(1))
 assert.equal(h.p.data.points[0].metric_code,42901)
})
