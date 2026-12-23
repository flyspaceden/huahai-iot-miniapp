const assert=require('node:assert/strict'),test=require('node:test'),fs=require('node:fs'),path=require('node:path')
const {farm,page,offline}=require('./production-page-harness')
const unitId='11111111-1111-4111-8111-12345678abcd',groupId='22222222-2222-4222-8222-87654321dcba',lotId='33333333-3333-4333-8333-333333333333'
const row=(id,extra={})=>({issue_line_id:id,unit_id:unitId,group_id:null,lot_id:lotId,issued_kg:'100.000',used_kg:'0.000',returned_kg:'0.000',unused_kg:'100.000',unallocated_kg:null,...extra})
const openWhere=p=>p.switchTab({detail:{type:'pick',values:{tab:'where'}}})
function catalogs(h,summary){
 h.f.session.save('bootstrap',{...h.f.session.load('bootstrap'),units:[{unit_id:unitId,name:'一号塘'}],groups:[],feed_products:[{product_id:'product',brand:'华海牌',name:'草鱼饲料'}],feed_lots:[]})
 h.f.session.save('directory',{units:[],groups:[{group_id:groupId,name:'一组'}]})
 h.f.feedSources.save({summary,lots:[{lot_id:lotId,product_id:'product',lot_number:'20261016-A'}],issues:[{line_id:'direct',lot_id:lotId}]})
}

test('真实领料摘要用授权名称及品牌饲料批号，完整编号只折叠显示，不改100/0/0/100原量',async()=>{
 const h=farm(()=>{throw offline()}),summary=[row('direct'),row('group',{unit_id:null,group_id:groupId,unallocated_kg:'60.000'})],p=page('feed',h.f);catalogs(h,summary);await p.reload();await openWhere(p)
 assert.equal(p.data.where.items[0].display_recipient,'一号塘');assert.equal(p.data.where.items[1].display_recipient,'一组');assert.equal(p.data.where.items[0].display_feed_label,'华海牌 / 草鱼饲料 / 批号 20261016-A');assert.equal(p.data.issues[0].label,'华海牌 / 草鱼饲料 / 批号 20261016-A / 原领料 direct')
 for(const [i,original] of summary.entries())for(const [key,value] of Object.entries(original))assert.equal(p.data.where.items[i][key],value)
 assert.deepEqual(h.f.feedSources.directory().summary,summary);assert.equal(p.data.where.items[0].details_open,false);p.toggleSummary({currentTarget:{dataset:{id:'direct'}}});assert.equal(p.data.where.items[0].details_open,true);assert.equal(p.data.where.items[1].details_open,false);await p.reload();assert.equal(p.data.where.items[0].details_open,true);assert.equal(h.f.queue.list().length,0);assert.ok(h.requests.every(x=>x.method==='GET'))
 const wxml=fs.readFileSync(path.join(__dirname,'../miniprogram/pages/feed/index.wxml'),'utf8');assert.match(wxml,/wx:key="issue_line_id"/);assert.match(wxml,/wx:if="\{\{item.details_open\}\}"[^>]*>.*原领料编号：\{\{item.issue_line_id\}\}/);assert.doesNotMatch(wxml,/领料来源 \{\{item.issue_line_id\}\}/)
})

test('未解析名称显示类型与编号末8位；非组null和缺省不显示未分配，真实零值保留',async()=>{
 const h=farm(()=>{throw offline()}),p=page('feed',h.f),missingUnit='aaaaaaaa-aaaa-4aaa-8aaa-aabbccddeeff',missingGroup='bbbbbbbb-bbbb-4bbb-8bbb-112233445566',missing=row('missing',{unit_id:missingUnit});delete missing.unallocated_kg
 catalogs(h,[row('null'),missing,row('zero',{unit_id:null,group_id:missingGroup,unallocated_kg:0}),row('decimal-zero',{unit_id:null,group_id:groupId,unallocated_kg:'0.000'})]);await p.reload();await openWhere(p)
 assert.equal(p.data.where.items[1].display_recipient,'生产单元 编号末8位 ccddeeff');assert.equal(p.data.where.items[2].display_recipient,'管理组 编号末8位 33445566');assert.deepEqual(Array.from(p.data.where.items,x=>x.show_unallocated),[false,false,true,true]);assert.equal(p.data.where.items[2].unallocated_kg,0);assert.equal(p.data.where.items[3].unallocated_kg,'0.000')
 const wxml=fs.readFileSync(path.join(__dirname,'../miniprogram/pages/feed/index.wxml'),'utf8');assert.match(wxml,/wx:if="\{\{item.show_unallocated\}\}"/)
})

