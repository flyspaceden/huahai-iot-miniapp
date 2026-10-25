const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs')
const {farm,page,input,offline,failure,deferred}=require('./production-page-harness')
const unit={unit_id:'pond-a',station_id:'base-a',name:'一号塘',business_timezone:'Asia/Shanghai'},rawTime='2026-10-20T08:30:12.123456+08:00'
const template={template_id:'reference-template',name:'公司现场模板',current_version:3,status:'ACTIVE'}
const fields=[{key:'observation',label:'现场必填项',value_type:'STRING',required:true},{key:'reference',label:'推荐投喂',value_type:'NUMBER',unit:'公斤',compute:{expression:'12.5',scope:'RECORD',inputs:[]}}]
const reference={source_context:{state:'KNOWN',business_date:'2026-10-20',business_timezone:'Asia/Shanghai'},source_intakes:[{intake_id:'original-intake',intake_kind:'STOCK',arrival_business_date:'2026-10-01',age_days:20}],calculation_snapshots:[{field_key:'reference',scope:'RECORD',label:'推荐投喂',unit:'公斤',calculated_value:'12.500000',corrected_value:null,formula_version:{template_version:3}}]}
function scene({extra,requiredAttachments=0}={}){
 const h=farm((path,method,body)=>{
  const supplied=extra&&extra(path,method,body);if(supplied!==undefined)return supplied
  if(path.endsWith('/workspace'))return{unit,current_cycle:{cycle_id:'cycle-a',state:'OPEN'},source_batches:[]}
  if(path==='/templates')return{items:[template]}
  if(path==='/templates/reference-template/versions')return{items:[{template_id:template.template_id,version:3,fields,required_attachments:requiredAttachments}]}
  if(path.endsWith('/calculate'))return reference
  if(path==='/production/events'&&method==='POST')return{record_id:body.record_id,revision:1,review_status:'PENDING'}
  return{items:[]}
 });h.f.setUnit(unit);h.f.session.save('bootstrap',{...h.f.session.load('bootstrap'),business_timezones:{'base-a':'Asia/Shanghai'}})
 const p=page('daily',h.f);p.onLoad({type:'OBSERVATION'});return{...h,p}
}
function controls(){
 const xml=fs.readFileSync(require.resolve('../miniprogram/pages/daily/index.wxml'),'utf8'),stack=[],result=[]
 for(const match of xml.matchAll(/<(\/?)([A-Za-z][\w-]*)\b((?:"[^"]*"|[^">])*)>/g)){
  const [,closing,name,source]=match
  if(closing){assert.equal(stack.pop().name,name);continue}
  const attrs=Object.fromEntries([...source.matchAll(/([\w:-]+)="([^"]*)"/g)].map(([,key,value])=>[key,value]))
  result.push({name,attrs,parents:[...stack]});if(!/\/\s*$/.test(source))stack.push({name,attrs})
 }
 assert.equal(stack.length,0);return{xml,result}
}

test('参考摘要和异常常驻；来源、版本与选填校正用hidden收起，必填作业和附件保存不在收起区域',()=>{
 const{xml,result}=controls(),detail=result.find(row=>row.attrs.id==='reference-details');assert(detail);assert.equal(detail.attrs.hidden,'{{!showReferenceDetails}}');assert.equal(detail.attrs['wx:if'],undefined)
 const toggle=result.find(row=>row.attrs.bindtap==='toggleReferenceDetails');assert.equal(toggle.attrs['aria-expanded'],'{{showReferenceDetails}}');assert.equal(toggle.attrs['aria-controls'],'reference-details');assert(xml.includes('参考计算与校正'))
 const inside=row=>row.parents.some(parent=>parent.attrs.id==='reference-details')
 for(const handler of ['referenceCorrection','draftReferenceCorrection']){const inputs=result.filter(row=>row.attrs.bindinput===handler);assert.equal(inputs.length,2);assert(inputs.every(inside))}
 for(const handler of ['clearReferenceCorrection','clearDraftReference'])assert(result.filter(row=>row.attrs.bindtap===handler).every(inside))
 for(const handler of ['extra','attach','submit']){const rows=result.filter(row=>row.attrs.bindinput===handler||row.attrs.bindtap===handler);assert(rows.length);assert(rows.every(row=>!inside(row)))}
 assert(result.some(row=>row.attrs.class==='reference-summary'&&!inside(row)))
 for(const condition of ['{{referenceError}}','{{item.errorText}}',"{{sourceContext.state==='UNKNOWN' || sourceContext.state==='PARTIAL_UNKNOWN'}}"]){const row=result.find(value=>value.attrs['wx:if']===condition);assert(row&&!inside(row),condition+'不能藏在参考详情里')}
 const detailsStart=xml.indexOf('id="reference-details"');assert(xml.indexOf('模板版本 {{item.formula_version.template_version}}')>detailsStart);assert(xml.indexOf('来源编号 {{item.intake_id')>detailsStart)
 assert(result.filter(row=>row.attrs.bindtap==='refreshReference').some(inside));assert(result.some(row=>row.attrs.class==='reference-empty'&&row.attrs.bindtap==='refreshReference'&&!inside(row)));
 assert(xml.includes("permissions['production.read'] || form.calculation_corrections.length"));assert(xml.includes('已填 {{form.calculation_corrections.length}} 项校正'))
})

