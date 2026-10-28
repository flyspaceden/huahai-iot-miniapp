const test=require('node:test'),assert=require('node:assert/strict')
const {farm,page,input,pick,ALL,offline,failure,deferred}=require('./production-page-harness')

const id='photo-a',draftKey='draft:photo-detail:'+id,reviewedKey='photo-reviewed-conflicts:'+id
const rawTime='2026-10-20T08:30:12.123456+08:00'
const editedTime='2026-10-19T23:45:16.654321+08:00'
const permissions=[...ALL,'photos.read','photos.correct','photos.void','photos.rearchive']
const photoUnits=['pond-a','pond-b'].map((unit_id,index)=>({unit_id,code:null,name:index?'二号塘':'一号塘',station_id:'base',station_name:'清水基地',group_id:'group',group_name:'一组',unit_type:'POND',status:'ACTIVE',business_timezone:null}))
const clone=value=>JSON.parse(JSON.stringify(value))
const correctionPath='/photos/'+id+'/corrections'

function scene(){
 let photo={photo_id:id,current_version:1,assignment_version:3,allowed_actions:['CORRECT','VOID'],category_code:'NORMAL',note:'服务器原备注',capture_at:rawTime,time_source:'EXIF',latitude:22.5,longitude:113.5,accuracy_m:'12',coordinate_system:'WGS84',unit_id:'pond-a',unit_name:'一号塘',assignment_state:'UNIT_CYCLE',original_capture_metadata:{capture_at:rawTime,time_source:'EXIF'}}
 let nextRead=null,postMode='conflict'
 const h=farm(async(path,method,body)=>{
  if(method==='GET'&&path==='/photos/'+id){
   if(nextRead){const take=nextRead;nextRead=null;return take()}
   return clone(photo)
  }
  if(method==='GET'&&path.startsWith('/photo-assignment-units?'))return{items:photoUnits,has_more:false}
  if(method==='GET'&&path.startsWith('/photo-assignment-options?'))return{items:[{cycle_id:'cycle-b',opened_at:'2026-10-01T00:00:00+08:00',closed_at:null,state:'OPEN'}],has_more:false}
  if(method==='GET'&&path.startsWith('/sync/receipts/'))throw failure('RESOURCE_NOT_FOUND',404)
  if(method==='POST'&&path===correctionPath){
   if(postMode==='offline')throw offline()
   if(postMode==='conflict')throw Object.assign(new Error('照片资料已被更新'),{reason_code:'VERSION_CONFLICT',status:409})
   photo={...photo,...clone(body),current_version:photo.current_version+1,assignment_version:body.unit_id?photo.assignment_version+1:photo.assignment_version}
   return{photo_id:id,revision:photo.current_version}
  }
  return{items:[],has_more:false}
 })
 h.permissions(permissions)
 h.f.session.save('directory',{units:[{unit_id:'pond-a',name:'一号塘'},{unit_id:'pond-b',name:'二号塘'}]})
 const open=async()=>{const p=page('gallery/detail',h.f);p.onLoad({id});await p.onShow();return p}
 return{...h,open,photo:()=>clone(photo),change:patch=>{photo={...photo,...patch}},nextRead:handler=>{nextRead=handler},posts:()=>h.requests.filter(row=>row.method==='POST'),postMode:value=>{postMode=value}}
}

async function editAll(p){
 p.beginEdit();p.input(input('note','现场核实后的照片备注'));p.input(input('reason','按原图核对时间、类别和归属'))
 const category=p.data.photoCategories.findIndex(row=>row.code==='FEED');assert.notEqual(category,-1);p.photoCategory(pick(category))
 p.metadata(input('captureAtDraft',editedTime));p.metadata(input('latitudeDraft','0'));p.metadata(input('longitudeDraft','0'));p.metadata(input('accuracyDraft','0'))
 p.coordinateSystem(pick(p.data.coordinateSystems.findIndex(row=>row.code==='WGS84')))
 await p.assignmentUnit(pick(p.data.units.findIndex(row=>row.unit_id==='pond-b')));p.assignmentCycle(pick(0))
}

async function conflicted(){
 const h=scene(),p=await h.open();await editAll(p)
 h.change({current_version:2,assignment_version:4,note:'别人已保存的最新版'})
 await p.correct();const q=h.f.queue.list()[0];assert(q,'真实更正应保留原失败命令');assert.equal(q.state,'NEEDS_ATTENTION');assert.equal(q.reason_code,'VERSION_CONFLICT')
 assert.equal(p.data.pendingConflict,true);assert.equal(p.data.error,'','冲突已读回最新版后只显示专用核对提示，不重复显示原409错误')
 await p.reload();assert.equal(p.data.photo.current_version,2);assert.equal(p.data.photo.assignment_version,4)
 return{...h,p,q:clone(q)}
}

