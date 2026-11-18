const {inventoryNames}=require('./labels')
function allocationReceiptView(item){
 if(!item||item.path!=='/material-allocations')return null
 const lines=Array.isArray((item.payload||{}).allocations)?item.payload.allocations:[],records=(item.result||{}).records
 const quantities=lines.map((line,index)=>{const value=line?line.quantity_kg:undefined,known=value!==null&&value!==undefined&&String(value).trim()!=='';return (lines.length>1?'明细'+(index+1)+'：':'')+(known?value+' 公斤':'数量待核对')})
 const complete=Array.isArray(records)&&records.length>0&&records.length===lines.length&&records.every(row=>row&&typeof row==='object'&&!Array.isArray(row)&&typeof row.record_id==='string'&&row.record_id.trim()!==''&&Number.isSafeInteger(row.revision)&&row.revision>0)
 const effectText=complete&&records.every(row=>row.effect_status==='POSTED')?'已生效':'生效状态待核实'
 const review=complete&&records.every(row=>row.review_status===records[0].review_status)?records[0].review_status:null
 const reviewText=review==='PENDING'?'待事后复核':review==='EXEMPT'?'免复核':review==='VERIFIED'?'已复核':'复核状态待核实'
 return {name:inventoryNames.ALLOCATE,quantityLabel:quantities.length?'实际分料 '+quantities.join('；'):'实际分料量待核对',effectText,reviewText,summary:item.state==='SYNCED'?'已记录，'+effectText+'，'+reviewText:''}
}
module.exports={allocationReceiptView}
