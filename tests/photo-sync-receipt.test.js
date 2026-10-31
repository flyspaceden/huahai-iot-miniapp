const test=require('node:test'),assert=require('node:assert/strict')
const {createSession}=require('../miniprogram/services/session')
const {createQueue}=require('../miniprogram/services/queue')
const {createApi}=require('../miniprogram/services/api')
const {farm,page}=require('./production-page-harness')
const receipt={record_id:'record',revision_id:'revision',revision:1,photo_id:'photo',assignment_state:'UNASSIGNED',assignment_version:1}
function scene(initial){
 const stored=new Map(),calls={post:[],get:[],uploads:0},wx={getStorageSync:key=>structuredClone(stored.get(key)),setStorageSync:(key,value)=>stored.set(key,structuredClone(value))}
 const session=createSession(wx);session.login({user:{user_id:'farmer'},access_token:'local'});session.select({}, {organization_id:'company'})
 let recovered=receipt
 const queue=createQueue(wx,session,{post:async(path,body)=>{calls.post.push(body);return initial},get:async path=>{calls.get.push(path);return recovered}},async()=>{calls.uploads++;throw Error('不应重传原件')})
 const item=queue.add({kind:'photo',path:'/photos',payload:{note:'需保留的照片'},files:[{local_path:'/persistent/original.jpg',asset_id:'original-asset',owner_user_id:'farmer',owner_organization_id:'company'}]})
 return{queue,calls,item,recover:value=>{recovered=value}}
}
for(const initial of [undefined,null,{}, {photo_id:'photo'}, {...receipt,revision_id:''}, {...receipt,assignment_version:0}])test('照片成功响应不完整时保留原操作，核对原回执后再确认同步：'+JSON.stringify(initial),async()=>{
 const h=scene(initial);await h.queue.synchronize();const pending=h.queue.list()[0]
 assert.equal(pending.state,'RETRYABLE_ERROR');assert.equal(pending.attempted,true);assert.equal(pending.id,h.item.id);assert.equal(pending.files[0].local_path,'/persistent/original.jpg');assert.equal(pending.payload.note,'需保留的照片');assert.match(pending.error,/未确认|不完整/)
 await h.queue.retry(h.item.id);assert.equal(h.queue.list()[0].state,'SYNCED');assert.deepEqual(h.queue.list()[0].result,receipt);assert.equal(h.calls.post.length,1);assert.deepEqual(h.calls.get,['/sync/receipts/'+h.item.id]);assert.equal(h.calls.uploads,0)
})
test('原回执也不完整时不重发创建，仍用原操作等待核对',async()=>{
 const h=scene({});await h.queue.synchronize();h.recover({});await h.queue.retry(h.item.id)
 assert.equal(h.queue.list()[0].state,'RETRYABLE_ERROR');assert.equal(h.calls.post.length,1);assert.equal(h.calls.get.length,1);assert.equal(h.queue.list()[0].id,h.item.id)
})
test('完整照片回执一次确认同步，不额外查询或重传',async()=>{
 const h=scene(receipt);await h.queue.synchronize();assert.equal(h.queue.list()[0].state,'SYNCED');assert.equal(h.calls.post.length,1);assert.equal(h.calls.get.length,0);assert.equal(h.calls.uploads,0)
})
for(const body of [undefined,null,{},'非服务回包',[]])test('HTTP成功但缺少标准数据封装时不能确认保存：'+JSON.stringify(body),async()=>{
 const wx={getStorageSync:()=>null,setStorageSync(){},request:options=>options.success({statusCode:200,data:body})},session=createSession(wx)
 session.login({user:{user_id:'farmer'},access_token:'local'});session.select({}, {organization_id:'company'})
 const api=createApi(wx,()=>({apiBaseUrl:'https://farm.example/api/iot/farm/v1'}),session)
 await assert.rejects(api.post('/production/events',{client_command_id:'original'}),error=>error.retryable===true&&/结果.*不完整/.test(error.message))
})
test('普通作业的空成功结果也不能误标同步完成',async()=>{
 const stored=new Map(),wx={getStorageSync:key=>stored.get(key),setStorageSync:(key,value)=>stored.set(key,structuredClone(value))},session=createSession(wx)
 session.login({user:{user_id:'farmer'},access_token:'local'});session.select({}, {organization_id:'company'})
 const queue=createQueue(wx,session,{post:async()=>null},()=>{}),draft=queue.add({path:'/production/events',payload:{note:'现场作业'}})
 await queue.synchronize();assert.equal(queue.list()[0].state,'RETRYABLE_ERROR');assert.equal(queue.list()[0].id,draft.id);assert.equal(queue.list()[0].payload.note,'现场作业')
})
test('同步页把未确认结果单独显示，继续时仍操作原编号',async()=>{
 const h=farm(()=>{throw Error('只读本机队列')}),p=page('sync',h.f),item=h.f.queue.add({kind:'photo',path:'/photos',payload:{note:'保留原照片'},files:[{local_path:'/persistent/photo.jpg'}]})
 h.f.queue.update(item.id,{state:'RETRYABLE_ERROR',reason_code:'PHOTO_RESULT_UNCONFIRMED',error:'照片保存回执不完整，结果尚未确认'})
 p.reload();assert.equal(p.data.items[0].stateLabel,'结果待核对');assert.equal(p.data.items[0].retryLabel,'继续本次保存')
 let retried;h.f.queue.retry=async id=>{retried=id};await p.retry({currentTarget:{dataset:{id:item.id}}});assert.equal(retried,item.id);assert.equal(h.f.queue.list().length,1);assert.equal(h.f.queue.list()[0].payload.note,'保留原照片')
 h.f.queue.update(item.id,{state:'SYNCED',result:receipt,error:''});p.reload();assert.equal(p.data.items[0].stateLabel,'已同步')
 const markup=require('node:fs').readFileSync(require('node:path').join(__dirname,'../miniprogram/pages/sync/index.wxml'),'utf8');assert(markup.includes('{{item.stateLabel}}'));assert(markup.includes('{{item.retryLabel}}'))
})
