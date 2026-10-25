const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs')
const {farm,page,ALL}=require('./production-page-harness')
const click=id=>({currentTarget:{dataset:{id}}})
const full=[...ALL,'photos.read','photos.submit','photos.correct','photos.void']

function add(h,path,{kind='record',state='SYNCED',payload={},result=null,files=[],commandId}={}){
 const item=h.f.queue.add({path,kind,payload,files,...(commandId?{commandId}:{})});h.f.queue.update(item.id,{state,result});return h.f.queue.list().find(row=>row.id===item.id)
}
function rows(h){return[
 {item:add(h,'/production/events',{payload:{event_type:'FEED',note:'原投喂',occurred_at:'2026-10-20T08:30:12.123456+08:00'},result:{record_id:'production-a',review_status:'PENDING'}}),read:['production.read'],url:'/pages/edit/index?id=production-a'},
 {item:add(h,'/production/events',{payload:{event_type:'SUPPLEMENT',count:'20'},result:{record_id:'supplement-a'}}),read:['production.read'],url:'/pages/edit/index?id=supplement-a'},
 {item:add(h,'/inventory/documents',{payload:{document_type:'ISSUE',lines:[{quantity_kg:'12'}]},result:{record_id:'inventory-a'}}),read:['inventory.read'],url:'/pages/edit/index?id=inventory-a'},
 {item:add(h,'/photos',{kind:'photo',result:{photo_id:'remote-photo'},files:[{local_path:'wxfile://already-registered.jpg'}]}),read:['photos.read'],url:'/pages/gallery/detail/index?id=remote-photo'},
 {item:add(h,'/photos',{kind:'photo',state:'RETRYABLE_ERROR',payload:{note:'本机原件'},files:[{local_path:'wxfile://unregistered.jpg'}]}),read:[],local:true},
 {item:add(h,'/records/production-original/corrections',{state:'NEEDS_ATTENTION',payload:{expected_version:2,reason:'原原因',production:{event_type:'OBSERVATION',note:'原生产内容'}}}),read:['production.read'],url:'/pages/edit/index?id=production-original'},
 {item:add(h,'/records/inventory-original/corrections',{state:'RETRYABLE_ERROR',payload:{expected_version:2,reason:'原原因',inventory:{document_type:'RETURN',lines:[]}}}),read:['inventory.read'],url:'/pages/edit/index?id=inventory-original'},
 {item:add(h,'/records/unknown-original/voids',{state:'NEEDS_ATTENTION',payload:{expected_version:2,reason:'原撤销原因'}}),read:['production.read','inventory.read'],url:'/pages/edit/index?id=unknown-original'},
 {item:add(h,'/photos/photo-original/corrections',{state:'NEEDS_ATTENTION',payload:{expected_version:2,reason:'原原因',note:'原照片更正'}}),read:['photos.read'],url:'/pages/gallery/detail/index?id=photo-original'}
]}

test('同步详情按生产、库存、照片分别检查读权；F/S-only仍看本机原件且不读取服务',()=>{
 for(const codes of [[],['production.feed'],['production.supplement'],['production.read'],['inventory.read'],['photos.read'],['production.read','photos.read'],['inventory.read','production.feed'],['production.read','inventory.read'],full]){
  const h=farm(()=>assert.fail('同步卡导航不能读取服务'));h.permissions(codes);const data=rows(h),before=JSON.stringify(h.f.queue.list()),p=page('sync',h.f);p.reload()
  for(const row of data){const allowed=row.read.every(code=>codes.includes(code)),view=p.data.items.find(item=>item.id===row.item.id),count=h.routes.length;assert.equal(!!view.detailLabel,allowed,JSON.stringify({codes,path:row.item.path}));p.openDetail(click(row.item.id));if(allowed)assert.equal(h.routes.at(-1),row.local?'/pages/gallery/detail/index?id='+encodeURIComponent('local:'+row.item.id):row.url);else assert.equal(h.routes.length,count)}
  assert.equal(JSON.stringify(h.f.queue.list()),before);assert.equal(h.requests.length,0)
 }
})

