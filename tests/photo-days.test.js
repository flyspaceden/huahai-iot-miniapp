const assert=require('node:assert/strict')
const {photoView,groups}=require('../miniprogram/services/photo-dates')
const {metadataCorrection}=require('../miniprogram/services/photo-metadata')
const {assignmentNames}=require('../miniprogram/services/labels')
const {farm,page,pick,deferred}=require('./production-page-harness')
const at='2026-10-15T16:30:27.123456Z'
const row=(id,day,zone='Asia/Shanghai')=>({photo_id:id,asset_id:'asset-'+id,unit_id:'pond-a',unit_name:'一号塘',capture_at:at,capture_local_date:day,time_zone:zone,capture_date_basis:'BASE_CAPTURE_TIME',assignment_state:'UNIT_CYCLE'})
function contextFixture(){
 let scope={userId:'photo-user',organizationId:'A',generation:1},read=true,response=null
 const calls=[],queue=[{id:'kept-local-command',kind:'photo',state:'DRAFT'}]
 const f={tab:()=>{},session:{snapshot:()=>({...scope}),load:(_name,fallback)=>fallback},queue:{list:()=>queue},selectedUnit:()=>null,query:values=>'?'+Object.entries(values).filter(([,value])=>value).map(([key,value])=>key+'='+encodeURIComponent(value)).join('&'),photoItems:async result=>result.items||[],error:(p,error)=>p.setData({error:error.message}),route:()=>{},requireCompany:p=>{p.setData({permissions:{'photos.read':read}});return true},api:{get:async path=>{calls.push({organizationId:scope.organizationId,path});if(response)return response(path);return{items:[],unit_options:[{unit_id:'unit-'+scope.organizationId.toLowerCase(),name:scope.organizationId+'公司塘'}],date_options:[{date:'2026-10-16',name:'2026-10-16'},{date:'2026-10-17',name:'2026-10-17'}],has_more:false}}}}
 return{f,calls,queue,scope:changes=>{scope={...scope,...changes,generation:scope.generation+1}},read:value=>{read=value},respond:value=>{response=value}}
}
async function pondOnlyRegressions(){
 const photo={...row('pond-only','2026-10-16'),assignment_state:'UNIT_ONLY',cycle_id:null,batch_contexts:[],current_version:1,assignment_version:1,allowed_actions:[]},original=JSON.stringify(photo)
 assert.equal(assignmentNames.UNIT_ONLY,'已归档到塘');assert.equal(assignmentNames.UNIT_CYCLE,'已归档到塘和本轮')
 const h=farm((url,method)=>method==='POST'?{url:'/private/photo'}:url.includes('history')?{items:[]}:url==='/photos/pond-only'?photo:{items:[photo],has_more:false,unit_options:[{unit_id:'pond-a',name:'一号塘'}],date_options:[{date:'2026-10-16',name:'2026-10-16'}]})
 h.permissions(['photos.read']);h.f.setUnit({unit_id:'pond-a',name:'一号塘',current_cycle_id:'later-cycle'})
 const gallery=page('gallery',h.f);await gallery.reload()
 assert.equal(gallery.data.filters.find(item=>item.name==='已归档').code,'ASSIGNED')
 gallery.filter({currentTarget:{dataset:{code:'ASSIGNED'}}});await new Promise(resolve=>setImmediate(resolve))
 assert(h.requests.some(request=>request.path.includes('assignment_state=ASSIGNED')))
 assert.equal(gallery.data.photos[0].assignment_state,'UNIT_ONLY');assert.equal(gallery.data.photoGroups[0].day,'2026-10-16')
 for(const route of ['unitGallery','unitGallery/day']){
  const album=page(route,h.f);if(album.onLoad)album.onLoad({unit_id:'pond-a',date:'2026-10-16'});await album.reload()
  assert.equal(album.data.photos[0].photo_id,photo.photo_id);assert.equal(album.data.photos[0].cycle_id,null)
  assert.equal(album.data.photoGroups[0].day,'2026-10-16');assert.equal(album.data.photos[0].captureZoneLabel,'北京时间')
 }
 const detail=page('gallery/detail',h.f);detail.id=photo.photo_id;await detail.reload()
 assert.equal(detail.data.photo.assignment_state,'UNIT_ONLY');assert.equal(detail.data.photo.cycle_id,null);assert.equal(detail.data.photoDateView.captureDay,'2026-10-16')
 assert(!h.requests.some(request=>request.path.startsWith('/units/')),'看空塘照片不读取或推断后来养殖轮次');assert.equal(JSON.stringify(photo),original)
 for(const route of ['gallery','unitGallery','unitGallery/day']){
  const markup=require('node:fs').readFileSync(require('node:path').join(__dirname,'../miniprogram/pages',route,'index.wxml'),'utf8')
  assert(markup.includes("item.assignment_state==='UNIT_CYCLE'||item.assignment_state==='UNIT_ONLY'?'已归档'"),route+'同时显示两类已归档状态')
 }
}
async function voidedCycleNoticeRegressions(){
 const photo={...row('voided-cycle-photo','2026-10-16'),asset_id:null,cycle_id:'original-cycle',cycle_date_state:'NEEDS_REVIEW',cycle_date_issue_codes:['CYCLE_VOIDED'],current_version:1,assignment_version:1,allowed_actions:[]},original=JSON.stringify(photo)
 const projected=photoView(photo);assert.equal(projected.cycleNotice,'原关联轮次已作废');assert.equal(projected.captureDay,'2026-10-16');assert.equal(projected.cycle_id,'original-cycle');assert.equal(JSON.stringify(photo),original)
 assert.equal(photoView({...photo,cycle_date_issue_codes:['ASSIGNMENT_TIME_OUTSIDE_CURRENT_CYCLE']}).cycleNotice,'所属轮次日期待核对')
 assert.equal(photoView({...photo,cycle_date_state:'CLEAR',cycle_date_issue_codes:[],cycle_id:null,balance_count:0,state:'VOIDED'}).cycleNotice,'','不从空轮次、零余额或其他状态猜照片原轮次作废')
 let current=photo
 const h=farm(url=>url.includes('history')?{items:[]}:url==='/photos/voided-cycle-photo'?current:{items:[current],has_more:false});h.permissions(['photos.read']);h.f.setUnit({unit_id:'pond-a',name:'一号塘'})
 const detail=page('gallery/detail',h.f);detail.id=photo.photo_id;await detail.reload();assert.equal(detail.data.photoDateView.cycleNotice,'原关联轮次已作废');assert.equal(detail.data.photo.capture_at,photo.capture_at)
 for(const route of ['gallery','unitGallery','unitGallery/day']){
  const album=page(route,h.f);if(album.onLoad)album.onLoad({unit_id:'pond-a',date:'2026-10-16'});await album.reload();assert.equal(album.data.photos[0].cycleNotice,'原关联轮次已作废');assert.equal(album.data.photoGroups[0].day,'2026-10-16')
  const markup=require('node:fs').readFileSync(require('node:path').join(__dirname,'../miniprogram/pages',route,'index.wxml'),'utf8');assert(markup.includes('item.cycleNotice'),route+'使用同一只读提示')
 }
 current={...photo,cycle_date_state:'CLEAR',cycle_date_issue_codes:[]};await detail.reload();assert.equal(detail.data.photoDateView.cycleNotice,'');assert.equal(detail.data.photoDateView.captureDay,'2026-10-16')
 const markup=require('node:fs').readFileSync(require('node:path').join(__dirname,'../miniprogram/pages/gallery/detail/index.wxml'),'utf8');assert(markup.includes('photoDateView.cycleNotice'))
 assert.equal(JSON.stringify(photo),original);assert(h.requests.every(request=>request.method==='GET'),'只读显示不产生照片修订或其他写操作')
}
async function contextRegressions(){
 const main=contextFixture(),gallery=page('gallery',main.f);await gallery.reload();await gallery.photoUnit(pick(1));gallery.input({detail:{value:'A公司未提交拍照备注'}});gallery.category(pick(1));main.scope({});await gallery.reload();assert.equal(gallery.data.unitId,'unit-a','同账号同公司重认证保留相册筛选');assert.equal(gallery.data.unitIndex,1);assert.equal(gallery.data.note,'A公司未提交拍照备注','同公司重认证保留本人拍照草稿');assert.equal(gallery.data.category,'ABNORMAL')
 main.scope({organizationId:'B'});main.respond(()=>{throw new Error('B公司读取失败')});await gallery.reload();assert.equal(gallery.data.unitId,'','切公司不得携带旧塘筛选');assert.equal(gallery.data.unitName,'全部归属单元');assert.equal(gallery.data.unitIndex,0);assert.deepEqual(Array.from(gallery.data.unitOptions,x=>x.unit_id),['']);assert.equal(gallery.data.note,'','切公司后不把原备注带入新照片');assert.equal(gallery.data.category,'NORMAL');assert(!main.calls.filter(x=>x.organizationId==='B').some(x=>x.path.includes('unit_id=unit-a')));assert.equal(main.queue.length,1,'上下文切换不删除本机原队列')
 const identity=contextFixture(),accountGallery=page('gallery',identity.f);await accountGallery.reload();await accountGallery.photoUnit(pick(1));identity.scope({userId:'another-user'});identity.read(false);await accountGallery.reload();assert.equal(accountGallery.data.unitId,'','同公司换账号也清旧范围');assert.equal(accountGallery.data.unitName,'全部归属单元')
 const days=contextFixture(),day=page('unitGallery/day',days.f);day.onLoad({scope:'COMPANY',date:'2026-10-16'});await day.reload();await day.photoUnit(pick(1));days.scope({});await day.reload();assert.equal(day.data.unitId,'unit-a');assert.equal(day.data.date,'2026-10-16');assert.equal(day.data.unitIndex,1)
 days.respond(()=>{throw new Error('同公司暂时离线')});await day.dateAlbum();assert.equal(day.data.date,'');assert.equal(day.data.unitId,'unit-a','只清日期不取消本塘筛选');assert.equal(day.data.unitName,'A公司塘');assert.equal(day.data.unitIndex,1,'日期入口失败也须保留实际单位下标')
 days.scope({organizationId:'B'});days.read(false);await day.reload();assert.equal(day.data.unitId,'');assert.equal(day.data.unitName,'本公司全部照片');assert.equal(day.data.unitIndex,0);assert.equal(day.data.date,'');assert.equal(day.data.dateIndex,0);assert.deepEqual(Array.from(day.data.unitOptions,x=>x.unit_id),['']);assert.deepEqual(Array.from(day.data.dateOptions,x=>x.date),['']);assert.equal(days.queue.length,1)
 const race=contextFixture(),late=page('unitGallery/day',race.f);late.onLoad({scope:'COMPANY',date:'2026-10-16'});await late.reload();await late.photoUnit(pick(1));const held=deferred();race.respond(()=>held.promise);const old=late.reload();race.scope({userId:'new-user'});race.respond(()=>{throw new Error('新账号读取失败')});await late.reload();held.resolve({items:[row('old-a','2026-10-16')],unit_options:[{unit_id:'unit-a',name:'A公司旧塘'}],date_options:[{date:'2026-10-16',name:'2026-10-16'}]});await old;assert.equal(late.data.unitName,'本公司全部照片');assert.deepEqual(Array.from(late.data.dateOptions,x=>x.date),['']);assert.equal(late.data.photos.length,0,'旧身份迟到响应不能恢复目录或照片')
}
async function run(){
 await voidedCycleNoticeRegressions()
 const original=row('shanghai','2026-10-16'),copy=JSON.stringify(original),shanghai=photoView(original),ny=photoView(row('ny','2026-10-15','America/New_York'))
 assert.equal(shanghai.captureDay,'2026-10-16');assert.equal(ny.captureDay,'2026-10-15');assert.equal(JSON.stringify(original),copy)
 assert.equal(shanghai.captureZoneLabel,'北京时间');assert.equal(ny.captureZoneLabel,'纽约时间');const unknownDay=photoView({...original,capture_at:null,capture_local_date:null,capture_date_basis:'CAPTURE_TIME_UNKNOWN'});assert.equal(unknownDay.captureDay,'UNKNOWN');assert.equal(unknownDay.captureZoneLabel,'北京时间');assert.equal(photoView({...original,time_zone:'Invalid/Zone'}).captureZoneLabel,'时区未识别');assert.equal(JSON.stringify(original),copy)
 for(const photo of [{capture_at:at,created_at:'2026-11-01T00:00:00Z'},{...original,capture_at:null},{...original,time_zone:null},{...original,capture_date_basis:'LEGACY_UNCONFIRMED'}])assert.equal(photoView(photo).captureDay,'UNKNOWN','不借上传日期、手机时区或旧记录当前基地猜日期')
 assert.deepEqual(groups([photoView({photo_id:'unknown'}),ny,shanghai]).map(x=>x.day),['2026-10-16','2026-10-15','UNKNOWN'])
 assert.equal(photoView({...original,created_at:'2026-11-01T00:00:00Z'}).captureDay,'2026-10-16','离线补传仍是冻结拍摄日')
 assert.equal(metadataCorrection({timeDirty:true,captureAtDraft:'2026-10-16T00:30:27.123456+08:00'}).capture_at,'2026-10-16T00:30:27.123456+08:00')
 assert.deepEqual(metadataCorrection({positionDirty:true,latitudeDraft:0,longitudeDraft:0,accuracyDraft:0,coordinateSystemDraft:'WGS84'}),{latitude:0,longitude:0,accuracy_m:'0',coordinate_system:'WGS84'})
 let held=null
 const rows=[row('first','2026-10-16'),row('second','2026-10-16'),row('ny','2026-10-15','America/New_York'),{photo_id:'unknown',capture_at:null,created_at:'2026-11-01T00:00:00Z'}]
 const h=farm((url,method)=>{
  if(method==='POST')return{url:'/private/photo'}
  const query=new URL('https://local.test'+url).searchParams,date=query.get('capture_date')
  if(held&&date==='2026-10-15')return held.promise
  const filtered=rows.filter(x=>!date||photoView(x).captureDay===date),cursor=query.get('cursor')
  return{items:cursor?filtered.slice(1):filtered.slice(0,1),has_more:!cursor&&filtered.length>1,next_cursor:!cursor&&filtered.length>1?'next':null,date_options:[{date:'2026-10-16',name:'2026-10-16'},{date:'2026-10-15',name:'2026-10-15'},{date:'UNKNOWN',name:'未知拍摄日期'}],unit_options:[{unit_id:'pond-a',name:'一号塘'}]}
 })
 h.permissions(['photos.read']);h.f.setUnit({unit_id:'other-production-selection',name:'不能借相册改变的生产塘'})
 const p=page('unitGallery/day',h.f);p.onLoad({scope:'COMPANY',date:'2026-10-16'});await p.reload();assert.equal(p.data.photos[0].photo_id,'first');assert.equal(p.data.dateIndex,1);assert.equal(p.data.unitIndex,0);await p.loadMore();assert.deepEqual(Array.from(p.data.photos,x=>x.photo_id),['first','second']);assert(h.requests.some(x=>x.path.includes('capture_date=2026-10-16')&&x.path.includes('cursor=next')))
 await p.dateFilter(pick(3));assert.equal(p.data.photos[0].photo_id,'unknown');assert.equal(p.data.photoGroups[0].label,'未知拍摄日期');assert.equal(h.f.selectedUnit().unit_id,'other-production-selection');assert(h.requests.filter(x=>x.method==='GET').every(x=>x.path.startsWith('/photos')))
 held=deferred();const old=p.dateFilter(pick(2));await Promise.resolve();await p.dateFilter(pick(1));held.resolve({items:[rows[2]],has_more:false});await old;assert.equal(p.data.date,'2026-10-16');assert.equal(p.data.photos[0].photo_id,'first','旧日期结果不能覆盖新选择')
 const invalid=page('unitGallery/day',h.f),before=h.requests.length;invalid.onLoad({scope:'COMPANY',date:'2026-02-30'});await invalid.reload();assert.match(invalid.data.error,/无效/);assert.equal(h.requests.length,before)
 h.f.session.save('bootstrap',{...h.f.session.load('bootstrap',{}),units:[{unit_id:'pond-empty',name:'三号塘'}]})
 h.respond(()=>({items:[],unit_options:[],has_more:false}))
 const emptyPond=page('unitGallery/day',h.f);emptyPond.onLoad({unit_id:'pond-empty'});await emptyPond.reload();assert.equal(emptyPond.data.unitName,'三号塘','空相册也显示已授权目录中的实际塘名');assert.equal(h.f.selectedUnit().unit_id,'other-production-selection','看空相册不改变作业对象')
 const gallery=page('gallery',h.f);await gallery.reload();gallery.openDay({currentTarget:{dataset:{date:'UNKNOWN'}}});assert(h.routes.at(-1).includes('date=UNKNOWN'));assert(h.routes.at(-1).includes('scope=COMPANY'))
 h.respond((url,method)=>method==='POST'?{url:'/private/photo'}:url.endsWith('/capture-date-history')?{items:[{capture_date_id:'date-version',date_version:1,captured_at:at,time_zone:'Asia/Shanghai',capture_local_date:'2026-10-16',basis:'BASE_CAPTURE_TIME'}]}:url.endsWith('history')?{items:[]}:{...original,current_version:1,assignment_reason:'当前归档依据',reason:'旧兼容文字',allowed_actions:[]})
 const detail=page('gallery/detail',h.f);detail.id='shanghai';await detail.reload();assert.equal(detail.data.captureDateHistory[0].captured_at,at);assert.equal(detail.data.photo.assignment_reason,'当前归档依据');assert.equal(detail.data.photoDateView.captureDay,'2026-10-16')
 const markup=require('node:fs').readFileSync(require('node:path').join(__dirname,'../miniprogram/pages/gallery/detail/index.wxml'),'utf8');assert.match(markup,/\{\{item\.captured_at(?:\s*\|\|[^}]+)?\}\}/,'日期依据历史使用真实captured_at字段');assert(markup.includes('photo.assignment_reason || photo.reason'),'优先真实归档原因字段，旧mock仅作兼容')
 await contextRegressions();await pondOnlyRegressions()
 console.log('PASS: 冻结基地拍摄日/跨UTC午夜与手机时区无关、未知/旧图不猜、补传与微秒保留、日期服务端筛选及分页、空塘仅归塘及两类已归档筛选、相册独立范围、换公司/账号目录清理与迟到隔离')
}
run().catch(error=>{console.error(error);process.exitCode=1})
