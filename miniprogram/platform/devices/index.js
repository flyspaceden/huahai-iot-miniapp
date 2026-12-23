const p=require('../shared')
const { listEvents } = require('../../services/list-view')
// 设备目录接口没有搜索和筛选：把这家公司的读全，在本机搜、筛、排。读得慢，先到的先画；一批可能因为权限不足数，看游标判断到底。
const KINDS=[{value:'GATEWAY',label:'网关'},{value:'SENSOR',label:'探头'}],BATCH=50,FRESH=60000
const PLACES=[{value:'placed',label:'已有归属'},{value:'none',label:'归属未确认'},{value:'review',label:'归属待核对'}]
function device(row,kind){if(!p.id(row.equipment_id))throw Error('设备目录不完整');const period=row.current_deployment,state=row.discrepancy&&row.discrepancy.state;return {id:row.equipment_id,name:row.name,kind,sync:p.label(row.technical_sync&&row.technical_sync.status),code:period&&period.unit_code||'',unit:period&&(period.unit_name||period.unit_code)||'',location:period?[period.unit_code,period.unit_name].filter(Boolean).join(' '):'归属未确认',place:[period?'placed':'none',state==='NEEDS_REVIEW'?'review':''],discrepancy:p.label(state)}}
function deviceList(page){return p.createList(page,'list',{name:KINDS.find(row=>row.value===page.kind).label,unit:'台',scope:()=>p.key()+'|'+page.params.org+'|'+page.kind,search:'设备名、塘名',text:row=>[row.name,row.code,row.unit],
 filters:[{key:'sync',label:'配置状态',of:row=>row.sync},{key:'place',label:'归属',options:PLACES,of:row=>row.place}],
 sorts:[{key:'unit',label:'按塘名',by:row=>row.unit},{key:'name',label:'按设备名',by:row=>row.name}],
 view:({id,name,location,sync,discrepancy})=>({id,name,location,sync,discrepancy}),reload:()=>page.readAll()})}
function draw(page,rows){page.list.set(rows);const names=[...new Set(rows.map(row=>row.sync))].sort();if(names.join()!==page.syncNames){page.syncNames=names.join();page.list.options('sync',names.map(value=>({value,label:value})))}}
// 换公司、换网关 / 探头：重新开一张列表
function start(page){page.readTicket=(page.readTicket||0)+1;page.syncNames='';page.setData({list:p.blank(),kinds:p.segment('kind',page.kind,KINDS),reading:'',broken:''});page.list=deviceList(page)}
Page({...p.define({org:'',company:null,companies:p.blank(),list:p.blank(),kinds:null,reading:'',broken:''},async function(ctx){
  if(!await p.selectedCompany(this,ctx)){this.readTicket++;return}
  if(this.shownOrg!==this.data.org){this.shownOrg=this.data.org;this.cache={};start(this)}
  ctx.set({loading:false});await this.readAll(true)
 },function(){if(this.companies)this.companies.stop();this.companies=p.companyList(this,'companies');this.kind=this.kind||'GATEWAY';this.shownOrg='';this.cache={};start(this)}),...p.chooser,...listEvents,
 onReachBottom(){return this.data.org?this.list.more():this.companies.more()},
 pickKind(e){const kind=e.detail.values&&e.detail.values.kind;if(!KINDS.some(row=>row.value===kind)||kind===this.kind)return;this.kind=kind;start(this);return this.readAll(true)},
 again(){return this.readAll()},
 // 没读完的从断的地方接着读；读完过的整份重读，读好再一次换上，不让列表变短
 async readAll(recent){
  const kind=this.kind,org=this.params.org,slot=this.cache[kind]||(this.cache[kind]={rows:[],cursor:'',done:false,at:0}),ticket=this.readTicket=(this.readTicket||0)+1,current=()=>ticket===this.readTicket
  if(slot.rows.length||slot.done)draw(this,slot.rows);else this.list.wait()
  this.setData({broken:'',reading:''});if(recent===true&&slot.done&&Date.now()-slot.at<FRESH)return
  let rows=slot.done?[]:slot.rows,cursor=slot.done?'':slot.cursor,more=true;const seen=new Set()
  try{while(more){const ctx=await p.context(this);if(!current())return
   const result=p.pageResult(await ctx.farm(org,'/collection/equipment'+p.query({kind,limit:BATCH,cursor})));if(!current())return
   if(result.has_more&&seen.has(result.next_cursor))throw Error('分页游标未前进，请重新读取。')
   rows=rows.concat(result.items.map(row=>device(row,kind)));cursor=result.next_cursor||'';more=result.has_more;seen.add(cursor)
   if(!slot.done&&more){slot.rows=rows;slot.cursor=cursor;if(rows.length){draw(this,rows);this.setData({reading:'已读到 '+rows.length+' 台，还在接着读…'})}}
  }this.cache[kind]={rows,cursor:'',done:true,at:Date.now()};draw(this,rows);this.setData({reading:''})}
  catch(e){if(!current())return;const text=p.err(e);if(slot.rows.length)this.setData({reading:'',broken:(slot.done?'没有更新成功':'只读到 '+slot.rows.length+' 台')+'：'+text});else{this.setData({reading:''});this.list.fail(text)}}
 },
 open(e){const row=this.list.rows.find(row=>row.id===e.currentTarget.dataset.id);if(row)p.f.route('/platform/device/index'+p.query({org:this.data.org,target:row.id,kind:row.kind}))},retryOriginal(){return p.retry(this)}
})
