const test=require('node:test'),assert=require('node:assert/strict')
const f=require('./report-fixtures'),s=require('../miniprogram/services/reports'),view=require('../miniprogram/services/report-view')
function multi(){
 const value=f.version(),doc=f.id(80)
 value.summary.lab.documents_count=1
 value.summary.lab.documents=['S01','S02'].map((number,index)=>({document_id:doc,document_version:2,sample_id:f.id(90+index),sample_version:1,title:'同一原件',sample_number:number,institution:'检测机构',report_number:'报告编号',sample_matrix:'鱼体',species_name:'草鱼',sampled_at:null,sample_date:'2026-10-29',sampling_timezone:'Asia/Shanghai',date_precision:'DATE_ONLY',unit_id:f.U,batch_id:null,subject_scope:'POND_SAMPLE',scope_note:'仅所列样本'}))
 const original=value.summary.lab.results[0]
 value.summary.lab.results=['0','0.1'].map((number,index)=>({...original,document_id:doc,document_version:2,sample_id:f.id(90+index),sample_version:1,name:'同一项目',value:number,raw_result:number,qualifier:'VALUE'}))
 return value
}
test('同一原件多个样本按稳定标识关联说明，零值不借另一个样本',()=>{
 const value=multi(),before=structuredClone(value),parsed=s.version(value),shown=view.body(parsed)
 assert.equal(shown.labDocumentCount,1)
 assert.notEqual(shown.labDocuments[0].key,shown.labDocuments[1].key)
 assert.match(shown.labResults[0].sampleCaption,/样本 S01/)
 assert.match(shown.labResults[1].sampleCaption,/样本 S02/)
 assert.equal(shown.labResults[0].raw,'0');assert.equal(shown.labResults[1].raw,'0.1')
 assert.deepEqual(value,before)
})
test('样本身份缺失、版本错误或指向他样本不套说明，中文拒绝损坏正文',()=>{
 for(const change of [v=>v.summary.lab.results[0].sample_id=f.id(99),v=>v.summary.lab.results[0].sample_version=0,v=>v.summary.lab.documents[1]=v.summary.lab.documents[0]]){
  const value=multi();change(value);assert.throws(()=>s.version(value),/报告样本关联未完整读取/)
 }
})
test('旧无样本标识的报告仍保留原说明和原文，不补造样本编号',()=>{
 const value=f.version(),shown=view.body(s.version(value))
 assert.equal(shown.labResults[0].raw,'未检出')
 assert.equal(shown.labResults[0].sampleCaption,'该版未提供样本信息')
})
test('报告独立显示转塘数量和重量，区分部分记录、全缺失和没有转塘',()=>{
 const value=f.version(),p=value.summary.production
 const shown=()=>Object.fromEntries(view.body(s.version(value)).production.map(row=>[row.label,row.value]))
 const inWeight='已记转入重量（公斤）',outWeight='已记转出重量（公斤）'
 assert(!Object.hasOwn(shown(),inWeight))
 assert(!Object.hasOwn(shown(),outWeight))
 assert(Object.hasOwn(shown(),'已记转入'))
 Object.assign(p,{
  transfer_in_count:null,transfer_in_weight_kg:'12.500',transfer_in_missing_weight_lines:2,
  transfer_out_count:'20',transfer_out_weight_kg:null,transfer_out_missing_weight_lines:1,
 })
 assert.equal(shown()['已记转入数量'],'未知')
 assert.equal(shown()['已记转出数量'],'20')
 assert.equal(shown()[inWeight],'12.500（缺 2 条）')
 assert.equal(shown()[outWeight],'未记录（缺 1 条）')
 p.transfer_in_missing_weight_lines=0
 p.transfer_out_missing_weight_lines=0
 assert.equal(shown()[inWeight],'12.500')
 assert(!Object.hasOwn(shown(),outWeight))
})
test('作业对比重复原因只保一份，数值与原始依据保持不变',()=>{
 const value=f.version(),note={code:'MISSING',message:'未记作业不能当作实际没有发生'}
 const weightNote={code:'TRANSFER_WEIGHT_INCOMPLETE',message:'已记转入重量：至少一期缺少完整重量，只列各期已记小计，不计算差值或百分比。'}
 const period={unit_id:f.U,time_zone:'Asia/Shanghai',time_from:'2026-10-01T00:00:00Z',time_to:'2026-10-02T00:00:00Z'}
 const events={involved:0,forecast:0,newly_triggered:0,continuing:0}
 value.summary.comparison={state:'INSUFFICIENT',windows:{current:period,reference:{...period,time_from:'2026-09-30T00:00:00Z',time_to:'2026-10-01T00:00:00Z'}},data_cutoff_at:'2026-10-29T00:00:00Z',water:[],environment:[],production:['feeding_kg','mortality_count'].map(field=>({field,label:field==='feeding_kg'?'已记投喂':'已记死亡',state:'NO_RECORDS',current:'0',reference:'0',difference:null,percentage:null,notes:[note]})),alerts:{current:events,reference:events,shared_event_count:0,notes:[]},limitations:[]}
 value.summary.comparison.production.push({
  field:'transfer_in_weight_kg',label:'已记转入重量',state:'UNKNOWN',current:'12.500',reference:null,
  current_unit:'公斤',reference_unit:'公斤',difference:null,percentage:null,notes:[weightNote],
 })
 const before=structuredClone(value),result=view.periodCompare(value,'production')
 assert.deepEqual(result.notes,[note.message,weightNote.message])
 assert(result.rows.every(row=>row.notes.length===0))
 assert.equal(result.rows[0].values[0].current,'0 单位待核')
 assert.deepEqual(result.rows[2].values[0],{
  label:'已记重量',current:'12.500 公斤',reference:'未提供',difference:'资料待核',
 })
 assert.equal(result.rows[2].percentage,'不可比')
 assert.deepEqual(value,before)
})
