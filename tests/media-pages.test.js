const assert=require('node:assert/strict')
const {page,pick}=require('./page-harness')
function deferred(){let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}}
function farm(){const scope={generation:1,userId:'user-a',organizationId:'company-a'},queue=[],calls=[],cache=new Map(),cacheKey=key=>[scope.userId,scope.organizationId,key].join(':');const f={uuid:require('../miniprogram/services/queue').uuid,session:{snapshot:()=>({...scope}),load:(key,fallback)=>cache.has(cacheKey(key))?structuredClone(cache.get(cacheKey(key))):key==='directory'?{units:[]}:fallback,save:(key,value)=>cache.set(cacheKey(key),structuredClone(value))},requireCompany:p=>{p.setData({permissions:f.permissions,photoCategoryNames:require('../miniprogram/services/labels').photoCategoryNames});return true},permissions:{'photos.read':true,'photos.correct':true,'photos.void':true,'photos.rearchive':true,'documents.create':true,'counting.create':true},requireAction:code=>{if(!f.permissions[code])throw new Error('没有操作权限')},error:(p,e)=>p.setData({error:e.message,loading:false}),route:()=>{},items:r=>Array.isArray(r)?r:r.items||[],query:values=>'?' + Object.entries(values).filter(([,v])=>v).map(([k,v])=>k+'='+encodeURIComponent(v)).join('&'),mediaUrl:url=>'https://farm.example'+url,photoItems:async r=>r.items||[],queue:{states:{},list:()=>queue,add:body=>{const item={...body,id:body.commandId||'command-'+(queue.length+1),state:'RETRYABLE_ERROR',error:'连接中断'};queue.push(item);return item},synchronize:async()=>{},retry:async()=>{}},api:{get:async()=>({items:[]}),post:async()=>({url:'/private/photo'})},files:{capture:async()=>[],save:async()=>({})},tab:()=>{},selectedUnit:()=>({unit_id:'unit-a'})};return {f,scope,queue,calls}}
async function newImageEndsOldJobLoading(){
 const fixture=farm(),oldRead=deferred(),p=page('aiPoints',fixture.f)
 fixture.f.api.get=()=>oldRead.promise
 fixture.f.files.capture=async()=>[{local_path:'/new-input.jpg',client_asset_id:'new-image'}]
 p.data.jobs=[{job_id:'old-job'}]
 const reading=p.openJob({currentTarget:{dataset:{id:'old-job'}}})
 assert.equal(p.data.loading,true)
 await p.choose({currentTarget:{dataset:{source:'album'}}})
 const loadingAfterChoice=p.data.loading
 oldRead.resolve({job_id:'old-job',state:'SUCCEEDED',result:{count:99}})
 await reading
 assert.equal(loadingAfterChoice,false,'选定新图后不继续显示旧任务读取中')
 assert.equal(p.data.loading,false,'旧请求结束不能恢复新图的加载提示')
 assert.equal(p.data.files[0].local_path,'/new-input.jpg')
 assert.equal(p.data.job,null,'旧任务响应不能盖回本次新图')
 assert.equal(p.data.annotatedUrl,'')
 assert.equal(fixture.queue.length,0,'选图不新建推理任务')
}
async function newSessionEndsOldJobLoading(){
 for(const nextCompany of ['company-a','company-b']){
  const fixture=farm(),oldRead=deferred(),p=page('aiPoints',fixture.f)
  fixture.f.permissions['counting.read']=true
  fixture.f.api.get=path=>path==='/counting-jobs/old-job'?oldRead.promise:Promise.resolve({items:[]})
  p.onShow()
  p.data.files=[{local_path:'/old-input.jpg'}]
  p.data.jobs=[{job_id:'old-job'}]
  fixture.queue.push({id:'retained-command',state:'NEEDS_ATTENTION'})
  const reading=p.openJob({currentTarget:{dataset:{id:'old-job'}}})
  assert.equal(p.data.loading,true)
  fixture.scope.generation++
  fixture.scope.organizationId=nextCompany
  p.onShow()
  const loadingAfterSession=p.data.loading
  oldRead.resolve({job_id:'old-job',state:'SUCCEEDED',result:{count:99}})
  await reading
  assert.equal(loadingAfterSession,false,'新身份代际不保留已失效的任务加载提示：'+nextCompany)
  assert.equal(p.data.loading,false)
  assert.equal(p.data.job,null)
  assert.equal(p.data.annotatedUrl,'')
  assert.equal(p.data.files.length,0,'原图片不带入新会话')
  assert.equal(fixture.queue.length,1,'会话更新不删除或新建原命令')
  assert.equal(fixture.queue[0].id,'retained-command')
 }
}
async function changedDocumentInputClearsOldResult(){
 for(const operation of ['name','move','remove']){
  const fixture=farm(),p=page('pdfMerge',fixture.f)
  p.data.files=[{local_path:'/one.pdf',client_asset_id:'one'},{local_path:'/two.pdf',client_asset_id:'two'}]
  fixture.f.queue.synchronize=async()=>{const q=fixture.queue[0];q.state='SYNCED';q.result={job_id:'completed-a',state:'SUCCEEDED'}}
  await p.submit()
  const receipt=fixture.queue[0],originalResult=p.data.result,originalCommandId=p.queueId
  p.input({detail:{value:p.data.name}})
  p.move({currentTarget:{dataset:{index:0,delta:-1}}})
  assert.equal(p.data.result,originalResult,'未改名或无效移动不清已确认结果')
  assert.equal(p.queueId,originalCommandId)
  if(operation==='name')p.input({detail:{value:'另一份整理资料'}})
  else if(operation==='move')p.move({currentTarget:{dataset:{index:0,delta:1}}})
  else p.remove({currentTarget:{dataset:{index:0}}})
  assert.equal(p.data.result,null,operation+'改变本次输入后不再显示旧任务成功')
  assert.equal(p.queueId,null)
  assert.equal(fixture.queue.length,1,'修改输入不自动新建任务')
  assert.equal(receipt.result,originalResult,'原任务回执保留')
  assert.equal(receipt.payload.name,'养殖资料')
  assert.deepEqual(Array.from(receipt.files,x=>x.local_path),['/one.pdf','/two.pdf'],'旧任务资料顺序不被本次编辑改写')
 }
}
async function galleryNoteAndLocalVisibility(){
 const h=farm(),p=page('gallery',h.f),captured=[];h.f.capturePhotos=async value=>captured.push(structuredClone(value));h.queue.push({id:'kept-original',kind:'record',state:'NEEDS_ATTENTION',payload:{original:'不变'}});const original=JSON.stringify(h.queue);await p.reload()
 assert.equal(p.data.noteExpanded,false);p.toggleNote();p.input({detail:{value:'不能因收起丢失的备注'}});p.category(pick(2));p.toggleNote();assert.equal(p.data.noteExpanded,false);assert.equal(p.data.note,'不能因收起丢失的备注');await p.capture({currentTarget:{dataset:{source:'camera'}}});assert.deepEqual(captured,[{source:'camera',category:'FEED',note:'不能因收起丢失的备注'}]);assert.equal(JSON.stringify(h.queue),original);assert.equal(p.data.note,'不能因收起丢失的备注')
 const fs=require('node:fs'),path=require('node:path'),markup=fs.readFileSync(path.join(__dirname,'../miniprogram/pages/gallery/index.wxml'),'utf8');const heading=/<view wx:if="\{\{([^}]+)\}\}"><view class="media-local-heading">/.exec(markup);assert(heading);const visible=new Function('local','filter','return Boolean('+heading[1]+')');for(const filter of ['', 'LOCAL']){assert.equal(visible([],filter),false);assert.equal(visible([{id:'one'}],filter),true)}assert.equal(visible([{id:'one'}],'UNASSIGNED'),false);assert.match(markup,/wx:if="\{\{!local\.length\}\}"[^>]*bindtap="sync"/);assert(markup.includes("filter==='LOCAL'?'当前公司没有本机待同步照片。'"));assert(markup.indexOf('bindtap="capture"')<markup.indexOf('bindchange="category"'));assert.match(markup,/wx:if="\{\{noteExpanded\}\}"[^>]*class="gallery-note"/)
 h.scope.organizationId='company-b';h.scope.generation++;await p.reload();assert.equal(p.data.note,'');assert.equal(p.data.noteExpanded,false);assert.equal(p.data.category,'NORMAL');assert.equal(JSON.stringify(h.queue),original)
}
async function run(){
 await galleryNoteAndLocalVisibility()
 const fixture=farm(),{f,scope,queue}=fixture
 let withdrawn=false,denied=false
 f.api.get=async path=>{if(denied)throw new Error('当前不可访问');if(path.endsWith('history'))return {items:[]};return {photo_id:'photo',asset_id:'asset',current_version:1,capture_at:'2026-10-01T00:00:00Z',time_source:'USER_REPORTED',note:'原备注',category_code:'NORMAL',allowed_actions:['CORRECT','VOID'],effect_status:withdrawn?'VOIDED':'POSTED'}}
 const detail=page('gallery/detail',f);detail.id='photo';await detail.reload();assert.equal(detail.data.url,'/wx-tmp/asset');withdrawn=true;await detail.reload();assert.equal(detail.data.url,'','撤销后不保留旧私图');denied=true;detail.data.url='https://farm.example/private/old';await detail.reload();assert.equal(detail.data.url,'');assert.equal(Object.keys(detail.data.photo).length,0);assert.match(detail.data.error,/不可访问/);const detailMarkup=require('node:fs').readFileSync(require('node:path').join(__dirname,'../miniprogram/pages/gallery/detail/index.wxml'),'utf8');assert(detailMarkup.includes('<block wx:if="{{local || photo.photo_id}}">'));assert(detailMarkup.includes('!local && !loading && !error && !contentHistory.length'));assert.equal(Boolean(detail.data.local||detail.data.photo.photo_id),false,'无权或不存在照片不展示未归档或无历史面板')
 denied=false;withdrawn=false;await detail.reload();detail.data.units=[{unit_id:'A'},{unit_id:'B'}];const oldCycles=deferred();f.api.get=async path=>new URL(path,'https://test.invalid').searchParams.get('unit_id')==='A'?oldCycles.promise:{items:[{cycle_id:'cycle-b',opened_at:'2026-10-20T00:00:00Z',closed_at:null,state:'OPEN'}],has_more:false};const first=detail.assignmentUnit(pick(0));await detail.assignmentUnit(pick(1));oldCycles.resolve({items:[{cycle_id:'cycle-a',opened_at:'2026-10-19T00:00:00Z',closed_at:null,state:'OPEN'}],has_more:false});await first;assert.equal(detail.data.assignmentUnit.unit_id,'B');assert.equal(detail.data.cycles[0].cycle_id,'cycle-b')
 detail.data.reason='核实备注';detail.data.assignmentCycle=null;detail.data.cycles=null;await detail.correct();assert.match(detail.data.error,/轮次/);assert.equal(queue.length,0,'轮次未读成功不能作为空塘提交')
 detail.data.assignmentUnit=null;const syncing=deferred();f.queue.synchronize=()=>syncing.promise;const correcting=detail.correct();await detail.correct();assert.equal(queue.length,1,'双击不能新增第二命令');syncing.resolve();await correcting;await detail.correct();assert.equal(queue.length,1,'不确定结果仍用原命令');assert.match(detail.data.error,/原命令/)
 for(const route of ['unitGallery','unitGallery/day']){const unit=farm();let requests=0;unit.f.api.get=async url=>{requests++;return url.includes('cursor=next')?{items:[{photo_id:'a'},{photo_id:'b'}],has_more:false,next_cursor:null}:{items:[{photo_id:'a'}],has_more:true,next_cursor:'next'}};const p=page(route,unit.f);await p.reload();await p.loadMore();assert.equal(p.data.photos.length,2);assert.equal(requests,2);assert.equal(p.data.loading,false)}
 const download=farm(),pendingDownload=deferred();let started=false,opened=false;download.f.api.get=async path=>path==='/document-jobs'?{items:[]}:{state:'SUCCEEDED',result_asset_id:'pdf'};const history=page('pdfMerge/history',download.f,{downloadFile:o=>{started=true;pendingDownload.promise.then(file=>o.success({statusCode:200,tempFilePath:file}))},openDocument:o=>{opened=true;o.success({})}});const downloading=history.download({currentTarget:{dataset:{id:'job'}}});for(let i=0;i<10&&!started;i++)await Promise.resolve();download.scope.generation++;pendingDownload.resolve('/private/company-a.pdf');await downloading;assert.equal(opened,false,'跨公司后不能打开旧下载')
 for(const route of ['aiPoints','pdfMerge']){const job=farm();const p=page(route,job.f);p.data.files=[{local_path:'/owned.jpg',client_asset_id:'asset'}];const network=deferred();job.f.queue.synchronize=()=>network.promise;const submitted=p.submit();await p.submit();assert.equal(job.queue.length,1,route+'双击只建一个任务');network.resolve();await submitted;await p.submit();assert.equal(job.queue.length,1,route+'同输入重试沿用原任务');assert.equal(job.queue[0].frozen.organizationId,'company-a')}
 const canceled=farm();const pdf=page('pdfMerge',canceled.f,{chooseMessageFile:o=>o.fail({errMsg:'chooseMessageFile:fail cancel'})});await pdf.files();assert.equal(pdf.data.error,'');assert.equal(pdf.data.selecting,false)
 const switched=farm(),captured=deferred();switched.f.files.capture=()=>captured.promise;const count=page('aiPoints',switched.f);count.onShow();const choosing=count.choose({currentTarget:{dataset:{source:'album'}}});switched.scope.generation++;count.onShow();captured.resolve([{local_path:'/old-company.jpg'}]);await choosing;assert.equal(count.data.files.length,0)
 const sync=farm();sync.f.queue.synchronize=async()=>{throw new Error('网络不可用，请重试')};const status=page('sync',sync.f);await status.synchronize();assert.match(status.data.error,/网络不可用/);assert.equal(status.data.busy,false)
 const ai=farm();ai.f.permissions={'iot.alerts.read':true};ai.f.api.get=async path=>{ai.calls.push(path);return path.endsWith('water-monitor')?{state:'NOT_CONFIGURED'}:{items:[{alert_id:'alert',triggered_at:'2026-10-16'}],has_more:true,next_cursor:'next'}};const detection=page('alertResources',ai.f);detection.onLoad({view:'records'});await detection.reload();assert(ai.calls.every(path=>path.includes('/alerts')||path.includes('/water-monitor')||path.startsWith('/alert-center?')));assert.equal(detection.data.alertsHasMore,true);await detection.loadHistory({currentTarget:{dataset:{kind:'alerts'}}});assert(ai.calls.some(path=>path.includes('cursor=next')));assert.equal(detection.data.alerts.length,1)
 const readOnly=farm();readOnly.f.permissions={'counting.read':true};readOnly.f.api.get=async path=>{readOnly.calls.push(path);return path==='/counting-jobs/job-2'?{job_id:'job-2',state:'SUCCEEDED',result:{count:8}}:path.includes('cursor=next')?{items:[{job_id:'job-2',state:'SUCCEEDED'}],has_more:false}:{items:[{job_id:'job-1',state:'QUEUED'}],has_more:true,next_cursor:'next'}};const counting=page('aiPoints',readOnly.f);await counting.reloadJobs();await counting.loadMoreJobs();assert.equal(counting.data.jobs.length,2);await counting.openJob({currentTarget:{dataset:{id:'job-2'}}});assert.equal(counting.data.job.result.count,8);assert.equal(readOnly.queue.length,0);readOnly.f.api.get=async()=>{throw new Error('任务权限已撤销')};await counting.reload();assert.equal(counting.data.job,null);assert.equal(counting.data.annotatedUrl,'')
 const changed=farm(),oldSync=deferred();changed.f.api.get=async path=>path.endsWith('history')?{items:[]}:{photo_id:'one',current_version:1,category_code:'NORMAL',allowed_actions:['CORRECT']};changed.f.queue.synchronize=()=>oldSync.promise;const photo=page('gallery/detail',changed.f);photo.id='one';await photo.reload();photo.data.reason='更正资料';const writing=photo.correct();assert.equal(photo.data.busy,true);changed.scope.generation++;await photo.reload();assert.equal(photo.data.busy,false,'同公司重新认证不遗留提交锁');oldSync.resolve();await writing;photo.data.reason='重试原更正';await photo.correct();assert.equal(changed.queue.length,1,'同公司换generation仍保留原命令')
 const refreshed=farm(),oldDownload=deferred();let ready=false;refreshed.f.api.get=async path=>path==='/document-jobs'?{items:[]}:{state:'SUCCEEDED',result_asset_id:'result'};const docs=page('pdfMerge/history',refreshed.f,{downloadFile:o=>{ready=true;oldDownload.promise.then(()=>o.success({statusCode:200,tempFilePath:'/private/old.pdf'}))},openDocument:()=>{throw new Error('旧下载不得打开')}});const getting=docs.download({currentTarget:{dataset:{id:'one'}}});for(let i=0;i<10&&!ready;i++)await Promise.resolve();refreshed.scope.generation++;await docs.reload();assert.equal(docs.data.downloadingId,'','同公司新generation不得永久锁全部下载');oldDownload.resolve();await getting
 const noPhotos=farm();noPhotos.f.permissions={'photos.submit':true};noPhotos.f.api.get=()=>{throw new Error('无读权限不能请求公司图库')};const gallery=page('gallery',noPhotos.f);await gallery.reload();assert.match(gallery.data.error,/没有公司照片查看权限/);assert.equal(gallery.data.loading,false);const galleryMarkup=require('node:fs').readFileSync(require('node:path').join(__dirname,'../miniprogram/pages/gallery/index.wxml'),'utf8');assert(galleryMarkup.includes('!photos.length && !local.length && !loading && !error'))
 const originals=farm();originals.queue.push({id:'pdf',files:[{local_path:'/owned.pdf',mime:'application/pdf'}]});let documentOpened=0;const local=page('sync',originals.f,{openDocument:o=>{documentOpened++;assert.equal(o.filePath,'/owned.pdf')},previewImage:()=>{throw new Error('PDF不得当图片预览')}});local.preview({currentTarget:{dataset:{path:'/foreign.pdf'}}});local.preview({currentTarget:{dataset:{path:'/owned.pdf'}}});assert.equal(documentOpened,1)
 const saved=farm(),stamp='2026-10-16T07:09:50.755Z',occurred='2026-10-15T08:30:27.123456+08:00';saved.queue.push({id:'original-uuid',created_at:stamp,kind:'record',payload:{event_type:'STOCK',count:'500',occurred_at:occurred},state:'SYNCED',files:[]});const receipt=page('sync',saved.f);receipt.reload();assert.match(receipt.data.items[0].savedTimeLabel,/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);assert.equal(receipt.data.items[0].quantityLabel,'实际数量 500');assert.equal(saved.queue[0].created_at,stamp);assert.equal(saved.queue[0].payload.occurred_at,occurred);assert.equal(receipt.data.details['original-uuid'],undefined);receipt.toggleDetails({currentTarget:{dataset:{id:'foreign'}}});assert.equal(receipt.data.details.foreign,undefined);receipt.toggleDetails({currentTarget:{dataset:{id:'original-uuid'}}});assert.equal(receipt.data.details['original-uuid'],true);receipt.toggleDetails({currentTarget:{dataset:{id:'original-uuid'}}});assert.equal(receipt.data.details['original-uuid'],false);const syncMarkup=require('node:fs').readFileSync(require('node:path').join(__dirname,'../miniprogram/pages/sync/index.wxml'),'utf8');assert(syncMarkup.includes('本机保存（手机时间）'));assert(syncMarkup.includes('wx:if="{{details[item.id]}}"'))
 const metadata=farm(),rawPhoto={photo_id:'metadata',current_version:1,latitude:null,longitude:null,accuracy_m:null,time_source:'UNKNOWN',category_code:'NORMAL',allowed_actions:[],original_capture_metadata:{latitude:null,longitude:null,coordinate_system:null,accuracy_m:null}},rawRevision={revision_id:'revision',revision_no:1,operation:'POST',category_code:'NORMAL',time_basis:'UNKNOWN',received_at:'2026-10-16T07:09:50.123456Z'};metadata.f.api.get=async path=>path.endsWith('content-history')?{items:[rawRevision]}:(path.endsWith('assignment-history')||path.endsWith('capture-date-history'))?{items:[]}:rawPhoto;const formatted=page('gallery/detail',metadata.f);formatted.id='metadata';await formatted.reload();assert.match(formatted.data.positionLabel,/未知/);assert.equal(formatted.data.accuracyLabel,'未知');assert.equal(formatted.data.timeSourceLabel,'未知');assert.equal(formatted.data.contentHistory[0].changes.find(x=>x.field==='category_code').value,'普通照片');assert.equal(formatted.data.contentHistory[0].changes.find(x=>x.field==='time_basis').value,'未知');assert.equal(formatted.data.contentHistory[0].category_code,'NORMAL');assert.equal(formatted.data.contentHistory[0].time_basis,'UNKNOWN');assert.equal(formatted.data.contentHistory[0].received_at,rawRevision.received_at);assert.equal(formatted.data.showDetails,false);formatted.toggleDetails();assert.equal(formatted.data.showDetails,true);rawPhoto.latitude=0;rawPhoto.longitude=0;rawPhoto.accuracy_m=0;await formatted.reload();assert.equal(formatted.data.positionLabel,'纬度 0 · 经度 0');assert.equal(formatted.data.accuracyLabel,'0 米');assert.equal(rawPhoto.latitude,0);assert(detailMarkup.includes('wx:if="{{showDetails}}"'));assert(!detailMarkup.includes("photo.accuracy_m ||"));formatted.data.local=true;formatted.id='';await formatted.reload();assert.equal(formatted.data.local,false,'缺ID失败不可保留之前本机照片辅助面板');assert.equal(Boolean(formatted.data.local||formatted.data.photo.photo_id),false);for(const name of ['gallery/index','unitGallery/index','unitGallery/day/index']){const markup=require('node:fs').readFileSync(require('node:path').join(__dirname,'../miniprogram/pages',name+'.wxml'),'utf8');assert(markup.includes('暂时无法预览'));assert(markup.includes("assignmentNames[item.assignment_state] || '归档状态待核对'"))}
 const nullJob=farm(),succeeded={job_id:'null-error-job',state:'SUCCEEDED',name:'本地合成图片',error_code:null,result_asset_id:'pdf-result',model_version:'test-model',result:{count:0}};nullJob.f.permissions={'documents.read':true,'counting.read':true};nullJob.f.api.get=async path=>path==='/counting-jobs/null-error-job'?succeeded:{items:[succeeded]};const pdfHistory=page('pdfMerge/history',nullJob.f);await pdfHistory.reload();assert.equal(pdfHistory.data.jobs[0].error_code,null);const aiPoint=page('aiPoints',nullJob.f);await aiPoint.reloadJobs();await aiPoint.openJob({currentTarget:{dataset:{id:succeeded.job_id}}});assert.equal(aiPoint.data.job.error_code,null);assert.equal(aiPoint.data.job.result.count,0);for(const [route,key,dto] of [['pdfMerge/history','item',pdfHistory.data.jobs[0]],['aiPoints','job',aiPoint.data.job]]){const markup=require('node:fs').readFileSync(require('node:path').join(__dirname,'../miniprogram/pages',route+'/index.wxml'),'utf8'),condition=new RegExp('wx:if="\\{\\{('+key+'\\.error_code[^}]+)\\}\\}"').exec(markup)[1],visible=new Function(key,'return Boolean('+condition+')');assert.equal(visible(dto),false,route+'真实null DTO不显示错误');assert.equal(visible({...dto,error_code:undefined}),false);assert.equal(visible({...dto,error_code:''}),false);assert.equal(visible({...dto,error_code:'JOB_PROCESSING_FAILED'}),true);assert(markup.includes('taskErrorNames['+key+'.error_code]'), '任务失败显示中文原因');assert(!markup.includes('{{'+key+'.error_code}}</text>'),'用户界面不直接展示技术错误码');assert.equal(dto.error_code,null,'中文展示不改原始错误值')}
 const regressions=await Promise.allSettled([newImageEndsOldJobLoading(),newSessionEndsOldJobLoading(),changedDocumentInputClearsOldResult()])
 const failures=regressions.filter(result=>result.status==='rejected').map(result=>result.reason)
 if(failures.length)throw new AggregateError(failures,'媒体页输入变化回归失败')
 console.log('PASS: 照片撤销与失败清私图、归属逆序隔离、轮次读取失败不当空塘、原命令重试、塘相册分页、下载跨公司不打开、AI/PDF防重复与取消、同步错误保留、预警按权限分页、新图结束旧加载、资料变化清旧结果')
}
run().catch(error=>{console.error(error);process.exitCode=1})
