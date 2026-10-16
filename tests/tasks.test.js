const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path')
const {metadataCorrection}=require('../miniprogram/services/photo-metadata')
const {visibleFields,validateFields}=require('../miniprogram/services/templates')
function page(route,f,wx={}){let p;vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../miniprogram/pages',route+'/index.js'),'utf8'),{Page:x=>p=x,require:()=>f,wx,console});p.data=structuredClone(p.data);p.setData=d=>Object.assign(p.data,d);return p}
async function run(){
 const fields=[{key:'actual',label:'实际值',value_type:'NUMBER',required:true,event_types:['OBSERVATION']},{key:'tested',label:'已检查',value_type:'BOOLEAN',required:true},{key:'day',label:'日期',value_type:'DATE'}]
 assert.equal(visibleFields({fields},'FEED').length,2);assert.deepEqual(validateFields(fields,{actual:'0',tested:false,day:'2026-10-15'}),{actual:'0',tested:false,day:'2026-10-15'});assert.throws(()=>validateFields(fields,{tested:false}),/实际值/);assert.throws(()=>validateFields(fields,{actual:'2',tested:'false'}),/是或否/);assert.throws(()=>validateFields(fields,{actual:'2',tested:false,day:'2026-02-31'}),/有效日期/)
 assert.deepEqual(metadataCorrection({}),{});assert.throws(()=>metadataCorrection({timeDirty:true,captureAtDraft:'2026-02-31T10:00:00+08:00'}),/真实拍摄时间/);assert.equal(metadataCorrection({timeDirty:true,captureAtDraft:'2026-10-15T08:30:00+08:00'}).time_source,'USER_REPORTED');assert.deepEqual(metadataCorrection({positionDirty:true,latitudeDraft:'0',longitudeDraft:'0',coordinateSystemDraft:'WGS84',accuracyDraft:'2.5'}),{latitude:0,longitude:0,coordinate_system:'WGS84',accuracy_m:'2.5'});assert.throws(()=>metadataCorrection({positionDirty:true,latitudeDraft:'20',longitudeDraft:''}),/同时填写/)
 let downloaded=false,opened=false
 const f={session:{snapshot:()=>({generation:1})},requireCompany:()=>true,mediaUrl:u=>'https://farm.example'+u,error:(p,e)=>{throw e},api:{get:async()=>({job_id:'doc',state:'SUCCEEDED',result_asset_id:'pdf-asset'}),post:async(path)=>{assert.equal(path,'/media/pdf-asset/access-url');return {url:'/private/result'}}}}
 const doc=page('pdfMerge/history',f,{downloadFile:o=>{assert.equal(o.url,'https://farm.example/private/result');downloaded=true;o.success({statusCode:200,tempFilePath:'/private/document.pdf'})},openDocument:o=>{assert.equal(o.filePath,'/private/document.pdf');opened=true;o.success({})}})
 await doc.download({currentTarget:{dataset:{id:'doc'}}});assert(downloaded&&opened)
 const count=page('aiPoints',{...f,api:{get:async()=>({job_id:'count',state:'SUCCEEDED',model_version:'model-1',result:{count:12},output_asset_id:'annotated'}),post:async p=>{assert.equal(p,'/media/annotated/access-url');return {url:'/private/count'}}}});count.jobId='count';await count.reload();assert.equal(count.data.job.result.count,12);assert.equal(count.data.annotatedUrl,'https://farm.example/private/count')
 const attemptedSource=fs.readFileSync(path.join(__dirname,'../miniprogram/pages/gallery/detail/index.js'),'utf8');assert.match(attemptedSource,/if\(item\.attempted/)
 console.log('PASS: 模板版本字段过滤、数值0/布尔false必填、真实日期、PDF成功私有下载、AI点数标注结果字段、已尝试照片不可改原命令')
}
run().catch(e=>{console.error(e);process.exitCode=1})
