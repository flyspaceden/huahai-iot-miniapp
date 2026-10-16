const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path')
const {createApi}=require('../miniprogram/services/api')
function page(route,f,wx={}){let p;vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../miniprogram/pages',route+'/index.js'),'utf8'),{Page:x=>p=x,wx,require:name=>name.endsWith('photo-dates')?require('../miniprogram/services/photo-dates'):name.endsWith('pagination')?require('../miniprogram/services/pagination'):name.endsWith('photo-history')?require('../miniprogram/services/photo-history'):name.endsWith('photo-metadata')?require('../miniprogram/services/photo-metadata'):f,console});p.data=structuredClone(p.data);p.setData=x=>Object.assign(p.data,x);return p}
async function run(){
 let signed=0,writes=0,unitReads=0
 const f={requireCompany:p=>{p.setData({permissions:{'photos.read':true,'photos.correct':true,'photos.void':true}});return true},items:x=>x.items||[],session:{load:()=>({units:[]}),snapshot:()=>({generation:1})},mediaUrl:u=>'https://farm.example'+u,requireAction:()=>{},error:(p,e)=>p.setData({error:e.message}),api:{get:async url=>{if(url.includes('/units/'))unitReads++;return url.endsWith('content-history')?{items:[{revision_id:'r1',revision_no:1,operation:'POST',note:'旧备注',category_code:'NORMAL'},{revision_id:'r2',revision_no:2,operation:'CORRECT',reason:'补充现场信息',received_at:'2026-10-15',note:'新备注',category_code:'NORMAL'}]}:(url.endsWith('assignment-history')||url.endsWith('capture-date-history'))?{items:[]}:{photo_id:'photo-other-author',asset_id:'asset',unit_id:'other-pond-with-no-production-scope',note:'同公司可见的现场照片',current_version:1,assignment_state:'UNASSIGNED',allowed_actions:[]}},post:async url=>{if(url.endsWith('/access-url')){signed++;return{url:'/private/photo'}}writes++;return{}}}}
 const detail=page('gallery/detail',f);detail.id='photo-other-author';await detail.reload();assert.equal(detail.data.url,'https://farm.example/private/photo');assert.equal(detail.data.note,'同公司可见的现场照片');assert.equal(detail.data.contentHistory.length,2);assert.equal(detail.data.contentHistory[1].changes[0].label,'备注');assert.equal(detail.data.contentHistory[1].changes[0].value,'新备注');assert.equal(detail.data.canCorrect,false);assert.equal(detail.data.canVoid,false);assert.equal(signed,1);assert.equal(unitReads,0,'photo view must not open another pond workspace');detail.data.reason='try edit';await detail.correct();await detail.voidPhoto();assert.equal(writes,0,'non-author with generic photo permissions still cannot mutate')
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
 const previews=[],previewPage=page('gallery/detail',f,{previewImage:options=>previews.push(options)}),previewVisible=new Function('url','return Boolean('+previewAttributes['wx:if'].slice(2,-2)+')')
 previewPage.data.url=before.url;assert.equal(previewVisible(previewPage.data.url),true);previewPage[previewAttributes.bindtap]();assert.equal(previews.length,1);assert.deepEqual(Array.from(previews[0].urls),[before.url])
 previewPage.data.loading=true;previewPage[previewAttributes.bindtap]();assert.equal(previews.length,1,'加载中不打开旧原图');previewPage.data.loading=false;previewPage.data.url='';assert.equal(previewVisible(previewPage.data.url),false);previewPage[previewAttributes.bindtap]();assert.equal(previews.length,1,'无原图时不打开预览')
 const categories=require('../miniprogram/services/labels').photoCategories
 f.requireCompany=p=>{p.setData({photoCategories:categories});return true}
 f.session.load=()=>({units:[{unit_id:'unit-first',name:'一号塘'},{unit_id:'unit-second',name:'二号塘'}]})
 f.api.get=async url=>url.startsWith('/units/')?{items:[{cycle_id:'cycle-first'},{cycle_id:'cycle-second'}]}:url.endsWith('history')?{items:[]}:{photo_id:'picker-photo',category_code:'FEED',coordinate_system:'WGS84',latitude:30,longitude:120,allowed_actions:['CORRECT']}
 const pickerPhoto=page('gallery/detail',f);pickerPhoto.id='picker-photo';await pickerPhoto.reload()
 assert.equal(pickerPhoto.data.categoryIndex,2,'编辑照片时滚轮必须停在已有类别')
 assert.equal(pickerPhoto.data.coordinateSystemIndex,1,'GPS原始坐标不能默认停在GCJ02')
 assert.match(html,/<picker\b[^>]*value="\{\{categoryIndex\}\}"[^>]*bindchange="photoCategory"/)
 assert.match(html,/<picker\b[^>]*value="\{\{coordinateSystemIndex\}\}"[^>]*bindchange="coordinateSystem"/)
 pickerPhoto.photoCategory({detail:{value:String(pickerPhoto.data.categoryIndex)}});pickerPhoto.coordinateSystem({detail:{value:String(pickerPhoto.data.coordinateSystemIndex)}})
 assert.equal(pickerPhoto.data.category,'FEED');assert.equal(pickerPhoto.data.coordinateSystemDraft,'WGS84')
 pickerPhoto.photoCategory({detail:{value:'1'}});pickerPhoto.coordinateSystem({detail:{value:'0'}})
 assert.equal(pickerPhoto.data.categoryIndex,1);assert.equal(pickerPhoto.data.coordinateSystemIndex,0)
 await pickerPhoto.assignmentUnit({detail:{value:'1'}});pickerPhoto.assignmentCycle({detail:{value:'1'}})
 assert.equal(pickerPhoto.data.assignmentUnitIndex,1);assert.equal(pickerPhoto.data.assignmentCycleIndex,1)
 assert.match(html,/<picker\b[^>]*value="\{\{assignmentUnitIndex\}\}"[^>]*bindchange="assignmentUnit"/)
 assert.match(html,/<picker\b[^>]*value="\{\{assignmentCycleIndex\}\}"[^>]*bindchange="assignmentCycle"/)
 await pickerPhoto.assignmentUnit({detail:{value:'0'}});assert.equal(pickerPhoto.data.assignmentCycle,null);assert.equal(pickerPhoto.data.assignmentCycleIndex,0)
 await pickerPhoto.reload();assert.equal(pickerPhoto.data.assignmentUnit,null);assert.equal(pickerPhoto.data.assignmentUnitIndex,0);assert.equal(pickerPhoto.data.assignmentCycleIndex,0)
 f.queue={list:()=>[{id:'pending-photo',kind:'photo',state:'LOCAL_ONLY',payload:{category_code:'MORTALITY'},files:[{local_path:'/kept/photo.png'}]}]}
 pickerPhoto.id='local:pending-photo';await pickerPhoto.reload();assert.equal(pickerPhoto.data.categoryIndex,3,'本机未上传照片也按原类别定位')
 gallery.category({detail:{value:'2'}});assert.equal(gallery.data.categoryIndex,2)
 await gallery.reload();assert.equal(gallery.data.categoryIndex,2,'刷新图库不重置本次拍照类别')
 const galleryHtml=fs.readFileSync(path.join(__dirname,'../miniprogram/pages/gallery/index.wxml'),'utf8')
 assert.match(galleryHtml,/<picker\b[^>]*value="\{\{categoryIndex\}\}"[^>]*bindchange="category"/)
 console.log('PASS: 同公司非作者无生产scope可查看/签预览、allowed_actions拒绝更正撤销、跨公司404不显示图片、图库无本人筛选、未跳入其他塘生产工作台')
}
run().catch(e=>{console.error(e);process.exitCode=1})
