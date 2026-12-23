const assert=require('node:assert/strict'),test=require('node:test'),fs=require('node:fs')
const {farm,page,deferred,failure,offline}=require('./production-page-harness')
const {unitView,overviewView}=require('../miniprogram/services/overview')
const unit={unit_id:'pond-a',name:'一号塘',station_id:'station-a',group_id:'group-a'},other={...unit,unit_id:'pond-b',name:'二号塘'}
const alert={state:'AVAILABLE',total:0,items:[]},forbidden={state:'FORBIDDEN'},row={...unit,alerts:alert,telemetry:{state:'AVAILABLE',items:[]},production:{state:'AVAILABLE',active_cycle_count:1,today_feed_kg:null},photos:{state:'AVAILABLE',today_count:0}}
const overview=(scope='COMPANY',units=[row])=>({scope,scope_label:'授权范围',business_date:'2026-10-16',generated_at:'2026-10-16T00:00:00Z',coverage:{selected_unit_count:units.length},modules:{alerts:alert,telemetry:{state:'NO_DATA'},production:{state:'AVAILABLE',today_feed_kg:null},photos:forbidden,review:forbidden,inventory:forbidden},units:{items:units,has_more:false}})
function setup(handler){const boot={member:{permissions:['production.read','iot.telemetry.read','iot.alerts.read']},units:[unit,other],stations:[{station_id:'station-a',name:'甲基地'}]},h=farm((url,method,body)=>url==='/bootstrap'?boot:url.startsWith('/overview?')?url.includes('sort=name')?overview('COMPANY',[row,{...row,...other}]):overview():handler?handler(url,method,body):{items:[]});h.f.session.save('bootstrap',boot);return h}
const flush=async()=>{for(let i=0;i<16;i++)await Promise.resolve()}
const scope=value=>({currentTarget:{dataset:{scope:value}}})

test('本人记录差异的零值保留且明确范围，不能标成公司全部差异',()=>{
 const response=overview();response.modules.review={state:'AVAILABLE',discrepancy_count:0,pending_count:null,visibility_scope:'OWN_RECORDS'}
 const value=overviewView(response);assert.equal(value.modules.review.visibility_scope,'OWN_RECORDS');assert.equal(value.modules.review.discrepancy_count,0)
 const source=fs.readFileSync(require('node:path').join(__dirname,'../miniprogram/pages/home/index.wxml'),'utf8');assert.match(source,/visibility_scope==='OWN_RECORDS'\?'本人记录差异':'账实差异'/)
})

test('同指标多个探头分开；未知/过期读数、质量和标定不伪装正常',()=>{
 const r=unitView({...row,telemetry:{state:'AVAILABLE',items:[{metric_code:41206,gateway_id:'g1',channel_id:'c',value_text:'4.1',state:'AVAILABLE',observed_at:'2026-10-16T01:00:00Z',quality:'SUSPECT',calibration_state:'UNVERIFIED'},{metric_code:41206,gateway_id:'g2',channel_id:'c',value_text:'6.5',state:'STALE',observed_at:'2026-10-15T01:00:00Z'},{metric_code:41207,value_text:null,state:'NOT_CONFIGURED'}]}})
 assert.equal(r.readings.length,3);assert.equal(r.readings[0].valueText,'4.1');assert.equal(r.readings[1].valueText,'6.5');assert.notEqual(r.readings[0].key,r.readings[1].key);assert.equal(r.readings[1].stateText,'未更新');assert.equal(r.readings[2].valueText,'未接入');assert.match(r.readings[0].qualityText,/待复核/);assert.match(r.readings[0].calibrationText,/待核验/);assert.equal(r.readings[0].timeText,'2026-10-16 09:00');assert.equal(r.feedText,'今日暂无投喂登记')
 const v=overviewView(overview());assert.equal(v.modules.alerts.label,'本范围暂无进行中预警');assert.deepEqual(v.issues,[{name:'监测',text:'暂无数据'}]);assert.equal(v.modules.photos.state,'FORBIDDEN')
})

