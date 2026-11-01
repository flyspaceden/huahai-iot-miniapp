const assert=require('node:assert/strict'),test=require('node:test')
const {farm,page,failure}=require('./production-page-harness')
test('批次追溯只展示当前批次的完整来源图，不把不完整响应当作空数据',async()=>{
 const valid={batch:{batch_id:'batch-a',status:'ACTIVE'},cycles:[],edges:[],intakes:[],lifecycle_events:[]},h=farm(()=>valid),p=page('batch/detail',h.f);p.onLoad({id:'batch-a'});await p.reload();assert.equal(p.data.batch.batch_id,'batch-a');assert.equal(p.data.error,'')
 for(const value of [{items:[]},{...valid,batch:{batch_id:'batch-b'}},{...valid,edges:undefined}]){h.respond(()=>value);await p.reload();assert.equal(p.data.batch.batch_id,undefined);assert.equal(p.data.cycles.length,0);assert.equal(p.data.trace.length,0);assert.match(p.data.error,/未完整读取/)}
 h.respond(()=>{throw failure('RESOURCE_NOT_FOUND',404)});await p.reload();assert.equal(p.data.batch.batch_id,undefined);assert.ok(p.data.error)
 h.respond(()=>valid);await p.reload();assert.equal(p.data.error,'');assert.equal(p.data.batch.batch_id,'batch-a')
})