test('只有写权不等于查看权，明确更正body按各自读取权限开放',()=>{
 for(const codes of [['production.feed','production.supplement','records.correct'],['inventory.issue','records.correct'],['photos.correct','photos.void']]){
  const h=farm();h.permissions(codes);const data=rows(h),p=page('sync',h.f);p.reload();assert.equal(p.data.items.filter(item=>item.detailLabel).length,1,'只有本人本机照片仍有入口')
  for(const row of data.filter(row=>!row.local))p.openDetail(click(row.item.id));assert.equal(h.routes.length,0);assert.equal(h.requests.length,0)
 }
})

test('旧record未证明类别或body同时含生产库存时，不凭单项读权猜测类型',()=>{
 for(const codes of [['production.read'],['inventory.read'],['production.read','inventory.read']]){
  const h=farm();h.permissions(codes);const items=[
   add(h,'/records/legacy-correction/corrections',{state:'NEEDS_ATTENTION',payload:{expected_version:1,reason:'旧更正'}}),
   add(h,'/records/legacy-void/voids',{state:'RETRYABLE_ERROR',payload:{expected_version:1,reason:'旧撤销'}}),
   add(h,'/records/ambiguous/corrections',{state:'NEEDS_ATTENTION',payload:{production:{event_type:'FEED'},inventory:{document_type:'ISSUE'}}})
  ],p=page('sync',h.f);p.reload();const expected=codes.length===2
  for(const item of items){assert.equal(!!p.data.items.find(row=>row.id===item.id).detailLabel,expected);const before=h.routes.length;p.openDetail(click(item.id));assert.equal(h.routes.length,before+(expected?1:0))}assert.equal(h.requests.length,0)
 }
})

test('旧画面失去读取权限后点击立即重算并隐藏链接，不能靠旧卡导航',()=>{
 const h=farm();h.permissions(full);const data=rows(h),before=JSON.stringify(h.f.queue.list()),p=page('sync',h.f);p.reload();assert.equal(p.data.items.filter(item=>item.detailLabel).length,data.length)
 h.permissions(['production.feed','production.supplement']);for(const row of data.filter(row=>!row.local))p.openDetail(click(row.item.id))
 assert.equal(h.routes.length,0);assert.equal(p.data.items.filter(item=>item.detailLabel).length,1);assert.equal(JSON.stringify(h.f.queue.list()),before);assert.equal(h.requests.length,0)
 h.permissions(['inventory.read']);const inventory=data.find(row=>row.item.path==='/inventory/documents');p.openDetail(click(inventory.item.id));assert.equal(h.routes.at(-1),inventory.url)
})

test('本机照片登记后旧本机卡不得绕过照片读权，重新获权后按真实回执进入远端照片',()=>{
 const h=farm();h.permissions(['photos.submit']);const item=add(h,'/photos',{kind:'photo',state:'LOCAL_ONLY',payload:{note:'原照片'},files:[{local_path:'wxfile://original.jpg'}]}),p=page('sync',h.f);p.reload();assert.match(p.data.items[0].detailLabel,/本机/)
 h.f.queue.update(item.id,{state:'SYNCED',result:{photo_id:'confirmed-photo'}});const frozen=JSON.stringify(h.f.queue.list());p.openDetail(click(item.id));assert.equal(h.routes.length,0);assert.equal(p.data.items[0].detailLabel,'');assert.equal(JSON.stringify(h.f.queue.list()),frozen)
 h.permissions(['photos.read']);p.openDetail(click(item.id));assert.equal(h.routes.at(-1),'/pages/gallery/detail/index?id=confirmed-photo');assert.equal(h.requests.length,0)
})

test('切公司或切用户后旧卡不能进入旧详情，即使新范围碰巧有相同队列ID',()=>{
 for(const actor of ['company','user']){
  const h=farm();h.permissions(full);const original=add(h,'/production/events',{result:{record_id:'old-record'}}),p=page('sync',h.f);p.reload()
  if(actor==='user'){h.f.session.login({user:{user_id:'another-user'},access_token:'new-token'});h.f.session.select({}, {organization_id:'company-a',name:'同公司另一人'})}else h.f.session.select({}, {organization_id:'company-b',name:'另一公司'})
  h.permissions(full);add(h,'/production/events',{commandId:original.id,result:{record_id:'new-record'}});const queue=JSON.stringify(h.f.queue.list());p.openDetail(click(original.id));assert.equal(h.routes.length,0);assert.equal(p.data.items[0].result.record_id,'new-record');assert.equal(JSON.stringify(h.f.queue.list()),queue);assert.equal(h.requests.length,0)
 }
})