test('默认公司总览，负责与关注独立请求，账号公司隔离记忆且不补目录清单',async()=>{
 const h=setup(),p=page('home',h.f);await p.reload();assert.equal(p.data.scopeMode,'COMPANY');await p.scope(scope('RESPONSIBLE'));assert.equal(p.data.scopeMode,'RESPONSIBLE');assert.equal(h.f.session.load('overview-scope'),'RESPONSIBLE');assert(h.requests.some(x=>x.path.includes('scope=RESPONSIBLE')));h.f.session.select({}, {organization_id:'company-b',name:'B公司'});await p.reload();assert.equal(p.data.scopeMode,'COMPANY');h.f.session.select({}, {organization_id:'company-a',name:'A公司'});await p.reload();assert.equal(p.data.scopeMode,'RESPONSIBLE');h.respond(url=>url==='/bootstrap'?{member:{permissions:[]},units:[unit,other]}:overview('RESPONSIBLE',[]));await p.reload();assert.equal(p.data.units.items.length,0)
})

test('切模式、公司和隐藏页面时迟到概览不能覆盖；请求失败清旧值不造零',async()=>{
 const h=setup(),p=page('home',h.f),old=deferred();h.respond(url=>url==='/bootstrap'?{member:{permissions:[]},units:[unit]}:old.promise);const first=p.reload();await flush();h.respond(url=>url==='/bootstrap'?{member:{permissions:[]}}:overview('FOLLOWING',[]));await p.scope(scope('FOLLOWING'));old.resolve(overview('COMPANY'));await first;assert.equal(p.data.overview.scope,'FOLLOWING');assert.equal(p.data.units.items.length,0)
 const delayed=deferred();h.respond(()=>delayed.promise);const pending=p.loadUnits();p.onHide();delayed.resolve(overview());await pending;assert.equal(p.data.overview.scope,'FOLLOWING');assert.equal(p.data.units.items.length,0)
 p.hidden=false;h.respond(()=>{throw new Error('暂时离线')});await p.loadUnits();assert.equal(p.data.overview,null);assert.equal(p.data.units.foot.state,'error');assert.match(p.data.units.foot.text,/离线/)
})

test('个人关注仅PUT本人清单带版本；失败保留草稿，不改变当前作业单元/负责范围',async()=>{
 const h=setup((url,method,body)=>url==='/me/follows'?method==='GET'?{version:3,unit_ids:['pond-a']}:{version:4,unit_ids:body.unit_ids}:{items:[]}),p=page('home',h.f);h.f.setUnit(unit);await p.reload();await p.editFollows();assert.equal(p.data.followVersion,3);assert.equal(p.data.picks.items.length,2);p.follows({detail:{value:['pond-b']}});await p.saveFollows();const write=h.requests.find(x=>x.method==='PUT');assert.equal(write.path,'/me/follows');assert.equal(write.body.expected_version,3);assert.deepEqual(write.body.unit_ids,['pond-b']);assert(write.body.client_command_id);assert.equal(h.f.selectedUnit().unit_id,'pond-a');assert.equal(h.requests.filter(x=>x.method!=='GET').length,1)
 await p.editFollows();p.follows({detail:{value:['pond-b']}});h.respond(()=>{throw new Error('网络断开')});await p.saveFollows();assert.deepEqual(p.data.followDraft,['pond-b']);assert.equal(p.data.followOpen,true);assert.match(p.data.followError,/断开/);assert.equal(h.f.queue.list().length,0)
})

