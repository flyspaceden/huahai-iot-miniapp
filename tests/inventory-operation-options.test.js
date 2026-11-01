const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs')
const {farm,page,input,pick,offline,failure,deferred}=require('./production-page-harness')
const {readOperationOptions,KINDS}=require('../miniprogram/services/inventory-options')
const permission={PURCHASE:'inventory.purchase',TRANSFER:'inventory.transfer',ISSUE:'inventory.issue',RETURN:'inventory.return',ALLOCATE:'allocations.create'}
const at='2026-10-20T08:30:12.123456+08:00'
const warehouse={warehouse_id:'warehouse',name:'基地饲料仓',warehouse_type:'BASE',station_id:'base',station_name:'东基地',business_timezone:'Asia/Shanghai'}
const lot={lot_id:'lot',lot_number:'LOT-2026',product_id:'product',feed_name:'鱼饲料',brand:'华海'}
const group={group_id:'group',name:'一组',station_id:'base',station_name:'东基地',business_timezone:'Asia/Shanghai'}
const unit={unit_id:'pond-a',name:'1号塘',unit_type:'POND',group_id:'group',group_name:'一组',station_id:'base',station_name:'东基地',business_timezone:'Asia/Shanghai'}
const issue={source_kind:'ISSUE',source_id:'issue',issue_line_id:'issue',source_binding_revision_id:'issue-original',allocation_id:null,allocation_revision_id:null,lot_id:'lot',feed_name:lot.feed_name,brand:lot.brand,lot_number:lot.lot_number,source_quantity_kg:'100',occurred_at:at,recipient_unit_id:null,recipient_unit_name:null,recipient_group_id:'group',recipient_group_name:'一组',station_id:'base',station_name:'东基地',business_timezone:'Asia/Shanghai',from_warehouse_id:'warehouse',from_warehouse_name:'基地饲料仓'}
const allocation={...issue,source_kind:'ALLOCATION',source_id:'allocation',allocation_id:'allocation',allocation_revision_id:'allocation-original',recipient_unit_id:'pond-a',recipient_unit_name:'1号塘',source_quantity_kg:'60'}
function envelope(operation,kind,items,has_more=false,next_cursor=null){return{operation,kind,items,has_more,next_cursor}}
function catalog(operation,kind,{emptySources=false}={}){return({warehouses:[warehouse,{warehouse_id:'other',name:'公司总仓',warehouse_type:'COMPANY',station_id:null,station_name:null,business_timezone:null}],lots:[lot],groups:[group],units:[unit,{...unit,unit_id:'pond-b',name:'2号塘'},{...unit,unit_id:'foreign-group',group_id:'other-group'},{...unit,unit_id:'foreign-base',group_id:'other-group',station_id:'west',station_name:'西基地'}],sources:emptySources?[]:operation==='ALLOCATE'?[{...issue,from_warehouse_id:null,from_warehouse_name:null}]:[issue,allocation]})[kind]}
function fixture(codes,options={}){
 let connected=true,override=null;const posts=[],receipts=new Map()
 const h=farm(async(path,method,body)=>{
  if(override)return override(path,method,body)
  if(!connected)throw offline()
  if(method==='GET'&&path.startsWith('/inventory/operation-options?')){const url=new URL('https://test.invalid'+path),operation=url.searchParams.get('operation'),kind=url.searchParams.get('kind');return envelope(operation,kind,catalog(operation,kind,options))}
  if(method==='GET'&&path.startsWith('/sync/receipts/')){const value=receipts.get(path.split('/').at(-1));if(value)return value;throw failure('RESOURCE_NOT_FOUND',404)}
  if(method==='POST'){
   posts.push({path,body:structuredClone(body)});const value=path==='/material-allocations'?{records:body.allocations.map((row,index)=>({record_id:'allocation-'+posts.length+'-'+index,revision_id:'allocation-version-'+posts.length,revision:1})),review_status:'PENDING'}:{record_id:'record-'+posts.length,revision_id:'issue-version-'+posts.length,revision:1,line_ids:body.lines.map(row=>row.line_id),review_status:'PENDING'};receipts.set(body.client_command_id,value);return value
  }
  assert.fail('无读取权不得请求 '+path)
 });h.permissions(codes);const p=page('feed',h.f)
 return{...h,p,posts,online:value=>{connected=value},override:value=>{override=value},open:async()=>{const view=page('feed',h.f);await view.reload();return view}}
}
function fill(p,mode){
 p.input(input('occurred_at',at));p.input(input('note','实际现场记录'))
 if(['ISSUE','TRANSFER'].includes(mode))p.from(pick(0))
 if(['PURCHASE','TRANSFER'].includes(mode))p.to(pick(mode==='TRANSFER'?0:1))
 if(['PURCHASE','TRANSFER','ISSUE'].includes(mode)){p.lot(pick(0));p.line(input('','5',0))}
 if(mode==='ISSUE')p.group(pick(0))
 if(mode==='ALLOCATE'){p.operationSource(pick(0));p.target(pick(0));p.targetQty(input('','5',0))}
 if(mode==='RETURN'){p.operationSource(pick(1));p.input(input('return_kg','5'))}
}