test('同用户公司刷新会话后仍按当前读权判断，旧token的显示不充当授权',()=>{
 const h=farm();h.permissions(full);const item=add(h,'/production/events',{result:{record_id:'production-record'}}),p=page('sync',h.f);p.reload()
 h.f.session.select({access_token:'refreshed-token'}, {organization_id:'company-a',name:'同公司'});h.permissions(['production.feed']);p.openDetail(click(item.id));assert.equal(h.routes.length,0);assert.equal(p.data.items[0].detailLabel,'');assert.equal(h.requests.length,0)
})

test('权限过滤不放宽原固定路径、已确认回执及ID验证，原摘要和精确内容保留',()=>{
 const h=farm();h.permissions(full);const invalid=[
  add(h,'/production/events',{state:'RETRYABLE_ERROR',payload:{record_id:'unconfirmed-record',count:'0',occurred_at:'2026-10-20T08:30:12.123456+08:00'},result:{record_id:'unconfirmed-record'}}),
  add(h,'/photos',{kind:'photo',result:{photo_id:'../foreign?x=1'}}),
  add(h,'/evil/record/corrections',{result:{record_id:'foreign'}}),
  add(h,'/records/id/corrections?redirect=other',{state:'NEEDS_ATTENTION'}),
  add(h,'/photos',{kind:'photo',state:'RETRYABLE_ERROR',files:[]})
 ],before=JSON.stringify(h.f.queue.list()),p=page('sync',h.f);p.reload()
 for(const item of invalid){assert.equal(p.data.items.find(row=>row.id===item.id).detailLabel,'');p.openDetail(click(item.id))}
 const row=p.data.items.find(item=>item.id===invalid[0].id);assert.equal(row.quantityLabel,'实际数量 0');assert.equal(row.payload.occurred_at,'2026-10-20T08:30:12.123456+08:00');assert.equal(JSON.stringify(h.f.queue.list()),before);assert.equal(h.routes.length,0);assert.equal(h.requests.length,0)
})

test('投喂同步卡逐行显示原实际数量，零保留、缺项待核对，不合计或借用领料总量',()=>{
 const h=farm();h.permissions(['production.feed']);const cases=[
  {payload:{event_type:'FEED',feeds:[{quantity_kg:'2',source_quantity_kg:'60'}]},label:'实际投喂 2 公斤'},
  {payload:{event_type:'FEED',feeds:[{quantity_kg:'0.1'},{quantity_kg:'0.2'}]},label:'实际投喂 0.1 公斤、0.2 公斤'},
  {payload:{event_type:'FEED',feeds:[{quantity_kg:0},{quantity_kg:'0'},{source_quantity_kg:'100'},{quantity_kg:null},{quantity_kg:''},{quantity_kg:' '}]},label:'实际投喂 0 公斤、0 公斤、数量待核对、数量待核对、数量待核对、数量待核对'},
  {payload:{event_type:'FEED',feeds:[]},label:'实际投喂量待核对'},
  {payload:{event_type:'FEED',source_quantity_kg:'80'},label:'实际投喂量待核对'},
  {payload:{event_type:'SUPPLEMENT',count:'20',feeds:[{quantity_kg:'999'}]},label:'实际数量 20'}
 ];for(const row of cases)row.item=add(h,'/production/events',{payload:row.payload,result:{record_id:'saved-record'}})
 const original=JSON.stringify(h.f.queue.list()),p=page('sync',h.f);p.reload();for(const row of cases)assert.equal(p.data.items.find(item=>item.id===row.item.id).quantityLabel,row.label)
 assert.equal(JSON.stringify(h.f.queue.list()),original);assert.equal(h.requests.length,0);assert.equal(h.routes.length,0)
})

