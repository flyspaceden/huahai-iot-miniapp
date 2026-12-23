const assert=require('node:assert/strict'),test=require('node:test')
const fs=require('node:fs'),path=require('node:path')
const {farm,page,input,pick,offline,failure,deferred}=require('./production-page-harness')
const unitA={unit_id:'pond-a',station_id:'station-a',group_id:'group-a',name:'一号塘'},unitB={...unitA,unit_id:'pond-b',name:'二号塘'}
const workspace=unit=>({unit,current_cycle:{cycle_id:unit.unit_id+'-cycle',state:'OPEN'},quantity:{count:'25.000',weight_kg:null},source_batches:[],discrepancies:[]})

test('逐页验收清单覆盖全部38个注册路由，不把旧兼容路径当新入口',()=>{
 const app=require('../miniprogram/app.json'),text=fs.readFileSync(path.join(__dirname,'页面验收清单.md'),'utf8'),routes=[...text.matchAll(/`(pages\/[\w/-]+\/index)`/g)].map(match=>match[1]);assert.equal(routes.length,38);assert.equal(new Set(routes).size,38);assert.deepEqual(new Set(routes),new Set(app.pages));assert.match(text,/unitGallery\/day\/index.*公司相册／单元相册的按日入口及日期分组/);assert.equal(app.pages.filter(route=>route==='pages/equipment/index').length,1)
})

test('来源完整编号默认折叠，纯显示开关不改作业与队列，换单元/公司恢复折叠',async()=>{
 const h=farm(url=>url.endsWith('/workspace')?workspace(unitA):url.includes('/source-intakes')?{source_intakes:[{intake_id:'complete-source-id',arrival_business_date:'2026-10-16',age_days:1}],source_context:{state:'KNOWN'}}:{items:[]}),p=page('daily',h.f);h.f.setUnit(unitA);p.onLoad({type:'OBSERVATION'});await p.reload();assert.equal(p.data.showReferenceDetails,false);const form=JSON.stringify(p.data.form),queue=JSON.stringify(h.f.queue.list());p.toggleReferenceDetails();assert.equal(p.data.showReferenceDetails,true);assert.equal(JSON.stringify(p.data.form),form);assert.equal(JSON.stringify(h.f.queue.list()),queue);assert.equal(p.data.sourceIntakes[0].age_days,1)
 h.f.setUnit(unitB);await p.reload();assert.equal(p.data.showReferenceDetails,false);p.toggleReferenceDetails();h.f.session.select({}, {organization_id:'company-b',name:'B公司'});h.permissions(['production.observation','production.read']);h.f.setUnit(unitA);await p.reload();assert.equal(p.data.showReferenceDetails,false);assert.equal(h.f.queue.list().length,0)
})

test('生产范围翻完目录，最后一页单元仍可实际选择；离线可使用已确认目录',async()=>{
 const h=farm(url=>url==='/stations'?{items:[{station_id:'station-a',name:'基地A'}]}:url==='/groups'?{items:[{group_id:'group-a',station_id:'station-a',name:'甲组'}]}:url==='/units'?{items:[unitA],has_more:true,next_cursor:'second'}:url==='/units?cursor=second'?{items:[unitB]}:workspace(unitB)),p=page('daily/context',h.f)
 await p.reload();assert.equal(p.data.list.items.length,2);await p.choose({currentTarget:{dataset:{id:'pond-b'}}});assert.equal(h.f.selectedUnit().unit_id,'pond-b');assert.match(h.f.selectedUnit().path,/基地A.*甲组.*二号塘/);assert.equal(h.routes.at(-1),'/pages/unit/index')
 h.respond(()=>{throw offline()});await p.reload();assert.equal(p.data.list.items.length,2);assert.match(p.data.error,/离线/)
})

test('范围目录权限失败不继续显示旧列表，无效或快速重复单元点击不产生异常导航',async()=>{
 const h=farm(url=>url==='/stations'?{items:[]}:url==='/groups'?{items:[]}:url==='/units'?{items:[unitA]}:workspace(unitA)),p=page('daily/context',h.f);await p.reload();h.respond(()=>{throw failure()});await p.reload();assert.equal(p.data.list.items.length,0);await p.choose({currentTarget:{dataset:{id:'removed'}}});assert.equal(h.routes.length,0);assert(p.data.error)
})