test('概览钻塘/传感器/照片不悄悄改作业对象；只监测身份不被生产失败挡住',async()=>{
 const h=setup(),home=page('home',h.f);h.f.setUnit(other);home.openUnit({detail:{unit_id:'pond-a'}});home.monitor({detail:{unit_id:'pond-a',gateway_id:'g1',channel_id:'c1'}});home.unitPhotos({detail:{unit_id:'pond-a'}});assert.equal(h.f.selectedUnit().unit_id,'pond-b');assert(h.routes[0].includes('unit_id=pond-a'));assert(h.routes[1].startsWith('/pages/alerts/pond/index')&&h.routes[1].includes('unit_id=pond-a'));assert(h.routes[2].includes('/unitGallery/day/'))
 h.permissions(['iot.telemetry.read','iot.alerts.read']);const detail=page('unit',h.f);detail.onLoad({unit_id:'pond-a'});await detail.reload();await flush();assert.equal(detail.data.overviewUnit.unit_id,'pond-a');assert.equal(detail.data.isCurrentWorkUnit,false);assert.equal(h.f.selectedUnit().unit_id,'pond-b');assert(!h.requests.some(x=>x.path.endsWith('/workspace')));detail.selectWorkUnit();assert.equal(h.f.selectedUnit().unit_id,'pond-a');assert.equal(detail.data.isCurrentWorkUnit,true)
})

test('生产列表完整分页且重复cursor有限失败，不把未完成第一页当全量',async()=>{
 let calls=0;const h=setup(),p=page('daily/context',h.f);h.respond(()=>{calls++;return {...overview(),units:{items:[row],has_more:true}}});await p.loadOverview();assert.equal(calls,2);assert.match(p.data.overviewError,/分页/);assert.equal(p.data.list.items.length,0)
 const wxml=fs.readFileSync(require.resolve('../miniprogram/pages/home/index.wxml'),'utf8');assert.match(wxml,/农事拍拍/);assert.match(wxml,/记一笔/);assert.match(wxml,/我负责的塘/);assert.match(wxml,/我关注的塘/)
})


test('关注已提交断网后重试复用原命令，内容/取消锁定；重进页面仍能接续',async()=>{
 const receipts=new Map();let commits=0
 const h=setup((url,method,body)=>{if(url!=='/me/follows')return{items:[]};if(method==='GET')return{version:3,unit_ids:['pond-a']};if(!receipts.has(body.client_command_id)){commits++;receipts.set(body.client_command_id,{version:4,unit_ids:body.unit_ids});throw offline()}return receipts.get(body.client_command_id)}),p=page('home',h.f)
 await p.reload();await p.editFollows();p.follows({detail:{value:['pond-b']}});await p.saveFollows();assert.equal(p.data.followPending,true);const original=h.requests.find(x=>x.method==='PUT').body;p.follows({detail:{value:[]}});p.cancelFollows();assert.deepEqual(p.data.followDraft,['pond-b']);assert.equal(p.data.followOpen,true)
 const resumed=page('home',h.f);await resumed.reload();assert.equal(resumed.data.followPending,true);await resumed.saveFollows();const writes=h.requests.filter(x=>x.method==='PUT');assert.equal(commits,1);assert.deepEqual(writes[1].body,original);assert.equal(resumed.data.followPending,false);assert.equal(resumed.data.followOpen,false);assert.equal(h.f.session.load('follows-pending:v1',null),null);assert.equal(h.f.queue.list().length,0)
})

test('关注null/错内容回执保留原命令锁定；坏GET不当空清单，监测独立目录完整分页',async()=>{
 let brokenGet=false
 const h=setup((url,method)=>url==='/me/follows'?method==='GET'?brokenGet?null:{version:0,unit_ids:[]}:null:{items:[]}),p=page('home',h.f);await p.reload();await p.editFollows();p.follows({detail:{value:['pond-a']}});await p.saveFollows();assert.equal(p.data.followPending,true);assert.equal(p.data.followOpen,true);assert.match(p.data.followError,/尚未确认/);const command=h.requests.find(x=>x.method==='PUT').body;await p.saveFollows();assert.deepEqual(h.requests.filter(x=>x.method==='PUT')[1].body,command)
 h.f.session.save('follows-pending:v1',null);p.followSubmitted=null;p.setData({followPending:false});brokenGet=true;await p.editFollows();assert.match(p.data.followError,/读取失败/);assert.equal(p.data.picks.items.length,0)
 const directory=setup(),d=page('home',directory.f);directory.respond(url=>url==='/bootstrap'?{member:{permissions:['iot.telemetry.read']},units:[]}:url==='/me/follows'?{version:0,unit_ids:[]}:url.includes('offset=1')?overview('COMPANY',[{...row,...other}]):{...overview(),units:{items:[row],has_more:true}});await d.reload();await d.editFollows();assert.equal(d.data.picks.items.length,2);assert.equal(d.data.picks.items.map(x=>x.unit_id).sort().join(),'pond-a,pond-b');assert(!directory.requests.some(x=>x.path==='/units'))
})

