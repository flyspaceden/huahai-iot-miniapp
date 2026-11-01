const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs')
const {farm,page,deferred,failure}=require('./production-page-harness')
const unit={unit_id:'pond-a',station_id:'base-a',name:'一号塘'}
const inventoryPermissions=['inventory.read','inventory.purchase','inventory.transfer','inventory.issue','inventory.return','allocations.create']
const inventoryPaths=['/warehouses','/feed-lots','/material-issues','/material-allocations','/material-destination-summary']
const click=()=>({currentTarget:{dataset:{}}})

function homeEntry(codes,selected=null){
 const permissions=Object.fromEntries(codes.map(code=>[code,true])),xml=fs.readFileSync(require.resolve('../miniprogram/pages/home/index.wxml'),'utf8')
 const buttons=[...xml.matchAll(/<button\b([^>]*?)>([\s\S]*?)<\/button>/g)],stock=buttons.find(([,attrs,body])=>attrs.includes('data-url="/pages/feed/index"')&&body.includes('饲料与领用')),feeding=buttons.find(([,attrs,body])=>attrs.includes('wx:elif=')&&body.includes('记投喂'))
 assert(stock);assert(feeding)
 const value=attrs=>attrs.match(/wx:(?:if|elif)="\{\{([^}]+)\}\}"/)[1],evaluate=expression=>Function('permissions','unit','return ('+expression+')')(permissions,selected)
 if(evaluate(value(stock[1])))return'/pages/feed/index'
 if(!evaluate(value(feeding[1])))return null
 return evaluate(feeding[1].match(/data-url="\{\{([^}]+)\}\}"/)[1])
}

test('首页权限矩阵：只有投喂职责直达作业，有任一库存职责仍保留原入口',()=>{
 assert.equal(homeEntry(['production.feed'],unit),'/pages/daily/index?type=FEED');assert.equal(homeEntry(['production.feed']),'/pages/daily/context/index')
 assert.equal(homeEntry([]),null);assert.equal(homeEntry(['production.supplement'],unit),null)
 for(const code of inventoryPermissions){assert.equal(homeEntry([code],unit),'/pages/feed/index');assert.equal(homeEntry([code,'production.feed'],unit),'/pages/feed/index')}
 assert.equal(homeEntry(['production.feed','production.supplement'],unit),'/pages/daily/index?type=FEED')
})

test('首页记一笔在S/F或多动作无当前塘时直接切生产tab，有塘保留原作业类型选择',()=>{
 const xml=fs.readFileSync(require.resolve('../miniprogram/pages/home/index.wxml'),'utf8'),attrs=[...xml.matchAll(/<button\b([^>]*?)>([\s\S]*?)<\/button>/g)].find(([,attributes,body])=>attributes.includes('class="quick-card record-card"')&&body.includes('记一笔'))[1]
 assert.match(attrs,/wx:if="\{\{canRecord\}\}"/);assert.match(attrs,/bindtap="go"/)
 const expression=attrs.match(/data-url="\{\{([^}]+)\}\}"/)[1],destination=Function('unit','return '+expression)
 for(const codes of [['production.supplement'],['production.feed'],['production.supplement','production.feed','production.observation']])for(const selected of [null,unit]){
  const h=farm(()=>assert.fail('入口不应读取其他资料'));h.permissions(codes);if(selected)h.f.setUnit(selected)
  const p=page('home',h.f),url=destination(h.f.selectedUnit());p.go({currentTarget:{dataset:{url}}})
  assert.deepEqual(h.routes,[selected?'/pages/daily/index':'/pages/daily/context/index']);assert.equal(h.requests.length,0);assert.equal(h.f.queue.list().length,0);assert.ok(!url.includes('type='))
 }
})

test('旧饲料深链在任何库存请求前导向投喂，有塘直达、无塘先选塘，不触发403封锁',async()=>{
 for(const selected of [null,unit]){
  const h=farm(()=>{throw failure('PERMISSION_DENIED',403)});h.permissions(['production.feed']);if(selected)h.f.setUnit(selected)
  const p=page('feed',h.f);await p.onShow()
  assert.equal(h.requests.length,0);assert.equal(h.routes.at(-1),selected?'/pages/daily/index?type=FEED':'/pages/daily/context/index');assert.equal(p.data.loading,false);assert.equal(p.data.modes.length,0)
  assert.equal(h.f.permissions()['production.feed'],true);assert.equal(h.f.session.load('authorization-blocked',false),false);assert.equal(h.f.queue.list().length,0)
 }
})