test('空目录保持空态，双击同一单元只预检和导航一次',async()=>{
 const h=farm(),p=page('daily/context',h.f);await p.reload();assert.equal(p.data.unitTypeNames.POND,'养殖塘');assert.equal(p.data.unitTypeNames.COOP,'畜禽舍');assert.equal(p.data.unitTypeNames.FIELD,'种植地块');assert.equal(p.data.list.items.length,0);assert.equal(p.data.error,'');const held=deferred();h.respond(url=>url==='/units'?{items:[unitA]}:url.endsWith('/workspace')?held.promise:{items:[]});await p.reload();const first=p.choose({currentTarget:{dataset:{id:'pond-a'}}}),second=p.choose({currentTarget:{dataset:{id:'pond-a'}}});await Promise.resolve();assert.equal(h.requests.filter(r=>r.path.endsWith('/workspace')).length,1);held.resolve(workspace(unitA));await Promise.all([first,second]);assert.equal(h.routes.filter(url=>url==='/pages/unit/index').length,1);assert.equal(p.data.choosing,false)
})

test('同公司换塘时迟到A结果不覆盖B；加载失败不显示上一个塘的数据',async()=>{
 const slow=deferred(),h=farm(url=>url==='/units/pond-a/workspace'?slow.promise:url==='/units/pond-b/workspace'?workspace(unitB):{items:[]}),p=page('unit',h.f);h.f.setUnit(unitA);const first=p.reload();await Promise.resolve();h.f.setUnit(unitB);await p.reload();slow.resolve(workspace(unitA));await first;assert.equal(p.data.unit.unit_id,'pond-b');assert.equal(p.data.workspace.unit.unit_id,'pond-b')
 h.respond(()=>{throw failure('RESOURCE_NOT_FOUND',404)});await p.reload();assert.equal(p.data.events.length,0);assert(!p.data.workspace.unit);assert(p.data.error)
})

test('单元页离线使用本账号公司已缓存工作台，缺缓存不伪造数量',async()=>{
 const h=farm(url=>url.endsWith('/workspace')?workspace(unitA):{items:[]}),p=page('unit',h.f);h.f.setUnit(unitA);await p.reload();h.respond(()=>{throw offline()});await p.reload();assert.equal(p.data.workspace.quantity.count,'25.000');assert.equal(p.data.offline,true)
 h.f.setUnit(unitB);await p.reload();assert(!p.data.workspace.quantity);assert.equal(p.data.events.length,0)
})

test('历史：作业和批次各一页签分批取，筛选交给后端，迟到的旧条件不覆盖，权限没了不留旧内容',async()=>{
 const all=Array.from({length:45},(_,i)=>({record_id:'r'+i,event_type:'FEED',feed_kg:'25.000',unit_name:'2 号塘',effect_status:'POSTED',review_status:'EXEMPT'}));let slow=null
 const h=farm(url=>{const q=new URL('http://x'+url).searchParams,from=+q.get('offset'),size=+q.get('limit');if(url.startsWith('/batches'))return q.get('status')==='ACTIVE'?slow.promise:{items:[{batch_id:q.get('status')||'b',status:q.get('status')||'ACTIVE'}],total:1};return{items:all.slice(from,from+size),total:45,has_more:from+size<45}})
 const p=page('history',h.f),pick=(list,values)=>p.changeList({currentTarget:{dataset:{list}},detail:{type:'pick',values}});p.onLoad({unit_id:'pond-a'});await p.onShow()
 assert(h.requests[0].path.includes('unit_id=pond-a')&&h.requests[0].path.includes('sort=-occurred_at'),'从塘详情进来就筛好这口塘');assert.equal(p.data.events.items.length,20);assert.equal(p.data.events.items[0].amount_text,'25 公斤');assert.equal(p.data.events.items[0].review_text,'');assert(!h.requests.some(x=>x.path.startsWith('/batches')),'没点批次就不取')
 await p.onReachBottom();assert.equal(p.data.events.items.length,40);await p.onShow();assert.equal(p.data.events.items.length,40,'从详情返回还在原处')
 await p.pickTab({currentTarget:{dataset:{tab:'batches'}}});assert.equal(p.data.batches.items.length,1)
 slow=deferred();const first=pick('batches',{status:'ACTIVE'});await pick('batches',{status:'COMPLETED'});slow.resolve({items:[{batch_id:'active',status:'ACTIVE'}],total:1});await first;assert.equal(p.data.batches.items[0].batch_id,'COMPLETED')
 h.respond(()=>{throw failure()});await p.reload();assert.equal(p.data.batches.items.length,0);assert.equal(p.data.batches.foot.state,'error');assert.equal(p.data.events.items.length,0)
})