test('403立即失效单塘和生产列表整轮，迟到兄弟200不能复活敏感数据',async()=>{
 for(const denyOverview of [true,false]){
  const held=deferred(),h=setup(),p=page('unit',h.f);h.f.setUnit(unit);h.respond(url=>url.startsWith('/overview?')?denyOverview?Promise.reject(failure()):held.promise:url.endsWith('/workspace')?denyOverview?held.promise:Promise.reject(failure()):{items:[]});const pending=p.reload();await flush();held.resolve(denyOverview?{unit,quantity:{count:777},source_batches:[]} : overview());await pending;await flush();assert.equal(p.data.overviewUnit,null);assert.equal(p.data.workspace.quantity,undefined);assert.equal(Object.keys(p.data.permissions).length,0);assert.equal(p.data.loading,false)
 }
 const held=deferred(),h=setup(),p=page('daily/context',h.f);h.permissions(['structure.station.read','structure.group.read','structure.unit.read','iot.telemetry.read']);h.respond(url=>url.startsWith('/overview?')?held.promise:url==='/stations'?Promise.reject(failure()):{items:[unit]});await p.reload();held.resolve(overview('COMPANY',[{...row,telemetry:{state:'AVAILABLE',items:[{metric_code:41206,value_text:'7.7',state:'AVAILABLE'}]}}]));await flush();assert.equal(p.data.list.items.length,0);assert.equal(p.overviewUnits.length,0);assert.equal(p.units.length,0);assert.equal(Object.keys(p.data.permissions).length,0)
})

test('首页生产403及监测allSettled单路403，不被同轮概览/读数成功覆盖',async()=>{
 const held=deferred(),h=setup(),p=page('home',h.f);h.f.setUnit(unit);h.respond(url=>url==='/bootstrap'?{member:{permissions:['production.read','iot.telemetry.read']}}:url.startsWith('/overview?')?held.promise:url.endsWith('/workspace')?Promise.reject(failure()):{items:[]});await p.reload();held.resolve(overview());await flush();assert.equal(p.data.overview,null);assert.equal(p.data.workspace,null);assert.equal(p.data.events.length,0);assert.equal(Object.keys(p.data.permissions).length,0)
})

test('生产概况固定公司范围完整分页，保留筛选后切全部也能看到其他基地',async()=>{
 const h=setup(),p=page('daily/context',h.f),pick=values=>p.changeList({currentTarget:{dataset:{list:'list'}},detail:{type:'pick',values}});p.stations=[{station_id:'station-a',name:'甲'},{station_id:'station-b',name:'乙'}];h.respond(url=>url.includes('offset=1')?{...overview(),units:{items:[{...row,...other,station_id:'station-b'}],has_more:false}}:{...overview(),units:{items:[row],has_more:true}});await p.loadOverview();pick({station_id:'station-a'});assert.equal(p.data.list.items.length,1);await p.loadOverview();assert.equal(p.data.list.items.length,1,'重读后筛选还在');pick({station_id:''});assert.equal(p.data.list.items.length,2);assert(h.requests.every(x=>!x.path.includes('station_id=')&&!x.path.includes('group_id=')))
})


test('生产概况重读时旧卡留着停在原处（读数自带采样时间），重读失败清旧卡',async()=>{
 const h=setup(),p=page('daily/context',h.f);await p.loadOverview();assert.equal(p.data.list.items.length,2);const held=deferred();h.respond(()=>held.promise);const pending=p.loadOverview();assert.equal(p.data.list.items.length,2);held.reject(new Error('服务暂不可用'));await pending;assert.equal(p.data.list.items.length,0);assert.equal(p.data.live,false);assert.match(p.data.overviewError,/不可用/)
})