test('公司切换后摘要不能借用旧公司名称和编号展开状态，离线仍只读本公司缓存',async()=>{
 const h=farm(()=>{throw offline()}),p=page('feed',h.f);catalogs(h,[row('same-line')]);await p.reload();await openWhere(p);p.toggleSummary({currentTarget:{dataset:{id:'same-line'}}});assert.equal(p.data.where.items[0].details_open,true)
 h.f.session.select({}, {organization_id:'company-b',name:'测试公司B'});h.f.session.save('bootstrap',{member:{permissions:['inventory.read']},units:[],groups:[]});h.f.session.save('directory',{units:[],groups:[]});h.f.feedSources.save({summary:[row('same-line')],lots:[]});await p.reload()
 assert.equal(p.data.where.items[0].display_recipient,'生产单元 编号末8位 5678abcd');assert.equal(p.data.where.items[0].display_feed_label,'批号未加载');assert.equal(p.data.where.items[0].details_open,false);assert.equal(p.data.offline,true);assert.equal(h.f.queue.list().length,0)
})

test('领料来源变更的差异保持可见，不改现场汇总数量',async()=>{
 const h=farm(()=>{throw offline()}),p=page('feed',h.f),summary=row('changed',{source_binding_changed:true,used_kg:'20.000',unused_kg:'80.000'});catalogs(h,[summary]);await p.reload();await openWhere(p)
 assert.equal(p.data.where.items[0].source_binding_changed,true);assert.equal(p.data.where.items[0].used_kg,'20.000');assert.equal(p.data.where.items[0].unused_kg,'80.000')
 const wxml=fs.readFileSync(path.join(__dirname,'../miniprogram/pages/feed/index.wxml'),'utf8');assert.match(wxml,/wx:if="\{\{item.source_binding_changed\}\}"[^>]*>领料批号或去向已变更，请核对原记录/)
})

test('领用去向单独一个标签，一批 10 条；看不到的几条说明白、翻页不漏；筛选不动填写中的领料；第一批留给没网时看',async()=>{
 // 后端第 5～18 条牵涉看不到的塘，整条不给
 const all=Array.from({length:40},(_,i)=>row('line-'+i,{occurred_at:new Date(Date.UTC(2026,11,20)-i*86400000).toISOString()})),hidden=i=>i>=5&&i<=18
 const h=farm(url=>{if(!url.startsWith('/material-destination-summary'))return url.startsWith('/warehouses')?{items:[{warehouse_id:'w',name:'仓'}]}:{items:[]};const q=new URLSearchParams(url.split('?')[1]),from=Number(q.get('offset')),part=all.slice(from,from+Number(q.get('limit')));const items=part.filter(x=>!hidden(all.indexOf(x)));return{items,total:all.length,withheld:part.length-items.length}}),p=page('feed',h.f)
 h.f.session.save('directory',{units:[{unit_id:unitId,name:'一号塘'}],groups:[]})
 await p.reload();assert.ok(!h.requests.some(x=>x.path.startsWith('/material-destination-summary')),'没打开就不读')
 p.from({detail:{value:'0'}});p.setData({note:'填了一半'})
 await openWhere(p);assert.ok(h.requests.some(x=>x.path==='/material-destination-summary?limit=10&offset=0&sort=-occurred_at'))
 for(let i=0;i<5;i++)await p.onReachBottom()
 assert.deepEqual(Array.from(p.data.where.items,x=>x.issue_line_id),all.filter((_,i)=>!hidden(i)).map(x=>x.issue_line_id))
 assert.equal(p.data.withheld,14);assert.equal(p.data.where.foot.text,'已经到底了（共 26 条）')
 await p.changeList({currentTarget:{dataset:{list:'where'}},detail:{type:'pick',values:{unused:'yes',unit_id:unitId}}})
 assert.ok(h.requests.some(x=>x.path==='/material-destination-summary?limit=10&offset=0&sort=-occurred_at&unused=yes&unit_id='+unitId))
 assert.equal(p.data.note,'填了一半');assert.equal(p.data.from.warehouse_id,'w')
 assert.ok(h.f.feedSources.directory().summary.length>0&&h.f.feedSources.directory().summary.length<=50)
})

test('选原领料：最近的在前，写出哪天、领到哪、多少公斤；本机待同步的排最前',async()=>{
 const h=farm(url=>url==='/material-issues'?{items:[{line_id:'old',lot_id:lotId,recipient_unit_id:unitId,quantity_kg:'40',occurred_at:'2026-11-01T02:00:00Z'},{line_id:'new',lot_id:lotId,recipient_unit_id:unitId,quantity_kg:'60',occurred_at:'2026-12-01T02:00:00Z'}]}:{items:[]}),p=page('feed',h.f)
 h.f.session.save('directory',{units:[{unit_id:unitId,name:'一号塘'}],groups:[]});h.f.queue.add({path:'/inventory/documents',payload:{document_type:'ISSUE',lines:[{line_id:'local',lot_id:lotId,recipient_unit_id:unitId,quantity_kg:'5'}]}})
 await p.reload();assert.deepEqual(Array.from(p.data.issues,x=>x.line_id),['local','new','old'])
 assert.match(p.data.issues[1].label,/ \/ 2026-12-01 \/ 一号塘 \/ 60 公斤$/)
})