test('批次生命周期按实际发生时间展示，触发作业可打开，混养精度说明保留',async()=>{
 const trace={batch:{batch_id:'batch-a',status:'COMPLETED'},source_precision:'UNIT_CYCLE_ONLY',cycles:[{cycle_id:'cycle-a',unit_id:'pond-a',state:'CLOSED'}],edges:[],intakes:[],lifecycle_events:[{lifecycle_event_id:'life-a',action:'AUTO_COMPLETE',occurred_at:'2026-10-01T01:00:00Z',computed_at:'2026-10-10T01:00:00Z',trigger_record_id:'close-record',reason_code:'ALL_DESTINATIONS_CLOSED'}]},h=farm(()=>trace),p=page('batch/detail',h.f);p.onLoad({id:'batch-a'});await p.reload();assert.equal(p.data.trace[0].note,'所有养殖去向已结束');assert.equal(p.data.trace[0].reason_code,'ALL_DESTINATIONS_CLOSED');assert.equal(p.data.trace[0].record_id,'close-record');assert.equal(p.data.trace[0].occurred_at,'2026-10-01T01:00:00Z');assert.equal(p.data.batch.source_precision,'UNIT_CYCLE_ONLY');p.record({currentTarget:{dataset:{id:p.data.trace[0].record_id}}});assert.equal(h.routes.at(-1),'/pages/edit/index?id=close-record')
 h.respond(()=>{throw failure('RESOURCE_NOT_FOUND',404)});await p.reload();assert(!p.data.batch.batch_id);assert.equal(p.data.trace.length,0)
})

test('无历史ID不发undefined请求，更正只读记录不会排队',async()=>{
 const h=farm(()=>({record:{record_id:'r',current_version:1},allowed_actions:[],payload:{event_type:'OBSERVATION',occurred_at:'2026-10-01T00:00:00Z'}})),batch=page('batch/detail',h.f);batch.onLoad({});await batch.reload();assert.equal(h.requests.length,0);assert(batch.data.error)
 const edit=page('edit',h.f);edit.onLoad({});await edit.reload();assert.equal(h.requests.length,0);edit.onLoad({id:'r'});h.respond(url=>url.endsWith('/revisions')?{items:[]}:{record:{record_id:'r',current_version:1},allowed_actions:[],payload:{event_type:'OBSERVATION',occurred_at:'2026-10-01T00:00:00Z'}});await edit.reload();edit.setData({reason:'只读测试'});await edit.correct();await edit.voidRecord();assert.equal(h.f.queue.list().length,0)
})

test('撤销等待回执期间重复点击仅创建一个命令，权限撤回后隐藏旧业务',async()=>{
 const held=deferred();let posted=0;const h=farm((url,method)=>method==='POST'?(posted++,held.promise):url.endsWith('/revisions')?{items:[]}:{record:{record_id:'r',current_version:1},allowed_actions:['VOID'],payload:{event_type:'OBSERVATION',occurred_at:'2026-10-01T00:00:00Z'}}),p=page('edit',h.f);p.onLoad({id:'r'});await p.reload();p.setData({reason:'重复点击测试'});const first=p.voidRecord();const second=p.voidRecord();await Promise.resolve();held.resolve({record_id:'r',revision:2});await Promise.all([first,second]);assert.equal(h.f.queue.list().length,1);assert.equal(posted,1)
 h.respond(()=>{throw failure()});await p.reload();assert.equal(p.data.detail,null);assert.equal(p.data.canVoid,false);assert.equal(p.data.canCorrect,false)
})

test('只读饲料页无动作时不能借投喂按钮进入另一动作，空来源不排错误草稿',async()=>{
 const h=farm(),p=page('feed',h.f);h.permissions(['inventory.read']);await p.reload();assert.equal(p.data.modes.length,0);p.feed();assert.equal(h.routes.length,0);await p.submit();assert.equal(h.f.queue.list().length,0)
})

