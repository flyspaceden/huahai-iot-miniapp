const assert=require('node:assert/strict'),test=require('node:test')
const {farm,page}=require('./production-page-harness')
test('分料详情未接更正前不提供更正入口，强制调用也不排队',async()=>{
 const payload={client_command_id:'inner',issue_line_id:'issue',source_binding_revision_id:'revision',occurred_at:'2026-10-23T10:00:00Z',note:'',allocations:[{unit_id:'pond',quantity_kg:'5'}]},h=farm(path=>path.endsWith('/revisions')?{items:[]}:{record:{record_id:'allocation',record_kind:'ALLOCATION',current_version:1},current_revision:{operation:'CREATE'},allowed_actions:['CORRECT'],payload}),p=page('edit',h.f);p.onLoad({id:'allocation'});await p.reload();assert.equal(p.data.canCorrect,false);p.setData({canCorrect:true,reason:'核对分料'});await p.correct();assert.match(p.data.error,/分料更正暂不可用/);assert.equal(h.f.queue.list().length,0)
})