test('分料按固定path显示中文动作和逐行原量，feed与sync只归纳齐全一致的records状态',()=>{
 let identity=0;const posted=review_status=>({record_id:'allocation-record-'+(++identity),revision:1,effect_status:'POSTED',review_status}),h=farm();h.permissions(['allocations.create'])
 const cases=[
  {lines:[{quantity_kg:'12'},{quantity_kg:'8'}],records:[posted('PENDING'),posted('PENDING')],quantity:'实际分料 明细1：12 公斤；明细2：8 公斤',effect:'已生效',review:'待事后复核'},
  {lines:[{quantity_kg:'2'}],records:[posted('EXEMPT')],quantity:'实际分料 2 公斤',effect:'已生效',review:'免复核'},
  {lines:[{quantity_kg:0}],records:[posted('VERIFIED')],quantity:'实际分料 0 公斤',effect:'已生效',review:'已复核'},
  {lines:[{quantity_kg:'0'},{}],records:[posted('PENDING'),posted('PENDING')],quantity:'实际分料 明细1：0 公斤；明细2：数量待核对',effect:'已生效',review:'待事后复核'},
  {lines:[null],records:[posted('PENDING')],quantity:'实际分料 数量待核对',effect:'已生效',review:'待事后复核'},
  {lines:[{quantity_kg:'12'},{quantity_kg:'8'}],records:[posted('PENDING'),posted('EXEMPT')],effect:'已生效',review:'复核状态待核实'},
  {lines:[{},{}],records:[posted('PENDING'),{record_id:'without-effect',revision:1,review_status:'PENDING'}],effect:'生效状态待核实',review:'待事后复核'},
  {lines:[{}],records:[{}],effect:'生效状态待核实',review:'复核状态待核实'},
  {lines:[{},{}],records:[posted('PENDING')],effect:'生效状态待核实',review:'复核状态待核实'},
  {lines:[],records:[],quantity:'实际分料量待核对',effect:'生效状态待核实',review:'复核状态待核实'},
  {lines:[{}],records:null,effect:'生效状态待核实',review:'复核状态待核实'}
 ]
 for(const change of [{record_id:undefined},{record_id:null},{record_id:''},{record_id:' '},{record_id:7},{revision:undefined},{revision:0},{revision:-1},{revision:1.5},{revision:'1'},{revision:Number.MAX_SAFE_INTEGER+1}])cases.push({lines:[{quantity_kg:'1'}],records:[{...posted('PENDING'),...change}],effect:'生效状态待核实',review:'复核状态待核实'})
 for(const status of ['__proto__','constructor','toString'])cases.push({lines:[{quantity_kg:'1'}],records:[posted(status)],effect:'已生效',review:'复核状态待核实'})
 for(const row of cases)row.item=add(h,'/material-allocations',{payload:{allocations:row.lines,issue_quantity_kg:'20',source_quantity_kg:'20',occurred_at:'2026-10-25T18:43:23.557000+00:00'},result:{records:row.records,review_status:'VERIFIED'}})
 const before=JSON.stringify(h.f.queue.list()),sync=page('sync',h.f),feed=page('feed',h.f);sync.reload()
 for(const row of cases){const view=sync.data.items.find(item=>item.id===row.item.id),summary=view.allocationView;assert.equal(summary.name,'分给各塘');assert.equal(summary.effectText,row.effect);assert.equal(summary.reviewText,row.review);if(row.quantity)assert.equal(view.quantityLabel,row.quantity);assert.equal(view.detailLabel,'');feed.showPending(row.item);assert.equal(feed.data.pendingOperationName,'分给各塘');assert.equal(feed.data.pendingQuantityText,view.quantityLabel);assert.equal(feed.data.success,'已记录，'+row.effect+'，'+row.review);sync.openDetail(click(row.item.id))}
 const wrong=add(h,'/material-allocations?other=1',{payload:{allocations:[{quantity_kg:'999'}]},result:{records:[posted('PENDING')]}});sync.reload();assert.equal(sync.data.items.find(item=>item.id===wrong.id).allocationView,null)
 assert.equal(JSON.stringify(h.f.queue.list().filter(item=>item.id!==wrong.id)),before);assert.equal(h.requests.length,0);assert.equal(h.routes.length,0)
 const xml=fs.readFileSync(require.resolve('../miniprogram/pages/feed/index.wxml'),'utf8'),css=fs.readFileSync(require.resolve('../miniprogram/pages/feed/index.wxss'),'utf8');assert.match(xml,/class="picker source-picker">\{\{selectedSource.label/);assert.match(css,/\.feed-page \.picker\.source-picker\{word-break:normal;overflow-wrap:break-word\}/)
})