test('仅放养写权不读取历史和领料也可保存真实放养，零写权不排命令',async()=>{
 const species={species_id:'species-a',name:'测试物种'},h=farm((url,method,body)=>method==='POST'?{record_id:body.record_id,revision:1}:url==='/species'?{items:[species]}:(()=>{throw failure('FUNCTION_FORBIDDEN')})()),p=page('daily',h.f);h.permissions(['production.stock','species.read']);h.f.setUnit(unitA);p.onLoad({type:'STOCK'});await p.reload();assert.equal(p.data.error,'');assert.equal(p.data.sourceContext.state,'RESTRICTED');p.species(pick(0));p.input(input('count','5'));await p.submit();assert.equal(h.f.queue.list().length,1);assert.equal(h.f.queue.list()[0].state,'SYNCED');assert.equal(h.f.queue.list()[0].payload.count,'5');assert(!h.requests.some(r=>/workspace|material-|templates|source-intakes/.test(r.path)))
 h.permissions([]);await p.reload();assert.equal(p.data.types.length,0);await p.submit();assert.equal(h.f.queue.list().length,1)
})

test('单元详情：轮次读全，作业只露最近几条再去历史页看全部；空数量保留未知；本机存不下不影响显示',async()=>{
 const today=new Date(Date.now()+8*3600000).toISOString().slice(0,10),totals=[{business_date:today,event_type:'FEED',feed_kg:'10'},...Array.from({length:90},(_,i)=>({business_date:'2020-01-01',event_type:'FEED',direction:'d'+i,feed_kg:'1'}))]
 const h=farm(url=>url.endsWith('/workspace')?{...workspace(unitA),quantity:{count:null,weight_kg:null}}:url.includes('cursor=second')?{items:[{cycle_id:'second-cycle'}]}:url.includes('/cycles')?{items:[{cycle_id:'first-cycle'}],has_more:true,next_cursor:'second'}:url.endsWith('/daily-totals')?{items:totals}:url.startsWith('/production/events')?{items:[{record_id:'r1'}],total:900,has_more:true}:{items:[]}),p=page('unit',h.f);h.f.setUnit(unitA)
 await p.reload();assert.equal(p.data.cycles.length,2);assert.equal(p.data.events.length,1);assert.equal(p.data.eventsTotal,900);assert.equal(p.data.workspace.quantity.count,null);assert.equal(h.requests.filter(x=>x.path.startsWith('/production/events')).length,1)
 assert.equal(p.data.totals.items.length,1,'默认只看最近 7 天');p.pickSpan({currentTarget:{dataset:{span:'all'}}});assert.equal(p.data.totals.items.length,20);p.onReachBottom();assert.equal(p.data.totals.items.length,40)
 assert.equal(h.f.session.load('unit-view:pond-a').totals.length,60);p.allEvents();assert.equal(h.routes.at(-1),'/pages/history/index?unit_id=pond-a')
 const save=h.f.session.save;h.f.session.save=(key,value)=>{if(/^(unit-view|workspace):/.test(key))throw new Error('exceed max size');return save.call(h.f.session,key,value)};await p.reload();assert.equal(p.data.error,'');assert.equal(p.data.events.length,1);h.f.session.save=save
})

test('旧公司的离线失败不能盖掉新公司饲料页或进入旧单元',async()=>{
 const held=deferred(),h=farm(url=>url==='/warehouses'?held.promise:{items:[]}),p=page('feed',h.f);const first=p.reload();await Promise.resolve();h.f.session.select({}, {organization_id:'company-b',name:'公司B'});h.permissions(['inventory.read']);h.respond(url=>url==='/warehouses'?{items:[{warehouse_id:'warehouse-b',name:'B仓'}]}:{items:[]});await p.reload();held.reject(offline());await first;assert.equal(p.data.warehouses[0].warehouse_id,'warehouse-b');assert.equal(p.data.error,'');assert.equal(p.data.offline,false)
 const choice=deferred();h.permissions(['production.read']);h.respond(url=>url==='/stations'?{items:[]}:url==='/groups'?{items:[]}:url==='/units'?{items:[unitA]}:choice.promise);const directory=page('daily/context',h.f);await directory.reload();const choosing=directory.choose({currentTarget:{dataset:{id:'pond-a'}}});h.f.session.select({}, {organization_id:'company-c',name:'公司C'});choice.resolve(workspace(unitA));await choosing;assert.equal(h.f.selectedUnit(),null);assert(!h.routes.includes('/pages/unit/index'))
})

