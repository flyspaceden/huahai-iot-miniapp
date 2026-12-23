const {displayError}=require('../../services/labels')
const f=require('../../services/farm')
const {isVideoItem,discardFailedVideo}=require('../../services/koi-fish')
const {allocationReceiptView}=require('../../services/inventory-receipt-view')
const {transferQuantitySummary}=require('../../services/production')
const {createList,listEvents,blank}=require('../../services/list-view')
function savedTime(value){const date=new Date(value);if(!Number.isFinite(date.getTime()))return '时间未知';const pad=n=>String(n).padStart(2,'0');return date.getFullYear()+'-'+pad(date.getMonth()+1)+'-'+pad(date.getDate())+' '+pad(date.getHours())+':'+pad(date.getMinutes())+':'+pad(date.getSeconds())}
function quantityLabel(payload){const known=value=>value!==null&&value!==undefined&&value!=='';if(payload.event_type==='FEED'){if(!Array.isArray(payload.feeds)||!payload.feeds.length)return '实际投喂量待核对';return '实际投喂 '+payload.feeds.map(line=>known(line&&line.quantity_kg)&&String(line.quantity_kg).trim()!==''?line.quantity_kg+' 公斤':'数量待核对').join('、')}if(payload.event_type==='TRANSFER')return transferQuantitySummary(payload);if(known(payload.count))return '实际数量 '+payload.count;if(known(payload.weight_kg))return '人工重量 '+payload.weight_kg+' 公斤';if(payload.document_type&&payload.lines&&payload.lines.length===1&&known(payload.lines[0].quantity_kg))return '本次明细 '+payload.lines[0].quantity_kg+' 公斤';return ''}
function detailTarget(item){
 const safe=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(value)
 const original=/^\/(records|photos)\/([A-Za-z0-9_-]{1,200})\/(corrections|voids)$/.exec(item.path||'')
 if(original)return{url:(original[1]==='photos'?'/pages/gallery/detail/index?id=':'/pages/edit/index?id=')+encodeURIComponent(original[2]),label:item.state==='NEEDS_ATTENTION'?'核对原'+(original[1]==='photos'?'照片':'作业'):'查看原'+(original[1]==='photos'?'照片':'作业')}
 if(item.path==='/photos'&&item.kind==='photo'){
  if(item.state==='SYNCED'&&safe((item.result||{}).photo_id))return{url:'/pages/gallery/detail/index?id='+encodeURIComponent(item.result.photo_id),label:'查看照片'}
  if(item.state!=='SYNCED'&&safe(item.id)&&(item.files||[]).length)return{url:'/pages/gallery/detail/index?id='+encodeURIComponent('local:'+item.id),label:'查看本机照片'}
 }
 if(['/production/events','/inventory/documents'].includes(item.path)&&item.state==='SYNCED'&&safe((item.result||{}).record_id))return{url:'/pages/edit/index?id='+encodeURIComponent(item.result.record_id),label:'查看作业'}
 return null
}
function permittedDetailTarget(item){
 const target=detailTarget(item);if(!target)return null
 if(item.path==='/photos'&&item.kind==='photo'&&item.state!=='SYNCED')return target
 const permissions=f.permissions(),body=item.payload||{}
 if(item.path==='/photos'||item.path.startsWith('/photos/'))return permissions['photos.read']?target:null
 if(item.path==='/production/events')return permissions['production.read']?target:null
 if(item.path==='/inventory/documents')return permissions['inventory.read']?target:null
 // 旧撤销未保留业务类型时，不能借单项读权猜测记录归属。
 const production=!!body.production,inventory=!!body.inventory
 return (production&&!inventory?permissions['production.read']:inventory&&!production?permissions['inventory.read']:permissions['production.read']&&permissions['inventory.read'])?target:null
}
function viewItem(item){const allocationView=allocationReceiptView(item),unconfirmed=item.state==='RETRYABLE_ERROR'&&['RESPONSE_INCOMPLETE','SYNC_RESULT_UNCONFIRMED','PHOTO_RESULT_UNCONFIRMED'].includes(item.reason_code);return {...item,files:(item.files||[]).filter(file=>file&&!file.released),koiFishPhoto:item.kind==='record'&&/^\/koi\/fish\/[^\/]+\/photos$/.test(item.path||'')&&!isVideoItem(item),koiFishVideo:isVideoItem(item),allocationView,stateLabel:unconfirmed?'结果待核对':f.queue.states[item.state]||'状态待核对',retryLabel:unconfirmed?'继续本次保存':'重试同步',error:['UPLOADING','SUBMITTING'].includes(item.state)?'':item.error?displayError({message:item.error,reason_code:item.reason_code}):'',savedTimeLabel:savedTime(item.created_at),quantityLabel:allocationView?allocationView.quantityLabel:quantityLabel(item.payload||{}),detailLabel:(permittedDetailTarget(item)||{}).label||''}}
// 三个标签；打开时先落在需处理的，再是待上传、已同步
const TABS=[{value:'pending',label:'待上传',empty:'没有等着上传的记录'},{value:'attention',label:'需处理',empty:'没有要处理的记录'},{value:'done',label:'已同步',empty:'还没有同步好的记录'}]
const tabOf=item=>item.state==='SYNCED'?'done':item.state==='NEEDS_ATTENTION'?'attention':'pending'
Page({...listEvents,data:{list:blank(),tabs:null,rest:'',total:0,pendingCount:0,focusedId:'',error:'',busy:false,states:f.queue.states,details:{}},
 onLoad(options={}){const scope=f.session.snapshot();this.focus={userId:scope.userId,organizationId:scope.organizationId,commandId:options.command_id}},
 onShow(){this.onHide();this.hidden=false;this.reload(true);const scope=f.session.snapshot();if(scope.userId&&scope.organizationId)this.unsubscribeQueue=f.queue.subscribe(()=>{const now=f.session.snapshot();if(!this.hidden&&now.generation===scope.generation&&now.userId===scope.userId&&now.organizationId===scope.organizationId)this.showQueue()})},
 onHide(){this.hidden=true;if(this.unsubscribeQueue)this.unsubscribeQueue();this.unsubscribeQueue=null},
 onUnload(){this.onHide()},
 reload(open){if(!f.requireCompany(this))return;this.setData({error:'',busy:false});this.showQueue(open===true)},
 // 本机一次读全，按标签分开画。open：刚打开或回到这一页，眼前的标签空了就换到有内容的
 showQueue(open){
  const scope=f.session.snapshot(),company=scope.userId+':'+scope.organizationId,by={attention:[],pending:[],done:[]}
  const items=f.queue.list().slice().reverse();for(const item of items)by[tabOf(item)].push(item)
  if(this.company!==company){this.company=company;this.tab='';this.focusTab=''}
  const focused=this.focus&&this.focus.userId===scope.userId&&this.focus.organizationId===scope.organizationId&&items.find(item=>item.id===this.focus.commandId),focusTab=focused?tabOf(focused):''
  // 从某条作业点进来：先到它所在的标签，它传完了也跟过去；自己换过标签就不再跟
  if(focusTab&&focusTab!==this.focusTab&&(!this.focusTab||this.tab===this.focusTab))this.tab=focusTab
  this.focusTab=focusTab
  if(!this.tab||open&&!by[this.tab].length)this.tab=['attention','pending','done'].find(tab=>by[tab].length)||'pending'
  const key=company+':'+this.tab
  if(this.listKey!==key){
   this.listKey=key
   this.list=createList(this,'list',{name:'记录',view:viewItem,scope:()=>f.session.snapshot().generation,empty:TABS.find(tab=>tab.value===this.tab).empty,filters:this.tab==='done'?[{key:'time',label:'保存时间',kind:'time',of:item=>item.created_at}]:[]})
  }
  const rows=by[this.tab],rest=[['pending','没上传'],['attention','需处理']].filter(([tab])=>tab!==this.tab&&by[tab].length).map(([tab,text])=>by[tab].length+' 条'+text)
  this.setData({focusedId:focused?focused.id:'',total:items.length,pendingCount:by.pending.length,rest:rest.length?'还有 '+rest.join('，'):'',
   tabs:{visible:false,chips:[],groups:[],sorts:[],tabs:[{key:'tab',value:this.tab,options:TABS.map(({value,label})=>({value,label,count:by[value].length}))}]}})
  this.list.set(focused&&focusTab===this.tab?[focused,...rows.filter(item=>item!==focused)]:rows)
 },
 changeTab(e){const values=e.detail.values;if(values&&values.tab){this.tab=values.tab;this.showQueue()}},
 // 先去需处理的，再去没上传的
 openRest(){this.tab=['attention','pending'].find(tab=>tab!==this.tab&&this.data.tabs.tabs[0].options.find(item=>item.value===tab).count)||this.tab;this.showQueue()},
 onReachBottom(){return this.list?this.list.more():undefined},
 openDetail(e){const scope=f.session.snapshot();if(this.company!==scope.userId+':'+scope.organizationId){this.reload();return}const item=f.queue.list().find(row=>row.id===e.currentTarget.dataset.id),target=item&&permittedDetailTarget(item);if(target)f.route(target.url);else this.showQueue()},
 async synchronize(){if(this.data.busy)return;await this.run(()=>f.queue.synchronize())},
 async retry(e){if(this.data.busy)return;const item=f.queue.list().find(x=>x.id===e.currentTarget.dataset.id);if(!item||!['RETRYABLE_ERROR','WAITING_DEPENDENCY'].includes(item.state))return;await this.run(()=>f.queue.retry(item.id))},
 async run(operation){const generation=f.session.snapshot().generation;this.setData({busy:true,error:''});try{await operation()}catch(e){if(generation===f.session.snapshot().generation)f.error(this,e)}finally{if(generation===f.session.snapshot().generation){this.setData({busy:false});this.showQueue()}}},
 // 上传失败（需要核对）的鱼视频：确认后从队列移除并删掉手机里的视频和封面。照片和其它记录没有这个入口。
 discardVideo(e){if(this.data.busy)return;const id=e.currentTarget.dataset.id,item=f.queue.list().find(x=>x.id===id);if(!item||!isVideoItem(item)||item.state!=='NEEDS_ATTENTION')return;const generation=f.session.snapshot().generation;wx.showModal({title:'删除这段本机视频',content:'这段视频没有上传成功，删除后手机里的视频和封面都会删掉，不能恢复。',confirmText:'删除',cancelText:'不删',success:r=>{if(!r||!r.confirm||generation!==f.session.snapshot().generation)return;try{discardFailedVideo(f.queue,wx,id)}catch(error){this.setData({error:displayError(error)})}this.showQueue()}})},
 toggleDetails(e){const id=e.currentTarget.dataset.id;if(!f.queue.list().some(item=>item.id===id))return;this.setData({details:{...this.data.details,[id]:!this.data.details[id]}})},
 preview(e){const path=e.currentTarget.dataset.path,file=f.queue.list().flatMap(item=>item.files||[]).find(file=>file.local_path===path);if(!file)return;if(file.mime==='application/pdf'){const generation=f.session.snapshot().generation;wx.openDocument({filePath:path,fileType:'pdf',showMenu:true,fail:()=>{if(generation===f.session.snapshot().generation)this.setData({error:'本机文档暂时无法打开，原文件仍保留'})}})}else{const generation=f.session.snapshot().generation;wx.previewImage({urls:[path],fail:()=>{if(generation===f.session.snapshot().generation)this.setData({error:'本机照片暂时无法预览，原文件仍保留'})}})}}
})