for(const mode of ['PURCHASE','ALLOCATE','RETURN'])test(mode+'未来拒绝草稿按本人公司动作恢复，修正后只清自己的版本',async()=>{
 const h=fixture([permission[mode]]),p=h.p;await p.onShow();fill(p,mode);p.input(input('occurred_at','2099-10-20T08:30:00+08:00'));await p.submit()
 const key='inventory-future-draft:v1:'+mode,saved=h.f.session.load(key);assert(saved);assert.equal(h.f.queue.list().length,0);p.onHide()
 const q=page('feed',h.f);await q.onShow();assert.equal(q.data.occurred_at,'2099-10-20T08:30:00+08:00');assert.equal(q.data.note,'实际现场记录');assert.match(q.data.futureDraftNotice,/恢复/);assert.equal(q.data.futureDraftBlocked,false)
 q.input(input('occurred_at',at));await q.submit();assert.equal(h.posts.length,1);assert.equal(h.f.session.load(key,null),null);assert.equal(h.posts[0].body.occurred_at,at)
})
test('未来草稿来源更版或目录失败不默套新版，权限取消不恢复敏感输入',async()=>{
 const h=fixture([permission.ALLOCATE]),p=h.p;await p.onShow();fill(p,'ALLOCATE');p.input(input('occurred_at','2099-10-20T08:30:00+08:00'));await p.submit();p.onHide();const key='inventory-future-draft:v1:ALLOCATE',old=h.f.session.load(key)
 h.override((path)=>{if(path.startsWith('/inventory/operation-options?')){const query=new URL('https://test.invalid'+path),kind=query.searchParams.get('kind');return envelope('ALLOCATE',kind,catalog('ALLOCATE',kind).map(row=>kind==='sources'?{...row,source_binding_revision_id:'new-version'}:row))}return{items:[]}})
 const q=page('feed',h.f);await q.onShow();assert.equal(q.data.issue.revision_id,'issue-original');assert.equal(q.data.sourceIndex,-1);assert.equal(q.data.futureDraftBlocked,true);q.input(input('occurred_at',at));await q.submit();assert.equal(h.posts.length,0);assert.deepEqual(h.f.session.load(key),old)
 h.override(()=>{throw offline()});const failed=page('feed',h.f);await failed.onShow();assert.equal(failed.data.futureDraftBlocked,true);assert.match(failed.data.futureDraftNotice,/保留/);assert.deepEqual(h.f.session.load(key),old)
 h.permissions([]);const denied=page('feed',h.f);await denied.onShow();assert.equal(denied.data.note,'');assert.equal(denied.data.lines.length,0);assert.deepEqual(h.f.session.load(key),old)
})
test('未来草稿不跨公司，旧页面不能清掉另一页新版本',async()=>{
 const h=fixture([permission.PURCHASE]),p=h.p;await p.onShow();fill(p,'PURCHASE');p.input(input('occurred_at','2099-10-20T08:30:00+08:00'));await p.submit();const key='inventory-future-draft:v1:PURCHASE',first=h.f.session.load(key)
 h.f.session.select({}, {organization_id:'other-company',name:'另一公司'});const foreign=page('feed',h.f);await foreign.onShow();assert.equal(foreign.data.note,'');h.f.session.select({}, {organization_id:'company-a',name:'原公司'});h.permissions([permission.PURCHASE])
 const q=page('feed',h.f);await q.onShow();q.input(input('note','另页新稿'));q.onHide();const newer=h.f.session.load(key);assert.notEqual(newer.id,first.id)
 p.input(input('occurred_at',at));await p.submit();assert.equal(h.posts.length,0);assert.deepEqual(h.f.session.load(key),newer)
})
test('未来草稿KV失败只保当前输入，不假称已落盘',async()=>{
 const h=fixture([permission.PURCHASE]),p=h.p;await p.onShow();fill(p,'PURCHASE');p.input(input('occurred_at','2099-10-20T08:30:00+08:00'));const write=h.platform.setStorageSync;h.platform.setStorageSync=(key,value)=>{if(key.includes('inventory-future-draft'))throw Error('磁盘故障');return write(key,value)}
 await p.submit();assert.equal(h.f.queue.list().length,0);assert.equal(p.data.lines[0].quantity_kg,'5');assert.match(p.data.futureDraftNotice,/未.*保存|未.*落盘/);assert.equal(h.f.session.load('inventory-future-draft:v1:PURCHASE',null),null)
})
test('未来草稿清理失败后仍认同一已入队操作，不重复登记',async()=>{
 const h=fixture([permission.PURCHASE]),p=h.p;await p.onShow();fill(p,'PURCHASE');p.input(input('occurred_at','2099-10-20T08:30:00+08:00'));await p.submit();const key='inventory-future-draft:v1:PURCHASE',save=h.f.session.save.bind(h.f.session),errors=[];const report=h.f.error;h.f.error=(page,error)=>{errors.push(error.stack);report(page,error)}
 h.f.session.save=(name,value)=>{if(name===key&&value===null)throw Error('清理失败');return save(name,value)}
 p.input(input('occurred_at',at));await p.submit();assert.equal(h.posts.length,1,errors.join("\n"));const queued=h.f.queue.list()[0];assert.equal(h.f.session.load(key).id,queued.id)
 save('inventory-command',null);const q=page('feed',h.f);await q.onShow();assert.equal(q.data.pendingCommandId,queued.id);await q.submit();assert.equal(h.posts.length,1);assert.match(q.data.error,/已经保存/)
})
test('未来草稿成功入队只清同一token，不删除另一页面的新稿',async()=>{
 const h=fixture([permission.PURCHASE]),p=h.p;await p.onShow();fill(p,'PURCHASE');p.input(input('occurred_at','2099-10-20T08:30:00+08:00'));await p.submit();const key='inventory-future-draft:v1:PURCHASE',add=h.f.queue.add
 h.f.queue.add=options=>{const row=add(options),draft=h.f.session.load(key);h.f.session.save(key,{...draft,id:'another-page-token',fields:{...draft.fields,note:'另一页新草稿'}});return row}
 p.input(input('occurred_at',at));await p.submit();assert.equal(h.posts.length,1);assert.equal(h.f.session.load(key).id,'another-page-token');assert.equal(h.f.session.load(key).fields.note,'另一页新草稿')
})
test('未来草稿读取故障给中文反馈，不清原稿或绕过恢复新发请求',async()=>{
 const h=fixture([permission.PURCHASE]),p=h.p;await p.onShow();fill(p,'PURCHASE');p.input(input('occurred_at','2099-10-20T08:30:00+08:00'));await p.submit();const key='inventory-future-draft:v1:PURCHASE',old=h.f.session.load(key),read=h.platform.getStorageSync;h.platform.getStorageSync=name=>{if(name.endsWith(key))throw Error('读取故障');return read(name)}
 const q=page('feed',h.f);await q.onShow();assert.match(q.data.futureDraftNotice,/草稿暂不可读取/);fill(q,'PURCHASE');await q.submit();assert.equal(h.posts.length,0);h.platform.getStorageSync=read;assert.deepEqual(h.f.session.load(key),old)
})
test('完整库存页修正未来时刻后自动核对必要目录，不增加手工恢复步骤',async()=>{
 const h=fixture([permission.PURCHASE]),p=h.p;await p.onShow();fill(p,'PURCHASE');p.input(input('occurred_at','2099-10-20T08:30:00+08:00'));await p.submit();p.setData({narrowOptions:false});p.futureRecoveryVerified=false;const reads=h.requests.length
 p.input(input('occurred_at',at));await p.submit();assert.equal(h.posts.length,1);assert(h.requests.slice(reads).some(row=>row.path.startsWith('/inventory/operation-options?')));assert.equal(h.f.session.load('inventory-future-draft:v1:PURCHASE',null),null)
})
test('未来采购草稿不自动填入领料，回到采购动作才恢复',async()=>{
 const h=fixture([permission.PURCHASE,permission.ISSUE]),p=h.p;await p.onShow();await p.mode(pick(p.data.modes.findIndex(row=>row.code==='PURCHASE')));fill(p,'PURCHASE');p.input(input('occurred_at','2099-10-20T08:30:00+08:00'));await p.submit();p.onHide()
 const q=page('feed',h.f);await q.onShow();assert.equal(q.data.mode,'ISSUE');assert.equal(q.data.note,'');assert.equal(q.data.lines.length,0);await q.mode(pick(q.data.modes.findIndex(row=>row.code==='PURCHASE')));assert.equal(q.data.note,'实际现场记录');assert.equal(q.data.lines[0].quantity_kg,'5');assert.equal(h.f.queue.list().length,0)
})

