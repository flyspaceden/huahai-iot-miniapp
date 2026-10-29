const assert=require('node:assert/strict'),test=require('node:test'),fs=require('node:fs'),vm=require('node:vm')
const {farm,page,deferred}=require('./production-page-harness')
function app(f){let instance;vm.runInNewContext(fs.readFileSync(require('node:path').join(__dirname,'../miniprogram/app.js'),'utf8'),{App:value=>instance=value,require:name=>{assert.equal(name,'./services/farm');return f},wx:{onNetworkStatusChange(){}}});return instance}
const counting=f=>f.queue.add({kind:'counting',path:'/counting-jobs',payload:{},files:[{asset_id:'existing-mock-asset',local_path:'wxfile://retained-counting.png',mime:'image/png'}]})
const retryVisible=item=>['RETRYABLE_ERROR','WAITING_DEPENDENCY'].includes(item.state)
function badgeScene(route){
 const h=farm(path=>path==='/bootstrap'?{member:{permissions:[]},units:[]}:path.endsWith('/me')?{user_id:h.f.session.snapshot().userId,display_name:'原昵称',version:1}:{items:[]})
 h.permissions([]);const p=page(route,h.f);if(route==='home')p.loadOverview=async()=>{}
 const first=h.f.queue.add({kind:'photo',path:'/photos',payload:{note:'第一张原照片'}}),second=h.f.queue.add({kind:'photo',path:'/photos',payload:{note:'第二张原照片'}})
 return{...h,p,first,second}
}
for(const route of ['home','user']){
 test(route+'可见时实际queue.write把2条变SYNCED，徽标按本机状态2→1→0且不联网重载',async()=>{
  const h=badgeScene(route);await h.p.onShow();assert.equal(h.p.data.pending,2);const requests=h.requests.length,raw=h.f.queue.list().map(row=>({id:row.id,payload:structuredClone(row.payload)}));h.p.setData({error:'保留已有页面提示',nickname:'未保存的新昵称'})
  h.f.queue.update(h.first.id,{state:'SYNCED'});assert.equal(h.p.data.pending,1);h.f.queue.update(h.second.id,{state:'SYNCED'});assert.equal(h.p.data.pending,0);assert.equal(h.p.data.error,'保留已有页面提示');assert.equal(h.p.data.nickname,'未保存的新昵称');assert.equal(h.requests.length,requests);assert.deepEqual(h.f.queue.list().map(row=>({id:row.id,payload:row.payload})),raw);h.p.onUnload()
 })
 test(route+'重复显示和reload只保留一个队列监听，隐藏和卸载后不更新徽标',async()=>{
  const h=badgeScene(route),active=new Set(),subscribe=h.f.queue.subscribe;h.f.queue.subscribe=listener=>{const marker={},remove=subscribe(listener);active.add(marker);return()=>{active.delete(marker);remove()}}
  await h.p.onShow();assert.equal(active.size,1);await h.p.onShow();assert.equal(active.size,1);await h.p.reload();assert.equal(active.size,1)
  let refreshes=0;const set=h.p.setData;h.p.setData=values=>{if(Object.hasOwn(values,'pending'))refreshes++;set(values)}
  h.f.queue.update(h.first.id,{error:'本机提示'});assert.equal(refreshes,1);h.p.onHide();assert.equal(active.size,0);h.f.queue.update(h.first.id,{state:'SYNCED'});assert.equal(refreshes,1);assert.equal(h.p.data.pending,2)
  await h.p.onShow();assert.equal(active.size,1);assert.equal(h.p.data.pending,1);h.p.onUnload();assert.equal(active.size,0);const after=refreshes;h.f.queue.update(h.second.id,{state:'SYNCED'});assert.equal(refreshes,after);assert.equal(h.p.data.pending,1)
 })
 test(route+'换公司、同公司新代际和换账号不读取或更新旧页，reload重新绑定当前范围',async()=>{
  const h=badgeScene(route);await h.p.onShow();const list=h.f.queue.list;let reads=0;h.f.queue.list=()=>{reads++;return list()}
  h.f.session.select({}, {organization_id:'company-b',name:'乙公司'});const b=h.f.queue.add({kind:'photo',path:'/photos',payload:{note:'乙公司的照片'}});assert.equal(reads,0);assert.equal(h.p.data.pending,2);await h.p.reload();assert.equal(h.p.data.pending,1)
  const before=reads;h.f.session.select({access_token:'renewed'},h.f.session.snapshot().company);h.f.queue.update(b.id,{state:'SYNCED'});assert.equal(reads,before);assert.equal(h.p.data.pending,1);await h.p.reload();assert.equal(h.p.data.pending,0)
  const after=reads;h.f.session.login({user:{user_id:'other-user'},access_token:'other'});h.f.session.select({}, {organization_id:'company-b'});h.f.queue.add({kind:'photo',path:'/photos',payload:{note:'另一账号照片'}});assert.equal(reads,after);assert.equal(h.p.data.pending,0);await h.p.reload();assert.equal(h.p.data.pending,1);h.p.onUnload()
 })
 test(route+'队列索引读取异常保留非零旧徽标，监听和reload不把它误清零',async()=>{
  const h=badgeScene(route);await h.p.onShow();const list=h.f.queue.list,requests=h.requests.length;h.p.setData({error:'原提示'});h.f.queue.list=()=>{throw Error('本机队列索引暂不可读')}
  assert.doesNotThrow(()=>h.f.queue.update(h.first.id,{state:'SYNCED'}));assert.equal(h.p.data.pending,2);assert.equal(h.p.data.error,'原提示');assert.equal(h.requests.length,requests);await assert.doesNotReject(h.p.reload());assert.equal(h.p.data.pending,2)
  h.f.queue.list=list;h.f.queue.update(h.second.id,{state:'SYNCED'});assert.equal(h.p.data.pending,0);h.p.onUnload()
 })
}

