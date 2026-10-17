const assert=require('node:assert/strict'),test=require('node:test'),fs=require('node:fs'),path=require('node:path')
const {farm,page,offline}=require('./production-page-harness')
const unitId='11111111-1111-4111-8111-12345678abcd',groupId='22222222-2222-4222-8222-87654321dcba',lotId='33333333-3333-4333-8333-333333333333'
const row=(id,extra={})=>({issue_line_id:id,unit_id:unitId,group_id:null,lot_id:lotId,issued_kg:'100.000',used_kg:'0.000',returned_kg:'0.000',unused_kg:'100.000',unallocated_kg:null,...extra})
function catalogs(h,summary){
 h.f.session.save('bootstrap',{...h.f.session.load('bootstrap'),units:[{unit_id:unitId,name:'一号塘'}],groups:[],feed_products:[{product_id:'product',brand:'华海牌',name:'草鱼饲料'}],feed_lots:[]})
 h.f.session.save('directory',{units:[],groups:[{group_id:groupId,name:'一组'}]})
 h.f.feedSources.save({summary,lots:[{lot_id:lotId,product_id:'product',lot_number:'20261016-A'}],issues:[{line_id:'direct',lot_id:lotId}]})
}

test('真实领料摘要用授权名称及品牌饲料批号，完整编号只折叠显示，不改100/0/0/100原量',async()=>{
 const h=farm(()=>{throw offline()}),summary=[row('direct'),row('group',{unit_id:null,group_id:groupId,unallocated_kg:'60.000'})],p=page('feed',h.f);catalogs(h,summary);await p.reload()
 assert.equal(p.data.summary[0].display_recipient,'一号塘');assert.equal(p.data.summary[1].display_recipient,'一组');assert.equal(p.data.summary[0].display_feed_label,'华海牌 / 草鱼饲料 / 批号 20261016-A');assert.equal(p.data.issues[0].label,'华海牌 / 草鱼饲料 / 批号 20261016-A / 原领料 direct')
 for(const [i,original] of summary.entries())for(const [key,value] of Object.entries(original))assert.equal(p.data.summary[i][key],value)
 assert.deepEqual(h.f.feedSources.directory().summary,summary);assert.equal(p.data.summary[0].details_open,false);p.toggleSummary({currentTarget:{dataset:{id:'direct'}}});assert.equal(p.data.summary[0].details_open,true);assert.equal(p.data.summary[1].details_open,false);p.showSources(true);assert.equal(p.data.summary[0].details_open,true);assert.equal(h.f.queue.list().length,0);assert.ok(h.requests.every(x=>x.method==='GET'))
 const wxml=fs.readFileSync(path.join(__dirname,'../miniprogram/pages/feed/index.wxml'),'utf8');assert.match(wxml,/wx:key="issue_line_id"/);assert.match(wxml,/wx:if="\{\{item.details_open\}\}"[^>]*>.*原领料编号：\{\{item.issue_line_id\}\}/);assert.doesNotMatch(wxml,/领料来源 \{\{item.issue_line_id\}\}/)
})

test('未解析名称显示类型与编号末8位；非组null和缺省不显示未分配，真实零值保留',()=>{
 const h=farm(),p=page('feed',h.f),missingUnit='aaaaaaaa-aaaa-4aaa-8aaa-aabbccddeeff',missingGroup='bbbbbbbb-bbbb-4bbb-8bbb-112233445566',missing=row('missing',{unit_id:missingUnit});delete missing.unallocated_kg
 catalogs(h,[row('null'),missing,row('zero',{unit_id:null,group_id:missingGroup,unallocated_kg:0}),row('decimal-zero',{unit_id:null,group_id:groupId,unallocated_kg:'0.000'})]);p.showSources(false)
 assert.equal(p.data.summary[1].display_recipient,'生产单元 编号末8位 ccddeeff');assert.equal(p.data.summary[2].display_recipient,'管理组 编号末8位 33445566');assert.deepEqual(Array.from(p.data.summary,x=>x.show_unallocated),[false,false,true,true]);assert.equal(p.data.summary[2].unallocated_kg,0);assert.equal(p.data.summary[3].unallocated_kg,'0.000')
 const wxml=fs.readFileSync(path.join(__dirname,'../miniprogram/pages/feed/index.wxml'),'utf8');assert.match(wxml,/wx:if="\{\{item.show_unallocated\}\}"/)
})

test('公司切换后摘要不能借用旧公司名称和编号展开状态，离线仍只读本公司缓存',async()=>{
 const h=farm(()=>{throw offline()}),p=page('feed',h.f);catalogs(h,[row('same-line')]);await p.reload();p.toggleSummary({currentTarget:{dataset:{id:'same-line'}}});assert.equal(p.data.summary[0].details_open,true)
 h.f.session.select({}, {organization_id:'company-b',name:'测试公司B'});h.f.session.save('bootstrap',{member:{permissions:['inventory.read']},units:[],groups:[]});h.f.session.save('directory',{units:[],groups:[]});h.f.feedSources.save({summary:[row('same-line')],lots:[]});await p.reload()
 assert.equal(p.data.summary[0].display_recipient,'生产单元 编号末8位 5678abcd');assert.equal(p.data.summary[0].display_feed_label,'批号未加载');assert.equal(p.data.summary[0].details_open,false);assert.equal(p.data.offline,true);assert.equal(h.f.queue.list().length,0)
})

test('领料来源变更的差异保持可见，不改现场汇总数量',()=>{
 const h=farm(),p=page('feed',h.f),summary=row('changed',{source_binding_changed:true,used_kg:'20.000',unused_kg:'80.000'});catalogs(h,[summary]);p.showSources(false)
 assert.equal(p.data.summary[0].source_binding_changed,true);assert.equal(p.data.summary[0].used_kg,'20.000');assert.equal(p.data.summary[0].unused_kg,'80.000')
 const wxml=fs.readFileSync(path.join(__dirname,'../miniprogram/pages/feed/index.wxml'),'utf8');assert.match(wxml,/wx:if="\{\{item.source_binding_changed\}\}"[^>]*>领料批号或去向已变更，请核对原记录/)
})