test('选择单元预检期间概况403，迟到workspace不能重新缓存或导航',async()=>{
 const overviewWait=deferred(),workspaceWait=deferred(),h=setup(),p=page('daily/context',h.f);h.permissions(['structure.unit.read','production.read','iot.telemetry.read']);h.respond(url=>url.startsWith('/overview?')?overviewWait.promise:url==='/units'?{items:[unit]}:url.endsWith('/workspace')?workspaceWait.promise:{items:[]});await p.reload();const choosing=p.choose({currentTarget:{dataset:{id:unit.unit_id}}});overviewWait.reject(failure());await flush();workspaceWait.resolve({unit,quantity:{count:777},source_batches:[]});await choosing;assert.equal(h.routes.length,0);assert.equal(p.data.choosing,false);assert.equal(p.data.list.items.length,0);assert.equal(h.f.session.load('workspace:'+unit.unit_id,null),null)
})

function unitAccessFixture(){
 const h=farm(),permissions=['production.read','production.feed','production.mortality','production.observation','iot.telemetry.read','iot.alerts.read','photos.read','inventory.read']
 function company(id,selected){h.f.session.select({}, {organization_id:id,name:id});h.f.session.save('bootstrap',{member:{permissions},units:[selected],stations:[{station_id:selected.station_id,name:'基地'}]});h.f.setUnit({...selected,path:'基地 / 管理组 / '+selected.name})}
 const success=selected=>url=>url.startsWith('/overview?')?overview('COMPANY',[{...row,...selected,telemetry:{state:'AVAILABLE',items:[{metric_code:41206,value_text:'4.2',observed_at:'2026-10-16T00:00:00Z'}]}}]):url.endsWith('/workspace')?{unit:selected,quantity:{count:'95'},current_cycle:{cycle_id:'cycle-a',state:'OPEN'},source_batches:[{batch_id:'batch-a'}],source_intakes:[{intake_id:'intake-a'}]}:url.endsWith('/cycles')?{items:[{cycle_id:'cycle-a',state:'OPEN'}]}:url.endsWith('/daily-totals')?{items:[{event_type:'FEED',feed_kg:'10'}]}:{items:[{record_id:'event-a',event_type:'FEED'}]}
 company('company-a',unit);h.respond(success(unit))
 h.f.queue.add({path:'/photos',kind:'photo',payload:{note:'待同步原命令'},files:[{local_path:'/persistent/original.jpg'}]})
 h.f.session.save('draft:event:'+unit.unit_id,{note:'未提交现场草稿'});h.f.session.save('photos-cache',{photos:[{photo_id:'company-photo'}]});h.f.session.save('workspace:'+other.unit_id,{quantity:{count:'222'}})
 h.stored.set('farm:page-user:company-b:queue:v1',[{id:'other-company-original'}])
 const protectedKeys=[...h.stored.keys()].filter(key=>!key.endsWith(':unit')),before=new Map(protectedKeys.map(key=>[key,JSON.stringify(h.stored.get(key))]))
 const p=page('unit',h.f);p.onLoad({unit_id:unit.unit_id})
 return{...h,p,company,success,unchanged(){for(const [key,value]of before)assert.equal(JSON.stringify(h.stored.get(key)),value,'不改原队列/原件/草稿/公司照片/其他塘或公司缓存')}}
}
function assertUnitUnavailable(h){
 const data=h.p.data
 assert.equal(data.unit,null);assert.equal(data.overviewUnit,null);assert.equal(Object.keys(data.workspace).length,0)
 for(const name of ['events','cycles','sourceIntakes'])assert.equal(data[name].length,0,name)
 assert.equal(data.totals.items.length,0);assert.equal(data.hasTotals,false)
 assert.equal(Object.keys(data.permissions).length,0);assert.equal(data.isCurrentWorkUnit,false);assert.equal(data.loading,false);assert.equal(data.overviewLoading,false)
 assert.match(data.error,/权限或范围已变化/)
}
for(const denyOverview of [false,true])test('已加载单塘'+(denyOverview?'概况':'生产')+'404 RESOURCE_NOT_FOUND清旧资料/按钮/该当前单元，迟到200不能复活',async()=>{
 const h=unitAccessFixture();await h.p.reload();await flush();assert.equal(h.p.data.workspace.quantity.count,'95');assert.equal(h.p.data.unit.name,'一号塘');assert.equal(h.p.data.permissions['production.feed'],true)
 const held=deferred();h.respond(url=>url.startsWith('/overview?')?denyOverview?Promise.reject(failure('RESOURCE_NOT_FOUND',404)):held.promise:url.endsWith('/workspace')?denyOverview?held.promise:Promise.reject(failure('RESOURCE_NOT_FOUND',404)):{items:[]})
 const pending=h.p.reload();await flush();assertUnitUnavailable(h);assert.equal(h.f.selectedUnit(),null)
 held.resolve(denyOverview?h.success(unit)('/units/pond-a/workspace'):overview());await pending;await flush();assertUnitUnavailable(h)
 assert.equal(h.f.session.snapshot().organizationId,'company-a');assert.equal(h.f.session.load('unit-view:'+unit.unit_id,null),null);assert.equal(h.f.session.load('workspace:'+unit.unit_id,null),null);h.unchanged()
})
test('网络错误仍显示既有离线缓存，其他404原因不撤销当前单元',async()=>{
 const h=unitAccessFixture();await h.p.reload();await flush()
 h.respond(()=>{throw offline()});await h.p.reload();await flush();assert.equal(h.p.data.offline,true);assert.equal(h.p.data.workspace.quantity.count,'95');assert.equal(h.p.data.permissions['production.feed'],true);assert.equal(h.f.selectedUnit().unit_id,unit.unit_id)
 h.respond(url=>url.endsWith('/workspace')?Promise.reject(failure('ROUTE_NOT_FOUND',404)):h.success(unit)(url));await h.p.reload();await flush();assert.equal(h.p.data.unit.unit_id,unit.unit_id);assert.equal(h.f.selectedUnit().unit_id,unit.unit_id);assert.equal(h.p.data.permissions['production.feed'],true);h.unchanged()
})
test('已知撤塘权限后离线重试不复活旧名和按钮，重新授予后在线重试恢复',async()=>{
 const h=unitAccessFixture();await h.p.reload();await flush();h.respond(()=>Promise.reject(failure('RESOURCE_NOT_FOUND',404)));await h.p.reload();await flush();assertUnitUnavailable(h)
 h.respond(()=>{throw offline()});await h.p.reload();await flush();assert.equal(h.p.data.unit,null);assert.equal(Object.keys(h.p.data.permissions).length,0);assert.equal(h.p.data.offline,false)
 h.respond(h.success(unit));await h.p.reload();await flush();assert.equal(h.p.data.unit.name,unit.name);assert.equal(h.p.data.workspace.quantity.count,'95');assert.equal(h.p.data.permissions['production.feed'],true);assert.equal(h.p.data.isCurrentWorkUnit,false);h.p.selectWorkUnit();assert.equal(h.f.selectedUnit().unit_id,unit.unit_id);assert.equal(h.p.data.isCurrentWorkUnit,true);h.unchanged()
})
test('A塘不可访问不清用户另选的B塘当前作业',async()=>{
 const h=unitAccessFixture();await h.p.reload();await flush();h.f.setUnit(other);h.respond(()=>Promise.reject(failure('RESOURCE_NOT_FOUND',404)));await h.p.reload();await flush();assertUnitUnavailable(h);assert.equal(h.f.selectedUnit().unit_id,other.unit_id);h.unchanged()
})
test('旧A公司404不清切换后B公司页面或当前作业',async()=>{
 const h=unitAccessFixture();await h.p.reload();await flush();const held=deferred();h.respond(url=>url.endsWith('/workspace')?held.promise:h.success(unit)(url));const old=h.p.reload();await flush()
 h.company('company-b',other);h.p.readUnitId=other.unit_id;h.respond(h.success(other));await h.p.reload();await flush();const current=JSON.stringify(h.p.data),selected=JSON.stringify(h.f.selectedUnit())
 held.reject(failure('RESOURCE_NOT_FOUND',404));await old;await flush();assert.equal(JSON.stringify(h.p.data),current);assert.equal(JSON.stringify(h.f.selectedUnit()),selected);assert.equal(h.f.session.snapshot().organizationId,'company-b')
})

