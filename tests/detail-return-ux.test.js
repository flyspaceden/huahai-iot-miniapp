const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs')
const {farm,page,input,pick,ALL,offline,failure}=require('./production-page-harness')
const rawTime='2026-10-20T08:30:12.123456+08:00'
const permissions=[...ALL,'photos.read','photos.correct','photos.void','photos.rearchive']
const photoUnits=['pond-a','pond-b'].map((unit_id,index)=>({unit_id,code:null,name:index?'二号塘':'一号塘',station_id:'base',station_name:'清水基地',group_id:'group',group_name:'一组',unit_type:'POND',status:'ACTIVE',business_timezone:null}))
function recordScene(){
 let version=1,note='服务器原备注',deny=false
 const h=farm(path=>{if(deny)throw failure();return path==='/records/record-a'?{record:{record_id:'record-a',current_version:version},allowed_actions:['CORRECT','VOID'],payload:{event_type:'OBSERVATION',unit_id:'pond-a',cycle_id:null,occurred_at:rawTime,note,extra_values:{},calculation_corrections:[]}}:{items:[]}})
 const open=async()=>{const p=page('edit',h.f);p.onLoad({id:'record-a'});await p.onShow();return p}
 return{...h,open,change:()=>{version++;note='其他人的更新'},deny:()=>{deny=true}}
}
function photoScene(){
 let version=1,assignmentVersion=3,deny=false
 const photo=()=>({photo_id:'photo-a',current_version:version,assignment_version:assignmentVersion,allowed_actions:['CORRECT','VOID'],category_code:'NORMAL',note:'服务器照片备注',capture_at:rawTime,time_source:'EXIF',latitude:0,longitude:113.1256789,accuracy_m:'0',coordinate_system:'WGS84',unit_id:'pond-a',unit_name:'一号塘',assignment_state:'ASSIGNED',original_capture_metadata:{capture_at:rawTime,time_source:'EXIF'}})
 const h=farm((path,method)=>{if(deny)throw failure();return path.startsWith('/photo-assignment-units?')?{items:photoUnits,has_more:false}:path==='/photos/photo-a'?photo():path.startsWith('/photo-assignment-options?')?{items:[{cycle_id:'cycle-b',opened_at:rawTime,closed_at:null,state:'OPEN'}],has_more:false}:{items:[]}});h.permissions(permissions);h.f.session.save('directory',{units:[{unit_id:'pond-a',name:'一号塘'},{unit_id:'pond-b',name:'二号塘'}]})
 const open=async(id='photo-a')=>{const p=page('gallery/detail',h.f);p.onLoad({id});await p.onShow();return p}
 return{...h,open,change:()=>version++,move:()=>assignmentVersion++,deny:()=>{deny=true}}
}
function click(id){return{currentTarget:{dataset:{id}}}}