test('纯投喂深链重复加载和连续点击只导航一次，正常离页后可再次进入',async()=>{
 const h=farm(()=>assert.fail('纯投喂不应读取库存'));h.permissions(['production.feed']);h.f.setUnit(unit);const p=page('feed',h.f)
 await Promise.all([p.reload(),p.reload()]);p.feed(click());p.feed(click());assert.equal(h.routes.length,1);assert.equal(h.requests.length,0)
 p.onHide();await p.onShow();assert.equal(h.routes.length,2);assert.equal(h.routes[1],'/pages/daily/index?type=FEED')
})

test('纯投喂深链替换旧页面避免返回循环，选塘仍走tab；导航失败可重试且旧公司失败不覆盖新页',async()=>{
 const h=farm(()=>assert.fail('不能读取无权库存'));h.permissions(['production.feed']);h.f.setUnit(unit)
 const redirects=[],p=page('feed',h.f,{redirectTo:options=>redirects.push(options)})
 await p.reload();assert.equal(redirects.length,1);assert.equal(redirects[0].url,'/pages/daily/index?type=FEED');assert.equal(h.routes.length,0)
 redirects[0].fail();assert.match(p.data.error,/入口未打开/);await p.reload();assert.equal(redirects.length,2)
 h.f.session.select({}, {organization_id:'company-b',name:'公司B'});h.permissions(['production.feed']);await p.reload();assert.equal(h.routes.at(-1),'/pages/daily/context/index');const visible=JSON.stringify(p.data)
 redirects[1].fail();assert.equal(JSON.stringify(p.data),visible);assert.equal(redirects.length,2)
})

test('旧库存待处理命令只去同步核对，原索引、body和全部队列状态保持不变',async()=>{
 for(const state of ['LOCAL_ONLY','WAITING_DEPENDENCY','SUBMITTING','RETRYABLE_ERROR','NEEDS_ATTENTION'])for(const path of ['/inventory/documents','/material-allocations']){
  const h=farm(()=>assert.fail('不能读取无权库存'));h.permissions(['production.feed']);h.f.setUnit(unit)
  const q=h.f.queue.add({path,payload:path==='/inventory/documents'?{document_type:'ISSUE',note:'原未知领料',lines:[{quantity_kg:'12'}]}:{note:'原未知分料',allocations:[{quantity_kg:'12'}]}});h.f.queue.update(q.id,{state,attempted:state!=='LOCAL_ONLY',reason_code:'原错误',error:'原命令待核对'});h.f.session.save('inventory-command',q.id)
  const before=JSON.stringify(h.f.queue.list()),p=page('feed',h.f);await p.reload();p.feed();assert.equal(h.routes.length,1);assert.equal(h.routes[0],'/pages/sync/index');assert.equal(p.data.pendingCommandId,q.id);assert.equal(h.f.session.load('inventory-command'),q.id);assert.equal(JSON.stringify(h.f.queue.list()),before);assert.equal(h.requests.length,0)
 }
})

test('库存索引缺失仍识别原待处理行，不把已同步历史或生产命令当库存锁',async()=>{
 const h=farm(()=>assert.fail('纯投喂不应请求库存'));h.permissions(['production.feed']);h.f.setUnit(unit)
 const original=h.f.queue.add({path:'/material-allocations',payload:{allocations:[]}}),p=page('feed',h.f);await p.reload();assert.equal(h.routes.at(-1),'/pages/sync/index');assert.equal(p.data.pendingCommandId,original.id)
 h.f.queue.update(original.id,{state:'SYNCED',result:{records:[]}});h.f.queue.add({path:'/production/events',payload:{event_type:'FEED'}})
 p.onHide();await p.reload();assert.equal(h.routes.at(-1),'/pages/daily/index?type=FEED');assert.equal(h.f.queue.list().length,2);assert.equal(h.requests.length,0)
})

