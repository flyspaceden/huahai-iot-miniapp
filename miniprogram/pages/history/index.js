const {displayError,eventNames,reviewNames}=require('../../services/labels')
const f=require('../../services/farm')
const {createList,listEvents,listQuery,blank}=require('../../services/list-view')
const {readUnit}=require('../../services/overview')
const {batchView,eventView,unitOptions}=require('./display')
const named=(names,keys)=>keys.map(value=>({value,label:names[value]}))
const cached=()=>[f.session.load('bootstrap',{}),f.session.load('directory',{})]
Page({
 ...listEvents,
 data:{tab:'events',events:blank(),batches:blank()},
 onLoad(options={}){
  this.unitId=options.unit_id||'';if(options.tab==='batches')this.setData({tab:'batches'})
  // 登录失效、失去权限：两张表都不留旧内容
  this.dropped=0
  const shared={scope:()=>f.session.snapshot().generation+':'+this.dropped,errorText:displayError,onError:error=>f.error(this,error)}
  this.events=createList(this,'events',{...shared,name:'作业',id:'record_id',search:'塘名、备注',
   filters:[
    {key:'event_type',label:'作业类型',options:named(eventNames,['FEED','MORTALITY','STOCK','SUPPLEMENT','TRANSFER','HARVEST','OBSERVATION','CLOSE_CYCLE'])},
    {key:'time',label:'时间',kind:'time'},
    {key:'unit_id',label:'塘口/地块',initial:this.unitId},
    {key:'review_status',label:'复核',options:named(reviewNames,['PENDING','NEEDS_CORRECTION','VERIFIED'])}],
   sorts:[{key:'-occurred_at',label:'最近的在前'},{key:'occurred_at',label:'最早的在前'}],
   load:query=>this.read('/production/events?'+listQuery(query)),view:row=>eventView(row,...cached())})
  this.batches=createList(this,'batches',{...shared,name:'批次',unit:'个',id:'batch_id',search:'批次号、品种',
   filters:[{key:'status',label:'状态',kind:'tabs',always:true,options:[{value:'ACTIVE',label:'进行中'},{value:'COMPLETED',label:'已结束'},{value:'CONFLICT',label:'有冲突'}]}],
   sorts:[{key:'-start_date',label:'最近开始的在前'},{key:'start_date',label:'最早开始的在前'}],
   load:query=>this.read('/batches?'+listQuery(query)),view:batchView})
 },
 onShow(){return this.reload()},
 onUnload(){this.events.stop();this.batches.stop()},
 onReachBottom(){return this[this.data.tab].more()},
 reload(){
  if(!f.requireCompany(this))return
  const options=unitOptions(...cached())
  // 从塘详情带进来的塘，本机目录里没有也要能看、能去掉
  if(this.unitId&&!options.some(row=>row.value===this.unitId))options.unshift({value:this.unitId,label:readUnit(f,this.unitId).name})
  this.events.options('unit_id',options)
  return this[this.data.tab].refresh()
 },
 async read(path){
  const scope=f.session.snapshot()
  try{return await f.api.get(path)}
  catch(error){
   const expired=error.status===401&&f.sessionExpired(error,scope)
   if(expired||error.status===403&&scope.generation===f.session.snapshot().generation){
    this.dropped++;for(const list of [this.events,this.batches])list.fail(displayError(error))
    if(expired)this.setData({session:{},permissions:{}})
   }
   throw error
  }
 },
 pickTab(e){const tab=e.currentTarget.dataset.tab;if(tab===this.data.tab)return;this.setData({tab});return this.reload()},
 go(e){f.route(e.currentTarget.dataset.url)}
})