test('作业输入未提交时返回、重读和重开都保留草稿、原时间及空塘轮次，不创建命令',async()=>{
 const h=recordScene(),p=await h.open();p.input(input('note','尚未提交的新备注'));p.input(input('reason','现场核对'));await p.onShow();assert.equal(p.data.note,'尚未提交的新备注');assert.equal(p.data.business.cycle_id,null);assert.equal(p.data.occurred_at,rawTime);assert.equal(p.data.dirty,true)
 const reopened=await h.open();assert.equal(reopened.data.note,p.data.note);assert.equal(reopened.data.reason,'现场核对');assert.equal(reopened.data.draftVersion,1);assert.equal(h.f.queue.list().length,0)
 await reopened.discardDraft();assert.equal(reopened.data.note,'服务器原备注');assert.equal(reopened.data.dirty,false);assert.equal(h.f.session.load('draft:record-detail:record-a',null),null)
})
test('作业草稿不自动套用服务器新版，明确放弃后才采用新版',async()=>{
 const h=recordScene(),p=await h.open();p.input(input('note','保留原版本修改'));p.input(input('reason','原因'));h.change();await p.reload();assert.equal(p.data.draftConflict,true);assert.equal(p.data.draftVersion,1);assert.equal(p.data.detail.record.current_version,2);await p.correct();await p.voidRecord();assert.equal(h.f.queue.list().length,0);assert.equal(p.data.note,'保留原版本修改');await p.discardDraft();assert.equal(p.data.note,'其他人的更新');assert.equal(p.data.draftConflict,false)
})
test('作业未提交草稿按用户和公司隔离，不能带到另一个身份',async()=>{
 const h=recordScene(),p=await h.open();p.input(input('note','公司A本人草稿'));h.f.session.select({}, {organization_id:'company-b',name:'公司B'});h.permissions(ALL);await p.onShow();assert.equal(p.data.dirty,false);assert.equal(p.data.note,'服务器原备注');h.f.session.login({user:{user_id:'other'},access_token:'other-token'});h.f.session.select({}, {organization_id:'company-a',name:'公司A'});h.permissions(ALL);await p.onShow();assert.equal(p.data.note,'服务器原备注');assert.equal(p.data.dirty,false)
})
test('已提交未知作业重开保留原body和UUID，不把未提交草稿另生成命令',async()=>{
 const h=recordScene(),p=await h.open();p.input(input('note','原命令中的备注'));p.input(input('reason','核实现场'));h.respond((path,method)=>{if(method==='POST')throw offline();if(path.startsWith('/sync/receipts/'))throw failure('RESOURCE_NOT_FOUND',404);return path==='/records/record-a'?{record:{record_id:'record-a',current_version:1},allowed_actions:['CORRECT'],payload:{event_type:'OBSERVATION',unit_id:'pond-a',cycle_id:null,occurred_at:rawTime,note:'服务器原备注',extra_values:{}}}:{items:[]}});await p.correct();const before=JSON.stringify(h.f.queue.list()[0]),q=h.f.queue.list()[0];assert(q.attempted);const reopened=await h.open();assert.equal(reopened.data.pendingCommandId,q.id);assert.equal(reopened.data.note,'原命令中的备注');reopened.input(input('note','不能改原命令'));await reopened.correct();assert.equal(h.f.queue.list().length,1);assert.equal(JSON.stringify(h.f.queue.list()[0]),before)
})
test('作业排队成功但仅草稿清理失败，返回或重开仍锁原命令而不另建更正或撤销',async()=>{
 for(const action of ['correct','voidRecord']){
  const h=recordScene(),p=await h.open();p.input(input('note','原命令备注'));p.input(input('reason','本次原因'))
  const save=h.f.session.save.bind(h.f.session);h.f.session.save=(key,value)=>{if(key==='draft:record-detail:record-a'&&value===null)throw new Error('草稿清理失败');return save(key,value)}
  await p[action]();const q=h.f.queue.list()[0],body=JSON.stringify(q.payload);assert(q);assert.equal(p.data.pendingCommandId,q.id);assert.equal(h.f.session.load('record-command:record-a',null),q.id);assert.match(p.data.error,/草稿清理失败/)
  const reopened=await h.open();assert.equal(reopened.data.pendingCommandId,q.id);await reopened.correct();await reopened.voidRecord();assert.equal(h.f.queue.list().length,1);assert.equal(JSON.stringify(h.f.queue.list()[0].payload),body);assert.equal(h.requests.filter(row=>row.method==='POST').length,0)
 }
})
test('作业原命令tag写入失败时先锁页面，重开从固定待提交路径接续，连点不重复排队',async()=>{
 for(const action of ['correct','voidRecord']){
  const h=recordScene(),p=await h.open();p.input(input('note','tag失败前的原备注'));p.input(input('reason','真实原因'))
  const save=h.f.session.save.bind(h.f.session);h.f.session.save=(key,value)=>{if(key==='record-command:record-a'&&value)throw new Error('原命令索引暂不能保存');return save(key,value)}
  await p[action]();const q=h.f.queue.list()[0],body=JSON.stringify(q.payload);assert.equal(p.data.pendingCommandId,q.id);assert.equal(h.f.session.load('record-command:record-a',null),null);await p[action]();assert.equal(h.f.queue.list().length,1)
  const reopened=await h.open();assert.equal(reopened.data.pendingCommandId,q.id);if(action==='correct')assert.equal(reopened.data.note,'tag失败前的原备注');await reopened.correct();await reopened.voidRecord();assert.equal(h.f.queue.list().length,1);assert.equal(JSON.stringify(h.f.queue.list()[0].payload),body);assert.equal(h.requests.filter(row=>row.method==='POST').length,0)
 }
})
test('照片优先查看，修改与历史按需展开；草稿返回和重开保留原ISO及坐标',async()=>{
 const h=photoScene(),p=await h.open();assert.equal(p.data.editing,false);assert.equal(p.data.showHistory,false);p.beginEdit();p.input(input('note','照片未保存修改'));p.input(input('reason','核实分类'));p.metadata(input('captureAtDraft',rawTime));await p.onShow();assert.equal(p.data.editing,true);assert.equal(p.data.note,'照片未保存修改');assert.equal(p.data.captureAtDraft,rawTime);assert.equal(p.data.latitudeDraft,'0');assert.equal(p.data.longitudeDraft,'113.1256789');const reopened=await h.open();assert.equal(reopened.data.note,p.data.note);assert.equal(reopened.data.reason,p.data.reason);assert.equal(reopened.data.timeDirty,true);assert.equal(h.f.queue.list().length,0);await reopened.discardDraft();assert.equal(reopened.data.note,'服务器照片备注');assert.equal(reopened.data.editing,false);assert.equal(reopened.data.dirty,false)
})
test('照片归属草稿和原assignment版本保留；服务器变更不能静默重定基线提交',async()=>{
 const h=photoScene(),p=await h.open();p.beginEdit();await p.assignmentUnit(pick(1));p.assignmentCycle(pick(0));p.input(input('reason','核实地点'));await p.reload();assert.equal(p.data.assignmentUnit.unit_id,'pond-b');assert.equal(p.data.assignmentCycle.cycle_id,'cycle-b');assert.equal(p.data.draftAssignmentVersion,3);h.move();await p.reload();assert.equal(p.data.draftConflict,true);await p.correct();assert.equal(h.f.queue.list().length,0);await p.discardDraft();assert.equal(p.data.draftConflict,false);assert.equal(p.data.assignmentUnit,null)
})
test('空塘照片更正可只选塘，不自动选养殖轮次，原归属版本和权限检查保持',async()=>{
 const h=photoScene(),p=await h.open();h.f.queue.synchronize=async()=>{};h.respond(path=>({items:path.startsWith('/photo-assignment-units?')?photoUnits:[],has_more:false}));p.beginEdit();await p.assignmentUnit(pick(1));p.input(input('reason','拍摄时为空塘，仅更正到塘'))
 assert.equal(p.data.assignmentCycle,null);await p.correct()
 const command=h.f.queue.list()[0];assert.equal(command.payload.unit_id,'pond-b');assert.equal(command.payload.cycle_id,undefined);assert.equal(command.payload.expected_assignment_version,3);assert.equal(command.payload.expected_version,1)
 assert.equal(command.path,'/photos/photo-a/corrections');assert.equal(h.f.session.load('draft:photo-detail:photo-a').values.assignmentCycle,null)
 const denied=photoScene(),locked=await denied.open();locked.beginEdit();await locked.assignmentUnit(pick(1));locked.input(input('reason','无归档权限不能更正塘'));denied.permissions(['photos.read','photos.correct']);await locked.correct();assert.equal(denied.f.queue.list().length,0);assert.match(locked.data.error,/没有这项操作权限/)
})
test('照片选定轮次后仍按该轮次提交，可显式改回仅归塘且不改实际轮次目录',async()=>{
 const h=photoScene(),p=await h.open();h.f.queue.synchronize=async()=>{};p.beginEdit();await p.assignmentUnit(pick(1));p.assignmentCycle(pick(0));assert.equal(p.data.assignmentCycle.cycle_id,'cycle-b')
 p.clearAssignmentCycle();assert.equal(p.data.assignmentCycle,null);assert.equal(p.data.cycles[0].cycle_id,'cycle-b');assert.equal(h.f.queue.list().length,0);assert.equal(h.f.session.load('draft:photo-detail:photo-a').values.assignmentCycle,null)
 p.assignmentCycle(pick(0));p.input(input('reason','关联实际拍摄时轮次'));await p.correct();assert.equal(h.f.queue.list()[0].payload.cycle_id,'cycle-b')
 const markup=fs.readFileSync(require('node:path').join(__dirname,'../miniprogram/pages/gallery/detail/index.wxml'),'utf8');assert(markup.includes('仅确认所属塘（不关联轮次）'));assert(markup.includes('bindtap="clearAssignmentCycle"'))
})
test('读取轮次失败不能当作空塘提交，失败草稿重开仍需重新读取',async()=>{
 for(const error of [failure(),offline()]){
  const h=photoScene(),p=await h.open();h.f.queue.synchronize=async()=>{};p.beginEdit();h.respond(path=>{if(path.startsWith('/photo-assignment-options?'))throw error;return path.startsWith('/photo-assignment-units?')?{items:photoUnits,has_more:false}:path==='/photos/photo-a'?{photo_id:'photo-a',current_version:1,assignment_version:3,capture_at:rawTime,time_source:'EXIF',category_code:'NORMAL',allowed_actions:['CORRECT']}:{items:[]}})
  await p.assignmentUnit(pick(1));assert.equal(p.data.cycles,null);assert(p.data.error);p.input(input('reason','不得把读取失败当作空塘'));await p.correct();assert.equal(h.f.queue.list().length,0);assert.match(p.data.error,/轮次尚未读取|没有这项操作权限/)
  const reopened=await h.open();if(error.status===403)assert.equal(reopened.data.assignmentUnit,null,'撤权仍隐藏原草稿归属');else assert.equal(reopened.data.cycles,null);await reopened.correct();assert.equal(h.f.queue.list().length,0)
 }
})
test('照片草稿失权隐藏服务资料，换用户或公司不显示原草稿',async()=>{
 const h=photoScene(),p=await h.open();p.beginEdit();p.input(input('note','仅本人原公司草稿'));h.deny();await p.reload();assert.equal(p.data.photo.photo_id,undefined);assert.equal(p.data.url,'');assert.equal(p.data.canCorrect,false);assert.equal(h.f.queue.list().length,0)
 h.f.session.select({}, {organization_id:'company-b',name:'公司B'});h.permissions(permissions);h.respond(path=>path==='/photos/photo-a'?{photo_id:'photo-a',note:'公司B资料',current_version:1,category_code:'NORMAL',allowed_actions:[]}:{items:[]});await p.onShow();assert.equal(p.data.note,'公司B资料');assert.equal(p.data.dirty,false);assert.equal(p.data.editing,false)
})
test('本机照片只保留未提交编辑，不自动保存或同步；明确保存才改原本机命令',async()=>{
 const h=photoScene(),q=h.f.queue.add({kind:'photo',path:'/photos',payload:{capture_at:null,time_source:'UNKNOWN',category_code:'NORMAL',note:'本机原备注'},files:[{local_path:'wxfile://original.jpg'}]}),p=await h.open('local:'+q.id);p.beginEdit();p.input(input('note','待确认的本机修改'));await p.reload();assert.equal(p.data.note,'待确认的本机修改');assert.equal(h.f.queue.list()[0].payload.note,'本机原备注');await p.correct();assert.equal(h.f.queue.list()[0].id,q.id);assert.equal(h.f.queue.list()[0].payload.note,'待确认的本机修改');assert.equal(h.f.queue.list()[0].payload.capture_at,null);assert.equal(h.f.queue.list()[0].payload.time_source,'UNKNOWN');assert.equal(h.requests.filter(row=>row.method==='POST').length,0)
})
test('照片未知更正重开沿用原命令，不因草稿恢复改写原时间或坐标',async()=>{
 const h=photoScene(),p=await h.open();p.beginEdit();p.input(input('note','更正的照片备注'));p.input(input('reason','核实'));h.respond((path,method)=>{if(method==='POST')throw offline();return path==='/photos/photo-a'?{photo_id:'photo-a',current_version:1,assignment_version:3,category_code:'NORMAL',capture_at:rawTime,latitude:0,longitude:113.1256789,allowed_actions:['CORRECT']}:{items:[]}});await p.correct();const q=h.f.queue.list()[0],body=JSON.stringify(q.payload);assert.equal(q.payload.capture_at,undefined);assert.equal(q.payload.latitude,undefined);const saved=h.f.session.load('draft:photo-detail:photo-a',null);assert.equal(saved.commandId,q.id);assert.equal(saved.values.note,'更正的照片备注');assert.equal(saved.values.timeDirty,false);assert.equal(saved.values.positionDirty,false);const reopened=await h.open();assert.equal(reopened.data.pendingCommandId,q.id);assert.equal(reopened.data.note,'更正的照片备注');assert.equal(reopened.data.photo.note,undefined);await reopened.correct();assert.equal(h.f.queue.list().length,1);assert.equal(JSON.stringify(h.f.queue.list()[0].payload),body)
})
test('同步详情仅由已确认回执或固定原路径生成，点击不改队列',async()=>{
 const h=farm();h.permissions([...ALL,'photos.read']);const rows=[
  {path:'/photos',kind:'photo',state:'SYNCED',result:{photo_id:'saved-photo'},files:[],expected:'/pages/gallery/detail/index?id=saved-photo'},
  {path:'/production/events',state:'SYNCED',result:{record_id:'saved-record'},expected:'/pages/edit/index?id=saved-record'},
  {path:'/inventory/documents',state:'SYNCED',result:{record_id:'inventory-record'},expected:'/pages/edit/index?id=inventory-record'},
  {path:'/records/original-record/corrections',state:'NEEDS_ATTENTION',expected:'/pages/edit/index?id=original-record'},
  {path:'/photos/original-photo/voids',state:'RETRYABLE_ERROR',expected:'/pages/gallery/detail/index?id=original-photo'},
  {path:'/photos',kind:'photo',files:[{local_path:'wxfile://own.jpg'}],expected:'local'},
  {path:'/production/events',payload:{record_id:'not-confirmed'},result:{record_id:'not-confirmed'},state:'RETRYABLE_ERROR'},
  {path:'/photos',kind:'photo',state:'SYNCED',result:{photo_id:'../foreign?x=1'}},
  {path:'/evil/record/corrections',state:'SYNCED',result:{record_id:'foreign'}},
  {path:'/records/id/corrections?redirect=elsewhere',state:'NEEDS_ATTENTION'}
 ];rows.forEach((row,index)=>{const q=h.f.queue.add({path:row.path,kind:row.kind,payload:row.payload||{},files:row.files||[]});h.f.queue.update(q.id,{state:row.state||'LOCAL_ONLY',result:row.result||null});row.id=q.id});const p=page('sync',h.f);p.reload();const before=JSON.stringify(h.f.queue.list());for(const row of rows){const count=h.routes.length;p.openDetail(click(row.id));if(row.expected)assert.equal(h.routes.at(-1),row.expected==='local'?'/pages/gallery/detail/index?id='+encodeURIComponent('local:'+row.id):row.expected);else assert.equal(h.routes.length,count)}p.openDetail(click('foreign-id'));assert.equal(JSON.stringify(h.f.queue.list()),before)
})
test('同步旧画面切公司后不能点击进入原公司的详情',()=>{
 const h=farm(),q=h.f.queue.add({path:'/production/events',payload:{}});h.f.queue.update(q.id,{state:'SYNCED',result:{record_id:'saved-record'}});const p=page('sync',h.f);p.reload();h.f.session.select({}, {organization_id:'company-b',name:'公司B'});p.openDetail(click(q.id));assert.equal(h.routes.length,0);assert.equal(p.data.items.length,0)
})
test('详情布局保留必需原因、显式放弃和安全返回入口，不默认展开历史或误称只改备注',()=>{
 const photo=fs.readFileSync(require.resolve('../miniprogram/pages/gallery/detail/index.wxml'),'utf8'),edit=fs.readFileSync(require.resolve('../miniprogram/pages/edit/index.wxml'),'utf8'),sync=fs.readFileSync(require.resolve('../miniprogram/pages/sync/index.wxml'),'utf8')
 assert(photo.includes('editing && (canCorrect || canVoid || local)'));assert(photo.includes('wx:if="{{showHistory}}"'));assert(photo.includes("local?'保存本机修改':'保存更正'"));assert(!photo.includes('保存备注更正'));assert(photo.includes('bindtap="discardDraft" disabled="{{busy || loading}}"'));assert(edit.includes('放弃修改并重新读取'));assert(sync.includes('bindtap="openDetail"'));assert(!sync.includes('data-url='));for(const xml of [photo,edit,sync])assert(!xml.includes('ui-page-title'));for(const text of ['核对原作业内容','说明本次更正','每次版本与复核'])assert(!edit.includes(text));assert(edit.includes('更正／撤销原因（必填）'));assert(photo.includes('内容版本 {{item.revision_no}}'));assert(photo.includes('归属版本 {{item.assignment_version}}'))
 for(const xml of [photo,edit,sync]){const stack=[];for(const [,closing,name,attrs] of xml.matchAll(/<(\/?)([A-Za-z][\w-]*)\b((?:"[^"]*"|[^">])*)>/g)){if(closing)assert.equal(stack.pop(),name);else if(!/\/\s*$/.test(attrs))stack.push(name)}assert.equal(stack.length,0)}
})

