const assert=require('node:assert/strict')
const {createApi}=require('../miniprogram/services/api')
const {createSession}=require('../miniprogram/services/session')
const {createQueue}=require('../miniprogram/services/queue')
const {page}=require('./page-harness')
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm')
const session={snapshot:()=>({userId:'user',organizationId:'company',token:'local-test',generation:1})}
const expired=()=>({statusCode:401,data:{error:{reason_code:'AUTH_REQUIRED',message:'会话已过期，请重新登录'}}})
function environment(authenticated=true){
 const values=new Map(),pending=[],routes=[]
 const platform={getStorageSync:key=>structuredClone(values.get(key)),setStorageSync:(key,value)=>values.set(key,structuredClone(value)),request:request=>pending.push(request),navigateTo:request=>routes.push({method:'navigateTo',url:request.url}),reLaunch:request=>routes.push({method:'reLaunch',url:request.url})}
 const session=createSession(platform)
 if(authenticated){session.login({user:{user_id:'user'},access_token:'identity'});session.select({access_token:'company-token'},{organization_id:'company'})}
 return{platform,session,values,pending,routes,config:()=>({apiBaseUrl:'https://auth-recovery.invalid/api/iot/farm/v1',localTest:true})}
}
async function recovery(){
 const e=environment();let callbacks=0
 const api=createApi(e.platform,e.config,e.session,()=>{callbacks++;assert.equal(e.session.snapshot().userId,'','回调前先清认证指针')})
 const both=Promise.allSettled([api.get('/photos'),api.get('/me/companies',{company:false})])
 e.pending[0].success(expired());e.pending[1].success(expired());const results=await both
 assert.equal(callbacks,1,'并发当前401仅恢复登录一次');assert.equal(e.session.snapshot().token,'');assert.equal(results[0].reason.status,401);assert.equal(results[1].reason.reason_code,'CONTEXT_CHANGED')
 const broken=environment(),brokenApi=createApi(broken.platform,broken.config,broken.session,()=>{throw new Error('导航失败')})
 const rejected=brokenApi.get('/me/companies',{company:false});assert.doesNotThrow(()=>broken.pending[0].success(expired()));await assert.rejects(rejected,error=>error.status===401);assert.equal(broken.session.snapshot().userId,'','导航回调抛错也锁住认证并reject原401')
 const asynchronous=environment(),asyncApi=createApi(asynchronous.platform,asynchronous.config,asynchronous.session,()=>Promise.reject(new Error('异步导航失败'))),asyncRequest=asyncApi.get('/photos');asynchronous.pending[0].success(expired());await assert.rejects(asyncRequest,error=>error.status===401);assert.equal(asynchronous.session.snapshot().userId,'')
 const old=environment();let oldCallbacks=0
 const oldApi=createApi(old.platform,old.config,old.session,()=>oldCallbacks++)
 const request=oldApi.get('/me/companies',{company:false});old.session.login({user:{user_id:'new-user'},access_token:'new-token'});old.session.select({access_token:'new-company-token'},{organization_id:'new-company'});old.pending[0].success(expired())
 await assert.rejects(request,error=>error.reason_code==='CONTEXT_CHANGED');assert.equal(oldCallbacks,0);assert.equal(old.session.snapshot().userId,'new-user');assert.equal(old.session.snapshot().token,'new-company-token')
 const denied=environment();let deniedCallbacks=0
 const deniedApi=createApi(denied.platform,denied.config,denied.session,()=>deniedCallbacks++),generation=denied.session.snapshot().generation
 const forbidden=deniedApi.get('/photos');denied.pending[0].success({statusCode:403,data:{error:{reason_code:'SCOPE_FORBIDDEN',message:'没有范围'}}});await assert.rejects(forbidden,error=>error.status===403)
 assert.equal(deniedCallbacks,0);assert.equal(denied.session.snapshot().generation,generation);assert.equal(denied.session.snapshot().token,'company-token');assert.equal(denied.values.get('farm:user:company:authorization-blocked'),true,'403原授权遮罩行为保留')
 const anon=environment(false);let anonymousCallbacks=0
 const anonymousApi=createApi(anon.platform,anon.config,anon.session,()=>anonymousCallbacks++),login=anonymousApi.post('/auth/local-session',{profile:'farmer'},{company:false})
 anon.pending[0].success(expired());await assert.rejects(login,error=>error.status===401);assert.equal(anonymousCallbacks,0);assert.equal(anon.session.snapshot().generation,0,'无旧身份的登录失败不做过期恢复')
}
async function realLoginPage(){
 const e=environment(),queueKey=e.session.key('queue:v1'),original=[{id:'kept-command',state:'LOCAL_ONLY',files:[{local_path:'/persistent/kept-photo.png'}]}]
 e.values.set(queueKey,structuredClone(original))
 const filename=path.resolve(__dirname,'../miniprogram/services/farm.js'),module={exports:{}}
 vm.runInNewContext(fs.readFileSync(filename,'utf8'),{module,exports:module.exports,wx:e.platform,require:name=>name==='../config'?e.config():require(path.resolve(path.dirname(filename),name))},{filename})
 const f=module.exports,logins=[],shows=[]
 e.platform.reLaunch=request=>{e.routes.push({method:'reLaunch',url:request.url});const next=page('login',f,e.platform);logins.push(next);shows.push(next.onShow())}
 const old=page('login',f,e.platform),loading=old.onShow();assert.equal(e.pending.length,2)
 e.pending[0].success(expired());e.pending[1].success(expired());await loading;await Promise.all(shows)
 assert.equal(logins.length,1);assert.deepEqual(e.routes,[{method:'reLaunch',url:'/pages/login/index'}]);assert.equal(logins[0].data.session.userId,'','真实登录Page用新snapshot显示登录入口')
 await logins[0].onShow();assert.equal(e.pending.length,2,'匿名新登录页不再GET公司与申请');assert.equal(JSON.stringify(e.values.get(queueKey)),JSON.stringify(original),'退出认证不改原队列或本机路径')
 const login=logins[0].login({currentTarget:{dataset:{profile:'farmer'}}});e.pending[2].success(expired());await login
 assert.equal(e.routes.length,1,'无旧身份的登录401留在当前页显示普通错误');assert.match(logins[0].data.error,/会话已过期/);assert.equal(logins[0].data.loading,false)
}
async function originalQueueResumes(){
 const e=environment();let callbacks=0
 const api=createApi(e.platform,e.config,e.session,()=>callbacks++),queue=createQueue(e.platform,e.session,api,async()=>{throw new Error('已有asset不可重新上传')})
 const original=queue.add({path:'/production/events',payload:{record_id:'record',event_type:'OBSERVATION',unit_id:'unit'},requiredAttachments:true,files:[{asset_id:'kept-asset',local_path:'/persistent/original.png'}]})
 queue.update(original.id,{attempted:true,state:'SUBMITTING'});const key=e.session.key('queue:v1'),before=JSON.stringify(e.values.get(key))
 const synchronizing=queue.synchronize();e.pending[0].success(expired());await assert.rejects(synchronizing,error=>error.reason_code==='CONTEXT_CHANGED')
 assert.equal(callbacks,1);assert.equal(JSON.stringify(e.values.get(key)),before,'401不改原命令、attempted或本机原件')
 e.session.login({user:{user_id:'user'},access_token:'identity-new'});e.session.select({access_token:'company-new'},{organization_id:'company'})
 assert.equal(queue.list()[0].state,'SUBMITTING');assert.equal(queue.list()[0].attempted,true)
 const requests=[];e.platform.request=request=>{requests.push(request);request.success({statusCode:200,data:{data:{record_id:'record',revision:1,replayed:true}}})}
 await queue.synchronize();assert.equal(requests.length,1);assert.equal(requests[0].method,'GET');assert(requests[0].url.endsWith('/sync/receipts/'+original.id),'同账号公司重登优先原UUID回执，不重建或再POST')
 assert.equal(queue.list()[0].id,original.id);assert.equal(queue.list()[0].state,'SYNCED');assert.equal(queue.list()[0].files[0].local_path,'/persistent/original.png')
}
async function run(){
 for(const platformMessage of ['request:fail','request:fail timeout','']){
  const api=createApi({request:options=>options.fail({errMsg:platformMessage})},()=>({apiBaseUrl:'http://127.0.0.1:8941',localTest:true}),session)
  await assert.rejects(api.get('/photos'),error=>error.reason_code==='NETWORK_ERROR'&&error.retryable===true&&error.message.includes('网络暂时连接不上')&&error.detail.platform_error===platformMessage)
 }
 for(const [status,message] of [[401,'登录已失效'],[403,'当前账号没有这项权限'],[404,'资源不存在'],[409,'资料已更新'],[422,'填写内容有误'],[429,'操作太频繁'],[503,'服务暂不可用']]){
  const api=createApi({request:options=>options.success({statusCode:status,data:{trace_id:'trace-zh',error:{reason_code:'NEW_TECHNICAL_CODE',message:'upstream request failed',details:{field:'sensor_id'}}}})},()=>({apiBaseUrl:'https://copy-test.invalid'}),{...session,logout:()=>{}})
  await assert.rejects(api.get('/photos'),error=>error.message.includes(message)&&error.reason_code==='NEW_TECHNICAL_CODE'&&error.status===status&&error.trace_id==='trace-zh'&&error.detail.field==='sensor_id','中文错误展示保留原错误码、状态与诊断信息')
 }
 await recovery();await realLoginPage();await originalQueueResumes()
 console.log('PASS: network recovery guidance; current401 single login recovery, stale401/403/anonymous isolation, real login Page stops looping and original queue/receipt/files resume')
}
run().catch(error=>{console.error(error);process.exitCode=1})