test('收起展开只改显示，不改原时间、模板、校正零值及原因，也不清附件、来源快照或命令',async()=>{
 const h=scene();await h.p.reload();const p=h.p;p.recordTimeChange({detail:{value:rawTime}});p.extra({currentTarget:{dataset:{key:'observation'}},detail:{value:'巡塘正常'}});await p.refreshReference();p.referenceCorrection(input('corrected_value','0',0));p.referenceCorrection(input('reason','现场核对参考为零',0));p.setData({files:[{local_id:'local-photo',path:'wxfile://original-photo'}]})
 const before=JSON.stringify({...p.data,showReferenceDetails:undefined}),commands=JSON.stringify(h.f.queue.list()),requestCount=h.requests.length,ids=[p.commandId,p.recordId,p.batchId,p.cycleId,p.referenceSequence]
 assert.equal(p.data.showReferenceDetails,false);p.toggleReferenceDetails();assert.equal(p.data.showReferenceDetails,true);p.toggleReferenceDetails();assert.equal(p.data.showReferenceDetails,false)
 assert.equal(JSON.stringify({...p.data,showReferenceDetails:undefined}),before);assert.equal(JSON.stringify(h.f.queue.list()),commands);assert.equal(h.requests.length,requestCount);assert.deepEqual([p.commandId,p.recordId,p.batchId,p.cycleId,p.referenceSequence],ids)
})

test('参考刷新在途时收起不会取消有效回包，计算异常继续保留而不变成正常值',async()=>{
 const held=deferred();let waiting=false;const h=scene({extra:path=>path.endsWith('/calculate')&&waiting?held.promise:undefined});await h.p.reload();waiting=true;h.p.toggleReferenceDetails();const refresh=h.p.refreshReference();await Promise.resolve();assert.equal(h.p.data.referenceLoading,true);const sequence=h.p.referenceSequence;h.p.toggleReferenceDetails();assert.equal(h.p.data.showReferenceDetails,false);assert.equal(h.p.referenceSequence,sequence)
 held.resolve({...reference,calculation_snapshots:[{...reference.calculation_snapshots[0],calculated_value:null,error_code:'FORMULA_INPUT_MISSING'}]});await refresh;assert.equal(h.p.data.showReferenceDetails,false);assert.equal(h.p.data.calculationSnapshots[0].calculated_value,null);assert.equal(h.p.data.calculationSnapshots[0].errorText,'计算输入尚未齐全');assert.equal(h.p.data.sourceIntakes[0].intake_id,'original-intake');assert.equal(h.f.queue.list().length,0)
})

test('收起后的校正原因和附件验证照常生效，显示开关不能绕过必填项',async()=>{
 const h=scene({requiredAttachments:1}),p=h.p;await p.reload();p.extra({currentTarget:{dataset:{key:'observation'}},detail:{value:'已核现场'}});await p.refreshReference();p.toggleReferenceDetails();p.referenceCorrection(input('corrected_value','0',0));p.toggleReferenceDetails();await p.submit();assert.match(p.data.error,/校正.*原因/);assert.equal(h.f.queue.list().length,0)
 p.toggleReferenceDetails();p.referenceCorrection(input('reason','现场校正',0));p.toggleReferenceDetails();await p.submit();assert.match(p.data.error,/至少1个附件/);assert.equal(h.f.queue.list().length,0);assert.equal(p.data.form.calculation_corrections[0].corrected_value,'0');assert.equal(p.data.requiredAttachments,1)
})

