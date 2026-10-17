const f=require('../../../services/farm')
const clock=require('../../../services/record-time')
const {photoView,groups,options}=require('../../../services/photo-dates')
function validDay(value){if(typeof value!=='string')return false;if(!value||value==='UNKNOWN')return true;try{return /^\d{4}-\d{2}-\d{2}$/.test(value)&&clock.advanced(value+'T12:00:00Z')===value+'T12:00:00Z'}catch(_){return false}}
Page({
 data:{photos:[],photoGroups:[],error:'',category:'',loading:false,loadingMore:false,cursor:null,hasMore:false,date:'',dateIndex:0,unitIndex:0,dateName:'全部拍摄日期',dateOptions:[{date:'',name:'全部拍摄日期'}],unitId:'',unitName:'本公司全部照片',unitOptions:[{unit_id:'',name:'本公司全部照片'}]},
 onLoad(input={}){this.requestedUnit=input.unit_id||'';this.requestedDate=input.date||'';this.companyAlbum=input.scope==='COMPANY'},
 onShow(){this.reload()},onReachBottom(){this.loadMore()},onUnload(){this.sequence=(this.sequence||0)+1},
 photoQuery(cursor){return '/photos'+f.query({unit_id:this.data.unitId,category_code:this.data.category,capture_date:this.data.date,cursor:cursor||''})},
 async reload(){
  const scope=f.session.snapshot(),company=scope.userId+':'+scope.organizationId
  if(this.companyKey!==undefined&&this.companyKey!==company){this.initializedFilters=false;this.requestedUnit='';this.requestedDate='';this.companyAlbum=true;this.sequence=(this.sequence||0)+1;this.setData({unitId:'',unitName:'本公司全部照片',unitIndex:0,unitOptions:[{unit_id:'',name:'本公司全部照片'}],date:'',dateName:'全部拍摄日期',dateIndex:0,dateOptions:[{date:'',name:'全部拍摄日期'}],photos:[],photoGroups:[],cursor:null,hasMore:false,loadingMore:false,loading:false,error:''})}
  this.companyKey=company
  if(!f.requireCompany(this))return
  if(!this.initializedFilters){const selected=f.selectedUnit();this.setData({unitId:this.requestedUnit||(!this.companyAlbum&&selected?selected.unit_id:''),date:this.requestedDate||''});this.initializedFilters=true}
  const sequence=(this.sequence||0)+1;this.sequence=sequence;const active=()=>sequence===this.sequence&&scope.generation===f.session.snapshot().generation
  this.setData({photos:[],photoGroups:[],error:'',loading:true,loadingMore:false,cursor:null,hasMore:false,dateName:this.data.date==='UNKNOWN'?'未知拍摄日期':this.data.date||'全部拍摄日期'})
  if(!validDay(this.data.date)){this.setData({loading:false,error:'拍摄日期无效，请从相册重新选择日期。'});return}
  if(this.data.permissions&&!this.data.permissions['photos.read']){this.setData({loading:false,error:'当前账号没有公司照片查看权限。'});return}
  try{const result=await f.api.get(this.photoQuery()),photos=(await f.photoItems(result)).map(photoView);if(!active())return;const unitOptions=[{unit_id:'',name:'本公司全部照片'}].concat(result.unit_options||[]),selected=f.selectedUnit(),known=(f.session.load('bootstrap',{}).units||[]).concat((f.session.load('directory',{}).units||[]),selected||[]).find(item=>item.unit_id===this.data.unitId),dates=options(result);if(this.data.date&&!dates.some(x=>x.date===this.data.date))dates.push({date:this.data.date,name:this.data.dateName});if(this.data.unitId&&!unitOptions.some(x=>x.unit_id===this.data.unitId))unitOptions.push({unit_id:this.data.unitId,name:known&&known.name||'所选照片归属'});const unit=unitOptions.find(x=>x.unit_id===this.data.unitId);this.setData({photos,photoGroups:groups(photos),dateOptions:dates,dateIndex:Math.max(0,dates.findIndex(x=>x.date===this.data.date)),unitOptions,unitIndex:Math.max(0,unitOptions.findIndex(x=>x.unit_id===this.data.unitId)),unitName:unit.name,cursor:result.next_cursor,hasMore:result.has_more===true})}
  catch(error){if(active())f.error(this,error)}finally{if(active())this.setData({loading:false})}
 },
 async loadMore(){if(this.data.loading||this.data.loadingMore||!this.data.hasMore)return;const sequence=this.sequence,generation=f.session.snapshot().generation,active=()=>sequence===this.sequence&&generation===f.session.snapshot().generation;this.setData({loadingMore:true,error:''});try{const result=await f.api.get(this.photoQuery(this.data.cursor)),photos=(await f.photoItems(result)).map(photoView);if(active()){const combined=this.data.photos.concat(photos.filter(row=>!this.data.photos.some(old=>old.photo_id===row.photo_id)));this.setData({photos:combined,photoGroups:groups(combined),cursor:result.next_cursor,hasMore:result.has_more===true})}}catch(error){if(active())f.error(this,error)}finally{if(active())this.setData({loadingMore:false})}},
 dateFilter(event){const item=this.data.dateOptions[Number(event.detail.value)];if(!item)return;this.setData({date:item.date,dateName:item.name,dateIndex:Number(event.detail.value)});return this.reload()},
 photoUnit(event){const item=this.data.unitOptions[Number(event.detail.value)];if(!item)return;this.setData({unitId:item.unit_id,unitName:item.name,unitIndex:Number(event.detail.value)});return this.reload()},
 openDay(event){const date=event.currentTarget.dataset.date;if(!validDay(date))return;this.setData({date,dateName:date==='UNKNOWN'?'未知拍摄日期':date});return this.reload()},dateAlbum(){this.setData({date:'',dateIndex:0,dateName:'全部拍摄日期'});return this.reload()},
 filter(event){this.setData({category:event.currentTarget.dataset.code});return this.reload()},open(event){f.route('/pages/gallery/detail/index?id='+encodeURIComponent(event.currentTarget.dataset.id))},sync(){f.route('/pages/sync/index')}
})
