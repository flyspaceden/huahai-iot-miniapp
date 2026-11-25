// 小程序打字闪 / 跳 / 要打两遍：每类原因一条主流程回归（2026-11-25）
const assert=require('node:assert/strict'),test=require('node:test')
const {farm,page,input}=require('./production-page-harness')
const {DRAFT_SAVE_DELAY}=require('../miniprogram/services/input-draft')
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))

function countingSetData(p){const original=p.setData;p.setDataCalls=[];p.setData=values=>{p.setDataCalls.push(Object.keys(values));original(values)};return p}

test('原因1：更正页连续输入只在停顿后存一次草稿，离开页面立即落盘，参考失效和未保存标记只做一次',async()=>{
 const fx=farm(),p=countingSetData(page('edit',fx.f)),writes=[]
 const save=fx.f.session.save;fx.f.session.save=(name,value,scope)=>{if(String(name).startsWith('draft:record-detail:'))writes.push(structuredClone(value));return save.call(fx.f.session,name,value,scope)}
 p.id='record-1';p.detailContext=p.draftContext();p.data.detail={record:{current_version:3}};p.data.business={event_type:'STOCK'};p.data.referenceVerified=true
 for(const value of ['1','12','123'])p.input(input('count',value))
 assert.equal(p.data.count,'123');assert.equal(p.data.dirty,true);assert.equal(p.data.draftVersion,3);assert.equal(p.data.referenceVerified,false)
 assert.deepEqual(p.setDataCalls.map(keys=>keys.length),[4,1,1],'首键带失效与标记，之后每键只写一个值')
 assert.equal(writes.length,0,'按键时不同步写本机存储')
 await wait(DRAFT_SAVE_DELAY+50)
 assert.equal(writes.length,1);assert.equal(writes[0].values.count,'123');assert.equal(writes[0].version,3)
 p.input(input('note','现场'));assert.equal(writes.length,1);p.onHide()
 assert.equal(writes.length,2,'onHide 立即落盘');assert.equal(writes[1].values.note,'现场')
 await wait(DRAFT_SAVE_DELAY+50);assert.equal(writes.length,2,'已落盘后不再重复写')
 p.input(input('note','现场说明'));p.clearDraft();await wait(DRAFT_SAVE_DELAY+50)
 assert.equal(writes.at(-1),null,'清草稿后挂起的保存被取消，不会把草稿写回来')
})

test('原因2：设备地址/原因不再用 JS 截断回写，长度上限交给输入框原生 maxlength',()=>{
 const fs=require('node:fs'),path=require('node:path'),fx=farm(),p=page('equipment',fx.f)
 p.allowed=()=>true;p.data.form={...p.data.form,targetMode:'NEW',reason:'',address:''}
 p.input(input('address','1234'));assert.equal(p.data.form.address,'1234','JS 不再截成 3 位（原生输入框本身打不进第 4 位）')
 const typing='现场核对ｘｉａｎｇ'.repeat(300);p.input(input('reason',typing));assert.equal(p.data.form.reason,typing,'拼音输入中的串不被截断回写')
 const wxml=fs.readFileSync(path.join(__dirname,'../miniprogram/pages/equipment/index.wxml'),'utf8')
 assert.match(wxml,/maxlength="3" value="\{\{form\.address\}\}"/);assert.match(wxml,/value="\{\{form\.reason\}\}"[^>]*maxlength="2000"/)
})

test('原因3：保存中照常保留所填内容，不吞字；输入框不随保存中/读取中翻转 disabled，已提交待核对仍只读',()=>{
 const fs=require('node:fs'),path=require('node:path'),fx=farm()
 const equipment=page('equipment',fx.f);equipment.allowed=()=>true;equipment.data.form={...equipment.data.form,targetMode:'NEW',reason:''};equipment.data.saving=true
 equipment.input(input('reason','现场核对'));assert.equal(equipment.data.form.reason,'现场核对','保存中按键不再被丢掉')
 equipment.data.pending=true;equipment.input(input('reason','改动'));assert.equal(equipment.data.form.reason,'现场核对','已提交待核对仍只读')
 const wxml=fs.readFileSync(path.join(__dirname,'../miniprogram/pages/equipment/index.wxml'),'utf8')
 for(const tag of wxml.match(/<(input|textarea)\b[^>]*bindinput="input"[^>]*>/g))assert.doesNotMatch(tag,/disabled="\{\{[^"]*\b(saving|loading)\b/)
})