for(const transition of ['切公司','切公司再回来','同公司换动作','同页重开','另页重开'])test('未来草稿恢复在途'+transition+'后旧提交不写新输入、不清新忙状态',async()=>{
 const h=fixture([permission.PURCHASE,permission.ISSUE]),p=h.p;await p.onShow();await p.mode(pick(p.data.modes.findIndex(row=>row.code==='PURCHASE')));fill(p,'PURCHASE');p.input(input('occurred_at','2099-10-20T08:30:00+08:00'));await p.submit();p.input(input('occurred_at',at));p.setData({narrowOptions:false});p.futureRecoveryVerified=false
 const originalScope=h.f.session.snapshot(),held=deferred(),started=deferred();let intercepted=false
 h.override(path=>{const query=new URL('https://test.invalid'+path),mode=query.searchParams.get('operation'),kind=query.searchParams.get('kind');if(kind==='warehouses'&&!intercepted){intercepted=true;started.resolve();return held.promise}return envelope(mode,kind,catalog(mode,kind))})
 const old=p.submit();await started.promise;p.onHide();h.override(null);let current=p
 if(transition.startsWith('切公司')){h.f.session.select({}, {organization_id:'company-b',name:'公司B'});h.permissions([permission.PURCHASE]);await p.onShow();if(transition==='切公司再回来'){p.onHide();h.f.session.select({}, {organization_id:'company-a',name:'公司A'});h.permissions([permission.PURCHASE]);await p.onShow()}}
 else if(transition==='同公司换动作'){await p.onShow();await p.mode(pick(p.data.modes.findIndex(row=>row.code==='ISSUE')))}
 else if(transition==='另页重开'){current=page('feed',h.f);await current.onShow();await current.mode(pick(current.data.modes.findIndex(row=>row.code==='PURCHASE')))}
 else await p.onShow()
 if(!current.data.lines.length){if(transition==='同公司换动作')fill(current,'ISSUE');else fill(current,'PURCHASE')}
 current.input(input('note','当前页面未提交的新输入'));current.setData({saving:true,error:'当前页面自己的状态',success:'',futureDraftNotice:'当前页面自己的草稿提示'});const visible=JSON.stringify(current.data)
 held.resolve(envelope('PURCHASE','warehouses',catalog('PURCHASE','warehouses')));await old
 assert.deepEqual(h.f.session.load('queue:v1',[],originalScope),[]);assert.deepEqual(h.f.queue.list(),[]);assert.equal(h.requests.filter(row=>row.method==='POST').length,0);assert.equal(JSON.stringify(current.data),visible)
 current.setData({saving:false});await current.submit();assert.equal(h.requests.filter(row=>row.method==='POST').length,1);assert.equal(h.f.queue.list().length,1);assert.equal(h.f.queue.list()[0].payload.note,'当前页面未提交的新输入')
})

test('未来草稿读回在途切公司后旧保存不覆盖新页，原公司草稿仍可恢复',async()=>{
 const h=fixture([permission.PURCHASE]),p=h.p;await p.onShow();fill(p,'PURCHASE');p.input(input('occurred_at','2099-10-20T08:30:00+08:00'));const key='inventory-future-draft:v1:PURCHASE',save=h.f.session.save.bind(h.f.session),load=h.f.session.load.bind(h.f.session),scope=h.f.session.snapshot();let readback=false,once=true,show
 h.f.session.save=(name,value)=>{save(name,value);if(name===key&&value&&once){once=false;readback=true;throw Error('写入回执中断')}}
 h.f.session.load=(name,...rest)=>{const value=load(name,...rest);if(name===key&&readback){readback=false;h.f.session.select({}, {organization_id:'company-b',name:'公司B'});h.permissions([permission.PURCHASE]);show=p.onShow();p.setData({note:'B公司当前新输入',error:'B公司当前状态',futureDraftNotice:'B公司当前提示',saving:true})}return value}
 await p.submit();await show;assert.equal(h.requests.filter(row=>row.method==='POST').length,0);assert.equal(p.data.note,'B公司当前新输入');assert.equal(p.data.error,'B公司当前状态');assert.equal(p.data.futureDraftNotice,'B公司当前提示');assert.equal(p.data.saving,true);assert.equal(p.futureDraftRecord,null)
 h.f.session.select({}, {organization_id:scope.organizationId,name:'公司A'});h.permissions([permission.PURCHASE]);const reopened=await h.open();assert.equal(reopened.data.occurred_at,'2099-10-20T08:30:00+08:00');assert.equal(reopened.data.note,'实际现场记录')
})

