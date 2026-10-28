const test=require('node:test'),assert=require('node:assert/strict')
const {farm,page,pick,input,offline,failure,deferred}=require('./production-page-harness')
const at='2026-10-20T23:30:12.123456Z'
const cycle=(id,state='OPEN')=>({cycle_id:id,opened_at:at,closed_at:state==='OPEN'?null:'2026-10-22T00:00:00Z',state})
const unit=(id,name='一号塘',patch={})=>({unit_id:id,code:null,name,station_id:'base',station_name:'清水基地',group_id:'group',group_name:'一组',unit_type:'POND',status:'ACTIVE',business_timezone:'Asia/Shanghai',...patch})
const units=()=>({items:[unit('pond-a'),unit('pond-b','二号塘')],has_more:false})
function scene(options,unitOptions=units,captureAt=at){
 const h=farm((path,method)=>{
  if(path==='/photos/photo')return{photo_id:'photo',current_version:2,assignment_version:3,allowed_actions:['CORRECT'],category_code:'NORMAL',note:'现场照片',assignment_state:'UNASSIGNED',capture_at:captureAt,time_source:captureAt?'USER_REPORTED':'UNKNOWN',created_at:'2026-10-28T23:50:00Z'}
  if(path.startsWith('/photo-assignment-units?'))return unitOptions(path)
  if(path.startsWith('/photo-assignment-options?'))return options(path)
  if(path.startsWith('/units/'))throw Error('照片归档不能读取生产接口')
  return{items:[],has_more:false}
 })
 h.permissions(['photos.read','photos.correct','photos.rearchive'])
 h.f.session.save('bootstrap',{member:{permissions:['photos.read','photos.correct','photos.rearchive']},units:[],business_timezones:{}})
 h.f.session.save('directory',{units:[]})
 h.f.queue.synchronize=async()=>{}
 return{...h,async open(){const p=page('gallery/detail',h.f);p.onLoad({id:'photo'});await p.onShow();return p}}
}
test('仅照片归档权限读取必要轮次完整分页，每页保留塘参数，显示基地起止时间且保留原值',async()=>{
 const rows=[cycle('first'),cycle('second','CLOSED')],h=scene(path=>({items:[path.includes('cursor=')?rows[1]:rows[0]],has_more:!path.includes('cursor='),next_cursor:path.includes('cursor=')?null:'next & page'})),p=await h.open()
 await p.assignmentUnit(pick(1))
 assert.equal(p.data.units[1].unit_id,'pond-b');assert.match(p.data.units[1].pickerLabel,/清水基地.*一组.*二号塘/);assert.equal(h.f.session.load('directory').units.length,0)
 const reads=h.requests.filter(row=>row.path.startsWith('/photo-assignment-options?'));assert.equal(reads.length,2)
 assert.equal(reads[0].path,'/photo-assignment-options?unit_id=pond-b&limit=200');assert.equal(reads[1].path,'/photo-assignment-options?unit_id=pond-b&limit=200&cursor=next%20%26%20page')
 assert(!h.requests.some(row=>row.path.startsWith('/units/')||row.path.startsWith('/production/')))
 assert.equal(p.data.cycles.length,2);assert.equal(p.data.cycles[0].opened_at,at);assert.match(p.data.cycles[0].label,/2026-10-21 07:30/);assert.match(p.data.cycles[0].label,/北京时间/);assert.match(p.data.cycles[1].label,/2026-10-22 08:00/)
 p.assignmentCycle(pick(1));p.input(input('reason','核对归档轮次'));await p.correct();const q=h.f.queue.list()[0]
 assert.equal(q.payload.cycle_id,'second');assert.equal(q.payload.unit_id,'pond-b');assert.equal(q.payload.expected_version,2);assert.equal(q.payload.expected_assignment_version,3)
 assert.equal(p.data.cycles[1].closed_at,rows[1].closed_at);assert(!h.f.permissions()['production.read'])
})
test('第一页空但仍有下一页不能当空塘，全部读完才提供轮次',async()=>{
 const held=deferred(),h=scene(path=>path.includes('cursor=')?held.promise:{items:[],has_more:true,next_cursor:'next'}),p=await h.open(),read=p.assignmentUnit(pick(0))
 for(let i=0;i<20&&h.requests.filter(row=>row.path.startsWith('/photo-assignment-options?')).length<2;i++)await Promise.resolve()
 assert.equal(p.data.cycles,null);p.input(input('reason','等待完整目录'));await p.correct();assert.equal(h.f.queue.list().length,0)
 held.resolve({items:[cycle('later')],has_more:false});await read;assert.equal(p.data.cycles[0].cycle_id,'later')
})
for(const mode of ['repeated','missing','shape','extra','malformed','duplicate','denied','offline'])test(mode+'读取失败保留未就绪标记，不把不完整选项当空塘提交',async()=>{
 const h=scene(path=>{
  if(mode==='denied')throw failure();if(mode==='offline')throw offline()
  if(mode==='missing')return{items:[],has_more:true}
  if(mode==='shape')return{items:[]}
  if(mode==='extra')return{items:[{...cycle('extra'),quantity_kg:'不可作为归档选项'}],has_more:false}
  if(mode==='malformed')return{items:[{cycle_id:'bad',opened_at:'2026-02-31T00:00:00Z',closed_at:null,state:'OPEN'}],has_more:false}
  return{items:mode==='duplicate'?[cycle('same')]:[],has_more:mode==='repeated'||!path.includes('cursor='),next_cursor:'same'}
 }),p=await h.open();await p.assignmentUnit(pick(0));assert.equal(p.data.cycles,null);assert(p.data.error);p.input(input('reason','目录未完整读取'));await p.correct();assert.equal(h.f.queue.list().length,0)
})
for(const change of ['company','pond','hide'])test(change+'切换后不读取下一页或发布旧归档选项',async()=>{
 const held=deferred(),h=scene(path=>path.includes('pond-b')?{items:[cycle('new')],has_more:false}:held.promise),p=await h.open(),old=p.assignmentUnit(pick(0))
 await Promise.resolve();if(change==='company')h.f.session.select({access_token:'new'},{organization_id:'company-b'});else if(change==='pond')await p.assignmentUnit(pick(1));else p.onHide()
 const before=JSON.stringify(p.data);held.resolve({items:[cycle('old')],has_more:true,next_cursor:'must-not-read'});await old
 assert.equal(JSON.stringify(p.data),before);assert(!h.requests.some(row=>row.path.includes('must-not-read')))
})
test('缺基地时区明确待核对，作废轮次不可选，也不改原始时间或造轮次',async()=>{
 const h=scene(()=>({items:[cycle('void','VOIDED'),cycle('open')],has_more:false}),()=>({items:[unit('pond-a','一号塘',{business_timezone:null})],has_more:false})),p=await h.open();h.f.session.save('bootstrap',{member:{permissions:['photos.read','photos.correct','photos.rearchive']},business_timezones:{base:'Asia/Shanghai'}})
 await p.assignmentUnit(pick(0));assert.match(p.data.cycles[1].label,/基地时区待核对/);assert.equal(p.data.cycles[1].opened_at,at);assert.equal(p.data.cycles[0].unavailable,true)
 p.assignmentCycle(pick(0));assert.equal(p.data.assignmentCycle,null);assert.match(p.data.error,/作废/);assert.equal(h.f.queue.list().length,0)
})
test('归属塘必要目录读完整分页，停用和非水产单元不丢，编号前导零与目录时区保持',async()=>{
 const h=scene(()=>({items:[],has_more:false}),path=>path.includes('cursor=')?{items:[unit('pond-b','鸡舍',{code:'0034',unit_type:'COOP',status:'INACTIVE',business_timezone:null})],has_more:false}:{items:[unit('pond-a')],has_more:true,next_cursor:'units & next'}),p=await h.open()
 assert.equal(p.data.units.length,2);assert.equal(p.data.units[1].code,'0034');assert.equal(p.data.units[1].business_timezone,null);assert.match(p.data.units[1].pickerLabel,/0034.*已停用/)
 assert(h.requests.some(row=>row.path==='/photo-assignment-units?limit=200&cursor=units%20%26%20next'))
 await p.assignmentUnit(pick(1));p.input(input('reason','归档到拍摄时使用的鸡舍'));await p.correct();assert.equal(h.f.queue.list()[0].payload.unit_id,'pond-b')
})
for(const mode of ['denied','offline','missing','missing-cursor','repeated','duplicate','extra'])test('归属塘目录'+mode+'不回退到bootstrap或旧directory，旧选择不得复活',async()=>{
 const h=scene(()=>({items:[],has_more:false}),()=>{
  if(mode==='denied')throw failure();if(mode==='offline')throw offline()
  if(mode==='missing')return{items:[]}
  if(mode==='missing-cursor')return{items:[],has_more:true}
  if(mode==='repeated')return{items:[],has_more:true,next_cursor:'same'}
  return{items:mode==='duplicate'?[unit('pond-a'),unit('pond-a')]:[{...unit('pond-a'),count:'越界字段'}],has_more:false}
 })
 h.f.session.save('directory',{units:[unit('cached-pond')]});const boot=h.f.session.load('bootstrap');h.f.session.save('bootstrap',{...boot,units:[unit('cached-pond')]})
 const p=await h.open();assert.equal(p.data.units.length,0);assert(p.data.assignmentUnitsError);p.data.assignmentUnit=unit('cached-pond');p.data.cycles=[];p.input(input('reason','不可借旧目录归档'));await p.correct();assert.equal(h.f.queue.list().length,0)
})
for(const change of ['company','hide'])test('冷读归属塘目录'+change+'后不显示旧单位或继续下一页',async()=>{
 const held=deferred(),h=scene(()=>({items:[],has_more:false}),()=>held.promise),p=page('gallery/detail',h.f);p.onLoad({id:'photo'});const loading=p.onShow()
 for(let i=0;i<30&&!h.requests.some(row=>row.path.startsWith('/photo-assignment-units?'));i++)await Promise.resolve()
 if(change==='company')h.f.session.select({access_token:'new'},{organization_id:'company-b'});else p.onHide()
 held.resolve({items:[unit('old')],has_more:true,next_cursor:'must-not-read'});await loading;assert.equal(p.data.units.length,0);assert(!h.requests.some(row=>row.path.includes('must-not-read')))
})
test('冷读归属塘遇401清认证，旧离线命令和原件存储保持',async()=>{
 const h=scene(()=>({items:[],has_more:false}),()=>{throw failure('AUTH_REQUIRED',401)});h.f.queue.add({path:'/photos',kind:'photo',payload:{note:'原命令'},files:[{local_path:'/persistent/original.png'}]});const before=JSON.stringify([...h.stored.entries()].filter(([key])=>key.includes('queue:')))
 const p=await h.open();assert.equal(h.f.session.snapshot().userId,'');assert.equal(p.data.units.length,0);assert.equal(p.data.canCorrect,false);assert.equal(JSON.stringify([...h.stored.entries()].filter(([key])=>key.includes('queue:'))),before)
})
test('照片只读不能借通用归档权限提前读取操作目录',async()=>{
 const h=scene(()=>{throw Error('不应读取轮次')});h.respond(path=>path==='/photos/photo'?{photo_id:'photo',current_version:1,allowed_actions:[]}:{items:[],has_more:false});h.permissions(['photos.read','photos.rearchive']);const p=await h.open()
 assert.equal(p.data.canCorrect,false);assert.equal(p.data.units.length,0);assert(!h.requests.some(row=>row.path.startsWith('/photo-assignment-')))
})
test('旧草稿归属塘被撤权后保留输入但不能凭旧轮次目录提交',async()=>{
 const h=scene(()=>({items:[cycle('current')],has_more:false})),p=await h.open();await p.assignmentUnit(pick(0));p.assignmentCycle(pick(0));p.input(input('reason','待核对原选择'))
 h.respond(path=>path==='/photos/photo'?{photo_id:'photo',current_version:2,assignment_version:3,allowed_actions:['CORRECT'],capture_at:at,time_source:'USER_REPORTED'}:path.startsWith('/photo-assignment-units?')?{items:[unit('pond-b')],has_more:false}:{items:[],has_more:false})
 await p.reload();assert.deepEqual(Array.from(p.data.units,row=>row.unit_id),['pond-b']);assert.equal(p.data.assignmentUnit.unit_id,'pond-a');assert.equal(p.data.cycles,null);await p.correct();assert.equal(h.f.queue.list().length,0);assert.match(p.data.error,/重新读取归属塘/)
})
test('草稿恢复按当前目录重新定位原塘和原轮次，不随新增选项误高亮其他轮次',async()=>{
 const h=scene(()=>({items:[cycle('chosen')],has_more:false})),p=await h.open();await p.assignmentUnit(pick(0));p.assignmentCycle(pick(0));p.input(input('reason','保留原来明确选择'))
 h.respond(path=>path==='/photos/photo'?{photo_id:'photo',current_version:2,assignment_version:3,allowed_actions:['CORRECT'],capture_at:at,time_source:'USER_REPORTED'}:path.startsWith('/photo-assignment-units?')?{items:[unit('pond-b'),unit('pond-a')],has_more:false}:{items:[cycle('new'),cycle('chosen')],has_more:false})
 await p.reload();assert.equal(p.data.assignmentUnit.unit_id,'pond-a');assert.equal(p.data.assignmentUnitIndex,1);assert.equal(p.data.assignmentCycle.cycle_id,'chosen');assert.equal(p.data.assignmentCycleIndex,1);assert.equal(h.f.queue.list().length,0)
})
test('旧pending更正无草稿时保留原轮次编号提示，不伪显示空塘或改原命令',async()=>{
 const h=scene(()=>({items:[],has_more:false})),pending=h.f.queue.add({path:'/photos/photo/corrections',payload:{expected_version:2,expected_assignment_version:3,unit_id:'pond-a',cycle_id:'historical-cycle-12345678',reason:'原更正',note:'原内容'}}),before=JSON.stringify(h.f.queue.list())
 const p=await h.open();assert.equal(p.data.pendingCommandId,pending.id);assert.equal(p.data.assignmentCycle.cycle_id,'historical-cycle-12345678');assert.match(p.data.assignmentCycle.label,/原选择轮次.*12345678/);assert.equal(p.data.assignmentCycle.opened_at,undefined)
 assert.equal(JSON.stringify(h.f.queue.list()),before);assert.equal(h.f.session.load('draft:photo-detail:photo',null),null)
})
test('日期完全未知的冷路径只确认授权塘，不读取轮次或虚构拍摄时间',async()=>{
 const h=scene(()=>{throw Error('未知日期不得读取周期')},units,null),p=await h.open();await p.assignmentUnit(pick(0));p.input(input('reason','只确认照片所属塘'));await p.correct()
 assert.equal(h.requests.filter(row=>row.path.startsWith('/photo-assignment-options?')).length,0);assert.equal(p.data.assignmentCycle,null);assert.equal(p.data.assignmentHasTime,false)
 const body=h.f.queue.list()[0].payload;assert.equal(body.unit_id,'pond-a');assert.equal(body.cycle_id,undefined);assert.equal(body.capture_at,undefined);assert.equal(body.time_source,undefined);assert.equal(body.expected_assignment_version,3)
})
test('明确清空原拍摄时间后只确认塘，清掉当前轮次选择并沿原metadataCorrection发null',async()=>{
 const h=scene(()=>({items:[cycle('known')],has_more:false})),p=await h.open();await p.assignmentUnit(pick(0));p.assignmentCycle(pick(0));const reads=h.requests.filter(row=>row.path.startsWith('/photo-assignment-options?')).length
 await p.metadata(input('captureAtDraft',''));assert.equal(p.data.assignmentCycle,null);assert.equal(p.data.assignmentHasTime,false);assert.equal(h.requests.filter(row=>row.path.startsWith('/photo-assignment-options?')).length,reads)
 p.input(input('reason','原时间无依据，暂只确认塘'));await p.correct();assert.equal(h.f.queue.list()[0].payload.capture_at,null);assert.equal(h.f.queue.list()[0].payload.time_source,'UNKNOWN')
})
test('未知日期后补有效时间才加载完整轮次，不自动选任何周期',async()=>{
 const h=scene(()=>({items:[cycle('later')],has_more:false}),units,null),p=await h.open();await p.assignmentUnit(pick(0));assert.equal(h.requests.filter(row=>row.path.startsWith('/photo-assignment-options?')).length,0)
 await p.metadata(input('captureAtDraft',at));assert.equal(p.data.assignmentHasTime,true);assert.equal(p.data.cycles[0].cycle_id,'later');assert.equal(p.data.assignmentCycle,null)
 p.assignmentCycle(pick(0));p.input(input('reason','补足真实拍摄时间'));await p.correct();assert.equal(h.f.queue.list()[0].payload.capture_at,at);assert.equal(h.f.queue.list()[0].payload.cycle_id,'later')
})
test('日期未知不能绕过失败的授权塘目录，明确周期但缺时间不当作仅归塘提交',async()=>{
 const denied=scene(()=>({items:[],has_more:false}),()=>{throw offline()},null),p=await denied.open();p.data.assignmentUnit=unit('cached');p.data.cycles=[];p.input(input('reason','不能借未知日期越权'));await p.correct();assert.equal(denied.f.queue.list().length,0)
 const h=scene(()=>({items:[],has_more:false}),units,null),q=await h.open();await q.assignmentUnit(pick(0));q.data.assignmentCycle={cycle_id:'original',label:'原选择轮次'};q.input(input('reason','需要先确认时间'));await q.correct();assert.equal(h.f.queue.list().length,0);assert.match(q.data.error,/拍摄时间/)
})
test('取消归属选择只改本机草稿，保留备注原因和时间，旧周期读回不能恢复选择',async()=>{
 const held=deferred(),h=scene(()=>held.promise),p=await h.open();await p.metadata(input('captureAtDraft',at));const choosing=p.assignmentUnit(pick(0));await Promise.resolve()
 p.input(input('note','只想保存这条说明'));p.input(input('reason','误选塘后保留其它更正'));const version=p.data.draftVersion,assignmentVersion=p.data.draftAssignmentVersion;p.clearAssignmentUnit()
 assert.equal(p.data.assignmentUnit,null);assert.equal(p.data.assignmentCycle,null);assert.equal(p.data.note,'只想保存这条说明');assert.equal(p.data.captureAtDraft,at);assert.equal(p.data.draftVersion,version);assert.equal(p.data.draftAssignmentVersion,assignmentVersion)
 const saved=h.f.session.load('draft:photo-detail:photo');assert.equal(saved.values.assignmentUnit,null);assert.equal(saved.values.note,'只想保存这条说明');assert.equal(saved.values.reason,'误选塘后保留其它更正');assert.equal(saved.values.captureAtDraft,at);assert.equal(saved.version,version)
 await p.correct();const body=h.f.queue.list()[0].payload;assert.equal(body.unit_id,undefined);assert.equal(body.cycle_id,undefined);assert.equal(body.clear_assignment,undefined);assert.equal(body.note,'只想保存这条说明');const before=JSON.stringify(p.data)
 held.resolve({items:[cycle('late')],has_more:false});await choosing;assert.equal(JSON.stringify(p.data),before)
})
test('取消归属选择在busy/loading/版本冲突或原命令待确认时无效，不修改原body',async()=>{
 for(const field of ['busy','loading','draftConflict']){const h=scene(()=>({items:[],has_more:false})),p=await h.open();await p.assignmentUnit(pick(0));p.data[field]=true;p.clearAssignmentUnit();assert.equal(p.data.assignmentUnit.unit_id,'pond-a')}
 const h=scene(()=>({items:[cycle('original')],has_more:false})),q=h.f.queue.add({path:'/photos/photo/corrections',payload:{expected_version:2,expected_assignment_version:3,unit_id:'pond-a',cycle_id:'original',note:'原body',reason:'原原因'}}),before=JSON.stringify(h.f.queue.list()),p=await h.open()
 assert.equal(p.data.pendingCommandId,q.id);p.clearAssignmentUnit();assert.equal(p.data.assignmentUnit.unit_id,'pond-a');assert.equal(JSON.stringify(h.f.queue.list()),before)
})