test('原因4：设备搜索打字期间保留旧列表，停顿后只筛一次；键盘“搜索”立即筛',async()=>{
 const {SEARCH_FILTER_DELAY}=require('../miniprogram/services/input-draft'),fx=farm(),p=countingSetData(page('equipment',fx.f))
 const rows=[{rowId:'a',name:'一号盒',placeLabel:'东基地',identityLabel:''},{rowId:'b',name:'二号盒',placeLabel:'西基地',identityLabel:''}]
 p.data.rows=rows;p.data.shownRows=rows
 for(const value of ['二','二号'])p.search({detail:{value}})
 assert.equal(p.data.search,'二号');assert.equal(p.data.shownRows.length,2,'打字期间不每键替换列表')
 await wait(SEARCH_FILTER_DELAY+50)
 assert.deepEqual(p.data.shownRows.map(row=>row.rowId),['b']);assert.equal(p.setDataCalls.filter(keys=>keys.includes('shownRows')).length,1)
 p.search({detail:{value:'东'}});p.applySearch();assert.deepEqual(p.data.shownRows.map(row=>row.rowId),['a'])
 await wait(SEARCH_FILTER_DELAY+50);assert.equal(p.setDataCalls.filter(keys=>keys.includes('shownRows')).length,2,'立即筛后挂起的那次被取消')
})

test('原因5：添加人员打字时没有错误/提示就不 setData 清空，有才清一次',()=>{
 const fx=farm(),p=countingSetData(page('../people/add',fx.f))
 p.input(input('name','张'));p.input(input('name','张三'))
 assert.deepEqual(p.setDataCalls,[['name'],['name']],'没有提示时每键只写这个值')
 p.data.error='手机号已被占用';p.data.notice='提示';p.input(input('phone','1380'))
 assert.deepEqual(p.setDataCalls.at(-1).sort(),['error','notice','phone']);assert.equal(p.data.error,'');assert.equal(p.data.notice,'')
 p.input(input('phone','13800'));assert.deepEqual(p.setDataCalls.at(-1),['phone'])
})

test('原因3补充：检测资料保存在联网检查期间清空名称/原因，提交的仍是校验通过时的内容',async()=>{
 const fx=farm();let network
 const p=page('reports/materials/edit',fx.f,{getNetworkType:options=>{network=options}})
 fx.permissions(['lab.edit']);p.options={id:'doc-1'};p.sequence=1;p.loadedGeneration=fx.f.session.snapshot().generation;p.rawVersion={unit_id:'unit-a'};p.catalog={unit_options:[],batch_options:[]};p.serverVersion=3
 Object.assign(p.data,{access:{can_edit_lab:true},unitId:'unit-a',batchId:'',assetId:'aaaaaaaa-1111-4222-8333-444444444444',title:'水质检测',reason:'更正采样点',samplePrecision:'UNKNOWN',resultDraft:null,results:[],sample:{},status:'ACTIVE'})
 p.retry=()=>{};p.ordinaryReady=true;p.ordinaryScope=fx.f.session.snapshot();p.persistOrdinaryDraft=()=>true
 const saving=p.save();await wait(0);assert.equal(typeof (network&&network.success),'function','停在联网检查：'+p.data.error)
 p.input({currentTarget:{dataset:{field:'title'}},detail:{value:''}});p.input({currentTarget:{dataset:{field:'reason'}},detail:{value:''}})
 assert.equal(p.data.title,'','联网检查期间输入照常保留')
 network.success({networkType:'wifi'});await saving
 assert.equal(p.command.body.title,'水质检测');assert.equal(p.command.body.reason,'更正采样点');assert.equal(p.command.fields.title,'水质检测')
})
