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
