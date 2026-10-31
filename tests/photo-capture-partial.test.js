const test=require('node:test'),assert=require('node:assert/strict')
const {createSession}=require('../miniprogram/services/session')
const {createQueue}=require('../miniprogram/services/queue')
const {createFiles}=require('../miniprogram/services/files')
const {createPhotoCapture}=require('../miniprogram/services/photos')
const {farm,page}=require('./production-page-harness')

function fixture({count=2,failSave=[],invalidSave=[],types=[],queueWriteFailure=0,writeThenThrow=false,api={post(){throw Error('此测试不应发HTTP')}},upload=()=>{throw Error('此测试不应上传')},onSave=()=>{}}={}){
 const values=new Map(),saved=[],calls={choose:0,save:0,queueWrites:0,location:0},pending=[]
 const platform={getStorageSync:key=>structuredClone(values.get(key)),setStorageSync:(key,value)=>{
  if(key.endsWith(':queue:v1')){calls.queueWrites++;if(calls.queueWrites===queueWriteFailure){if(writeThenThrow)values.set(key,structuredClone(value));throw Error('setStorageSync:fail ENOSPC /private/raw')}}
  values.set(key,structuredClone(value))
 },chooseMedia:options=>{calls.choose++;options.success({tempFiles:Array.from({length:count},(_,i)=>({tempFilePath:'/temporary/'+i+'.jpg',size:3}))})},getImageInfo:options=>options.success({type:types[Number(options.src.split('/').at(-1).split('.')[0])]||'jpeg'}),getFileSystemManager:()=>({saveFile:options=>{
  const i=Number(options.tempFilePath.split('/').at(-1).split('.')[0]);calls.save++;onSave()
  if(failSave.includes(i))return options.fail({errMsg:'saveFile:fail ENOSPC /private/raw'})
  if(invalidSave.includes(i))return options.success({savedFilePath:''})
  const path='/persistent/'+i+'.jpg';saved.push(path);options.success({savedFilePath:path})
 }}),getLocation:options=>{calls.location++;pending.push(options)}}
 const session=createSession(platform),choose=(user='farmer',company='A')=>{session.login({user:{user_id:user},access_token:'local-only'});session.select({access_token:'company-only'},{organization_id:company})};choose()
 const queue=createQueue(platform,session,api,upload),files=createFiles(platform,{},session,()=>({})),capture=createPhotoCapture(platform,session,files,queue)
 return{platform,session,queue,files,capture,values,saved,calls,pending,choose}
}
async function failure(operation){try{await operation;assert.fail('应明确报告失败')}catch(error){return error}}