test('未来草稿实写后抛错先认原token，修正提交清原稿，重开不能复交',async()=>{
 const h=fixture([permission.PURCHASE]),p=h.p;await p.onShow();fill(p,'PURCHASE');p.input(input('occurred_at','2099-10-20T08:30:00+08:00'));const key='inventory-future-draft:v1:PURCHASE',save=h.f.session.save.bind(h.f.session);let once=true
 h.f.session.save=(name,value)=>{save(name,value);if(name===key&&value&&once){once=false;throw Error('写入后回执中断')}}
 await p.submit();const saved=h.f.session.load(key);assert(saved);assert.equal(p.futureDraftRecord.id,saved.id);assert.equal(h.posts.length,0)
 p.input(input('occurred_at',at));await p.submit();assert.equal(h.posts.length,1);assert.equal(h.f.session.load(key,null),null);h.f.session.save('inventory-command',null);const reopened=await h.open();assert.equal(reopened.futureDraftRecord,undefined);assert.equal(reopened.data.note,'');assert.equal(h.f.queue.list().length,1)
})
test('未来草稿未写即抛错保候选token，再次修正按原候选入队',async()=>{
 const h=fixture([permission.PURCHASE]),p=h.p;await p.onShow();fill(p,'PURCHASE');p.input(input('occurred_at','2099-10-20T08:30:00+08:00'));const key='inventory-future-draft:v1:PURCHASE',save=h.f.session.save.bind(h.f.session);let once=true
 h.f.session.save=(name,value)=>{if(name===key&&value&&once){once=false;throw Error('未写入')}return save(name,value)}
 await p.submit();assert(p.futureDraftRecord);const token=p.futureDraftRecord.id;assert.equal(h.f.session.load(key,null),null);assert.match(p.data.futureDraftNotice,/未.*保存|未.*落盘/)
 p.input(input('occurred_at',at));await p.submit();assert.equal(h.posts.length,1);assert.equal(h.f.queue.list()[0].id,token);assert.equal(h.f.session.load(key,null),null)
})
test('未来草稿写入结果未知且读回失败时保持受阻，恢复可读后沿原token提交',async()=>{
 const h=fixture([permission.PURCHASE]),p=h.p;await p.onShow();fill(p,'PURCHASE');p.input(input('occurred_at','2099-10-20T08:30:00+08:00'));const key='inventory-future-draft:v1:PURCHASE',save=h.f.session.save.bind(h.f.session),load=h.f.session.load.bind(h.f.session);let unreadable=false,once=true
 h.f.session.save=(name,value)=>{save(name,value);if(name===key&&value&&once){once=false;unreadable=true;throw Error('写入回执中断')}};h.f.session.load=(name,...rest)=>{if(name===key&&unreadable)throw Error('读取中断');return load(name,...rest)}
 await p.submit();assert(p.futureDraftRecord);const token=p.futureDraftRecord.id;assert.equal(h.f.queue.list().length,0);assert.match(p.data.futureDraftNotice,/未.*保存|未.*核对|未知/)
 p.input(input('occurred_at',at));await p.submit();assert.equal(h.f.queue.list().length,0);assert.equal(p.data.note,'实际现场记录');assert.equal(p.futureDraftRecord.id,token)
 unreadable=false;await p.submit();assert.equal(h.posts.length,1);assert.equal(h.f.queue.list()[0].id,token);assert.equal(h.f.session.load(key,null),null)
})
test('写入结果未知的草稿已提交但清理失败，另页旧输入也只能查看同一命令',async()=>{
 const h=fixture([permission.PURCHASE]),p=h.p;await p.onShow();fill(p,'PURCHASE');p.input(input('occurred_at','2099-10-20T08:30:00+08:00'));const key='inventory-future-draft:v1:PURCHASE',save=h.f.session.save.bind(h.f.session);let once=true
 h.f.session.save=(name,value)=>{save(name,value);if(name===key&&value&&once){once=false;throw Error('写入回执中断')}};await p.submit();const stale=await h.open();h.f.session.save=(name,value)=>{if(name===key&&value===null)throw Error('清理中断');return save(name,value)}
 p.input(input('occurred_at',at));await p.submit();const first=h.f.queue.list()[0];assert.equal(h.posts.length,1)
 stale.input(input('occurred_at',at));stale.line(input('','8',0));await stale.submit();assert.equal(h.posts.length,1);assert.equal(h.f.queue.list().length,1);assert.equal(stale.data.pendingCommandId,first.id);assert.equal(h.f.queue.list()[0].payload.lines[0].quantity_kg,'5')
})
test('未来草稿写入异常后读回其他页新token，保两方输入且不覆写或入队',async()=>{
 const h=fixture([permission.PURCHASE]),p=h.p;await p.onShow();fill(p,'PURCHASE');p.input(input('occurred_at','2099-10-20T08:30:00+08:00'));const key='inventory-future-draft:v1:PURCHASE',save=h.f.session.save.bind(h.f.session);let once=true
 h.f.session.save=(name,value)=>{save(name,value);if(name===key&&value&&once){once=false;save(name,{...value,id:'another-page-token',fields:{...value.fields,note:'另一页的新输入'}});throw Error('写入结果中断')}}
 await p.submit();const other=h.f.session.load(key);assert.equal(other.id,'another-page-token');assert(p.futureDraftRecord);assert.notEqual(p.futureDraftRecord.id,other.id)
 p.input(input('occurred_at',at));await p.submit();assert.equal(h.posts.length,0);assert.deepEqual(h.f.session.load(key),other);assert.equal(p.data.note,'实际现场记录');assert.equal(p.data.lines[0].quantity_kg,'5')
})

for(const mode of Object.keys(permission))test('纯'+mode+'权限只读本动作必要选项并显式构建原DTO提交，不开放余额或历史',async()=>{
 const h=fixture([permission[mode]]);await h.p.reload();assert.equal(h.p.data.mode,mode);assert.equal(h.p.data.narrowOptions,true);assert.equal(h.p.data.operationReady,true);assert.equal(h.p.data.summary.length,0);assert.equal(h.f.permissions()['inventory.read'],undefined)
 assert.deepEqual(h.requests.map(row=>new URL('https://test.invalid'+row.path).searchParams.get('kind')).sort(),KINDS[mode].slice().sort());assert.ok(h.requests.every(row=>row.path.startsWith('/inventory/operation-options?')))
 if(h.p.data.lots.length){assert.equal(h.p.data.lots[0].label,'华海 / 鱼饲料 / 批号 LOT-2026');assert.ok(!h.p.data.lots[0].label.includes('undefined'))}
 if(h.p.data.operationSources.length)assert.match(h.p.data.operationSources[0].label,/100 公斤.*一组.*2026-10-20 08:30/)
 fill(h.p,mode);if(mode==='RETURN'){assert.equal(h.p.data.to.warehouse_id,'warehouse');assert.equal(h.p.data.recordTimeZone,'Asia/Shanghai')}
 await h.p.submit();assert.equal(h.p.data.pendingQueueState,'SYNCED');assert.equal(h.posts.length,1);const body=h.posts[0].body;assert.equal(body.occurred_at,at);assert.equal(body.note,'实际现场记录');assert.ok(!JSON.stringify(body).includes('feed_name'));assert.ok(!JSON.stringify(body).includes('source_quantity_kg'));assert.ok(!JSON.stringify(body).includes('warehouse_balance'))
 if(mode==='RETURN'){assert.equal(body.lines[0].return_issue_revision_id,'issue-original');assert.equal(body.lines[0].return_allocation_revision_id,'allocation-original');assert.equal(body.lines[0].to_warehouse_id,'warehouse')}
 else if(mode==='ALLOCATE'){assert.equal(body.source_binding_revision_id,'issue-original');assert.equal(body.allocations[0].unit_id,'pond-a')}
 else assert.equal(body.document_type,mode)
 assert.equal(h.f.session.load('feed-directory:v1',null),null);assert.deepEqual(h.f.session.load('directory').units,[])
})

test('窄合同拒绝错动作/kind/私有额外字段/重复或缺版本，不能把部分列表当可用',async()=>{
 for(const bad of [value=>({...value,operation:'RETURN'}),value=>({...value,kind:'sources'}),value=>({...value,warehouse_balance:'9'}),value=>({...value,next_cursor:'unexpected'}),value=>({...value,items:value.items.concat(value.items)}),value=>({...value,items:value.items.map(row=>({...row,balance:'99'}))})]){
  await assert.rejects(readOperationOptions({get:async path=>{const kind=new URL('https://x'+path).searchParams.get('kind'),value=envelope('PURCHASE',kind,catalog('PURCHASE',kind));return kind==='lots'?bad(value):value}},'PURCHASE'))
 }
 await assert.rejects(readOperationOptions({get:async path=>{const kind=new URL('https://x'+path).searchParams.get('kind');return envelope('RETURN',kind,kind==='sources'?[{...issue,source_binding_revision_id:null}]:catalog('RETURN',kind))}},'RETURN'))
})