test('饲料提交等待时切公司，旧结果不清新公司提示或读取新公司队列',async()=>{
 const held=deferred(),warehouse={warehouse_id:'w',name:'仓'},lot={lot_id:'lot',lot_number:'F1'},h=farm((url,method)=>method==='POST'?held.promise:url==='/warehouses'?{items:[warehouse]}:url==='/feed-lots'?{items:[lot]}:{items:[]}),p=page('feed',h.f);h.f.session.save('directory',{units:[unitA],groups:[]});await p.reload();p.from(pick(0));p.recipient(pick(0));p.lot(pick(0));p.line(input('','2',0));const pending=p.submit();for(let i=0;i<15&&!h.requests.some(r=>r.method==='POST');i++)await Promise.resolve();assert(h.requests.some(r=>r.method==='POST'))
 h.f.session.select({}, {organization_id:'company-b',name:'公司B'});h.permissions(['inventory.read']);h.respond(()=>({items:[]}));await p.reload();p.setData({success:'B页面自己的提示'});held.resolve({record_id:'old-record',revision:1});await pending;assert.equal(p.data.success,'B页面自己的提示');assert.equal(p.data.error,'');assert.equal(p.data.saving,false);assert.equal(h.f.queue.list().length,0)
})

test('真实多目标转塘及下一次捕捞各自成命令，报数不被自动配平',async()=>{
 const unitC={...unitA,unit_id:'pond-c',name:'三号塘'},h=farm((url,method,body)=>method==='POST'?{record_id:body.record_id,revision:1,discrepancies:body.event_type==='TRANSFER'?[{reason_code:'COUNT_DIFFERENCE'}]:[]}:url.endsWith('/workspace')?workspace(unitA):url.includes('/source-intakes')?{source_intakes:[],source_context:{state:'EMPTY'}}:{items:[]}),p=page('daily',h.f);h.f.setUnit(unitA);h.f.session.save('directory',{units:[unitA,unitB,unitC],groups:[]});p.onLoad({type:'TRANSFER'});await p.reload();p.target(pick(0));p.target(pick(1));p.targetQuantity(input('','2',0));p.targetQuantity(input('','1',1));p.input(input('count','5'));await p.submit();assert.match(p.data.success,/差异/);const first=h.f.queue.list()[0];assert.equal(first.payload.source.count,'5');assert.deepEqual(first.payload.destinations.map(x=>x.count),['2','1']);assert.equal(first.payload.source.cycle_id,'pond-a-cycle')
 await p.nextRecord();p.type(pick(p.data.types.findIndex(t=>t.code==='HARVEST')));p.input(input('count','2'));await p.submit();const saved=h.f.queue.list();assert.equal(saved.length,2);assert.notEqual(saved[0].id,saved[1].id);assert.equal(saved[1].payload.event_type,'HARVEST');assert.equal(saved[1].payload.count,'2')
})

test('正常说明更正保留完整原业务额外字段和数量，版本以原回执为准',async()=>{
 const original={event_type:'MORTALITY',unit_id:'pond-a',cycle_id:'cycle-a',occurred_at:'2026-10-01T00:00:00Z',count:'3',weight_kg:null,note:'旧说明',extra_values:{optional:'现场原值'}},h=farm((url,method,body)=>method==='POST'?{record_id:'record',revision:3}:url.endsWith('/revisions')?{items:[]}:{record:{record_id:'record',current_version:2},allowed_actions:['CORRECT'],payload:original}),p=page('edit',h.f);p.onLoad({id:'record'});await p.reload();p.input(input('note','补充说明'));p.input(input('reason','补记现场情况'));await p.correct();const sent=h.requests.find(r=>r.method==='POST');assert.equal(sent.body.expected_version,2);assert.equal(sent.body.production.note,'补充说明');assert.equal(sent.body.production.count,'3');assert.equal(sent.body.production.extra_values.optional,'现场原值');assert.equal(sent.body.production.cycle_id,'cycle-a');assert.equal(h.f.queue.list()[0].state,'SYNCED')
})

test('同公司动作权限更新后，模板显示字段与实际作业类型保持一致',async()=>{
 const h=farm((url,method)=>method==='POST'?{source_intakes:[],calculation_snapshots:[]}:url.endsWith('/workspace')?workspace(unitA):url==='/templates'?{items:[{template_id:'t',current_version:1,status:'ACTIVE'}]}:url==='/templates/t/versions'?{items:[{template_id:'t',version:1,fields:[{key:'death',label:'死亡说明',value_type:'STRING',event_types:['MORTALITY']},{key:'intake',label:'进苗说明',value_type:'STRING',event_types:['STOCK']}]}]}:{items:[]}),p=page('daily',h.f);h.f.setUnit(unitA);p.onLoad({type:'MORTALITY'});await p.reload();assert.equal(p.data.dynamicFields[0].key,'death');h.permissions(['production.stock','production.read','templates.read','inventory.read','species.read']);await p.reload();assert.equal(p.data.form.event_type,'STOCK');assert.equal(p.data.dynamicFields[0].key,'intake')
})