test('收起后的离线草稿和未知命令重开，仍按原精确时间、模板和人工校正只保存一次',async()=>{
 let lost=false;const receipts=new Map(),h=scene({extra:(path,method,body)=>{if(path.startsWith('/sync/receipts/')){const result=receipts.get(path.split('/').at(-1));if(result)return result;throw failure('RESOURCE_NOT_FOUND',404)}if(path==='/production/events'&&method==='POST'){const result={record_id:body.record_id,revision:1,review_status:'PENDING'};receipts.set(body.client_command_id,result);if(!lost){lost=true;throw offline()}return result}}}),p=h.p;await p.reload();p.recordTimeChange({detail:{value:rawTime}});p.extra({currentTarget:{dataset:{key:'observation'}},detail:{value:'本次现场观察'}});await p.refreshReference();p.toggleReferenceDetails();p.referenceCorrection(input('corrected_value','0',0));p.referenceCorrection(input('reason','现场估算校正',0));p.toggleReferenceDetails();p.onHide()
 const reopened=page('daily',h.f);reopened.onLoad({type:'OBSERVATION'});await reopened.reload();assert.equal(reopened.data.showReferenceDetails,false);assert.equal(reopened.data.form.occurred_at,rawTime);assert.equal(reopened.data.form.calculation_corrections[0].corrected_value,'0');await reopened.submit();assert.equal(h.f.queue.list().length,1);const before=JSON.stringify(h.f.queue.list()[0].payload);reopened.toggleReferenceDetails();await reopened.submit();assert.equal(h.f.queue.list().length,1);await h.f.queue.synchronize();assert.equal(h.f.queue.list()[0].state,'SYNCED');assert.equal(JSON.stringify(h.f.queue.list()[0].payload),before);assert.equal(h.requests.filter(row=>row.path==='/production/events'&&row.method==='POST').length,1)
 const saved=h.f.queue.list()[0].payload;assert.equal(saved.occurred_at,rawTime);assert.equal(saved.template_ref.version,3);assert.deepEqual(saved.calculation_corrections,[{field_key:'reference',intake_id:null,corrected_value:'0',reason:'现场估算校正'}])
})

test('没有生产读取权的纯补苗和纯投喂，折叠开关不新增生产历史或公式请求、不清校正草稿',async()=>{
 for(const permission of ['production.supplement','production.feed']){
  const h=farm(()=>({items:[]}));h.permissions([permission]);h.f.setUnit(unit);const p=page('daily',h.f);p.onLoad({type:permission==='production.supplement'?'SUPPLEMENT':'FEED'});await p.reload();const requests=h.requests.length;p.setData({'form.calculation_corrections':[{field_key:'old-reference',intake_id:null,corrected_value:'0',reason:'原草稿'}]});const before=JSON.stringify(p.data.form);p.toggleReferenceDetails();p.toggleReferenceDetails();assert.equal(JSON.stringify(p.data.form),before);assert.equal(h.requests.length,requests);assert(h.requests.every(row=>!row.path.includes('/workspace')&&!row.path.includes('/source-intakes')&&!row.path.includes('/calculate')));assert.equal(h.f.queue.list().length,0)
 }
})


test('已核验且完全空的参考区只留紧凑刷新入口，来源/公式/校正/异常不被误作空态',async()=>{
 const{result}=controls(),card=result.find(row=>row.attrs.class==='form-group reference-card'),empty=result.find(row=>row.attrs.class==='reference-empty'),evaluate=(expression,data)=>Function('data','with(data){return ('+expression.slice(2,-2)+')}')(data)
 const h=farm(path=>path.endsWith('/workspace')?{unit,current_cycle:{cycle_id:'cycle-a'},source_batches:[]}:path.includes('/source-intakes')?{source_intakes:[],source_context:{state:'EMPTY'}}:{items:[]}),p=page('daily',h.f);h.f.setUnit(unit);p.onLoad({type:'OBSERVATION'});await p.reload();assert.equal(p.data.referenceVerified,true);assert.equal(Boolean(evaluate(card.attrs['wx:if'],p.data)),false);assert.equal(Boolean(evaluate(empty.attrs['wx:elif'],p.data)),true)
 const base=structuredClone(p.data);for(const patch of [{sourceIntakes:[{intake_id:'source'}]},{computedFields:[{key:'reference'}]},{calculationSnapshots:[{calculated_value:'0'}]},{form:{...base.form,calculation_corrections:[{corrected_value:'0',reason:'原草稿'}]}},{referenceError:'计算读取失败'},{referenceLoading:true},{referenceVerified:false},{sourceContext:{state:'UNKNOWN'}},{sourceContext:{state:'PARTIAL_UNKNOWN'}}])assert.equal(Boolean(evaluate(card.attrs['wx:if'],{...base,...patch})),true,JSON.stringify(patch))
 for(const permission of ['production.feed','production.supplement']){const noRead={...base,permissions:{[permission]:true}};assert.equal(Boolean(evaluate(card.attrs['wx:if'],noRead)),false);assert.equal(Boolean(evaluate(empty.attrs['wx:elif'],noRead)),false)}
 const before=h.requests.length;h.respond(path=>path.includes('/source-intakes')?{source_intakes:[{intake_id:'new-source',arrival_business_date:'2026-10-20',age_days:1}],source_context:{state:'KNOWN'}}:{items:[]});await p[empty.attrs.bindtap]();assert.equal(h.requests.length,before+1);assert.equal(p.data.sourceIntakes[0].intake_id,'new-source');assert.equal(Boolean(evaluate(card.attrs['wx:if'],p.data)),true)
})
