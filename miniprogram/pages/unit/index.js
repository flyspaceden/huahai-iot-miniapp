const f=require('../../services/farm')
const {allItems}=require('../../services/pagination')
const {batchView,timeView,cycleView}=require('../history/display')
Page({
 data:{unit:null,workspace:{},events:[],cycles:[],totals:[],error:'',loading:false,offline:false},
 onShow(){return this.reload()},
 async reload(){
  if(!f.requireCompany(this))return
  const unit=f.selectedUnit();if(!unit){f.route('/pages/daily/context/index');return}
  const scope=f.session.snapshot(),sequence=(this.sequence||0)+1;this.sequence=sequence
  const active=()=>sequence===this.sequence&&scope.generation===f.session.snapshot().generation
  if(!this.data.unit||this.data.unit.unit_id!==unit.unit_id)this.setData({workspace:{},events:[],cycles:[],totals:[]})
  this.setData({unit,loading:true,error:'',offline:false})
  if(!f.permissions()['production.read']){this.setData({workspace:{},events:[],cycles:[],totals:[],loading:false,error:'当前账号没有生产历史读取权限；仍可按已授权动作记录本人实际作业。'});return}
  try{
   const [w,c,t,e]=await Promise.all([f.api.get('/units/'+unit.unit_id+'/workspace'),allItems(f.api,'/units/'+unit.unit_id+'/cycles'),allItems(f.api,'/units/'+unit.unit_id+'/daily-totals'),allItems(f.api,'/production/events'+f.query({unit_id:unit.unit_id}))])
   if(!active())return
   const view={workspace:w,cycles:c,totals:t,events:e};this.showView(view);f.session.save('workspace:'+unit.unit_id,w);f.session.save('unit-view:'+unit.unit_id,view)
  }catch(e){
   if(!active())return
   const cached=e.reason_code==='NETWORK_ERROR'&&(f.session.load('unit-view:'+unit.unit_id,null)||f.session.load('workspace:'+unit.unit_id,null)&&{workspace:f.session.load('workspace:'+unit.unit_id,{}),events:[],cycles:[],totals:[]})
   if(cached){this.showView(cached);this.setData({offline:true,error:'当前离线，显示上次读取的本单元资料；新作业可先保存在本机。'})}
   else{this.setData({workspace:{},events:[],cycles:[],totals:[]});f.error(this,e)}
  }finally{if(active())this.setData({loading:false})}
 },
 showView(view){const boot=f.session.load('bootstrap',{}),directory=f.session.load('directory',{});this.setData({...view,workspace:{...view.workspace,source_batches:((view.workspace||{}).source_batches||[]).map(batchView)},events:(view.events||[]).map(x=>({...x,...timeView(x.occurred_at,x,boot,directory)})),cycles:(view.cycles||[]).map(x=>cycleView(x,boot,directory))})},
 go(e){f.route(e.currentTarget.dataset.url)}
})