function retainedDraft(p){
 assert.equal(p.data.note,'现场核实后的照片备注');assert.equal(p.data.reason,'按原图核对时间、类别和归属');assert.equal(p.data.category,'FEED')
 assert.equal(p.data.captureAtDraft,editedTime);assert.equal(p.data.latitudeDraft,'0');assert.equal(p.data.longitudeDraft,'0');assert.equal(p.data.accuracyDraft,'0');assert.equal(p.data.coordinateSystemDraft,'WGS84')
 assert.equal(p.data.timeDirty,true);assert.equal(p.data.positionDirty,true);assert.equal(p.data.assignmentUnit.unit_id,'pond-b');assert.equal(p.data.assignmentCycle.cycle_id,'cycle-b')
}
function originalUnchanged(h,q){assert.deepEqual(clone(h.f.queue.list().find(row=>row.id===q.id)),q)}
function notReviewed(h,q){assert.ok(!(h.f.session.load(reviewedKey,[])||[]).includes(q.id));originalUnchanged(h,q)}

test('确定版本冲突先展示最新版并保留全部原草稿；显式核对只读不提交，手动保存才新建命令',async()=>{
 const h=await conflicted(),{p,q}=h;assert.equal(p.data.pendingConflict,true);assert.equal(p.data.pendingCommandId,q.id);retainedDraft(p)
 const postCount=h.posts().length,queueCount=h.f.queue.list().length
 await p.reviewConflict()
 assert.equal(h.posts().length,postCount);assert.equal(h.f.queue.list().length,queueCount);originalUnchanged(h,q)
 assert.equal(p.data.pendingCommandId,null);assert.equal(p.data.pendingConflict,false);assert.equal(p.data.dirty,true);assert.equal(p.data.draftConflict,false);assert.equal(p.data.editing,true)
 assert.equal(p.data.draftVersion,2);assert.equal(p.data.draftAssignmentVersion,4);retainedDraft(p)
 assert.ok(h.f.session.load(reviewedKey,[]).includes(q.id));assert.equal(h.f.session.load(draftKey,null).version,2)
 h.postMode('success');await p.correct()
 const rows=h.f.queue.list(),next=rows.find(row=>row.id!==q.id);assert.equal(rows.length,2);assert.notEqual(next.id,q.id);assert.equal(next.state,'SYNCED')
 assert.equal(next.payload.expected_version,2);assert.equal(next.payload.expected_assignment_version,4);assert.equal(next.payload.capture_at,editedTime);assert.equal(next.payload.time_source,'USER_REPORTED')
 assert.equal(next.payload.latitude,0);assert.equal(next.payload.longitude,0);assert.equal(next.payload.accuracy_m,'0');assert.equal(next.payload.coordinate_system,'WGS84');assert.equal(next.payload.category_code,'FEED')
 assert.equal(next.payload.unit_id,'pond-b');assert.equal(next.payload.cycle_id,'cycle-b');assert.equal(next.payload.note,'现场核实后的照片备注');assert.equal(next.payload.reason,'按原图核对时间、类别和归属');originalUnchanged(h,q)
 const reopened=await h.open();assert.equal(reopened.data.pendingCommandId,null);assert.equal(reopened.data.pendingConflict,false);assert.equal(reopened.data.dirty,false)
 assert.ok(h.f.session.load(reviewedKey,[]).includes(q.id),'成功清草稿不能清掉已核对失败索引');originalUnchanged(h,q)
})

test('核对后的草稿重开仍绑定最新版，旧冲突不复活锁页，也不自动提交',async()=>{
 const h=await conflicted();await h.p.reviewConflict();const before=JSON.stringify(h.f.queue.list()),posts=h.posts().length
 const reopened=await h.open();retainedDraft(reopened);assert.equal(reopened.data.pendingCommandId,null);assert.equal(reopened.data.pendingConflict,false);assert.equal(reopened.data.draftVersion,2);assert.equal(reopened.data.draftAssignmentVersion,4)
 assert.equal(JSON.stringify(h.f.queue.list()),before);assert.equal(h.posts().length,posts)
})