test('daily读取403/404立即隐藏旧来源/模板/参考/可写选项，保留本机草稿附件与原待同步命令',async()=>{
 for(const status of [403,404]){
  let denied=false;const originalTemplate={template_id:'original-template',status:'ACTIVE',current_version:1},schema={template_id:'original-template',version:1,fields:[{key:'optional',label:'现场原值',value_type:'STRING'}]},h=farm((url,method)=>{if(denied&&url.endsWith('/workspace'))throw failure(status===403?'SCOPE_FORBIDDEN':'RESOURCE_NOT_FOUND',status);if(method==='POST')return{source_intakes:[{intake_id:'old-intake'}],source_context:{state:'KNOWN'},calculation_snapshots:[{field_key:'old-reference',label:'原参考',scope:'RECORD',calculated_value:'100',corrected_value:null}]};return url.endsWith('/workspace')?{...workspace(unitA),source_batches:[{batch_id:'private-old-source'}]}:url==='/material-issues'?{items:[{line_id:'issue',recipient_unit_id:unitA.unit_id,lot_id:'lot',quantity_kg:'10'}]}:url==='/templates'?{items:[originalTemplate]}:url==='/templates/original-template/versions'?{items:[schema]}:{items:[]}}),p=page('daily',h.f);h.f.setUnit(unitA);p.onLoad({type:'OBSERVATION'});await p.reload();assert.equal(p.data.batches.length,1);assert.equal(p.data.issues.length,1);assert.equal(p.data.calculationSnapshots.length,1);assert.equal(p.data.types.length,8)
  p.extra({currentTarget:{dataset:{key:'optional'}},detail:{value:'本机现场草稿'}});p.setData({files:[{local_id:'photo-local',path:'wxfile://persistent-photo'}]});const pending=status===403?h.f.queue.add({path:'/production/events',payload:{event_type:'OBSERVATION',unit_id:unitA.unit_id,cycle_id:'pond-a-cycle',occurred_at:p.data.form.occurred_at,note:'原待同步事实'}}):null;if(pending)p.showPending(pending);p.onHide();const form=structuredClone(p.data.form),files=structuredClone(p.data.files),queue=JSON.stringify(h.f.queue.list());denied=true;await p.reload()
  for(const key of ['batches','issues','templates','calculationSnapshots','sourceIntakes','dynamicFields','computedFields','units','species','types'])assert.equal(p.data[key].length,0,key+'不应继续显示旧服务端资料');assert.equal(p.data.selectedTemplate,null);assert.equal(p.data.referenceVerified,false);assert.equal(p.data.referenceLoading,false);assert.equal(p.data.templateUnavailable,true);assert(p.data.error);assert.deepEqual(structuredClone(p.data.form),form);assert.deepEqual(p.data.files,files);assert.equal(p.data.pendingCommandId,pending&&pending.id);assert.equal(JSON.stringify(h.f.queue.list()),queue);assert.equal(p.draftTemplateRef.template_id,'original-template');if(status===403)assert.equal(Object.keys(h.f.permissions()).length,0)
  p.onHide();const saved=h.stored.get(h.f.session.key('draft:event:'+unitA.unit_id));assert.deepEqual(saved.form,form);assert.deepEqual(saved.files,files);assert.equal(saved.templateRef.template_id,'original-template');await p.submit();assert.equal(JSON.stringify(h.f.queue.list()),queue)
 }
})

test('daily网络错误保留本账号公司授权缓存和原模板版本，不把离线误作权限失效',async()=>{
 const h=farm((url,method)=>method==='POST'?{source_intakes:[],source_context:{state:'EMPTY'},calculation_snapshots:[]}:url.endsWith('/workspace')?{...workspace(unitA),source_batches:[{batch_id:'cached-source'}]}:url==='/material-issues'?{items:[{line_id:'cached-issue',recipient_unit_id:unitA.unit_id,lot_id:'lot',quantity_kg:'10'}]}:url==='/templates'?{items:[{template_id:'cached-template',status:'ACTIVE',current_version:1}]}:url==='/templates/cached-template/versions'?{items:[{template_id:'cached-template',version:1,fields:[]}]}:{items:[]}),p=page('daily',h.f);h.f.setUnit(unitA);p.onLoad({type:'OBSERVATION'});await p.reload();p.input(input('note','离线前的本机输入'));p.setData({files:[{local_id:'photo-local',path:'wxfile://persistent-photo'}]});const form=structuredClone(p.data.form),files=structuredClone(p.data.files);h.respond(()=>{throw offline()});await p.reload();assert.equal(p.data.batches[0].batch_id,'cached-source');assert.equal(p.data.issues[0].line_id,'cached-issue');assert.equal(p.data.selectedTemplate.template_id,'cached-template');assert.equal(p.data.selectedTemplate.version,1);assert.equal(p.data.types.length,8);assert.deepEqual(structuredClone(p.data.form),form);assert.deepEqual(p.data.files,files);assert.match(p.data.error,/网络/);assert.equal(h.f.queue.list().length,0)
})