test('两张图一张落盘另一张失败，成功者仍进原公司队列且中文准确报告部分结果',async()=>{
 const h=fixture({failSave:[1]}),error=await failure(h.capture({source:'album',note:'需保留的备注'})),items=h.queue.list()
 assert.equal(items.length,1);assert.equal(items[0].files[0].local_path,h.saved[0]);assert.equal(items[0].organization_id,'A');assert.equal(items[0].payload.note,'需保留的备注');assert.equal(items[0].state,'LOCAL_ONLY')
 assert.match(error.message,/1.*待同步|待同步.*1/);assert.match(error.message,/1.*未能保存/);assert.equal(error.queued_photo_count,1);assert.equal(error.failed_photo_count,1)
 assert.doesNotMatch(error.message,/ENOSPC|private/)
})
test('普通capture用途部分失败仍抛错，不把AI/PDF/塘图输入默当成功；成功文件信息不串入JSON',async()=>{
 const h=fixture({failSave:[1]}),error=await failure(h.files.capture(['album']))
 assert.equal(error.reason_code,'LOCAL_STORAGE_FULL');assert.equal(error.savedFiles.length,1);assert.equal(error.failedCount,1);assert.equal(h.queue.list().length,0);assert(!Object.keys(error).includes('savedFiles'));assert.doesNotMatch(JSON.stringify(error),/persistent|temporary|private/)
})
test('整批保存失败和空savedFilePath均不登记，格式错误只影响失败照片',async()=>{
 const all=fixture({failSave:[0,1]}),failed=await failure(all.capture({source:'album'}));assert.equal(all.queue.list().length,0);assert.equal(failed.queued_photo_count,0);assert.equal(failed.failed_photo_count,2)
 for(const settings of [{invalidSave:[1]},{types:['jpeg','heic']}]){const h=fixture(settings),error=await failure(h.capture({source:'album'}));assert.equal(h.queue.list().length,1);assert.equal(h.queue.list()[0].files[0].local_path,'/persistent/0.jpg');assert.equal(error.failed_photo_count,1)}
})
for(const after of [false,true])test('队列KV'+(after?'写后回执不明':'写入失败')+'保固定命令，停止余下入队，不自动换UUID重试',async()=>{
 const h=fixture({count:3,queueWriteFailure:2,writeThenThrow:after}),error=await failure(h.capture({source:'album'})),before=JSON.stringify(h.queue.list()),ids=error.fixed_command_ids
 assert.equal(h.saved.length,3);assert.equal(h.calls.queueWrites,2);assert.equal(h.queue.list().length,after?2:1);assert.equal(error.queued_photo_count,1);assert.match(error.message,/待核对/);assert.doesNotMatch(error.message,/已同步|private|ENOSPC/)
 assert.equal(ids.length,3);assert.equal(new Set(ids).size,3);assert.equal(Object.keys(error).includes('fixed_command_ids'),false)
 const again=await failure(h.capture({source:'album'}));assert.equal(again,error);assert.deepEqual(again.fixed_command_ids,ids);assert.equal(h.calls.choose,1);assert.equal(h.calls.queueWrites,2);assert.equal(JSON.stringify(h.queue.list()),before)
})
test('部分相片已排队后等待定位时切公司，不写新公司，也不丢旧公司已有原件',async()=>{
 const h=fixture({failSave:[1]}),capturing=h.capture({source:'camera'});for(let i=0;i<40&&!h.pending.length;i++)await Promise.resolve();assert.equal(h.queue.list().length,1)
 h.choose('farmer','B');h.pending[0].success({latitude:23,longitude:112,accuracy:1});const error=await failure(capturing);assert.equal(error.reason_code,'CONTEXT_CHANGED');assert.equal(h.queue.list().length,0)
 h.choose();assert.equal(h.queue.list().length,1);assert.equal(h.queue.list()[0].files[0].local_path,'/persistent/0.jpg');assert.equal(h.queue.list()[0].payload.latitude,undefined)
})
test('定位失败仍保留所有已入队照片，队列定位更新KV异常不伪报文件丢失',async()=>{
 const h=fixture(),running=h.capture({source:'camera'});for(let i=0;i<40&&!h.pending.length;i++)await Promise.resolve();h.pending[0].fail({errMsg:'getLocation:fail denied'});const items=await running;assert.equal(items.length,2);assert.equal(h.queue.list().length,2);assert.equal(h.queue.list()[0].payload.latitude,undefined)
 const bad=fixture({queueWriteFailure:3}),updating=bad.capture({source:'camera'});for(let i=0;i<40&&!bad.pending.length;i++)await Promise.resolve();bad.pending[0].success({latitude:23,longitude:112,accuracy:1});const error=await failure(updating);assert.equal(bad.queue.list().length,2);assert.equal(error.queued_photo_count,2);assert.match(error.message,/定位.*待核对/)
})
test('保存期间身份切换后，原件和固定操作仍可回原公司恢复，重启不丢索引',async()=>{
 const h=fixture({count:1});let saved
 h.platform.getFileSystemManager=()=>({saveFile:options=>{saved=options}})
 const capturing=h.capture({source:'album'});for(let i=0;i<30&&!saved;i++)await Promise.resolve();h.choose('other','B');saved.success({savedFilePath:'/persistent/old-company.jpg'});const error=await failure(capturing)
 assert.equal(error.reason_code,'CONTEXT_CHANGED');assert.equal(h.queue.list().length,0);h.choose();const items=h.queue.list();assert.equal(items.length,1);assert.equal(items[0].files[0].local_path,'/persistent/old-company.jpg');assert.equal(items[0].user_id,'farmer');assert.equal(items[0].organization_id,'A')
 const restarted=createQueue(h.platform,h.session,{},()=>{});assert.deepEqual(restarted.list(),items)
})
test('定位尚未返回时自动同步不抢先上传；定位成功后原操作含位置只提交一次',async()=>{
 const posts=[],h=fixture({count:1,api:{post:async(path,body)=>{posts.push(body);return {record_id:'record',revision_id:'revision',revision:1,photo_id:'photo',assignment_state:'UNASSIGNED',assignment_version:1}}},upload:async()=>({asset_id:'asset'})}),capturing=h.capture({source:'camera'})
 for(let i=0;i<40&&!h.pending.length;i++)await Promise.resolve();assert.equal(h.pending.length,1)
 const id=h.queue.list()[0].id;await h.queue.synchronize();assert.equal(posts.length,0);assert.equal(h.queue.list()[0].state,'LOCAL_ONLY')
 const current=h.queue.list()[0];h.queue.update(id,{payload:{...current.payload,note:'定位期间更正备注',category_code:'FEED'}})
 h.pending[0].success({latitude:23,longitude:112,accuracy:1});await capturing;await h.queue.synchronize();assert.equal(posts.length,1);assert.equal(posts[0].client_command_id,id);assert.equal(posts[0].latitude,23);assert.equal(posts[0].longitude,112);assert.equal(posts[0].note,'定位期间更正备注');assert.equal(posts[0].category_code,'FEED')
})
test('相机返回后复制文件跨过基地日期边界，仍保留复制前的设备拍摄时间',async()=>{
 const OriginalDate=global.Date;let clock='2026-10-31T15:59:59.000Z'
 global.Date=class extends OriginalDate{constructor(...args){super(...(args.length?args:[clock]))}static now(){return new OriginalDate(clock).getTime()}}
 try{
  const h=fixture({count:1,onSave:()=>{clock='2026-10-31T16:00:02.000Z'}}),capturing=h.capture({source:'camera'});for(let i=0;i<40&&!h.pending.length;i++)await Promise.resolve();h.pending[0].fail({errMsg:'定位未获授权'});await capturing
  assert.equal(h.queue.list()[0].payload.capture_at,'2026-10-31T15:59:59.000Z');assert.equal(h.queue.list()[0].payload.time_source,'DEVICE')
 }finally{global.Date=OriginalDate}
})
test('部分成功的相册调用立即显示已入队照片而不额外联网，保留输入并显示原失败',async()=>{
 const h=farm(()=>{throw Error('此分支不得联网')}),p=page('gallery',h.f);h.permissions(['photos.read','photos.submit']);p.data.filter='ASSIGNED';p.data.note='现场未提交说明';p.data.category='FEED'
 h.f.capturePhotos=async()=>{h.f.queue.add({kind:'photo',path:'/photos',payload:{note:'已保存照片'},files:[{local_path:'/persistent/first.jpg'}]});throw Object.assign(new Error('1张加入待同步；1张未能保存'),{refresh_local_photos:true,queued_photo_count:1})}
 await p.capture({currentTarget:{dataset:{source:'album'}}});assert.equal(p.data.local.length,1);assert.equal(p.data.filter,'LOCAL');assert.match(p.data.error,/1张.*未能保存/);assert.equal(p.data.note,'现场未提交说明');assert.equal(p.data.category,'FEED');assert.equal(h.requests.length,0)
})
test('首页部分拍照成功后仅刷新本机待同步总数，保留页面和中文失败提示',async()=>{
 const h=farm(()=>{throw Error('此分支不得联网')}),p=page('home',h.f);let syncs=0
 h.f.queue.synchronize=()=>{syncs++;throw Error('此分支不得同步')}
 h.f.queue.add({kind:'record',path:'/production/events',payload:{note:'已有待同步作业'}})
 const synced=h.f.queue.add({kind:'photo',path:'/photos',payload:{},files:[{local_path:'/persistent/synced.jpg'}]});h.f.queue.update(synced.id,{state:'SYNCED'})
 const overview={visible:'保留首页内容'};p.data.overview=overview
 h.f.capturePhotos=async()=>{h.f.queue.add({kind:'photo',path:'/photos',payload:{note:'已保存照片'},files:[{local_path:'/persistent/first.jpg'}]});throw Object.assign(new Error('1张加入待同步；1张未能保存'),{refresh_local_photos:true,queued_photo_count:1})}
 await p.capture();assert.equal(p.data.pending,2);assert.match(p.data.error,/1张.*未能保存/);assert.equal(JSON.stringify(p.data.overview),JSON.stringify(overview));assert.equal(h.requests.length,0);assert.equal(h.routes.length,0);assert.equal(syncs,0);assert.equal(p.capturing,false)
})
for(const boundary of ['hidden','company'])test('首页部分拍照失败在'+boundary+'变化后不刷新旧页或显示旧错误',async()=>{
 const h=farm(()=>{throw Error('此分支不得联网')}),p=page('home',h.f)
 p.data.pending=7;p.data.error='原页面提示'
 h.f.capturePhotos=async()=>{h.f.queue.add({kind:'photo',path:'/photos',payload:{},files:[{local_path:'/persistent/old.jpg'}]});if(boundary==='hidden')p.hidden=true;else h.f.session.select({}, {organization_id:'company-b'});throw Object.assign(new Error('1张加入待同步；1张未能保存'),{refresh_local_photos:true})}
 await p.capture();assert.equal(p.data.pending,7);assert.equal(p.data.error,'原页面提示');assert.equal(h.requests.length,0);assert.equal(h.routes.length,0);assert.equal(p.capturing,false)
})
for(const switched of [false,true])test('首页照片登记未确认且队列索引不可读'+(switched?'时切身份不读取或修改旧页':'时保留原数量和原中文错误'),async()=>{
 const h=farm(()=>{throw Error('此分支不得联网')}),p=page('home',h.f),original=Object.assign(new Error('1张照片已加入待同步；1张登记结果待核对。原件未删除，请先核对同步记录。'),{reason_code:'LOCAL_PHOTO_REGISTRATION_UNCERTAIN',refresh_local_photos:true});let reads=0,displayed=0
 p.data.pending=7;p.data.error='原页面提示'
 h.f.queue.list=()=>{reads++;throw Error('本机队列索引暂不可读')}
 const display=h.f.error;h.f.error=(page,error)=>{displayed++;assert.equal(error,original);display(page,error)}
 h.f.capturePhotos=async()=>{if(switched){h.f.session.login({user:{user_id:'other-user'},access_token:'other-token'});h.f.session.select({}, {organization_id:'company-a'})}throw original}
 await assert.doesNotReject(p.capture());assert.equal(p.data.pending,7);assert.equal(p.data.error,switched?'原页面提示':original.message);assert.equal(reads,switched?0:1);assert.equal(displayed,switched?0:1);assert.equal(h.requests.length,0);assert.equal(h.routes.length,0);assert.equal(p.capturing,false)
})