test('首次冲突读回最新版失败时保留读取错误，不能被原409消息覆盖',async()=>{
 for(const problem of [offline(),failure()]){
  const h=scene(),p=await h.open();await editAll(p);h.change({current_version:2,assignment_version:4});h.nextRead(()=>{throw problem});await p.correct()
  const q=h.f.queue.list()[0];assert.equal(q.state,'NEEDS_ATTENTION');assert.equal(q.reason_code,'VERSION_CONFLICT');assert.equal(p.data.pendingCommandId,q.id);assert.equal(p.data.pendingConflict,true)
  assert.ok(p.data.error);assert.ok(!p.data.error.includes('照片资料已被更新'),'应显示新读取失败，不能再throw原409覆盖它')
  if(problem.status===403){assert.equal(p.data.photo.photo_id,undefined);assert.equal(p.data.canCorrect,false)}
 }
})

test('照片或归属版本又变化时只展示新资料并继续锁定，必须再次显式核对',async()=>{
 for(const patch of [{current_version:3},{assignment_version:5}]){
  const h=await conflicted();h.change(patch);await h.p.reviewConflict()
  assert.equal(h.p.data.pendingCommandId,h.q.id);assert.equal(h.p.data.pendingConflict,true);assert.ok(h.p.data.error);assert.equal(h.p.data.photo.current_version,h.photo().current_version);assert.equal(h.p.data.photo.assignment_version,h.photo().assignment_version);retainedDraft(h.p);notReviewed(h,h.q)
  const count=h.posts().length;await h.p.reviewConflict();assert.equal(h.p.data.pendingCommandId,null);assert.equal(h.posts().length,count);assert.equal(h.p.data.draftVersion,h.photo().current_version);assert.equal(h.p.data.draftAssignmentVersion,h.photo().assignment_version);originalUnchanged(h,h.q)
 }
})

test('核对读取失败不释放原命令或丢掉原草稿，联网重开仍可核对',async()=>{
 const h=await conflicted();h.nextRead(()=>{throw offline()});await h.p.reviewConflict()
 assert.equal(h.p.data.pendingCommandId,h.q.id);assert.ok(h.p.data.error);retainedDraft(h.p);notReviewed(h,h.q)
 const reopened=await h.open();assert.equal(reopened.data.pendingConflict,true);retainedDraft(reopened);assert.equal(reopened.data.pendingCommandId,h.q.id)
})

test('核对时服务拒绝访问，隐藏旧资料且原失败记录和已保存草稿仍保留',async()=>{
 for(const status of [401,403]){
  const h=await conflicted(),draft=h.f.session.load(draftKey,null),storageKey=h.f.session.key(draftKey);h.nextRead(()=>{throw failure(status===401?'AUTH_REQUIRED':'SCOPE_FORBIDDEN',status)});await h.p.reviewConflict()
  assert.equal(h.p.data.photo.photo_id,undefined);assert.equal(h.p.data.canCorrect,false);assert.equal(h.p.data.url,'');assert.equal(h.posts().length,1)
  if(status===401){h.f.session.login({user:{user_id:'page-user'},access_token:'restored-token'});h.f.session.select({}, {organization_id:'company-a',name:'原公司'});h.permissions(permissions)}
  if(status===403)assert.equal(h.f.session.load(draftKey,null),null,'权限阻断后缓存应隐藏，而不是被当作授权资料展示')
  else assert.deepEqual(clone(h.f.session.load(draftKey,null)),clone(draft))
  assert.deepEqual(clone(h.stored.get(storageKey)),clone(draft));notReviewed(h,h.q)
 }
})

test('核对期间设置权限被撤回，不能凭旧allowed_actions开放新更正',async()=>{
 for(const removed of ['photos.correct','photos.rearchive']){
  const h=await conflicted(),held=deferred();h.nextRead(()=>held.promise);const running=h.p.reviewConflict()
  await Promise.resolve();h.permissions(permissions.filter(code=>code!==removed));held.resolve(h.photo());await running
  assert.equal(h.p.data.pendingCommandId,h.q.id);notReviewed(h,h.q);assert.equal(h.posts().length,1)
 }
})

test('核对返回的照片已不可更正时不解锁，不改动原失败命令',async()=>{
 const h=await conflicted();h.change({allowed_actions:['VOID']});await h.p.reviewConflict()
 assert.equal(h.p.data.pendingCommandId,h.q.id);assert.equal(h.p.data.canCorrect,false);notReviewed(h,h.q);assert.equal(h.posts().length,1)
})

