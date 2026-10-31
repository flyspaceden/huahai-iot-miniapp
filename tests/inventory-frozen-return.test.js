const test=require('node:test'),assert=require('node:assert/strict')
const {farm,page,input,pick,offline}=require('./production-page-harness')
function scene(oldGroupVisible=true){
 let connected=true;const posts=[]
 const h=farm((path,method,body)=>{
  if(!connected)throw offline()
  if(method==='POST'){posts.push(body);return{record_id:'return-record',revision_id:'return-v1',revision:1,line_ids:['return-line'],review_status:'PENDING'}}
  const rows={'/warehouses':[{warehouse_id:'warehouse',station_id:'base',warehouse_type:'BASE',name:'基地仓'}],'/feed-lots':[{lot_id:'lot-old',lot_number:'原批号'},{lot_id:'lot-new',lot_number:'更正批号'}],'/material-issues':[{line_id:'issue-line',revision_id:'issue-v2',lot_id:'lot-new',recipient_group_id:'group',from_warehouse_id:'warehouse'}],'/material-allocations':[{allocation_id:'allocation',revision_id:'allocation-v1',source_issue_line_id:'issue-line',source_binding_revision_id:'issue-v1',lot_id:'lot-old',from_group_id:'group',to_unit_id:'pond',quantity_kg:'20'}],'/material-destination-summary':[]}
  assert(path in rows,'只请求正常库存目录');return{items:rows[path],has_more:false}
 });h.permissions(['inventory.read','inventory.return']);h.f.session.save('directory',{stations:[{station_id:'base',name:'基地',business_timezone:'Asia/Shanghai'}],groups:oldGroupVisible?[{group_id:'group',station_id:'base',name:'管理组'}]:[{group_id:'new-group',station_id:'base',name:'新管理组'}],units:[{unit_id:'pond',station_id:'base',group_id:oldGroupVisible?'group':'new-group',name:'1号塘'}]})
 h.f.session.save('bootstrap',{...h.f.session.load('bootstrap'),business_timezones:{base:'Asia/Shanghai'}})
 return{...h,posts,p:page('feed',h.f),online:value=>{connected=value}}
}
for(const connected of [true,false])test('有库存读取权时从旧分料退料仍冻结原领料版本和批号'+(connected?'并提交':'并可离线保存'),async()=>{
 const h=scene();await h.p.reload();h.p.allocation(pick(0))
 assert.equal(h.p.data.issue.label,h.p.data.allocation.label);assert.ok(h.p.data.issue.label);assert.equal(h.p.data.issue.revision_id,'issue-v1');assert.equal(h.p.data.issue.lot_id,'lot-old');assert.equal(h.p.data.issue.line_id,'issue-line')
 h.p.to(pick(0));h.p.input(input('return_kg','3'));h.p.input(input('occurred_at','2026-10-31T08:00:00+08:00'));h.online(connected)
 await h.p.submit();const row=h.f.queue.list()[0],line=row.payload.lines[0]
 assert.equal(line.return_issue_revision_id,'issue-v1');assert.equal(line.return_allocation_revision_id,'allocation-v1');assert.equal(line.lot_id,'lot-old');assert.equal(line.to_warehouse_id,'warehouse');assert.equal(line.quantity_kg,'3')
 assert.equal(row.state,connected?'SYNCED':'RETRYABLE_ERROR');assert.equal(h.posts.length,connected?1:0)
})

test('旧分料所属组已不在当前目录，退料仍按目标塘与退仓确定基地时区',async()=>{
 const h=scene(false);await h.p.reload();h.p.allocation(pick(0));h.p.to(pick(0))
 assert.equal(h.p.data.recordTimeZone,'Asia/Shanghai');assert.equal(h.p.data.issue.revision_id,'issue-v1');assert.equal(h.p.data.allocation.to_unit_id,'pond')
})
