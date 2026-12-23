const assert=require('node:assert/strict'),test=require('node:test'),fs=require('node:fs'),vm=require('node:vm')
const {farm,page,deferred}=require('./production-page-harness')
function app(f){let instance;vm.runInNewContext(fs.readFileSync(require('node:path').join(__dirname,'../miniprogram/app.js'),'utf8'),{App:value=>instance=value,require:name=>{assert.equal(name,'./services/farm');return f},wx:{onNetworkStatusChange(){}}});return instance}
const counting=f=>f.queue.add({kind:'counting',path:'/counting-jobs',payload:{},files:[{asset_id:'existing-mock-asset',local_path:'wxfile://retained-counting.png',mime:'image/png'}]})
const retryVisible=item=>['RETRYABLE_ERROR','WAITING_DEPENDENCY'].includes(item.state)

test('真实App自动同步503后，可见同步页从登记中转可重试，不再显示旧错误或另起请求',async()=>{
 const held=deferred(),message='AI点数推理服务尚未核验可用',h=farm(()=>held.promise),item=counting(h.f);h.f.queue.update(item.id,{state:'RETRYABLE_ERROR',attempted:true,error:message});const original=JSON.stringify(h.f.queue.list()[0].payload)
 app(h.f).onShow();const automatic=h.f.queue.synchronize(),sync=page('sync',h.f);sync.onShow();const processing={...sync.data.list.items[0]};held.reject(Object.assign(new Error(message),{status:503,reason_code:'COUNTING_UNAVAILABLE'}));await automatic
 assert.equal(sync.data.list.items[0].state,'RETRYABLE_ERROR');assert.equal(sync.data.list.items[0].error,message);assert.equal(retryVisible(sync.data.list.items[0]),true);assert.equal(processing.state,'SUBMITTING');assert.equal(processing.error,'');assert.equal(h.requests.length,1);assert.equal(h.f.queue.list().length,1);assert.equal(JSON.stringify(h.f.queue.list()[0].payload),original);sync.onUnload()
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
 const h=farm(),a=h.f.queue.add({path:'/production/events',payload:{note:'A原记录'}}),sync=page('sync',h.f);sync.onShow();assert.equal(h.requests.length,0,'打开同步页不新增同步触发');let refreshes=0;const set=sync.setData;sync.setData=value=>{if(value['list.items'])refreshes++;set(value)}
 h.f.queue.update(a.id,{state:'RETRYABLE_ERROR',error:'第一次失败'});assert.equal(sync.data.list.items[0].error,'第一次失败');assert.equal(refreshes,1)
 sync.onHide();h.f.queue.update(a.id,{error:'隐藏后的失败'});assert.equal(refreshes,1);assert.equal(sync.data.list.items[0].error,'第一次失败')
 sync.onShow();sync.onShow();refreshes=0;h.f.queue.update(a.id,{error:'重新显示后的失败'});assert.equal(refreshes,1);assert.equal(sync.data.list.items[0].error,'重新显示后的失败')
 h.f.session.select({}, {organization_id:'company-b',name:'B公司'});const b=h.f.queue.add({path:'/production/events',payload:{note:'B原记录'}});assert.equal(refreshes,1);assert.equal(sync.data.list.items[0].id,a.id)
 sync.onShow();assert.equal(sync.data.list.items.length,1);assert.equal(sync.data.list.items[0].id,b.id);sync.onUnload();refreshes=0;h.f.queue.update(b.id,{error:'卸载后的提示'});assert.equal(refreshes,0)
})

test('队列通知只更新条目，不清预览错误/展开状态或提前解除显式同步busy',async()=>{
 const held=deferred(),h=farm(()=>held.promise),item=h.f.queue.add({path:'/production/events',payload:{event_type:'STOCK',count:'5'}}),sync=page('sync',h.f);sync.onShow();sync.toggleDetails({currentTarget:{dataset:{id:item.id}}})
 const running=sync.synchronize();assert.equal(sync.data.busy,true);sync.setData({error:'本机文档预览失败'});h.f.queue.update(item.id,{state:'SUBMITTING',error:'此前失败原因'});assert.equal(sync.data.busy,true);assert.equal(sync.data.error,'本机文档预览失败');assert.equal(sync.data.details[item.id],true);assert.equal(sync.data.list.items[0].error,'');assert.equal(h.f.queue.list()[0].error,'此前失败原因');await sync.synchronize();assert.equal(h.requests.length,1)
 held.resolve({record_id:'stock',revision:1});await running;assert.equal(sync.data.busy,false);assert.equal(sync.data.list.items.length,0,'传完的离开“待上传”');sync.changeTab({detail:{values:{tab:'done'}}});assert.equal(sync.data.list.items[0].state,'SYNCED');assert.equal(h.f.queue.list().length,1);assert.equal(h.requests[0].body.count,'5');sync.onUnload()
})