test('完整翻页到一万项可用，超过一万明确失败不截断，重复游标失败',async()=>{
 let calls=0;const api=extra=>({get:async path=>{const url=new URL('https://x'+path),kind=url.searchParams.get('kind');if(kind==='warehouses')return envelope('PURCHASE',kind,[warehouse]);const position=Number(url.searchParams.get('cursor')||0);calls++;const items=Array.from({length:position===50?1:200},(_,i)=>({...lot,lot_id:'lot-'+(position*200+i)}));return envelope('PURCHASE',kind,items,position<(extra?50:49),position<(extra?50:49)?String(position+1):null)}})
 const result=await readOperationOptions(api(false),'PURCHASE');assert.equal(result.lots.length,10000);assert.equal(calls,50);await assert.rejects(readOperationOptions(api(true),'PURCHASE'),/超过一万/)
 await assert.rejects(readOperationOptions({get:async path=>{const kind=new URL('https://x'+path).searchParams.get('kind');return kind==='warehouses'?envelope('PURCHASE',kind,[warehouse]):envelope('PURCHASE',kind,[{...lot,lot_id:path}],true,'same')}},'PURCHASE'),/分页/)
})

test('原来源绑定变化不自动套用新版本，明确重新选源才可提交；分料提供本基地授权塘以支持按实际时间核验历史组',async()=>{
 const h=fixture(['allocations.create']);await h.p.reload();fill(h.p,'ALLOCATE');assert.ok(h.p.data.units.every(row=>row.station_id==='base'));assert.ok(h.p.data.units.some(row=>row.group_id==='other-group'));assert.ok(!h.p.data.units.some(row=>row.unit_id==='foreign-base'));const original=h.p.data.selectedSource.source_binding_revision_id
 h.override(async path=>{const kind=new URL('https://x'+path).searchParams.get('kind');return envelope('ALLOCATE',kind,kind==='sources'?[{...issue,source_binding_revision_id:'new-version',from_warehouse_id:null,from_warehouse_name:null}]:catalog('ALLOCATE',kind))});await h.p.reload();assert.equal(h.p.data.selectedSource.source_binding_revision_id,original);assert.equal(h.p.data.sourceIndex,-1);await h.p.submit();assert.equal(h.f.queue.list().length,0);assert.match(h.p.data.error,/版本已变化/)
})

test('每动作离线只用已确认窄目录；权限或游标失效后不复活，原草稿与队列保留',async()=>{
 for(const mode of Object.keys(permission)){
  const h=fixture([permission[mode]]);await h.p.reload();h.online(false);const p=await h.open();assert.equal(p.data.operationReady,true);fill(p,mode);await p.submit();const q=h.f.queue.list()[0],body=JSON.stringify(q.payload),id=q.id;assert.equal(q.state,'RETRYABLE_ERROR');const reopened=await h.open();assert.equal(reopened.data.pendingCommandId,id);await reopened.submit();assert.equal(h.f.queue.list().length,1);assert.equal(JSON.stringify(h.f.queue.list()[0].payload),body)
 }
 for(const error of [failure('SCOPE_FORBIDDEN',403),failure('RESOURCE_NOT_FOUND',404),failure('CURSOR_INVALID',409)]){
  const h=fixture(['inventory.return']);await h.p.reload();fill(h.p,'RETURN');const selected=h.p.data.selectedSource,existing=h.f.queue.add({path:'/production/events',payload:{note:'原事实'}}),before=JSON.stringify(h.f.queue.list());h.override(()=>{throw error});await h.p.reload();h.permissions(['inventory.return']);h.override(null);h.online(false);await h.p.reload();assert.equal(h.p.data.operationReady,false);assert.equal(h.p.data.operationSources.length,0);assert.equal(h.p.data.selectedSource.source_id,selected.source_id);await h.p.submit();assert.equal(JSON.stringify(h.f.queue.list()),before);assert.equal(h.f.queue.list()[0].id,existing.id)
  h.online(true);await h.p.reload();assert.equal(h.p.data.operationReady,true)
 }
})

test('同公司撤权、切动作/公司及跨Page的迟到结果不能复活失效选项',async()=>{
 const h=fixture(['inventory.issue','inventory.purchase']),held=deferred(),started=deferred();h.override(path=>{const url=new URL('https://x'+path),operation=url.searchParams.get('operation'),kind=url.searchParams.get('kind');if(operation==='ISSUE'&&kind==='warehouses'){started.resolve();return held.promise}return envelope(operation,kind,catalog(operation,kind))});const old=h.p.reload();await started.promise
 h.permissions(['inventory.purchase']);await h.p.reload();held.resolve(envelope('ISSUE','warehouses',[warehouse]));await old;assert.equal(h.p.data.mode,'PURCHASE');assert.equal(h.p.data.operationReady,true);assert.equal(h.f.session.load('inventory-operation-options:v1:ISSUE',null),null)
 const a=fixture(['inventory.return']);await a.p.reload();const late=deferred();a.override(path=>{const kind=new URL('https://x'+path).searchParams.get('kind');return kind==='warehouses'?late.promise:envelope('RETURN',kind,catalog('RETURN',kind))});const first=a.p.reload();await Promise.resolve();a.override(()=>{throw failure('CURSOR_INVALID',409)});const second=await a.open();assert.equal(second.data.operationReady,false);late.resolve(envelope('RETURN','warehouses',[warehouse]));await first;assert.equal(a.p.data.operationReady,false);assert.equal(a.f.feedSources.operationBlocked('RETURN'),true)
 const b=fixture(['inventory.purchase']),waiting=deferred();b.override(()=>waiting.promise);const previous=b.p.reload();b.f.session.select({}, {organization_id:'company-b',name:'公司B'});b.permissions(['inventory.purchase']);b.override(null);await b.p.reload();const visible=JSON.stringify(b.p.data);waiting.resolve(envelope('PURCHASE','warehouses',[warehouse]));await previous;assert.equal(JSON.stringify(b.p.data),visible)
})

test('无read离线领料→分料→退料依赖保原命令，显式下一笔不重锁，联网只绑定真实回执',async()=>{
 const h=fixture(['inventory.issue','allocations.create','inventory.return'],{emptySources:true});await h.p.reload();await h.p.mode(pick(h.p.data.modes.findIndex(row=>row.code==='ALLOCATE')));await h.p.mode(pick(h.p.data.modes.findIndex(row=>row.code==='RETURN')));await h.p.mode(pick(h.p.data.modes.findIndex(row=>row.code==='ISSUE')));h.online(false)
 h.p.from(pick(0));h.p.group(pick(0));h.p.lot(pick(0));h.p.line(input('','100',0));await h.p.submit();const first=h.f.queue.list()[0];assert.equal(first.state,'RETRYABLE_ERROR')
 await h.p.nextRecord();assert.equal(h.p.data.pendingCommandId,null);await h.p.mode(pick(h.p.data.modes.findIndex(row=>row.code==='ALLOCATE')));assert.equal(h.p.data.operationSources.length,1);h.p.operationSource(pick(0));h.p.target(pick(0));h.p.targetQty(input('','60',0));await h.p.submit();assert.equal(h.f.queue.list()[1].state,'WAITING_DEPENDENCY')
 await h.p.nextRecord();await h.p.mode(pick(h.p.data.modes.findIndex(row=>row.code==='RETURN')));const position=h.p.data.operationSources.findIndex(row=>row.source_kind==='ALLOCATION');assert.notEqual(position,-1);h.p.operationSource(pick(position));assert.equal(h.p.data.to.warehouse_id,'warehouse');h.p.input(input('return_kg','10'));await h.p.submit();const ids=h.f.queue.list().map(row=>row.id),payloads=h.f.queue.list().map(row=>JSON.stringify(row.payload));assert.equal(ids.length,3)
 const reopened=await h.open();assert.equal(reopened.data.pendingCommandId,ids[2]);assert.deepEqual(h.f.queue.list().map(row=>JSON.stringify(row.payload)),payloads);h.online(true);await h.f.queue.synchronize();assert.ok(h.f.queue.list().every(row=>row.state==='SYNCED'));assert.deepEqual(h.f.queue.list().map(row=>row.id),ids);assert.equal(h.posts.length,3)
 assert.equal(h.posts[1].body.source_binding_revision_id,'issue-version-1');assert.equal(h.posts[2].body.lines[0].return_issue_revision_id,'issue-version-1');assert.equal(h.posts[2].body.lines[0].return_allocation_revision_id,'allocation-version-2');assert.equal(h.f.feedSources.operationOptions('RETURN').sources.length,0,'已同步但权威源未列出时不复活本机旧源')
})