test('真实App自动同步503后，可见同步页从登记中转可重试，不再显示旧错误或另起请求',async()=>{
 const held=deferred(),message='AI点数推理服务尚未核验可用',h=farm(()=>held.promise),item=counting(h.f);h.f.queue.update(item.id,{state:'RETRYABLE_ERROR',attempted:true,error:message});const original=JSON.stringify(h.f.queue.list()[0].payload)
 app(h.f).onShow();const automatic=h.f.queue.synchronize(),sync=page('sync',h.f);sync.onShow();const processing={...sync.data.items[0]};held.reject(Object.assign(new Error(message),{status:503,reason_code:'COUNTING_UNAVAILABLE'}));await automatic
 assert.equal(sync.data.items[0].state,'RETRYABLE_ERROR');assert.equal(sync.data.items[0].error,message);assert.equal(retryVisible(sync.data.items[0]),true);assert.equal(processing.state,'SUBMITTING');assert.equal(processing.error,'');assert.equal(h.requests.length,1);assert.equal(h.f.queue.list().length,1);assert.equal(JSON.stringify(h.f.queue.list()[0].payload),original);sync.onUnload()
})

test('监听异常不影响持久化或真实队列POST，监听只限订阅时的账号公司和代际',async()=>{
 const h=farm(()=>({record_id:'record',revision:1}));let notices=0
 const throwing=h.f.queue.subscribe(()=>{throw new Error('显示监听失败')}),unsubscribe=h.f.queue.subscribe(()=>{notices++})
 const item=h.f.queue.add({path:'/production/events',payload:{event_type:'OBSERVATION',note:'真实原记录'}});assert.equal(h.f.queue.list()[0].id,item.id);assert.equal(notices,1);await h.f.queue.synchronize();assert.equal(h.f.queue.list()[0].state,'SYNCED');assert.equal(h.requests.length,1)
 const afterA=notices;h.f.session.select({}, {organization_id:'company-b',name:'B公司'});const b=h.f.queue.add({path:'/production/events',payload:{note:'B的记录'}});assert.equal(notices,afterA);assert.equal(h.f.queue.list()[0].id,b.id)
 let bNotices=0;const unB=h.f.queue.subscribe(()=>{bNotices++});h.f.queue.update(b.id,{error:'B本机提示'});assert.equal(bNotices,1)
 h.f.session.login({user:{user_id:'second-user'},access_token:'second-token'});h.f.session.select({}, {organization_id:'company-b',name:'B公司'});const other=h.f.queue.add({path:'/production/events',payload:{note:'另一账号'}});assert.equal(bNotices,1);assert.equal(notices,afterA)
 let current=0;const unCurrent=h.f.queue.subscribe(()=>{current++});h.f.session.select({access_token:'renewed'},h.f.session.snapshot().company);h.f.queue.update(other.id,{error:'新会话提示'});assert.equal(current,0)
 throwing();unsubscribe();unB();unCurrent()
})

