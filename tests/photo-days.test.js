const assert=require('node:assert/strict')
const {photoView,groups}=require('../miniprogram/services/photo-dates')
const {metadataCorrection}=require('../miniprogram/services/photo-metadata')
const {farm,page,pick,deferred}=require('./production-page-harness')
const at='2026-10-15T16:30:27.123456Z'
const row=(id,day,zone='Asia/Shanghai')=>({photo_id:id,asset_id:'asset-'+id,unit_id:'pond-a',unit_name:'一号塘',capture_at:at,capture_local_date:day,time_zone:zone,capture_date_basis:'BASE_CAPTURE_TIME',assignment_state:'UNIT_CYCLE'})
function contextFixture(){
 let scope={userId:'photo-user',organizationId:'A',generation:1},read=true,response=null
 const calls=[],queue=[{id:'kept-local-command',kind:'photo',state:'DRAFT'}]
 const f={tab:()=>{},isKoi:()=>false,session:{snapshot:()=>({...scope}),load:(name,fallback)=>name==='directory'?{units:['','-2'].map(end=>({unit_id:'unit-'+scope.organizationId.toLowerCase()+end,name:scope.organizationId+'公司塘'+end}))}:fallback},queue:{list:()=>queue},selectedUnit:()=>null,query:values=>'?'+Object.entries(values).filter(([,value])=>value).map(([key,value])=>key+'='+encodeURIComponent(value)).join('&'),photoItems:async result=>result.items||[],error:(p,error)=>p.setData({error:error.message}),route:()=>{},requireCompany:p=>{p.setData({permissions:{'photos.read':read}});return true},api:{get:async path=>{calls.push({organizationId:scope.organizationId,path});if(response)return response(path);return{items:[],total:0}}}}
 return{f,calls,queue,scope:changes=>{scope={...scope,...changes,generation:scope.generation+1}},read:value=>{read=value},respond:value=>{response=value}}
}
const pickList=values=>({detail:{type:'pick',values}}),chosen=p=>JSON.parse(JSON.stringify(p.list.values)),unitsOf=p=>Array.from(p.data.list.bar.groups.find(x=>x.key==='unit_id')?.options||[],x=>x.value)
async function contextRegressions(){
 const main=contextFixture(),gallery=page('gallery',main.f);await gallery.reload();assert.deepEqual(unitsOf(gallery),['unit-a','unit-a-2'],'塘口选项从本机目录取');await gallery.changeList(pickList({unit_id:'unit-a'}));gallery.input({detail:{value:'A公司未提交拍照备注'}});gallery.category(pick(1));main.scope({});await gallery.reload();assert.deepEqual(chosen(gallery),{unit_id:'unit-a'},'同账号同公司重认证保留相册筛选');assert.equal(gallery.data.note,'A公司未提交拍照备注','同公司重认证保留本人拍照草稿');assert.equal(gallery.data.category,'ABNORMAL')
 main.scope({organizationId:'B'});main.respond(()=>{throw new Error('B公司读取失败')});await gallery.reload();assert.deepEqual(chosen(gallery),{},'切公司不得携带旧塘筛选');assert.deepEqual(unitsOf(gallery),['unit-b','unit-b-2']);assert.equal(gallery.data.list.foot.state,'error');assert.equal(gallery.data.note,'','切公司后不把原备注带入新照片');assert.equal(gallery.data.category,'NORMAL');assert(!main.calls.filter(x=>x.organizationId==='B').some(x=>x.path.includes('unit_id=unit-a')));assert.equal(main.queue.length,1,'上下文切换不删除本机原队列')
 const identity=contextFixture(),accountGallery=page('gallery',identity.f);await accountGallery.reload();await accountGallery.changeList(pickList({unit_id:'unit-a'}));identity.scope({userId:'another-user'});identity.read(false);await accountGallery.reload();assert.equal(accountGallery.list,null,'同公司换账号也清旧范围');assert.match(accountGallery.data.error,/没有公司照片查看权限/)
 const days=contextFixture(),day=page('unitGallery/day',days.f);day.onLoad({scope:'COMPANY',date:'2026-10-16'});await day.reload();await day.changeList(pickList({unit_id:'unit-a'}));days.scope({});await day.reload();assert.deepEqual(chosen(day),{unit_id:'unit-a',time:'2026-10-16~2026-10-16'})
 days.respond(()=>{throw new Error('同公司暂时离线')});await day.changeList(pickList({time:''}));assert.deepEqual(chosen(day),{unit_id:'unit-a'},'只清日期不取消本塘筛选');assert.equal(day.data.list.foot.text,'同公司暂时离线')
 days.scope({organizationId:'B'});days.read(false);await day.reload();assert.equal(day.list,null);assert.equal(day.requestedDate,'');assert.equal(day.data.list.bar.visible,false);assert.equal(days.queue.length,1)
 const race=contextFixture(),late=page('unitGallery/day',race.f);late.onLoad({scope:'COMPANY',date:'2026-10-16'});await late.reload();await late.changeList(pickList({unit_id:'unit-a'}));const held=deferred();race.respond(()=>held.promise);const old=late.reload();race.scope({userId:'new-user'});race.respond(()=>{throw new Error('新账号读取失败')});await late.reload();held.resolve({items:[row('old-a','2026-10-16')]});await old;assert.deepEqual(chosen(late),{});assert.equal(late.data.photoGroups.length,0,'旧身份迟到响应不能恢复照片')
}
async function run(){
 const original=row('shanghai','2026-10-16'),copy=JSON.stringify(original),shanghai=photoView(original),ny=photoView(row('ny','2026-10-15','America/New_York'))
 assert.equal(shanghai.captureDay,'2026-10-16');assert.equal(ny.captureDay,'2026-10-15');assert.equal(JSON.stringify(original),copy)
 for(const photo of [{capture_at:at,created_at:'2026-11-01T00:00:00Z'},{...original,capture_at:null},{...original,time_zone:null},{...original,capture_date_basis:'LEGACY_UNCONFIRMED'}])assert.equal(photoView(photo).captureDay,'UNKNOWN','不借上传日期、手机时区或旧记录当前基地猜日期')
 assert.deepEqual(groups([photoView({photo_id:'unknown'}),ny,shanghai]).map(x=>x.day),['2026-10-16','2026-10-15','UNKNOWN'])
 assert.equal(photoView({...original,created_at:'2026-11-01T00:00:00Z'}).captureDay,'2026-10-16','离线补传仍是冻结拍摄日')
 assert.equal(metadataCorrection({timeDirty:true,captureAtDraft:'2026-10-16T00:30:27.123456+08:00'}).capture_at,'2026-10-16T00:30:27.123456+08:00')
 assert.deepEqual(metadataCorrection({positionDirty:true,latitudeDraft:0,longitudeDraft:0,accuracyDraft:0,coordinateSystemDraft:'WGS84'}),{latitude:0,longitude:0,accuracy_m:'0',coordinate_system:'WGS84'})
 let held=null
 const rows=[row('first','2026-10-16'),row('second','2026-10-16'),row('ny','2026-10-15','America/New_York'),{photo_id:'unknown',capture_at:null,created_at:'2026-11-01T00:00:00Z'}]
 const h=farm((url,method)=>{
  if(method==='POST')return{url:'/private/photo'}
  const query=new URL('https://local.test'+url).searchParams,date=query.get('capture_date')||query.get('date_from'),offset=Number(query.get('offset'))
  if(held&&date==='2026-10-15')return held.promise
  // 每次只给一张：一批分几次才凑够
  const filtered=rows.filter(x=>!date||photoView(x).captureDay===date)
  return{items:filtered.slice(offset,offset+1),total:filtered.length}
 })
 h.permissions(['photos.read']);h.f.setUnit({unit_id:'other-production-selection',name:'不能借相册改变的生产塘'})
 const shown=p=>p.data.photoGroups.flatMap(x=>Array.from(x.photos,y=>y.photo_id))
 const p=page('unitGallery/day',h.f);p.onLoad({scope:'COMPANY',date:'2026-10-16'});await p.reload();assert.deepEqual(chosen(p),{time:'2026-10-16~2026-10-16'},'公司相册不借生产塘');assert.deepEqual(shown(p),['first','second']);assert.equal(p.data.photoGroups.length,1,'同一天分两批来也只有一个标题');assert(h.requests.some(x=>x.path.includes('date_from=2026-10-16&date_to=2026-10-16')&&x.path.includes('offset=1')))
 await p.changeList(pickList({time:'2026-10-16~2026-10-16',capture_date:'UNKNOWN'}));assert.deepEqual(chosen(p),{capture_date:'UNKNOWN'},'日期不明和时间段后选的算');assert.deepEqual(shown(p),['unknown']);assert.equal(p.data.photoGroups[0].label,'未知拍摄日期');assert.equal(h.f.selectedUnit().unit_id,'other-production-selection');assert(h.requests.filter(x=>x.method==='GET').every(x=>x.path.startsWith('/photos')))
 const tapDay=date=>p.openDay({currentTarget:{dataset:{date}}})
 held=deferred();const old=tapDay('2026-10-15');await Promise.resolve();await tapDay('2026-10-16');held.resolve({items:[rows[2]],total:1});await old;assert.deepEqual(chosen(p),{time:'2026-10-16~2026-10-16'});assert.deepEqual(shown(p),['first','second'],'旧日期结果不能覆盖新选择')
 const invalid=page('unitGallery/day',h.f),before=h.requests.length;invalid.onLoad({scope:'COMPANY',date:'2026-02-30'});await invalid.reload();assert.match(invalid.data.error,/无效/);assert.equal(h.requests.length,before)
 h.f.session.save('bootstrap',{...h.f.session.load('bootstrap',{}),units:[{unit_id:'pond-empty',name:'三号塘'}]})
 h.respond(()=>({items:[],total:0}))
 const emptyPond=page('unitGallery/day',h.f);emptyPond.onLoad({unit_id:'pond-empty'});await emptyPond.reload();assert.equal(emptyPond.data.list.bar.chips[0].text,'三号塘','空相册也显示已授权目录中的实际塘名');assert.equal(h.f.selectedUnit().unit_id,'other-production-selection','看空相册不改变作业对象')
 const gallery=page('gallery',h.f);await gallery.reload();gallery.openDay({currentTarget:{dataset:{date:'UNKNOWN'}}});assert(h.routes.at(-1).includes('date=UNKNOWN'));assert(h.routes.at(-1).includes('scope=COMPANY'))
 h.respond((url,method)=>method==='POST'?{url:'/private/photo'}:url.endsWith('/capture-date-history')?{items:[{capture_date_id:'date-version',date_version:1,captured_at:at,time_zone:'Asia/Shanghai',capture_local_date:'2026-10-16',basis:'BASE_CAPTURE_TIME'}]}:url.endsWith('history')?{items:[]}:{...original,current_version:1,assignment_reason:'当前归档依据',reason:'旧兼容文字',allowed_actions:[]})
 const detail=page('gallery/detail',h.f);detail.id='shanghai';await detail.reload();assert.equal(detail.data.captureDateHistory[0].captured_at,at);assert.equal(detail.data.photo.assignment_reason,'当前归档依据');assert.equal(detail.data.photoDateView.captureDay,'2026-10-16')
 const markup=require('node:fs').readFileSync(require('node:path').join(__dirname,'../miniprogram/pages/gallery/detail/index.wxml'),'utf8');assert.match(markup,/\{\{item\.captured_at(?:\s*\|\|[^}]+)?\}\}/,'日期依据历史使用真实captured_at字段');assert(markup.includes('photo.assignment_reason || photo.reason'),'优先真实归档原因字段，旧mock仅作兼容')
 await contextRegressions()
 console.log('PASS: 冻结基地拍摄日/跨UTC午夜与手机时区无关、未知/旧图不猜、补传与微秒保留、日期服务端筛选及分页、相册独立范围、换公司/账号目录清理与迟到隔离')
}
run().catch(error=>{console.error(error);process.exitCode=1})