test('投喂编号仅做短码展示，既有详情展开保留完整ID，编辑和更正请求不换编号或增读库存',async()=>{
 const lot='167166e2-c09f-490d-8c56-848c1bf6d3df',issue='856a1f40-c52e-48ce-be92-48caaf0a8e47',payload={event_type:'FEED',unit_id:'pond-a',cycle_id:'cycle-a',occurred_at:rawTime,note:'原投喂',feeds:[{lot_id:lot,issue_line_id:issue,quantity_kg:'5.000',source_binding_revision_id:'binding-original'}]},h=farm(path=>path==='/records/feed-record'?{record:{record_id:'feed-record',current_version:2},payload,allowed_actions:['CORRECT']}:{items:[]});h.permissions(['production.read','records.correct']);h.f.queue.synchronize=async()=>{};const p=page('edit',h.f);p.onLoad({id:'feed-record'});await p.onShow();const original=JSON.stringify(p.data.business);assert.deepEqual(structuredClone(p.data.feedIdentifiers),[{lotShort:'…1bf6d3df',issueShort:'…af0a8e47'}]);assert.equal(p.data.showFullRecord,false);p.toggleRecord();assert.equal(p.data.showFullRecord,true);assert.equal(JSON.stringify(p.data.business),original);assert(h.requests.every(row=>row.method==='GET'&&row.path.startsWith('/records/')));assert.equal(h.f.queue.list().length,0)
 const markup=fs.readFileSync(require.resolve('../miniprogram/pages/edit/index.wxml'),'utf8');assert(markup.includes('饲料编号 {{feedIdentifiers[index].lotShort'));assert(markup.includes('原领用编号 {{feedIdentifiers[index].issueShort'));assert.match(markup,/wx:if="\{\{showFullRecord\}\}" class="small technical-detail"><view>饲料完整编号 \{\{item.lot_id/);assert(!markup.includes('投喂批号 {{item.lot_id}}'))
 const missing=farm(path=>path==='/records/missing-feed'?{record:{record_id:'missing-feed',current_version:1},payload:{...payload,feeds:[{lot_id:'short',issue_line_id:null,quantity_kg:'0'}]},allowed_actions:[]}:{items:[]});missing.permissions(['production.read']);const other=page('edit',missing.f);other.onLoad({id:'missing-feed'});await other.onShow();assert.deepEqual(structuredClone(other.data.feedIdentifiers),[{lotShort:'short',issueShort:''}]);assert.equal(other.data.business.feeds[0].quantity_kg,'0');assert.equal(missing.f.queue.list().length,0)
 p.line({currentTarget:{dataset:{collection:'feeds',index:0,field:'quantity_kg'}},detail:{value:'6'}});p.input(input('reason','本次真实更正'));await p.correct();const command=h.f.queue.list()[0];assert(command,p.data.error);assert.equal(command.path,'/records/feed-record/corrections');assert.equal(command.payload.expected_version,2);assert.equal(command.payload.production.feeds[0].lot_id,lot);assert.equal(command.payload.production.feeds[0].issue_line_id,issue);assert.equal(command.payload.production.feeds[0].source_binding_revision_id,'binding-original');assert.equal(command.payload.production.feeds[0].quantity_kg,'6');assert(!Object.keys(command.payload.production.feeds[0]).some(key=>key.includes('Short')));assert(h.requests.every(row=>row.method==='GET'&&row.path.startsWith('/records/')))
})
