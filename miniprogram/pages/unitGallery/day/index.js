const f=require('../../../services/farm')
const clock=require('../../../services/record-time')
const {photoWall,category,days,UNIT,blank}=require('../../gallery/photo-list')
function validDay(value){if(typeof value!=='string')return false;if(!value||value==='UNKNOWN')return true;try{return /^\d{4}-\d{2}-\d{2}$/.test(value)&&clock.advanced(value+'T12:00:00Z')===value+'T12:00:00Z'}catch(_){return false}}
Page({...photoWall(f),
 data:{photoGroups:[],list:blank(),error:''},
 onLoad(input={}){this.requestedUnit=input.unit_id||'';this.requestedDate=input.date||'';this.companyAlbum=input.scope==='COMPANY'},
 onShow(){this.hidden=false;return this.reload()},
 reload(){
  const scope=f.session.snapshot(),company=scope.userId+':'+scope.organizationId
  // 换了账号、公司：打开时带来的塘和日期不再算数
  if(this.companyKey!==undefined&&this.companyKey!==company){this.requestedUnit='';this.requestedDate='';this.companyAlbum=true;this.sequence=(this.sequence||0)+1;this.closePhotos()}
  this.companyKey=company
  if(!f.requireCompany(this))return
  this.setData({error:''})
  const deny=error=>{this.closePhotos();this.setData({error})}
  if(!validDay(this.requestedDate))return deny('拍摄日期无效，请从相册重新选择日期。')
  if(this.data.permissions&&!this.data.permissions['photos.read'])return deny('当前账号没有公司照片查看权限。')
  const selected=f.selectedUnit(),unit=this.requestedUnit||(!this.companyAlbum&&selected?selected.unit_id:'')
  const opened=!this.list
  this.openPhotos(company,{filters:[category({kind:'tabs'}),{...UNIT,initial:unit},...days(this.requestedDate)]})
  this.showUnits(selected?[selected]:[],opened?unit:'')
  return this.list.refresh()
 },
 openDay(e){const day=e.currentTarget.dataset.date;if(!validDay(day)||!this.list)return;return this.list.change({type:'pick',values:day==='UNKNOWN'?{time:'',capture_date:day}:{time:day+'~'+day,capture_date:''}})}
})