test('核对期间切换公司，迟到响应不能把原公司草稿、索引或命令带入新公司',async()=>{
 const h=await conflicted(),held=deferred(),original=h.photo();h.nextRead(()=>held.promise);const running=h.p.reviewConflict();await Promise.resolve()
 h.f.session.select({}, {organization_id:'company-b',name:'另一公司'});h.permissions(permissions);h.change({note:'另一公司的照片'});await h.p.reload();held.resolve(original);await running
 assert.equal(h.p.data.pendingCommandId,null);assert.equal(h.p.data.note,'另一公司的照片');assert.equal(h.p.data.dirty,false);assert.equal(h.f.queue.list().length,0);assert.equal(h.f.session.load(reviewedKey,null),null);assert.equal(h.f.session.load(draftKey,null),null)
 h.f.session.select({}, {organization_id:'company-a',name:'原公司'});h.permissions(permissions);notReviewed(h,h.q)
})

test('核对期间切换用户，同公司的另一成员不能接续原草稿或核对索引',async()=>{
 const h=await conflicted(),held=deferred();h.nextRead(()=>held.promise);const running=h.p.reviewConflict();await Promise.resolve()
 h.f.session.login({user:{user_id:'other-user'},access_token:'other-token'});h.f.session.select({}, {organization_id:'company-a',name:'原公司'});h.permissions(permissions);await h.p.reload();held.resolve(h.photo());await running
 assert.equal(h.f.queue.list().length,0);assert.equal(h.f.session.load(reviewedKey,null),null);assert.equal(h.p.data.dirty,false);assert.notEqual(h.p.data.note,'现场核实后的照片备注')
})

test('离页或后发reload超车时，迟到核对响应不写草稿索引或释放原锁',async()=>{
 for(const action of ['unload','reload']){
  const h=await conflicted(),held=deferred(),old=h.photo();h.nextRead(()=>held.promise);const running=h.p.reviewConflict();await Promise.resolve()
  if(action==='unload')h.p.onUnload();else{h.change({current_version:3});await h.p.reload()}
  held.resolve(old);await running;notReviewed(h,h.q);assert.equal(h.p.data.pendingCommandId,h.q.id)
  if(action==='reload')assert.equal(h.p.data.photo.current_version,3)
 }
})

test('新草稿或已核对索引保存失败均不解锁，重开不能跳过本次冲突',async()=>{
 for(const key of [draftKey,reviewedKey]){
  const h=await conflicted(),save=h.f.session.save.bind(h.f.session)
  h.f.session.save=(name,value)=>{if(name===key&&value)throw new Error('本机保存失败');return save(name,value)}
  await h.p.reviewConflict();assert.equal(h.p.data.pendingCommandId,h.q.id);assert.ok(h.p.data.error);notReviewed(h,h.q)
  h.f.session.save=save;const reopened=await h.open();assert.equal(reopened.data.pendingCommandId,h.q.id);assert.equal(reopened.data.pendingConflict,true);retainedDraft(reopened)
 }
})

test('多次真实版本冲突逐次核对；重开和最终成功都不复活任何已核对旧失败',async()=>{
 const h=await conflicted();await h.p.reviewConflict();h.change({current_version:3,assignment_version:5});await h.p.correct();const second=clone(h.f.queue.list().find(row=>row.id!==h.q.id));assert.equal(second.reason_code,'VERSION_CONFLICT')
 await h.p.reload();assert.equal(h.p.data.pendingCommandId,second.id);assert.equal(h.p.data.pendingConflict,true);await h.p.reviewConflict()
 const reviewed=h.f.session.load(reviewedKey,[]);assert.ok(reviewed.includes(h.q.id));assert.ok(reviewed.includes(second.id));assert.equal(new Set(reviewed).size,reviewed.length)
 const reopened=await h.open();retainedDraft(reopened);assert.equal(reopened.data.pendingCommandId,null);h.postMode('success');await reopened.correct()
 const final=await h.open();assert.equal(final.data.pendingCommandId,null);assert.equal(final.data.pendingConflict,false);assert.equal(final.data.dirty,false);assert.equal(h.f.queue.list().length,3);originalUnchanged(h,h.q);originalUnchanged(h,second)
})