test('tag落盘失败仍先锁原命令，重开不重发；下一笔标记仅关联仍在队列的未同步库存命令',async()=>{
 const h=fixture(['inventory.purchase']);await h.p.reload();fill(h.p,'PURCHASE');const save=h.f.session.save.bind(h.f.session);h.f.session.save=(key,value)=>{if(key==='inventory-command'&&value)throw Error('tag写入失败');return save(key,value)};await h.p.submit();const q=h.f.queue.list()[0],body=JSON.stringify(q.payload);assert.equal(h.p.data.pendingCommandId,q.id);await h.p.submit();const reopened=await h.open();assert.equal(reopened.data.pendingCommandId,q.id);assert.equal(h.f.queue.list().length,1);assert.equal(JSON.stringify(h.f.queue.list()[0].payload),body);assert.equal(h.posts.length,0)
 h.f.session.save=save;h.f.session.save('inventory-continued-after:v1',['not-in-queue',q.id,q.id]);await reopened.nextRecord();assert.deepEqual(h.f.session.load('inventory-continued-after:v1'),[q.id]);assert.equal(reopened.data.pendingCommandId,null)
 h.f.queue.update(q.id,{state:'SYNCED',result:{record_id:'saved'}});await reopened.nextRecord();assert.deepEqual(h.f.session.load('inventory-continued-after:v1'),[])
})

test('RETURN不允许改到其他仓，必要选项和统计布局分开，单动作静态而非二级标题',async()=>{
 const h=fixture(['inventory.return']);await h.p.reload();fill(h.p,'RETURN');h.p.setData({to:{...warehouse,warehouse_id:'other'}});await h.p.submit();assert.equal(h.f.queue.list().length,0);assert.match(h.p.data.error,/原仓不一致/)
 const xml=fs.readFileSync(require.resolve('../miniprogram/pages/feed/index.wxml'),'utf8'),stack=[];for(const [,closing,name,attrs] of xml.matchAll(/<(\/?)([A-Za-z][\w-]*)\b((?:"[^"]*"|[^">])*)>/g)){if(closing)assert.equal(stack.pop(),name);else if(!/\/\s*$/.test(attrs))stack.push(name)}assert.equal(stack.length,0);assert.match(xml,/narrowOptions && mode==='RETURN'/);assert.match(xml,/permissions\['inventory.read'\]/);assert.match(xml,/modes.length>1/);assert.match(xml,/bindchange="operationSource"/)
})

test('完整库存读取在途失权后不显示或覆写余额缓存，改走当前获准动作窄选项',async()=>{
 for(const error of [null,offline()]){
  const held=deferred(),started=deferred(),h=farm(path=>{if(path==='/warehouses'){started.resolve();return held.promise}if(path.startsWith('/inventory/operation-options?')){const url=new URL('https://x'+path),kind=url.searchParams.get('kind');return envelope('PURCHASE',kind,catalog('PURCHASE',kind))}return{items:[],has_more:false}});h.permissions(['inventory.read','inventory.purchase']);h.f.feedSources.save({summary:[{unused_kg:'private-balance'}]});const prior=JSON.stringify(h.f.session.load('feed-directory:v1')),p=page('feed',h.f),old=p.reload();await started.promise;h.permissions(['inventory.purchase']);if(error)held.reject(error);else held.resolve({items:[{...warehouse,balance:'private-balance'}],has_more:false});await old
  assert.equal(p.data.narrowOptions,true);assert.equal(p.data.operationReady,true);assert.equal(p.data.summary.length,0);assert.ok(!JSON.stringify(p.data).includes('private-balance'));assert.equal(JSON.stringify(h.f.session.load('feed-directory:v1')),prior);assert.equal(h.f.permissions()['inventory.read'],undefined)
 }
})

test('已尝试分料不能从新领料版本猜回旧绑定；有原版本证据时才投影，原命令不改',async()=>{
 const h=fixture(['allocations.create','inventory.return']);await h.p.reload();await h.p.mode(pick(h.p.data.modes.findIndex(row=>row.code==='RETURN')))
 const q=h.f.queue.add({path:'/material-allocations',payload:{issue_line_id:'issue',source_binding_revision_id:'issue-original',occurred_at:at,allocations:[{unit_id:'pond-a',quantity_kg:'30'}]}});h.f.queue.update(q.id,{attempted:true,state:'RETRYABLE_ERROR'});const before=JSON.stringify(h.f.queue.list())
 let original=false;h.override(path=>{const kind=new URL('https://x'+path).searchParams.get('kind');return envelope('RETURN',kind,kind==='sources'?[{...issue,source_binding_revision_id:original?'issue-original':'issue-new'}]:catalog('RETURN',kind))});await h.p.reload();assert.equal(h.f.feedSources.operationOptions('RETURN').sources.filter(row=>row.source_kind==='ALLOCATION').length,0)
 original=true;await h.p.reload();const source=h.f.feedSources.operationOptions('RETURN').sources.find(row=>row.source_kind==='ALLOCATION');assert(source);assert.equal(source.source_binding_revision_id,'issue-original');assert.equal(source.source_ref,undefined);assert.equal(source.allocation_ref.command_id,q.id);assert.equal(JSON.stringify(h.f.queue.list()),before)
})

