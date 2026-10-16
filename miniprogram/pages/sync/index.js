const f=require('../../services/farm')
function savedTime(value){const date=new Date(value);if(!Number.isFinite(date.getTime()))return '时间未知';const pad=n=>String(n).padStart(2,'0');return date.getFullYear()+'-'+pad(date.getMonth()+1)+'-'+pad(date.getDate())+' '+pad(date.getHours())+':'+pad(date.getMinutes())+':'+pad(date.getSeconds())}
function quantityLabel(payload){const known=value=>value!==null&&value!==undefined&&value!=='';if(known(payload.count))return '实际数量 '+payload.count;if(known(payload.weight_kg))return '人工重量 '+payload.weight_kg+' 公斤';if(payload.event_type==='TRANSFER'&&payload.source&&known(payload.source.count))return '实际转出 '+payload.source.count;if(payload.document_type&&payload.lines&&payload.lines.length===1&&known(payload.lines[0].quantity_kg))return '本次明细 '+payload.lines[0].quantity_kg+' 公斤';return ''}
function viewItems(){return f.queue.list().slice().reverse().map(item=>({...item,error:['UPLOADING','SUBMITTING'].includes(item.state)?'':item.error,savedTimeLabel:savedTime(item.created_at),quantityLabel:quantityLabel(item.payload||{})}))}
Page({data:{items:[],error:'',busy:false,states:f.queue.states,details:{}},
 onShow(){this.onHide();this.hidden=false;this.reload();const scope=f.session.snapshot();if(scope.userId&&scope.organizationId)this.unsubscribeQueue=f.queue.subscribe(()=>{const now=f.session.snapshot();if(!this.hidden&&now.generation===scope.generation&&now.userId===scope.userId&&now.organizationId===scope.organizationId)this.setData({items:viewItems()})})},
 onHide(){this.hidden=true;if(this.unsubscribeQueue)this.unsubscribeQueue();this.unsubscribeQueue=null},
 onUnload(){this.onHide()},
 reload(){if(f.requireCompany(this))this.setData({items:viewItems(),error:'',busy:false})},
 async synchronize(){if(this.data.busy)return;await this.run(()=>f.queue.synchronize())},
 async retry(e){if(this.data.busy)return;const item=f.queue.list().find(x=>x.id===e.currentTarget.dataset.id);if(!item||!['RETRYABLE_ERROR','WAITING_DEPENDENCY'].includes(item.state))return;await this.run(()=>f.queue.retry(item.id))},
 async run(operation){const generation=f.session.snapshot().generation;this.setData({busy:true,error:''});try{await operation()}catch(e){if(generation===f.session.snapshot().generation)f.error(this,e)}finally{if(generation===f.session.snapshot().generation)this.setData({busy:false,items:viewItems()})}},
 toggleDetails(e){const id=e.currentTarget.dataset.id;if(!f.queue.list().some(item=>item.id===id))return;this.setData({details:{...this.data.details,[id]:!this.data.details[id]}})},
 preview(e){const path=e.currentTarget.dataset.path,file=f.queue.list().flatMap(item=>item.files||[]).find(file=>file.local_path===path);if(!file)return;if(file.mime==='application/pdf'){const generation=f.session.snapshot().generation;wx.openDocument({filePath:path,showMenu:true,fail:()=>{if(generation===f.session.snapshot().generation)this.setData({error:'本机文档暂时无法打开，原文件仍保留'})}})}else wx.previewImage({urls:[path]})}
})