test('退料已入账但响应丢失时再次点提交不增命令或入仓量，重启表单仍指向原命令',async()=>{
 const issue={line_id:'issue',revision_id:'issue-version',lot_id:'lot',recipient_group_id:'group-a'},warehouse={warehouse_id:'w',name:'仓'},receipts=new Map();let credited=0,loseResponse=true
 const h=farm((url,method,body)=>{if(url.startsWith('/sync/receipts/'))return receipts.get(url.split('/').at(-1));if(method==='POST'){if(!receipts.has(body.client_command_id)){credited+=Number(body.lines[0].quantity_kg);receipts.set(body.client_command_id,{record_id:'return-record',revision:1})}if(loseResponse){loseResponse=false;throw offline()}return receipts.get(body.client_command_id)}return url==='/warehouses'?{items:[warehouse]}:url==='/material-issues'?{items:[issue]}:{items:[]}}),p=page('feed',h.f)
 await p.reload();p.mode(pick(p.data.modes.findIndex(x=>x.code==='RETURN')));p.issue(pick(0));p.to(pick(0));p.input(input('return_kg','2'));await p.submit();assert.equal(h.f.queue.list()[0].state,'RETRYABLE_ERROR');await p.submit();assert.equal(h.f.queue.list().length,1);assert.equal(credited,2)
 const reopened=page('feed',h.f);await reopened.reload();assert.equal(reopened.data.pendingCommandId,h.f.queue.list()[0].id);await reopened.submit();await h.f.queue.synchronize();await reopened.submit();assert.equal(h.f.queue.list().length,1);assert.equal(h.f.queue.list()[0].state,'SYNCED');assert.equal(credited,2)
 await reopened.nextRecord();reopened.mode(pick(reopened.data.modes.findIndex(x=>x.code==='RETURN')));reopened.issue(pick(0));reopened.to(pick(0));reopened.input(input('return_kg','1'));await reopened.submit();assert.equal(h.f.queue.list().length,2);assert.equal(credited,3,'only an explicit next real operation adds another return')
})

test('作业未知回执时保留原命令与草稿，下一件真实作业必须明确开始',async()=>{
 const receipts=new Map();let facts=0;const h=farm((url,method,body)=>{if(url.startsWith('/sync/receipts/'))return receipts.get(url.split('/').at(-1));if(method==='POST'){if(!receipts.has(body.client_command_id)){facts++;receipts.set(body.client_command_id,{record_id:body.record_id,revision:1});throw offline()}return receipts.get(body.client_command_id)}return url.endsWith('/workspace')?workspace(unitA):url.includes('/source-intakes')?{source_intakes:[],source_context:{state:'EMPTY'}}:{items:[]}}),p=page('daily',h.f);h.f.setUnit(unitA);p.onLoad({type:'OBSERVATION'});await p.reload();p.input(input('note','本次观察'));await p.submit();const id=h.f.queue.list()[0].id;await p.submit();assert.equal(facts,1);assert.equal(h.f.queue.list().length,1)
 const reopened=page('daily',h.f);reopened.onLoad({type:'OBSERVATION'});await reopened.reload();assert.equal(reopened.data.pendingCommandId,id);await reopened.submit();await h.f.queue.synchronize();assert.equal(facts,1);await reopened.nextRecord();reopened.input(input('note','另一件真实观察'));await reopened.submit();assert.equal(h.f.queue.list().length,2);assert.equal(facts,2)
})