test('窄领料只选基地仓和同基地去向，换来源仅清失效组塘且保留数量时间备注',async()=>{
 const a2={...warehouse,warehouse_id:'base-a-2',name:'东基地二仓'},b={...warehouse,warehouse_id:'base-b',name:'西基地仓',station_id:'west',station_name:'西基地'},central={warehouse_id:'central',name:'公司总仓',warehouse_type:'COMPANY',station_id:null,station_name:null,business_timezone:null},westGroup={...group,group_id:'west-group',station_id:'west',station_name:'西基地'},westUnit={...unit,unit_id:'west-pond',group_id:'west-group',station_id:'west',station_name:'西基地'},h=fixture(['inventory.issue'])
 h.override((path,method,body)=>{if(method==='POST')return{record_id:'issued',revision:1,line_ids:body.lines.map(row=>row.line_id)};const kind=new URL('https://x'+path).searchParams.get('kind');return envelope('ISSUE',kind,({warehouses:[warehouse,a2,b,central],lots:[lot],groups:[group,westGroup],units:[unit,westUnit]})[kind])})
 await h.p.reload();assert.deepEqual(h.p.data.fromWarehouses.map(row=>row.warehouse_id),['warehouse','base-a-2','base-b']);assert.equal(h.p.data.groups.length,0);assert.equal(h.p.data.units.length,0)
 h.p.lot(pick(0));h.p.line(input('','8',0));h.p.input(input('occurred_at',at));h.p.input(input('note','换仓仍保留的说明'));h.p.from(pick(0));h.p.group(pick(0));h.p.from(pick(1));assert.equal(h.p.data.recipient_group.group_id,'group','同基地合法去向不应被清空')
 h.p.recipient(pick(0));h.p.from(pick(2));assert.equal(h.p.data.recipient_unit,null);assert.equal(h.p.data.recipient_group,null);assert.deepEqual(h.p.data.groups.map(row=>row.group_id),['west-group']);assert.deepEqual(h.p.data.units.map(row=>row.unit_id),['west-pond']);assert.equal(h.p.data.groupIndex,-1);assert.equal(h.p.data.recipientIndex,-1)
 assert.equal(h.p.data.lines[0].quantity_kg,'8');assert.equal(h.p.data.occurred_at,at);assert.equal(h.p.data.note,'换仓仍保留的说明')
 h.p.setData({recipient_group:group});await h.p.submit();assert.equal(h.f.queue.list().length,0);assert.match(h.p.data.error,/同基地/)
 h.p.group(pick(0));await h.p.submit();assert.equal(h.f.queue.list()[0].state,'SYNCED');assert.equal(h.f.queue.list()[0].payload.lines[0].from_warehouse_id,'base-b');assert.equal(h.f.queue.list()[0].payload.lines[0].recipient_group_id,'west-group')
})

test('窄调拨只在总仓和基地仓之间，来源改变保留合法目标、清非法目标并挡住旧参数',async()=>{
 const c1={warehouse_id:'company-1',name:'公司一仓',warehouse_type:'COMPANY',station_id:null,station_name:null,business_timezone:null},c2={...c1,warehouse_id:'company-2',name:'公司二仓'},b={...warehouse,warehouse_id:'base-b',station_id:'west',station_name:'西基地'},h=fixture(['inventory.transfer'])
 h.override((path,method,body)=>{if(method==='POST')return{record_id:'transferred',revision:1,line_ids:body.lines.map(row=>row.line_id)};const kind=new URL('https://x'+path).searchParams.get('kind');return envelope('TRANSFER',kind,kind==='warehouses'?[c1,c2,warehouse,b]:[lot])})
 await h.p.reload();assert.equal(h.p.data.toWarehouses.length,0);h.p.lot(pick(0));h.p.line(input('','6',0));h.p.input(input('occurred_at',at));h.p.input(input('note','仓库调拨原说明'))
 h.p.from(pick(0));assert.deepEqual(h.p.data.toWarehouses.map(row=>row.warehouse_id),['warehouse','base-b']);h.p.to(pick(0));h.p.from(pick(1));assert.equal(h.p.data.to.warehouse_id,'warehouse')
 h.p.from(pick(2));assert.equal(h.p.data.to,null);assert.equal(h.p.data.toIndex,-1);assert.deepEqual(h.p.data.toWarehouses.map(row=>row.warehouse_id),['company-1','company-2']);h.p.to(pick(1));h.p.from(pick(3));assert.equal(h.p.data.to.warehouse_id,'company-2');h.p.from(pick(1));assert.equal(h.p.data.to,null)
 assert.equal(h.p.data.lines[0].quantity_kg,'6');assert.equal(h.p.data.occurred_at,at);assert.equal(h.p.data.note,'仓库调拨原说明')
 for(const [from,to] of [[warehouse,b],[warehouse,warehouse],[c1,c2]]){h.p.setData({from,to});await h.p.submit();assert.equal(h.f.queue.list().length,0);assert.match(h.p.data.error,/总仓与基地仓/)}
 h.p.from(pick(0));h.p.to(pick(0));await h.p.submit();assert.equal(h.f.queue.list()[0].state,'SYNCED');const line=h.f.queue.list()[0].payload.lines[0];assert.equal(line.from_warehouse_id,'company-1');assert.equal(line.to_warehouse_id,'warehouse')
})


