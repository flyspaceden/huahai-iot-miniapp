const {displayError}=require('../../services/labels')
const f=require('../../services/farm')
const {allItems}=require('../../services/pagination')
const {batchView,timeView}=require('./display')
Page({
 data:{batches:[],events:[],status:'',error:'',loading:false},
 onShow(){return this.reload()},
 async reload(){
  if(!f.requireCompany(this))return
  const scope=f.session.snapshot(),status=this.data.status,sequence=(this.sequence||0)+1;this.sequence=sequence
  const active=()=>sequence===this.sequence&&scope.generation===f.session.snapshot().generation&&status===this.data.status
  this.setData({loading:true,error:'',batches:[],events:[]})
  try{const [batches,events]=await Promise.all([allItems(f.api,'/batches'+(status?f.query({status}):'')),allItems(f.api,'/production/events')]);if(active()){const boot=f.session.load('bootstrap',{}),directory=f.session.load('directory',{}),rows=batches.map(batchView);this.setData({batches:status?rows.filter(x=>x.display_status===status):rows,events:events.map(x=>({...x,...timeView(x.occurred_at,x,boot,directory)}))})}}
  catch(e){if(e.status===401&&sequence===this.sequence&&status===this.data.status&&f.sessionExpired(e,scope)){this.setData({session:{},permissions:{},loading:false,error:displayError(e)});return}if(active()){this.setData({batches:[],events:[]});f.error(this,e)}}finally{if(active())this.setData({loading:false})}
 },
 filter(e){this.setData({status:e.currentTarget.dataset.status});return this.reload()},
 go(e){f.route(e.currentTarget.dataset.url)}
})