test('有库存读权时分料用必要来源、其余保原五项目录，原草稿和待同步状态不被纯投喂分支接管',async()=>{
 for(const code of inventoryPermissions){
  const h=farm(path=>{if(!path.startsWith('/inventory/operation-options?'))return{items:[],has_more:false};const url=new URL('https://test.invalid'+path);return{operation:url.searchParams.get('operation'),kind:url.searchParams.get('kind'),items:[],has_more:false,next_cursor:null}});h.permissions(['production.feed',code,'inventory.read']);h.f.setUnit(unit)
  const q=h.f.queue.add({path:'/inventory/documents',payload:{document_type:'ISSUE',lines:[]}});h.f.session.save('inventory-command',q.id)
  const p=page('feed',h.f);p.setData({note:'未保存的库存说明',from:{warehouse_id:'warehouse-a'},return_kg:'3'});await p.reload()
  assert.deepEqual(h.requests.map(row=>row.path),code==='allocations.create'?['/inventory/operation-options?operation=ALLOCATE&kind=sources&limit=200','/inventory/operation-options?operation=ALLOCATE&kind=units&limit=200']:inventoryPaths);assert.equal(h.routes.length,0);assert.equal(p.data.pendingCommandId,q.id);assert.equal(p.data.note,'未保存的库存说明');assert.equal(p.data.from.warehouse_id,'warehouse-a');assert.equal(p.data.return_kg,'3')
  assert.equal(h.f.session.load('inventory-command'),q.id);assert.equal(h.f.permissions()[code],true)
 }
})

test('同公司改成纯投喂后旧库存回包不能重现或覆盖库存缓存',async()=>{
 const held=deferred(),h=farm(path=>path==='/warehouses'?held.promise:{items:[],has_more:false});h.permissions(['production.feed','inventory.read']);h.f.setUnit(unit)
 h.f.feedSources.save({warehouses:[{warehouse_id:'cached',name:'原缓存仓库'}]});const cached=JSON.stringify(h.f.session.load('feed-directory:v1')),p=page('feed',h.f),old=p.reload()
 h.permissions(['production.feed']);await p.reload();held.resolve({items:[{warehouse_id:'late',name:'迟到库存'}],has_more:false});await old
 assert.equal(h.routes.at(-1),'/pages/daily/index?type=FEED');assert.equal(p.data.warehouses.length,0);assert.equal(p.data.summary.length,0);assert.equal(JSON.stringify(h.f.session.load('feed-directory:v1')),cached);assert.equal(h.requests.length,5)
})

test('切公司后迟到的旧库存结果不能改新公司入口、状态、缓存或队列',async()=>{
 const held=deferred(),h=farm(path=>path==='/warehouses'?held.promise:{items:[],has_more:false});h.permissions(['production.feed','inventory.read']);h.f.setUnit(unit)
 const p=page('feed',h.f),old=p.reload();h.f.session.select({}, {organization_id:'company-b',name:'另一公司'});h.permissions(['production.feed']);h.f.setUnit({...unit,unit_id:'pond-b'})
 const q=h.f.queue.add({path:'/inventory/documents',payload:{document_type:'RETURN',lines:[]}});h.f.session.save('inventory-command',q.id);const queue=JSON.stringify(h.f.queue.list());await p.reload();const visible=JSON.stringify(p.data)
 held.resolve({items:[{warehouse_id:'old-a',name:'旧公司仓库'}],has_more:false});await old
 assert.equal(h.routes.at(-1),'/pages/sync/index');assert.equal(JSON.stringify(p.data),visible);assert.equal(h.f.session.load('feed-directory:v1',null),null);assert.equal(JSON.stringify(h.f.queue.list()),queue);assert.equal(p.data.pendingCommandId,q.id)
})

test('旧公司库存命令不会阻挡新公司投喂，未获投喂权也不能借原按钮进入作业',async()=>{
 const h=farm(()=>({items:[],has_more:false}));h.permissions(['production.feed']);h.f.queue.add({path:'/inventory/documents',payload:{document_type:'ISSUE',lines:[]}})
 h.f.session.select({}, {organization_id:'company-b',name:'公司B'});h.permissions(['production.feed']);const p=page('feed',h.f);await p.reload();assert.equal(h.routes.at(-1),'/pages/daily/context/index');assert.equal(h.f.queue.list().length,0)
 h.permissions([]);const count=h.routes.length;p.feed();assert.equal(h.routes.length,count);assert.match(p.data.error,/没有这项操作权限/);assert.equal(h.requests.length,0)
})