test('完整库存用户分料也读取必要来源，当前换组不挡原组历史分料',async()=>{
 const h=fixture(['inventory.read','allocations.create']);h.override((path,method,body)=>{
  if(method==='POST')return{records:[{record_id:'new-allocation',revision_id:'v1',revision:1}]}
  assert(path.startsWith('/inventory/operation-options?'));const kind=new URL('https://x'+path).searchParams.get('kind')
  return envelope('ALLOCATE',kind,kind==='units'?[{...unit,group_id:'new-group',group_name:'新组'}]:[issue])
 });await h.p.reload();assert.equal(h.p.data.narrowOptions,true);fill(h.p,'ALLOCATE');await h.p.submit();assert.equal(h.f.queue.list()[0].state,'SYNCED');assert.equal(h.f.queue.list()[0].payload.allocations[0].unit_id,'pond-a')
})
function fullCache(h){
 h.f.session.save('bootstrap',{...h.f.session.load('bootstrap'),feed_products:[{product_id:lot.product_id,name:lot.feed_name,brand:lot.brand}],stations:[{station_id:'base',name:'东基地'}],business_timezones:{base:'Asia/Shanghai'}})
 h.f.session.save('directory',{units:[unit],groups:[group],stations:[{station_id:'base',name:'东基地'}]})
 h.f.feedSources.save({warehouses:[warehouse],lots:[{lot_id:lot.lot_id,lot_number:lot.lot_number,product_id:lot.product_id}],issues:[{line_id:issue.issue_line_id,revision_id:issue.source_binding_revision_id,recipient_group_id:group.group_id,from_warehouse_id:warehouse.warehouse_id,lot_id:lot.lot_id,quantity_kg:'100',occurred_at:at}]})
}
test('旧完整缓存离线只作必要字段内存投影，不伪装成已在线确认的新目录',async()=>{
 const h=fixture(['inventory.read','allocations.create']);fullCache(h);h.online(false);await h.p.reload()
 assert.equal(h.p.data.operationReady,true);assert.equal(h.p.data.operationSources.length,1);assert.equal(h.f.session.load('inventory-operation-options:v1:ALLOCATE',null),null)
 fill(h.p,'ALLOCATE');await h.p.submit();const q=h.f.queue.list()[0];assert.equal(q.state,'RETRYABLE_ERROR');assert.equal(q.payload.source_binding_revision_id,'issue-original');assert.equal(q.payload.allocations[0].unit_id,'pond-a')
})
test('完整缓存不能覆盖已确认空来源，也不能绕过拒绝或游标失效',async()=>{
 const h=fixture(['inventory.read','allocations.create'],{emptySources:true});fullCache(h);await h.p.reload();h.online(false);await h.p.reload();assert.equal(h.p.data.operationSources.length,0)
 for(const reason of [failure('SCOPE_FORBIDDEN',403),failure('RESOURCE_NOT_FOUND',404),failure('CURSOR_INVALID',409)]){
  const x=fixture(['inventory.read','allocations.create']);fullCache(x);x.override(()=>{throw reason});await x.p.reload();x.override(null);x.online(false);await x.p.reload();assert.equal(x.p.data.operationReady,false);assert.equal(x.p.data.operationSources.length,0)
 }
})
test('只有塘权限时可从必要分料来源构造本机退料，不要求当前组等于旧组',async()=>{
 const h=fixture(['allocations.create','inventory.return']);h.override(path=>{
  const url=new URL('https://x'+path),operation=url.searchParams.get('operation'),kind=url.searchParams.get('kind')
  return envelope(operation,kind,kind==='units'?[{...unit,group_id:'new-group',group_name:'新组'}]:kind==='warehouses'?[warehouse]:kind==='groups'?[]:operation==='ALLOCATE'?[issue]:[])
 });await h.p.reload();await h.p.mode(pick(h.p.data.modes.findIndex(row=>row.code==='RETURN')));await h.p.mode(pick(h.p.data.modes.findIndex(row=>row.code==='ALLOCATE')));h.override(null);h.online(false)
 fill(h.p,'ALLOCATE');await h.p.submit();await h.p.nextRecord();await h.p.mode(pick(h.p.data.modes.findIndex(row=>row.code==='RETURN')))
 const position=h.p.data.operationSources.findIndex(row=>row.source_kind==='ALLOCATION');assert.notEqual(position,-1);h.p.operationSource(pick(position));h.p.input(input('return_kg','2'));await h.p.submit();const q=h.f.queue.list();assert.equal(q.length,2);assert.equal(q[1].state,'WAITING_DEPENDENCY');assert.equal(q[1].payload.lines[0].return_issue_revision_id,'issue-original');assert.equal(q[1].sourceBindings[0].kind,'ALLOCATION')
})

test('已知退料范围仅A塘时，旧ISSUE缓存和B塘本机分料不能复活B为可操作来源',async()=>{
 const h=fixture(['inventory.issue','allocations.create','inventory.return']);await h.p.reload()
 const pending=h.f.queue.add({path:'/material-allocations',payload:{issue_line_id:'issue',source_binding_revision_id:'issue-original',occurred_at:at,allocations:[{unit_id:'pond-b',quantity_kg:'5'}]}}),before=JSON.stringify(h.f.queue.list())
 h.permissions(['allocations.create','inventory.return']);h.override(path=>{
  const url=new URL('https://x'+path),operation=url.searchParams.get('operation'),kind=url.searchParams.get('kind')
  return envelope(operation,kind,kind==='warehouses'?[warehouse]:kind==='units'?[unit]:kind==='groups'?[]:operation==='ALLOCATE'?[issue]:[])
 });await h.p.reload();await h.p.nextRecord();await h.p.mode(pick(h.p.data.modes.findIndex(row=>row.code==='RETURN')))
 assert.equal(h.p.data.operationReady,true);assert.equal(h.p.data.operationSources.length,0);assert.equal(JSON.stringify(h.f.queue.list()),before);assert.equal(h.f.queue.list()[0].id,pending.id)
})


test('旧完整缓存无关坏行不抛英文异常，仍提供可核对来源并明确提示部分资料不完整',async()=>{
 const h=fixture(['inventory.read','allocations.create']);fullCache(h);const saved=h.f.session.load('feed-directory:v1');saved.lots.push(null);saved.warehouses.push(null);saved.issues.push(null);h.f.session.save('feed-directory:v1',saved);h.online(false)
 await h.p.reload();assert.equal(h.p.data.operationReady,true);assert.equal(h.p.data.operationSources.length,1);assert.match(h.p.data.error,/部分离线资料不完整/);fill(h.p,'ALLOCATE');await h.p.submit();assert.equal(h.f.queue.list()[0].state,'RETRYABLE_ERROR')
})
test('旧完整缓存整体结构错误时中文阻断，不当作空的已确认目录',async()=>{
 const h=fixture(['inventory.read','allocations.create']);fullCache(h);h.f.session.save('feed-directory:v1',{warehouses:'损坏',lots:[],issues:[]});h.online(false)
 await h.p.reload();assert.equal(h.p.data.operationReady,false);assert.match(h.p.data.error,/离线目录不完整/);assert.equal(h.f.session.load('inventory-operation-options:v1:ALLOCATE',null),null)
})


test('没有组或基地结构读取权不妨碍有正证据的旧完整缓存分料，显示名缺失使用中文编号标签',async()=>{
 const h=fixture(['inventory.read','allocations.create','structure.unit.read']);fullCache(h);h.f.session.save('bootstrap',{...h.f.session.load('bootstrap'),stations:[],groups:[]});h.f.session.save('directory',{units:[{unit_id:unit.unit_id,name:unit.name,unit_type:'POND',station_id:unit.station_id,group_id:unit.group_id}],stations:[],groups:[]});h.online(false)
 await h.p.reload();assert.equal(h.p.data.operationReady,true);assert.equal(h.p.data.operationSources.length,1);assert.match(h.p.data.operationSources[0].label,/基地（编号末/);assert.match(h.p.data.operationSources[0].recipient_group_name,/管理组（编号末/)
 fill(h.p,'ALLOCATE');await h.p.submit();assert.equal(h.f.queue.list()[0].state,'RETRYABLE_ERROR');assert.equal(h.f.queue.list()[0].payload.source_binding_revision_id,'issue-original')
})


test('退料四目录中任一去向读取被拒，都不保存混合新快照或恢复旧离线选项',async()=>{
 for(const blockedKind of ['groups','units']){
  const h=fixture(['inventory.return']);await h.p.reload();h.p.input(input('note','原退料草稿'));h.override(path=>{const kind=new URL('https://x'+path).searchParams.get('kind');if(kind===blockedKind)throw failure('SCOPE_FORBIDDEN',403);return envelope('RETURN',kind,catalog('RETURN',kind))});await h.p.reload();assert.equal(h.p.data.operationReady,false);assert.equal(h.p.data.operationSources.length,0);assert.equal(h.p.data.note,'原退料草稿');assert.equal(h.stored.get(h.f.session.key('inventory-operation-options:v1:RETURN')).blocked,true)
  h.permissions(['inventory.return']);assert.equal(h.f.feedSources.operationBlocked('RETURN'),true);h.override(null);h.online(false);await h.p.reload();assert.equal(h.p.data.operationReady,false)
 }
})
