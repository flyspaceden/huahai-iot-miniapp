const assert=require('node:assert/strict')
const crypto=require('node:crypto')
const fs=require('node:fs')
const path=require('node:path')
const {createSession}=require('../miniprogram/services/session')
const {createApi}=require('../miniprogram/services/api')
const {createQueue,uuid}=require('../miniprogram/services/queue')
const {sha256}=require('../miniprogram/services/sha256')
const {createFiles}=require('../miniprogram/services/files')
const {buildEvent}=require('../miniprogram/services/production')
function platform(){const values=new Map();return {getStorageSync:k=>values.has(k)?structuredClone(values.get(k)):undefined,setStorageSync:(k,v)=>values.set(k,structuredClone(v))}}
function login(session,user='one',company='farm-a'){session.login({user:{user_id:user},access_token:'identity-'+user});session.select({access_token:'scoped-'+company},{organization_id:company,name:company})}
async function run(){
 const wx=platform(),session=createSession(wx);login(session)
 let pending
 wx.request=o=>{pending=o}
 const api=createApi(wx,()=>({apiBaseUrl:'https://farm.example/api/iot/farm/v1'}),session)
 const request=api.get('/units');assert.equal(pending.url,'https://farm.example/api/iot/farm/v1/organizations/farm-a/units');assert.equal(pending.header.Authorization,'Bearer scoped-farm-a')
 session.select({access_token:'scoped-farm-b'},{organization_id:'farm-b',name:'B'});pending.success({statusCode:200,data:{data:{secret:'old-company'}}});await assert.rejects(request,e=>e.reason_code==='CONTEXT_CHANGED')
 await assert.rejects(api.get('/organizations/farm-a/units'),/不能自行指定公司/)
 const bad=createApi(wx,()=>({apiBaseUrl:'http://public.example'}),session);await assert.rejects(bad.get('/units'),/HTTPS/)
 const local=createApi(wx,()=>({apiBaseUrl:'http://127.0.0.1:8941/api',localTest:true}),session);const localReq=local.get('/units');pending.success({statusCode:200,data:{data:{items:[]}}});await localReq
 session.logout();await assert.rejects(api.get('/units'),/先登录/);login(session)
 const posted=new Map(),daily=[],versions=new Map();let failAfterPost=true,uploadFails=true,uploadCount=0
 const fake={
  async get(p){const id=p.split('/').pop();if(!posted.has(id))throw Object.assign(new Error('not found'),{status:404});return posted.get(id)},
  async post(p,body){const id=body.client_command_id;if(posted.has(id))return {...posted.get(id),replayed:true};let result
   if(p==='/production/events'){daily.push({id,count:Number(body.count||0)});versions.set(body.record_id,1);result={record_id:body.record_id,revision:1,review_status:'PENDING',discrepancies:[],effect_status:'POSTED'}}
   else if(p.endsWith('/corrections')){const record=p.split('/')[2];const v=versions.get(record);assert.equal(body.expected_version,v);if(body.mode==='ATTACHMENTS_ONLY')assert.equal(body.append_asset_ids.length,1);else daily.find(x=>x.id===body.production.original).count=Number(body.production.count);versions.set(record,v+1);result={record_id:record,revision:v+1,revision_id:'revision-'+(v+1)}}
   else if(p.endsWith('/voids')){const original=daily.find(x=>x.id===body.original);if(original)original.count=0;result={record_id:p.split('/')[2],effect_status:'VOIDED'}}
   posted.set(id,result);if(failAfterPost){failAfterPost=false;throw Object.assign(new Error('timeout after server committed'),{retryable:true})}return result
  }
 }
 const queue=createQueue(wx,session,fake,async file=>{uploadCount++;if(uploadFails)throw Object.assign(new Error('offline photo'),{retryable:true});return {asset_id:'asset-'+file.client_asset_id}})
 const record=uuid();const first=queue.add({path:'/production/events',payload:{record_id:record,event_type:'MORTALITY',count:'5'},files:[{local_path:'/persistent/original',client_asset_id:'one'}]})
 const second=queue.add({path:'/production/events',payload:{record_id:uuid(),event_type:'MORTALITY',count:'5'}})
 assert.notEqual(first.id,second.id)
 await queue.synchronize();assert.equal(daily.reduce((n,x)=>n+x.count,0),10);assert.equal(queue.list()[0].state,'RETRYABLE_ERROR');assert.equal(uploadCount,0,'optional attachment must not block record')
 await queue.retry(first.id);assert.equal(daily.length,2,'timeout replay may not create another occurrence');assert.equal(queue.list()[0].state,'SYNCED');assert.equal(queue.list().filter(x=>x.kind==='attachment').length,1);assert.equal(queue.list().find(x=>x.kind==='attachment').state,'RETRYABLE_ERROR')
 uploadFails=false;await queue.synchronize();assert.equal(queue.list().find(x=>x.kind==='attachment').state,'SYNCED');assert.equal(versions.get(record),2);assert.equal(daily.reduce((n,x)=>n+x.count,0),10,'attachment revision has no quantity effect')
 const correction=queue.add({path:`/records/${record}/corrections`,payload:{expected_version:2,reason:'actual count',production:{original:first.id,count:'3'}}});await queue.synchronize();assert.equal(daily.reduce((n,x)=>n+x.count,0),8);await queue.retry(correction.id);assert.equal(daily.reduce((n,x)=>n+x.count,0),8)
 const voided=queue.add({path:`/records/${record}/voids`,payload:{expected_version:3,reason:'wrong pond',original:first.id}});await queue.synchronize();await queue.retry(voided.id);assert.equal(daily.reduce((n,x)=>n+x.count,0),5)
 const aItems=queue.list().length;session.select({access_token:'B'},{organization_id:'farm-b'});assert.equal(queue.list().length,0);await queue.synchronize();login(session,'two','farm-a');assert.equal(queue.list().length,0);login(session);assert.equal(queue.list().length,aItems)
 const dependency=queue.add({path:'/production/events',payload:{record_id:uuid()},dependencies:['not-yet-created']});await queue.synchronize();assert.equal(queue.list().find(x=>x.id===dependency.id).state,'WAITING_DEPENDENCY')
 for(const content of ['', 'abc','x'.repeat(1000000)])assert.equal(sha256(Buffer.from(content)),crypto.createHash('sha256').update(content).digest('hex'))
 let saved=false,requested=false;wx.getFileSystemManager=()=>({saveFile:o=>{saved=true;o.success({savedFilePath:'/persistent/photo.jpg'})},readFile:o=>o.success({data:Buffer.from('abc')})});wx.request=o=>{requested=true;assert.equal(o.header.Authorization,'Bearer scoped-farm-a');o.success({statusCode:200})}
 const files=createFiles(wx,{async post(p,b){if(p==='/media/upload-tickets'){assert.equal(b.byte_size,3);assert.equal(b.sha256,crypto.createHash('sha256').update('abc').digest('hex'));return {asset_id:'asset-one',upload_url:'https://farm.example/file',upload_method:'PUT'}}assert.match(b.sha256,/^[a-f0-9]{64}$/);return {asset_id:'asset-one'}}},session,()=>({apiBaseUrl:'https://farm.example/api/iot/farm/v1'}))
 const file=await files.save('/temp/photo','a.jpg',3,'image/jpeg');assert(saved);assert.equal(file.local_path,'/persistent/photo.jpg');await files.upload(file,'photo');assert(requested)
 const unit={unit_id:'unit-a',station_id:'base-a'},base={unit,units:[{unit_id:'unit-b',station_id:'base-a'},{unit_id:'unit-c',station_id:'base-b'}],cycleId:'cycle-a',recordId:uuid(),batchId:uuid()};const form={event_type:'TRANSFER',occurred_at:new Date().toISOString(),measurement_basis:'ESTIMATED',count:'100',destinations:[{unit_id:'unit-b',count:'40'}]};const transfer=buildEvent(form,base,uuid());assert.equal(transfer.source.count,'100');assert.equal(transfer.destinations[0].count,'40','difference must remain explicit, never normalize targets');assert.throws(()=>buildEvent({...form,destinations:[{unit_id:'unit-c',count:'100'}]},base,uuid()),/同基地/)
 const app=JSON.parse(fs.readFileSync(path.join(__dirname,'../miniprogram/app.json')));for(const route of app.pages)for(const ext of ['.js','.wxml','.wxss','.json'])assert(fs.existsSync(path.join(__dirname,'../miniprogram',route+ext)),route+ext)
 const allJs=[];function walk(dir){for(const d of fs.readdirSync(dir,{withFileTypes:true})){if(['node_modules','miniprogram_npm'].includes(d.name))continue;const p=path.join(dir,d.name);if(d.isDirectory())walk(p);else if(d.name.endsWith('.js'))allJs.push(p)}}walk(path.join(__dirname,'../miniprogram'));for(const p of allJs)assert(!fs.readFileSync(p,'utf8').includes('wx.cloud'),p+' cannot reference legacy cloud')
 console.log('PASS: HTTP身份/公司隔离、迟到响应、幂等离线重试、逐次真实记录、更正撤销、可选附件零数量、依赖、账号切换、持久原件、SHA256、私有上传、跨基地拒绝、35页路由与旧云清除')
}
run().catch(e=>{console.error(e);process.exitCode=1})
