const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path')
const {createApi}=require('../miniprogram/services/api')
const flush=()=>new Promise(resolve=>setImmediate(resolve))
const grant='ab'.repeat(80)+'.'+'cd'.repeat(32)
function page(route,f,wx={}){require('./media-download-stub').downloadStub(f,wx);let p;vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../miniprogram/pages',route+'/index.js'),'utf8'),{Page:x=>p=x,wx,require:name=>name.endsWith('photo-dates')?require('../miniprogram/services/photo-dates'):name.endsWith('pagination')?require('../miniprogram/services/pagination'):name.endsWith('photo-history')?require('../miniprogram/services/photo-history'):name.endsWith('photo-metadata')?require('../miniprogram/services/photo-metadata'):f,console});p.data=structuredClone(p.data);p.setData=x=>Object.assign(p.data,x);return p}
function accessFixture(){
 const store=new Map(),state={status:200},routes=[],pending=[],photo={photo_id:'restricted-photo',asset_id:'asset',note:'公司照片备注',unit_id:'pond-a',unit_name:'公司塘名',category_code:'NORMAL',current_version:1,assignment_state:'UNIT_CYCLE',allowed_actions:['CORRECT','VOID']}
 const wx={downloadFile:o=>o.success({statusCode:200,tempFilePath:'/wx-tmp/photo.png'}),getStorageSync:key=>store.get(key),setStorageSync:(key,value)=>store.set(key,structuredClone(value)),reLaunch:options=>routes.push(options.url),navigateTo:()=>{},request:options=>{
  const signing=options.url.endsWith('/access-url'),history=options.url.endsWith('history'),listing=options.url.includes('/photos?'),status=signing?state.status:200
  if(signing&&state.deferSigning){pending.push(options);return}
  options.success({statusCode:status,data:status===200?{data:signing?{url:options.url.replace(/access-url$/, 'download'),headers:{'X-Farm-Media-Grant':grant}}:history?{items:[{revision_id:'revision',note:'旧备注'}]}:listing?{items:[photo],has_more:true,next_cursor:'next',unit_options:[{unit_id:'pond-a',name:'公司塘名'}],date_options:[{date:'2026-10-16',name:'2026-10-16'}]}:photo}:{error:{reason_code:status===401?'AUTH_REQUIRED':status===404?'RESOURCE_NOT_FOUND':'SCOPE_FORBIDDEN',message:status===404?'原图不存在':'照片权限已撤销'}}})
 }}
 const filename=path.resolve(__dirname,'../miniprogram/services/farm.js'),loaded={exports:{}}
 vm.runInNewContext(fs.readFileSync(filename,'utf8'),{module:loaded,exports:loaded.exports,wx,require:name=>name==='../config'?{apiBaseUrl:'https://farm.invalid/api/iot/farm/v1'}:require(path.resolve(path.dirname(filename),name))})
 const f=loaded.exports;f.session.login({user:{user_id:'farmer'},access_token:'identity'});f.session.select({access_token:'company'},{organization_id:'org'})
 f.session.save('bootstrap',{member:{permissions:['photos.read','photos.correct','photos.void']}});f.setUnit({unit_id:'pond-a',name:'公司塘名'});f.queue.add({path:'/photos',kind:'photo',payload:{note:'本机原件'},files:[{local_path:'/persistent/original.jpg'}]})
 const queueKey=f.session.key('queue:v1'),before=JSON.stringify(store.get(queueKey))
 return{f,wx,state,photo,routes,pending,unchanged:()=>assert.equal(JSON.stringify(store.get(queueKey)),before,'失权清界面不能改原命令或本机原件')}
}
async function revokedPhotoAccess(){
 const checks=[]
 for(const route of ['gallery','unitGallery','unitGallery/day'])for(const phase of ['reload','loadMore'])for(const status of [401,403])checks.push((async()=>{
  const h=accessFixture(),p=page(route,h.f,h.wx);if(p.onLoad)p.onLoad({scope:'COMPANY'});await p.reload();await flush();assert.equal(p.data.photos.length,1)
  h.state.status=status;await p[phase]();await flush();assert.equal(p.data.photos.length,0,route+' '+phase+'签图'+status+'后清照片');assert.equal(p.data.photoGroups.length,0);assert.equal(p.data.hasMore,false);assert.equal(p.data.cursor,null);assert.equal(p.data.loadingMore,false);assert.match(p.data.error,/撤销/)
  if(status===401){assert.equal(h.f.session.snapshot().userId,'');assert.deepEqual(h.routes,['/pages/login/index'])}
  if(route==='gallery'){assert.equal(p.data.unitId,'');assert.deepEqual(Array.from(p.data.unitOptions,x=>x.unit_id),['']);assert.equal(p.data.local.length,status===401?0:1,'退出登录只清本机资料的页面副本；403仍保留本人本机资料')}
  if(route==='unitGallery')assert.equal(p.data.unit,null)
  if(route==='unitGallery/day'){assert.equal(p.data.unitId,'');assert.deepEqual(Array.from(p.data.unitOptions,x=>x.unit_id),['']);assert.deepEqual(Array.from(p.data.dateOptions,x=>x.date),[''])}
  h.unchanged()
 })())
 for(const status of [401,403])checks.push((async()=>{const h=accessFixture();h.state.status=status;await assert.rejects(h.f.files.download(h.photo.asset_id),error=>error.status===status||error.reason_code==='CONTEXT_CHANGED');h.unchanged()})())
 for(const status of [401,403])checks.push((async()=>{const h=accessFixture(),p=page('gallery/detail',h.f,h.wx);p.id=h.photo.photo_id;await p.reload();assert.equal(p.data.photo.photo_id,h.photo.photo_id);h.state.status=status;await p.reload();assert.equal(Object.keys(p.data.photo).length,0,'详情签图'+status+'后清照片及历史');assert.equal(p.data.url,'');assert.equal(p.data.note,'');assert.equal(p.data.history.length,0);assert.equal(p.data.contentHistory.length,0);assert.equal(p.data.canCorrect,false);assert.equal(p.data.canVoid,false);h.unchanged()})())
 for(const route of ['gallery','unitGallery','unitGallery/day','gallery/detail'])checks.push((async()=>{
  const h=accessFixture(),p=page(route,h.f,h.wx);if(p.onLoad)p.onLoad({scope:'COMPANY',id:h.photo.photo_id});await p.reload();await flush();h.state.deferSigning=true;const old=p.reload();for(let i=0;i<20&&!h.pending.length;i++)await Promise.resolve();assert.equal(h.pending.length,1)
  h.f.session.select({access_token:'company-b'},{organization_id:'org-b'});h.f.session.save('bootstrap',{member:{permissions:['photos.read','photos.correct','photos.void']}});h.f.setUnit({unit_id:'pond-b',name:'B公司塘'});h.state.deferSigning=false;await p.reload();await flush();const before=JSON.stringify(p.data)
  h.pending[0].success({statusCode:401,data:{error:{reason_code:'AUTH_REQUIRED',message:'A公司旧会话失效'}}});await old;await flush();assert.equal(h.f.session.snapshot().organizationId,'org-b');assert.equal(JSON.stringify(p.data),before,route+'旧401不能清新公司页面');h.unchanged()
 })())
 checks.push((async()=>{const h=accessFixture();h.state.status=404;const p=page('gallery',h.f,h.wx);await p.reload();await flush();const photos=p.data.photos;assert.equal(photos[0].photo_id,h.photo.photo_id,'单张原图404仍保留有权照片信息');assert.match(photos[0].preview_error,/原图不存在/);assert.equal(h.f.permissions()['photos.read'],true);h.unchanged()})())
 const results=await Promise.allSettled(checks),failures=results.filter(result=>result.status==='rejected').map(result=>result.reason)
 if(failures.length)throw new AggregateError(failures,'照片失权清理回归失败')
}
async function run(){
 const rawHistory=[{revision_no:1,operation:'POST',category_code:'NORMAL',time_basis:'DEVICE',note:'Keep the original English note',location_override:{latitude:0,longitude:0,coordinate_system:'WGS84',accuracy_m:0}},{revision_no:2,operation:'CORRECT',category_code:'MORTALITY',time_basis:'USER_REPORTED'},{revision_no:3,operation:'CORRECT',category_code:'NEW_CATEGORY',time_basis:'NEW_TIME_SOURCE'}],originalHistory=JSON.stringify(rawHistory),displayHistory=require('../miniprogram/services/photo-history').contentVersions(rawHistory),changed=(index,field)=>displayHistory[index].changes.find(change=>change.field===field).value
 assert.equal(changed(0,'category_code'),'普通照片');assert.equal(changed(0,'time_basis'),'设备拍摄时间');assert.equal(changed(1,'category_code'),'死亡照片');assert.equal(changed(1,'time_basis'),'本人补充');assert.equal(changed(2,'category_code'),'类别待核对');assert.equal(changed(2,'time_basis'),'时间来源待核对');assert.equal(changed(0,'note'),'Keep the original English note');assert.match(changed(0,'location_override'),/WGS84/);assert.equal(displayHistory[1].category_code,'MORTALITY');assert.equal(displayHistory[1].time_basis,'USER_REPORTED');assert.equal(JSON.stringify(rawHistory),originalHistory,'照片历史中文展示不改原DTO、真实备注或坐标标准')
 await revokedPhotoAccess()
 let signed=0,writes=0,unitReads=0;const draftCache=new Map()
 const f={requireCompany:p=>{p.setData({permissions:{'photos.read':true,'photos.correct':true,'photos.void':true}});return true},items:x=>x.items||[],session:{load:(key,fallback)=>key==='directory'?{units:[]}:draftCache.has(key)?structuredClone(draftCache.get(key)):fallback,save:(key,value)=>draftCache.set(key,structuredClone(value)),snapshot:()=>({generation:1,userId:'test-user',organizationId:'org'})},queue:{list:()=>[]},mediaUrl:u=>'https://farm.example'+u,requireAction:()=>{},error:(p,e)=>p.setData({error:e.message}),api:{get:async url=>{if(url.includes('/units/'))unitReads++;return url.endsWith('content-history')?{items:[{revision_id:'r1',revision_no:1,operation:'POST',note:'旧备注',category_code:'NORMAL'},{revision_id:'r2',revision_no:2,operation:'CORRECT',reason:'补充现场信息',received_at:'2026-10-15',note:'新备注',category_code:'NORMAL'}]}:(url.endsWith('assignment-history')||url.endsWith('capture-date-history'))?{items:[]}:{photo_id:'photo-other-author',asset_id:'asset',unit_id:'other-pond-with-no-production-scope',note:'同公司可见的现场照片',current_version:1,assignment_state:'UNASSIGNED',allowed_actions:[]}},post:async url=>{if(url.endsWith('/access-url')){signed++;return{url:'/private/photo'}}writes++;return{}}}}
 const detail=page('gallery/detail',f);detail.id='photo-other-author';await detail.reload();assert.equal(detail.data.url,'/wx-tmp/asset');assert.equal(detail.data.note,'同公司可见的现场照片');assert.equal(detail.data.contentHistory.length,2);assert.equal(detail.data.contentHistory[1].changes[0].label,'备注');assert.equal(detail.data.contentHistory[1].changes[0].value,'新备注');assert.equal(detail.data.canCorrect,false);assert.equal(detail.data.canVoid,false);assert.equal(signed,1);assert.equal(unitReads,0,'photo view must not open another pond workspace');detail.data.reason='try edit';await detail.correct();await detail.voidPhoto();assert.equal(writes,0,'non-author with generic photo permissions still cannot mutate')
 const before=JSON.parse(JSON.stringify(detail.data));f.api.get=async()=>{throw new Error('资源不存在或当前不可访问')};detail.data.photo={};detail.data.url='';await detail.reload();assert.equal(detail.data.url,'');assert.match(detail.data.error,/不可访问/)
 let url;const context={userId:'u',organizationId:'company-a',token:'secret',generation:1};const api=createApi({request:o=>{url=o.url;o.success({statusCode:404,data:{error:{reason_code:'RESOURCE_NOT_FOUND',message:'跨公司照片不可访问'}}})}},()=>({apiBaseUrl:'https://farm.example/api/iot/farm/v1'}),{snapshot:()=>context});await assert.rejects(api.get('/photos/foreign-photo'),e=>e.status===404);assert.equal(url,'https://farm.example/api/iot/farm/v1/organizations/company-a/photos/foreign-photo')
 const calls=[];const rows=[{photo_id:'p1',unit_id:'unit-other',unit_name:'其他塘',capture_at:'2026-10-15T01:00:00Z',capture_local_date:'2026-10-15',time_zone:'Asia/Shanghai',capture_date_basis:'BASE_CAPTURE_TIME'},{photo_id:'p2',unit_id:'unit-later',unit_name:'后页塘',capture_at:null}]
 const listFarm={...f,queue:{list:()=>[]},photoItems:async r=>r.items,query:values=>'?' + Object.entries(values).filter(([,v])=>v).map(([k,v])=>k+'='+encodeURIComponent(v)).join('&'),api:{get:async url=>{calls.push(url);return url.includes('cursor=next')?{items:[rows[0],rows[1]],next_cursor:null,has_more:false}:{items:[rows[0]],unit_options:[{unit_id:'unit-other',name:'其他塘'}],next_cursor:'next',has_more:true}}},setUnit:()=>{throw new Error('photo filter cannot set production context')}}
 const gallery=page('gallery',listFarm);await gallery.reload();assert.equal(gallery.data.hasMore,true);await gallery.loadMore();assert.equal(gallery.data.photos.length,2);assert(gallery.data.unitOptions.some(x=>x.unit_id==='unit-later'&&x.name==='后页塘'));assert.equal(gallery.data.photoGroups.length,2);await gallery.photoUnit({detail:{value:'1'}});assert(calls.some(url=>url.includes('unit_id=unit-other')));assert(calls.every(url=>url.startsWith('/photos')))
 const source=fs.readFileSync(path.join(__dirname,'../miniprogram/pages/gallery/index.js'),'utf8');assert(!source.includes('uploaded_by')&&!source.includes('author_id'),'gallery has no caller-imposed author filter')
 const html=fs.readFileSync(path.join(__dirname,'../miniprogram/pages/gallery/detail/index.wxml'),'utf8');assert(html.includes('canCorrect || canVoid || local'));assert(before.photo.unit_id.includes('other-pond'))
 const previewControl=/<view\b([^>]*aria-role="button"[^>]*)>\s*(<image\b[^>]*class="media-full-photo detail-original"[^>]*\/>)\s*<\/view>/.exec(html)
 assert(previewControl,'详情原图必须使用可访问按钮触发预览')
 const previewAttributes=Object.fromEntries([...previewControl[1].matchAll(/([\w:-]+)="([^"]*)"/g)].map(match=>[match[1],match[2]]))
 assert.equal(previewAttributes['aria-label'],'预览照片原图');assert.equal(previewAttributes['wx:if'],'{{url}}');assert.equal(previewAttributes.bindtap,'preview');assert.match(previewControl[2],/mode="aspectFit" src="\{\{url\}\}"/);assert(!previewControl[2].includes('aria-hidden'),'业务原图仍可被辅助功能读取')
 const previews=[],previewPage=page('gallery/detail',f,{previewImage:options=>{previews.push(options);options.success({})}}),previewVisible=new Function('url','return Boolean('+previewAttributes['wx:if'].slice(2,-2)+')')
 previewPage.data.local=true;previewPage.data.url=before.url;assert.equal(previewVisible(previewPage.data.url),true);await previewPage[previewAttributes.bindtap]();assert.equal(previews.length,1);assert.deepEqual(Array.from(previews[0].urls),[before.url])
 previewPage.data.loading=true;await previewPage[previewAttributes.bindtap]();assert.equal(previews.length,1,'加载中不打开旧原图');previewPage.data.loading=false;previewPage.data.url='';assert.equal(previewVisible(previewPage.data.url),false);await previewPage[previewAttributes.bindtap]();assert.equal(previews.length,1,'无原图时不打开预览')
 const categories=require('../miniprogram/services/labels').photoCategories
 f.requireCompany=p=>{p.setData({photoCategories:categories});return true}
 f.session.load=(key,fallback)=>key==='directory'?{units:[{unit_id:'unit-first',name:'一号塘'},{unit_id:'unit-second',name:'二号塘'}]}:draftCache.has(key)?structuredClone(draftCache.get(key)):fallback
 f.api.get=async url=>url.startsWith('/units/')?{items:[{cycle_id:'cycle-first'},{cycle_id:'cycle-second'}]}:url.endsWith('history')?{items:[]}:{photo_id:'picker-photo',current_version:1,assignment_version:0,category_code:'FEED',coordinate_system:'WGS84',latitude:30,longitude:120,allowed_actions:['CORRECT']}
 const pickerPhoto=page('gallery/detail',f);pickerPhoto.id='picker-photo';await pickerPhoto.reload()
 assert.equal(pickerPhoto.data.categoryIndex,2,'编辑照片时滚轮必须停在已有类别')
 assert.equal(pickerPhoto.data.coordinateSystemIndex,1,'GPS原始坐标不能默认停在GCJ02')
 assert.match(html,/<large-selector\b[^>]*value="\{\{photoCategories\[categoryIndex\] && photoCategories\[categoryIndex\]\.code===category\?categoryIndex:-1\}\}"[^>]*bindchange="photoCategory"/)
 assert.match(html,/<large-selector\b[^>]*value="\{\{coordinateSystems\[coordinateSystemIndex\] && coordinateSystems\[coordinateSystemIndex\]\.code===coordinateSystemDraft\?coordinateSystemIndex:-1\}\}"[^>]*bindchange="coordinateSystem"/)
 assert.equal(JSON.parse(fs.readFileSync(path.join(__dirname,'../miniprogram/pages/gallery/detail/index.json'),'utf8')).usingComponents['large-selector'],'/components/large-selector/index')
 pickerPhoto.photoCategory({detail:{value:String(pickerPhoto.data.categoryIndex)}});pickerPhoto.coordinateSystem({detail:{value:String(pickerPhoto.data.coordinateSystemIndex)}})
 assert.equal(pickerPhoto.data.category,'FEED');assert.equal(pickerPhoto.data.coordinateSystemDraft,'WGS84')
 pickerPhoto.photoCategory({detail:{value:'1'}});pickerPhoto.coordinateSystem({detail:{value:'0'}})
 assert.equal(pickerPhoto.data.categoryIndex,1);assert.equal(pickerPhoto.data.coordinateSystemIndex,0)
 await pickerPhoto.assignmentUnit({detail:{value:'1'}});pickerPhoto.assignmentCycle({detail:{value:'1'}})
 assert.equal(pickerPhoto.data.assignmentUnitIndex,1);assert.equal(pickerPhoto.data.assignmentCycleIndex,1)
 assert.match(html,/<large-selector\b[^>]*value="\{\{assignmentUnit && units\[assignmentUnitIndex\] && units\[assignmentUnitIndex\]\.unit_id===assignmentUnit\.unit_id\?assignmentUnitIndex:-1\}\}"[^>]*bindchange="assignmentUnit"/)
 assert.match(html,/<large-selector\b[^>]*value="\{\{assignmentCycle && cycles\[assignmentCycleIndex\] && cycles\[assignmentCycleIndex\]\.cycle_id===assignmentCycle\.cycle_id\?assignmentCycleIndex:-1\}\}"[^>]*bindchange="assignmentCycle"/)
 await pickerPhoto.assignmentUnit({detail:{value:'0'}});assert.equal(pickerPhoto.data.assignmentCycle,null);assert.equal(pickerPhoto.data.assignmentCycleIndex,0)
 await pickerPhoto.reload();assert.equal(pickerPhoto.data.assignmentUnit.unit_id,'unit-first','重新读取不覆盖尚未提交的归属选择');assert.equal(pickerPhoto.data.assignmentUnitIndex,0);assert.equal(pickerPhoto.data.assignmentCycleIndex,0)
 f.queue={list:()=>[{id:'pending-photo',kind:'photo',state:'LOCAL_ONLY',payload:{category_code:'MORTALITY'},files:[{local_path:'/kept/photo.png'}]}]}
 pickerPhoto.id='local:pending-photo';await pickerPhoto.reload();assert.equal(pickerPhoto.data.categoryIndex,3,'本机未上传照片也按原类别定位')
 gallery.category({detail:{value:'2'}});assert.equal(gallery.data.categoryIndex,2)
 await gallery.reload();assert.equal(gallery.data.categoryIndex,2,'刷新图库不重置本次拍照类别')
 const galleryHtml=fs.readFileSync(path.join(__dirname,'../miniprogram/pages/gallery/index.wxml'),'utf8')
 assert.match(galleryHtml,/<large-selector\b[^>]*value="\{\{categoryIndex\}\}"[^>]*bindchange="category"/)
 for(const route of ['gallery','unitGallery/day'])assert.equal(JSON.parse(fs.readFileSync(path.join(__dirname,'../miniprogram/pages',route,'index.json'),'utf8')).usingComponents['large-selector'],'/components/large-selector/index')
 console.log('PASS: 同公司照片共享与独立写权限、三相册reload/loadMore及详情签图403清理、401拒绝与原命令原件保留、单图404仍保留照片信息、跨公司及生产上下文隔离')
}
run().catch(e=>{console.error(e);process.exitCode=1})