test('同账号同公司换会话代际后，选择单元的busy锁可恢复且旧选择不能导航',async()=>{
 const held=deferred(),h=farm(url=>url==='/units'?{items:[unitA]}:url.endsWith('/workspace')?held.promise:{items:[]}),p=page('daily/context',h.f);await p.reload();const first=p.choose({currentTarget:{dataset:{id:'pond-a'}}});assert.equal(p.data.choosing,true);h.f.session.select({access_token:'renewed'},h.f.session.snapshot().company);h.respond(url=>url==='/units'?{items:[unitA]}:url.endsWith('/workspace')?workspace(unitA):{items:[]});await p.reload();assert.equal(p.data.choosing,false);held.resolve(workspace(unitA));await first;assert.equal(h.routes.length,0);await p.choose({currentTarget:{dataset:{id:'pond-a'}}});assert.equal(h.routes.length,1)
})

test('同账号同公司新generation恢复四种保存锁，仍锁定原pending命令',async()=>{
 for(const action of ['daily','feed','correct','void']){
  const held=deferred(),warehouse={warehouse_id:'w',name:'仓'},lot={lot_id:'lot',lot_number:'F1'},h=farm((url,method)=>method==='POST'?held.promise:url.endsWith('/workspace')?workspace(unitA):url==='/warehouses'?{items:[warehouse]}:url==='/feed-lots'?{items:[lot]}:url==='/records/r'?{record:{record_id:'r',current_version:1},allowed_actions:['CORRECT','VOID'],payload:{event_type:'OBSERVATION',unit_id:'pond-a',cycle_id:'cycle-a',occurred_at:'2026-10-01T00:00:00Z',extra_values:{}}}:url.includes('/source-intakes')?{source_intakes:[],source_context:{state:'EMPTY'}}:{items:[]}),p=page(action==='correct'||action==='void'?'edit':action,h.f);h.f.setUnit(unitA);h.f.session.save('directory',{units:[unitA],groups:[]})
  if(action==='daily')p.onLoad({type:'OBSERVATION'});if(action==='correct'||action==='void')p.onLoad({id:'r'});await p.reload();if(action==='feed'){p.from(pick(0));p.recipient(pick(0));p.lot(pick(0));p.line(input('','2',0))}else if(action==='correct'||action==='void')p.setData({reason:'本次真实更正原因'})
  const submit=()=>action==='correct'?p.correct():action==='void'?p.voidRecord():p.submit(),first=submit();for(let i=0;i<20&&!h.requests.some(r=>r.method==='POST');i++)await Promise.resolve();assert.equal(p.data.saving,true,action);const before=JSON.stringify(h.f.queue.list()[0].payload)
  h.f.session.select({access_token:'renewed'},h.f.session.snapshot().company);await p.reload();assert.equal(p.data.saving,false,action);assert(p.data.pendingCommandId,action);held.resolve({record_id:'r',revision:2});await first;await submit();assert.equal(h.f.queue.list().length,1,action);assert.equal(JSON.stringify(h.f.queue.list()[0].payload),before,action);assert.equal(p.data.saving,false,action)
 }
})

test('更正未知结果重按保留原ID；确定版本冲突只能显式核对后另起命令',async()=>{
 let conflict=true,current=1;const h=farm((url,method,body)=>{if(method==='POST'){if(conflict){current=2;throw Object.assign(new Error('版本冲突'),{reason_code:'VERSION_CONFLICT',status:409})}return{record_id:'r',revision:3}}return url==='/records/r'?{record:{record_id:'r',current_version:current},allowed_actions:['CORRECT'],payload:{event_type:'OBSERVATION',unit_id:'pond-a',cycle_id:'cycle-a',occurred_at:'2026-10-01T00:00:00Z',note:'原记录',extra_values:{}}}:{items:[]}}),p=page('edit',h.f);p.onLoad({id:'r'});await p.reload();p.setData({reason:'更正现场说明',note:'保留的更正草稿'});await p.correct();assert.equal(p.data.pendingNeedsCheck,true);assert.equal(p.data.draft.note,'保留的更正草稿');await p.correct();await p.voidRecord();assert.equal(h.f.queue.list().length,1)
 const frozen=JSON.stringify(h.f.queue.list()[0].payload);await p.reviewRejected();assert.equal(p.data.pendingCommandId,null);assert.equal(p.data.note,'保留的更正草稿');conflict=false;await p.correct();assert.equal(h.f.queue.list().length,2);assert.equal(h.f.queue.list()[1].payload.expected_version,2);assert.equal(JSON.stringify(h.f.queue.list()[0].payload),frozen);assert.equal(h.f.queue.list()[1].state,'SYNCED')
})
