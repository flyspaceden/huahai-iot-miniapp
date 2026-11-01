const assert=require('node:assert/strict'),test=require('node:test')
const time=require('../miniprogram/services/record-time'),{buildEvent}=require('../miniprogram/services/production')
const {previewBody}=require('../miniprogram/services/formulas')
const {farm,page,input}=require('./production-page-harness')
const future='2099-10-25T12:30:00.123456Z',past='2020-10-25T12:30:00.123456Z'

test('实际时刻按同一瞬间比较，通用时间解析继续允许配置未来',()=>{
 const previous=Date.now,at=Date.parse('2026-10-25T12:30:00.123Z');Date.now=()=>at
 try{for(const value of ['2026-10-25T12:30:00.123Z','2026-10-25T20:30:00.123+08:00','2026-10-25T02:30:00.123-10:00',past])assert.equal(time.actual(value),value);assert.throws(()=>time.actual('2026-10-25T12:30:00.124Z'),/实际发生时间不能晚于当前时间/);assert.equal(time.advanced(future),future);assert.equal(previewBody({version:1},{event_type:'OBSERVATION',occurred_at:future},{unit_id:'pond'}).occurred_at,future)}finally{Date.now=previous}
})
test('生产未来时间不构建入账请求，原输入不变',()=>{
 const form={event_type:'OBSERVATION',occurred_at:future,measurement_basis:'REPORTED',note:'保留现场说明'},before=structuredClone(form)
 assert.throws(()=>buildEvent(form,{unit:{unit_id:'pond'}},'command'),/实际发生时间不能晚于当前时间/);assert.deepEqual(form,before)
 assert.equal(buildEvent({...form,occurred_at:past},{unit:{unit_id:'pond'}},'command').occurred_at,past)
})
for(const mode of ['PURCHASE','TRANSFER','ISSUE','RETURN','ALLOCATE'])test(mode+'未来时间保留表单且不入队',async()=>{
 const h=farm(),p=page('feed',h.f);p.setData({mode,occurred_at:future,note:'原说明',from:{warehouse_id:'from'},to:{warehouse_id:'to'},recipient_unit:{unit_id:'pond'},lines:[{lot_id:'lot',quantity_kg:'5'}],issue:{line_id:'issue',revision_id:'source',recipient_group_id:'group',lot_id:'lot'},targets:[{unit_id:'pond',quantity_kg:'5'}],return_kg:'2'})
 await p.submit();assert.match(p.data.error,/实际发生时间不能晚于当前时间/);assert.equal(h.f.queue.list().length,0);assert.equal(p.data.occurred_at,future);assert.equal(p.data.note,'原说明');assert.equal(p.data.lines[0].quantity_kg,'5');assert.equal(p.data.saving,false)
})
for(const [kind,business] of [['OBSERVATION',{event_type:'OBSERVATION',unit_id:'pond',occurred_at:past}],['INVENTORY_PURCHASE',{document_type:'PURCHASE',lines:[{lot_id:'lot',to_warehouse_id:'store',quantity_kg:'5'}],occurred_at:past}]])test(kind+'未来更正保留持久草稿与原正文',async()=>{
 const h=farm(),p=page('edit',h.f);p.onLoad({id:'record'});p.detailContext=p.draftContext();p.setData({detail:{record:{record_id:'record',record_kind:kind,current_version:1}},business:structuredClone(business),canCorrect:true,schemaReady:true,note:'原说明',reason:'核对实际日期',occurred_at:past})
 p.input(input('occurred_at',future));await p.correct();assert.match(p.data.error,/实际发生时间不能晚于当前时间/);assert.equal(h.f.queue.list().length,0);assert.equal(p.data.occurred_at,future);assert.equal(h.f.session.load('draft:record-detail:record').values.occurred_at,future);assert.equal(p.data.business.occurred_at,past)
})