test('旧客户端没有草稿快照时从原失败payload恢复完整草稿，原失败不变',async()=>{
 const h=await conflicted();h.f.session.save(draftKey,null);const reopened=await h.open()
 assert.equal(reopened.data.pendingCommandId,h.q.id);assert.equal(reopened.data.pendingConflict,true);retainedDraft(reopened)
 assert.equal(reopened.data.draftVersion,1);assert.equal(reopened.data.draftAssignmentVersion,3);assert.equal(h.f.session.load(draftKey,null),null)
 const count=h.posts().length;await reopened.reviewConflict();assert.equal(reopened.data.pendingCommandId,null);assert.equal(reopened.data.draftVersion,2);assert.equal(reopened.data.draftAssignmentVersion,4);assert.equal(h.posts().length,count);retainedDraft(reopened);originalUnchanged(h,h.q)
})

test('已核对草稿可以明确放弃，旧失败索引独立保留且不重新锁页',async()=>{
 const h=await conflicted();await h.p.reviewConflict();const count=h.posts().length;await h.p.discardDraft()
 assert.equal(h.p.data.note,'别人已保存的最新版');assert.equal(h.p.data.dirty,false);assert.equal(h.p.data.editing,false);assert.equal(h.p.data.pendingCommandId,null);assert.equal(h.f.session.load(draftKey,null),null);assert.ok(h.f.session.load(reviewedKey,[]).includes(h.q.id))
 const reopened=await h.open();assert.equal(reopened.data.pendingCommandId,null);assert.equal(reopened.data.pendingConflict,false);assert.equal(reopened.data.dirty,false);assert.equal(h.posts().length,count);originalUnchanged(h,h.q)
})

test('新更正已成功但草稿清理失败时，连点与重开不重复提交，存储恢复后旧冲突仍不锁页',async()=>{
 const h=await conflicted();await h.p.reviewConflict();h.postMode('success');const save=h.f.session.save.bind(h.f.session)
 h.f.session.save=(key,value)=>{if(key===draftKey&&value===null)throw new Error('成功后本机草稿清理失败');return save(key,value)}
 await h.p.correct();const success=clone(h.f.queue.list().find(row=>row.id!==h.q.id));assert.equal(success.state,'SYNCED');assert.match(h.p.data.error,/清理失败/)
 const count=h.posts().length;await h.p.correct();await h.p.correct();const reopened=await h.open();await reopened.correct()
 assert.equal(h.posts().length,count);assert.equal(h.f.queue.list().length,2);originalUnchanged(h,h.q);originalUnchanged(h,success)
 h.f.session.save=save;const restored=await h.open();assert.equal(restored.data.pendingCommandId,null);assert.equal(restored.data.pendingConflict,false);assert.equal(restored.data.dirty,false);assert.equal(h.f.session.load(draftKey,null),null);assert.ok(h.f.session.load(reviewedKey,[]).includes(h.q.id));assert.equal(h.posts().length,count)
})

test('未知结果、其他确定失败、撤销冲突及其他照片的失败都不开放冲突核对',async()=>{
 for(const item of [
  {state:'LOCAL_ONLY',reason_code:'VERSION_CONFLICT',path:correctionPath},
  {state:'WAITING_DEPENDENCY',reason_code:'VERSION_CONFLICT',path:correctionPath},
  {state:'UPLOADING',reason_code:'VERSION_CONFLICT',path:correctionPath},
  {state:'SUBMITTING',reason_code:'VERSION_CONFLICT',path:correctionPath},
  {state:'RETRYABLE_ERROR',reason_code:'NETWORK_ERROR',path:correctionPath},
  {state:'RETRYABLE_ERROR',reason_code:'VERSION_CONFLICT',path:correctionPath},
  {state:'NEEDS_ATTENTION',path:correctionPath},
  {state:'NEEDS_ATTENTION',reason_code:'SCOPE_FORBIDDEN',path:correctionPath},
  {state:'NEEDS_ATTENTION',reason_code:'VERSION_CONFLICT',path:'/photos/'+id+'/voids'},
  {state:'NEEDS_ATTENTION',reason_code:'VERSION_CONFLICT',path:'/photos/another-photo/corrections'}
 ]){
  const h=scene(),queued=h.f.queue.add({path:item.path,payload:{expected_version:1,note:'原草稿',reason:'原原因'}});h.f.queue.update(queued.id,{...item,attempted:true,error:'原失败信息'})
  const q=clone(h.f.queue.list()[0]),p=await h.open(),count=h.requests.length;assert.equal(p.data.pendingConflict,false)
  await p.reviewConflict();assert.equal(h.requests.length,count);assert.equal(h.f.session.load(reviewedKey,null),null);originalUnchanged(h,q)
  if(item.path.includes(id))assert.equal(p.data.pendingCommandId,q.id);else assert.equal(p.data.pendingCommandId,null)
 }
})