test('同步页隐藏和卸载解绑，重复显示不重复订阅，切公司不会收到旧页面通知',()=>{
 const h=farm(),a=h.f.queue.add({path:'/production/events',payload:{note:'A原记录'}}),sync=page('sync',h.f);sync.onShow();assert.equal(h.requests.length,0,'打开同步页不新增同步触发');let refreshes=0;const set=sync.setData;sync.setData=value=>{if(value.items)refreshes++;set(value)}
 h.f.queue.update(a.id,{state:'RETRYABLE_ERROR',error:'第一次失败'});assert.equal(sync.data.items[0].error,'第一次失败');assert.equal(refreshes,1)
 sync.onHide();h.f.queue.update(a.id,{error:'隐藏后的失败'});assert.equal(refreshes,1);assert.equal(sync.data.items[0].error,'第一次失败')
 sync.onShow();sync.onShow();refreshes=0;h.f.queue.update(a.id,{error:'重新显示后的失败'});assert.equal(refreshes,1);assert.equal(sync.data.items[0].error,'重新显示后的失败')
 h.f.session.select({}, {organization_id:'company-b',name:'B公司'});const b=h.f.queue.add({path:'/production/events',payload:{note:'B原记录'}});assert.equal(refreshes,1);assert.equal(sync.data.items[0].id,a.id)
 sync.onShow();assert.equal(sync.data.items.length,1);assert.equal(sync.data.items[0].id,b.id);sync.onUnload();refreshes=0;h.f.queue.update(b.id,{error:'卸载后的提示'});assert.equal(refreshes,0)
})

test('队列通知只更新条目，不清预览错误/展开状态或提前解除显式同步busy',async()=>{
 const held=deferred(),h=farm(()=>held.promise),item=h.f.queue.add({path:'/production/events',payload:{event_type:'STOCK',count:'5'}}),sync=page('sync',h.f);sync.onShow();sync.toggleDetails({currentTarget:{dataset:{id:item.id}}})
 const running=sync.synchronize();assert.equal(sync.data.busy,true);sync.setData({error:'本机文档预览失败'});h.f.queue.update(item.id,{state:'SUBMITTING',error:'此前失败原因'});assert.equal(sync.data.busy,true);assert.equal(sync.data.error,'本机文档预览失败');assert.equal(sync.data.details[item.id],true);assert.equal(sync.data.items[0].error,'');assert.equal(h.f.queue.list()[0].error,'此前失败原因');await sync.synchronize();assert.equal(h.requests.length,1)
 held.resolve({record_id:'stock',revision:1});await running;assert.equal(sync.data.busy,false);assert.equal(sync.data.items[0].state,'SYNCED');assert.equal(h.f.queue.list().length,1);assert.equal(h.requests[0].body.count,'5');sync.onUnload()
})