test('手机没有可用 Intl 时读数时间按北京时间显示，不露原始 ISO 串',()=>{
 const saved=global.Intl
 try{global.Intl=undefined;delete require.cache[require.resolve('../miniprogram/services/overview')];delete require.cache[require.resolve('../miniprogram/services/record-time')]
  const {time}=require('../miniprogram/services/overview')
  assert.equal(time('2026-11-24T12:48:36+08:00'),'2026-11-24 12:48:36')
  assert.equal(time('2026-11-24T04:48:36Z'),'2026-11-24 12:48:36')
  assert.equal(time(''),'采样时间未知')
 }finally{global.Intl=saved;delete require.cache[require.resolve('../miniprogram/services/overview')];delete require.cache[require.resolve('../miniprogram/services/record-time')]}
})

test('工作台塘口：正在接下一批时离开或换范围，回来不会一直“正在加载”，也不留旧范围的塘；选了基地合计仍是整个范围的',async()=>{
 const ponds=Array.from({length:45},(_,i)=>({...row,unit_id:'u'+i,name:(i+1)+' 号塘'})),h=setup(),p=page('home',h.f);let held=null
 h.respond(url=>{const q=new URL('http://x'+url).searchParams,from=+q.get('offset'),size=+q.get('limit');if(!url.startsWith('/overview'))return url==='/bootstrap'?{member:{permissions:['iot.alerts.read']},units:[],stations:[{station_id:'station-a',name:'甲'},{station_id:'station-b',name:'乙'}]}:{items:[]}
  const mine=q.get('scope')==='RESPONSIBLE'?ponds.slice(40):q.get('station_id')?ponds.slice(0,3):ponds,value={...overview(q.get('scope')),coverage:{selected_unit_count:q.get('station_id')?3:45},units:{items:mine.slice(from,from+size),total:mine.length,has_more:from+size<mine.length}};return held&&from?held.promise.then(()=>value):value})
 await p.reload();held=deferred();const lost=p.onReachBottom();await flush();assert.equal(p.data.units.foot.state,'reading')
 p.onHide();held.resolve();await lost;held=null;assert.equal(p.data.units.foot.state,'more');p.hidden=false;await p.reload();await p.onReachBottom();assert.equal(p.data.units.items.length,40)
 await p.changeList({currentTarget:{dataset:{list:'units'}},detail:{type:'pick',values:{station_id:'station-a'}}});assert.equal(p.data.units.items.length,3);assert.equal(p.data.overview.coverage.selected_unit_count,45)
 await p.changeList({currentTarget:{dataset:{list:'units'}},detail:{type:'clear'}});held=deferred();const late=p.onReachBottom();await flush();await p.scope(scope('RESPONSIBLE'));held.resolve();await late;assert.equal(p.data.units.items.map(x=>x.unit_id).join(),'u40,u41,u42,u43,u44');assert.equal(p.data.units.foot.state,'end')
})

