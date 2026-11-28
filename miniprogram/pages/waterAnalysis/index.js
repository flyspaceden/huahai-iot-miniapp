// AI 分析依据页：显示某口塘的分析结果表、用到的读数、计算方法和限制说明。
const f=require('../../services/farm')
const {displayError}=require('../../services/labels')
const {readUnit,isForbidden}=require('../../services/overview')
const waterAnalysis=require('../../services/water-analysis')
Page({
 data:{view:null,unitName:'',loading:false,error:'',offline:false},
 onLoad(options){this.unitId=options.unit_id||''},
 onShow(){this.hidden=false;return this.reload()},
 onHide(){this.hidden=true;this.sequence=(this.sequence||0)+1},onUnload(){this.onHide()},
 // 无权限或登录过期：作废请求、清掉已显示的分析，只留错误提示（做法同塘口页 deny）。
 deny(error){this.sequence=(this.sequence||0)+1;this.setData({view:null,loading:false,offline:false,error:displayError(error)})},
 expired(error,scope,sequence){if(this.hidden||sequence!==this.sequence||error.status!==401||!f.sessionExpired(error,scope))return false;this.deny(error);this.setData({session:{}});return true},
 async reload(){
  if(!f.requireCompany(this))return
  const unit=readUnit(f,this.unitId);if(!unit){f.route('/pages/daily/context/index');return}
  const scope=f.session.snapshot(),sequence=(this.sequence||0)+1;this.sequence=sequence
  const active=()=>!this.hidden&&sequence===this.sequence&&scope.generation===f.session.snapshot().generation
  this.setData({unitName:unit.name||'',loading:true,error:'',offline:false})
  try{
   const value=waterAnalysis.analysisView(((await waterAnalysis.read(f,unit.unit_id))||{}).water_analysis)
   if(active())this.setData({view:value})
  }catch(error){
   if(this.expired(error,scope,sequence))return
   if(!active())return
   if(isForbidden(error)){this.deny(error);return}
   this.setData({view:null,error:displayError(error),offline:error.reason_code==='NETWORK_ERROR'})
  }finally{if(active())this.setData({loading:false})}
 }
})