test('选塘页：先出眼前一屏的读数，后面的一批批补；中途没读成，目录里的塘名都还在',async()=>{
 const ponds=Array.from({length:60},(_,i)=>({...row,unit_id:'u'+i,name:(i+1)+' 号塘'})),h=setup(),p=page('daily/context',h.f);let second=deferred()
 h.permissions(['structure.unit.read','production.read']);h.respond(url=>{const from=+new URL('http://x'+url).searchParams.get('offset');return url.startsWith('/overview')?from?second.promise:{...overview(),units:{items:ponds.slice(0,20),total:60,has_more:true}}:url==='/units'?{items:ponds.map(({unit_id,name})=>({unit_id,name,station_id:'station-a'})),has_more:false}:{items:[]}})
 const loading=p.reload();await flush();assert.equal(p.data.list.items.filter(x=>x.live).length,20);assert.equal(p.data.list.bar.total,'60 个')
 second.reject(new Error('服务暂不可用'));await loading;await flush();p.onReachBottom();p.onReachBottom();assert.equal(p.data.list.items.length,60);assert.equal(p.data.list.items.filter(x=>x.live).length,20);assert.match(p.data.overviewError,/不可用/)
 // 看不了目录的：没读完前不说到底
 h.permissions(['production.read']);second=deferred();const only=p.reload();await flush();assert.equal(p.data.list.items.length,20);assert.equal(p.data.list.foot.state,'reading');second.resolve({...overview(),units:{items:ponds.slice(20),total:60,has_more:false}});await only;await flush();assert.equal(p.data.list.bar.total,'60 个')
})

test('关注选塘：有目录权限的直接用目录里在用的塘，不等读数',async()=>{
 const h=setup(),p=page('home',h.f),pond=(id,status,station='station-a')=>({unit_id:id,name:id,status,station_id:station})
 h.respond(url=>url==='/bootstrap'?{member:{permissions:['structure.unit.read','structure.station.read','production.read']},stations:[{station_id:'station-a',status:'ACTIVE'},{station_id:'station-b',status:'INACTIVE'}],units:[pond('p1','ACTIVE'),pond('p2','INACTIVE'),pond('p3','ACTIVE','station-b')]}:url==='/me/follows'?{version:1,unit_ids:[]}:url.startsWith('/overview')?overview():{items:[]})
 await p.reload();const before=h.requests.length;await p.editFollows();assert.equal(p.data.picks.items.map(x=>x.unit_id).join(),'p1');assert.deepEqual(h.requests.slice(before).map(x=>x.path),['/me/follows'])
})

test('工作台塘口：触底接着加载，预警变化按已看到的数量重读；搜索交给接口、合计不变；勾选关注时搜索不丢已勾选的',async()=>{
 const ponds=Array.from({length:45},(_,i)=>({...row,unit_id:'u'+i,name:(i+1)+' 号塘'})),h=setup(),p=page('home',h.f)
 h.respond(url=>{const q=new URL('http://x'+url).searchParams,from=+q.get('offset'),size=+q.get('limit'),found=ponds.filter(row=>row.name.includes(q.get('q')||''));return url==='/bootstrap'?{member:{permissions:['iot.alerts.read']},units:[]}:url==='/me/follows'?{version:1,unit_ids:['u40']}:url.startsWith('/overview')?{...overview(),coverage:{selected_unit_count:45},units:{items:found.slice(from,from+size),total:found.length,has_more:from+size<found.length}}:{items:[]}})
 await p.reload();assert.equal(p.data.units.items.length,20);await p.onReachBottom();assert.equal(p.data.units.items.length,40)
 await p.syncOverviewAlerts({state:'AVAILABLE',signature:'new'});assert.equal(p.data.units.items.length,40);assert(h.requests.at(-1).path.includes('limit=40&offset=0'))
 await p.changeList({currentTarget:{dataset:{list:'units'}},detail:{type:'search',value:'45 号'}});assert.equal(p.data.units.items.map(x=>x.unit_id).join(),'u44');assert.equal(p.data.overview.coverage.selected_unit_count,45)
 await p.editFollows();assert.equal(p.data.picks.items[0].unit_id,'u40','已勾选的在前');await p.changeList({currentTarget:{dataset:{list:'picks'}},detail:{type:'search',value:'3 号'}});p.follows({detail:{value:['u2']}});assert.deepEqual([...p.data.followDraft],['u40','u2'])
 await p.changeList({currentTarget:{dataset:{list:'picks'}},detail:{type:'clear'}});await p.changeList({currentTarget:{dataset:{list:'picks'}},detail:{type:'pick',values:{only:'1'}}});assert.equal(p.data.picks.items.map(x=>x.unit_id).sort().join(),'u2,u40')
})
