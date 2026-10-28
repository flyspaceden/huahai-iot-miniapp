const assert=require('node:assert/strict'),test=require('node:test'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm')
const {farm,page,offline}=require('./production-page-harness')
const root=path.resolve(__dirname,'../miniprogram')
const cases={
 'daily/context':{stationChoice:['stationChoices','name','stationIndex',{disabled:'{{choosing}}'}],groupChoice:['groupChoices','name','groupIndex',{disabled:'{{choosing}}'}]},
 home:{weatherBase:['weatherStations','name','weatherStationIndex',{'wx:if':'{{weatherStations.length}}'}]},
 daily:{
  type:['types','name'],basis:['bases','name'],species:['species','name',null,{'wx:if':"{{form.event_type==='STOCK'}}"}],batch:['batches','label',null,{'wx:if':"{{form.event_type==='SUPPLEMENT'}}",disabled:'{{saving || loading || batchLoading || batchRestricted}}'}],cycle:['cycles','label','cycleIndex',{'wx:if':"{{form.event_type==='SUPPLEMENT'}}",disabled:'{{saving || loading}}'}],
  alertStage:['alertStageOptions','stage_name','alertStageIndex',{disabled:'{{saving || loading || alertStageLoading}}'}],target:['units','name'],feed:['issues','label',null,{'wx:if':'{{issues.length}}',disabled:'{{saving || loading || feedSourcesRestricted}}'}],template:['templates','name',null,{'wx:if':'{{templates.length}}'}]
 },
 feed:{mode:['modes','name'],from:['narrowOptions?fromWarehouses:warehouses','name',null,{disabled:'{{loading || saving}}'}],to:['narrowOptions?toWarehouses:warehouses','name',null,{disabled:'{{loading || saving}}'}],group:['groups',"{{narrowOptions?'label':'name'}}",null,{disabled:'{{loading || saving}}'}],recipient:['units',"{{narrowOptions?'label':'name'}}",null,{disabled:'{{loading || saving}}'}],issue:['issues','label',null,{disabled:'{{loading || saving}}'}],allocation:['allocations','label',null,{'wx:if':'{{!narrowOptions}}',disabled:'{{loading || saving}}'}],target:['units',"{{narrowOptions?'label':'name'}}",null,{disabled:'{{loading || saving}}'}],lot:['lots','label',null,{disabled:'{{loading || saving}}'}],operationSource:['operationSources','label','sourceIndex',{disabled:'{{loading || saving || !operationReady}}'}]},
 pondStandards:{
  entrySpecies:['speciesOptions','name','item.speciesIndex',{'wx:if':"{{canManage && item.origin==='MANUAL'}}",'data-index':'{{index}}',disabled:'{{loading || saving || pending || rulesPending}}'}],
  stage:['item.stageOptions','stage_name','item.stageIndex',{'data-index':'{{index}}',disabled:'{{!canManage || loading || saving || pending || rulesPending}}'}],
  manualSpecies:['speciesOptions','name',null,{disabled:'{{saving || pending || rulesPending}}'}],manualStage:['manualStages','stage_name',null,{disabled:'{{saving || pending || rulesPending}}'}],
  severity:['severities','name',null,{'data-index':'{{index}}',disabled:'{{!canRules || saving || pending || rulesPending}}'}],addRule:['metricOptions','label',null,{disabled:'{{loading || saving || pending || rulesPending}}'}],policy:['policies','name',null,{disabled:'{{saving || pending || rulesPending}}'}]
 },
 gallery:{category:['categories','name','categoryIndex'],photoUnit:['unitOptions','name','unitIndex']},
 'gallery/detail':{
  photoCategory:['photoCategories','name','categoryIndex',{'wx:if':'{{canCorrect}}',disabled:'{{busy || loading || pendingCommandId || draftConflict}}'}],assignmentUnit:['units','pickerLabel','assignmentUnitIndex',{disabled:'{{busy || loading || pendingCommandId || draftConflict}}'}],
  assignmentCycle:['cycles || []','label','assignmentCycleIndex',{'wx:if':'{{assignmentUnit && (assignmentHasTime || assignmentCycle)}}',disabled:'{{busy || loading || pendingCommandId || draftConflict || !assignmentHasTime || !cycles}}'}],coordinateSystem:['coordinateSystems','name','coordinateSystemIndex',{disabled:'{{busy || loading || pendingCommandId || draftConflict}}'}]
 },
 'unitGallery/day':{dateFilter:['dateOptions','name','dateIndex'],photoUnit:['unitOptions','name','unitIndex']},
 'company/species':{species:['speciesOptions','name',null,{disabled:'{{!!selectedId || saving || pending}}'}],addMetric:['metricOptions','label',null,{disabled:'{{saving || pending}}'}]}
}
const currentValues={
 home:{weatherBase:'weatherStationId?weatherStationIndex:-1'},
 daily:{type:'typeIndex',basis:"form.measurement_basis==='REPORTED'?0:form.measurement_basis==='ESTIMATED'?1:form.measurement_basis==='MEASURED'?2:-1",species:'speciesIndex',batch:'batchIndex',template:'templateIndex',alertStage:'form.alert_standard_id && alertStageOptions[alertStageIndex] && alertStageOptions[alertStageIndex].standard_id===form.alert_standard_id?alertStageIndex:-1'},
 feed:{mode:'modeIndex',from:'fromIndex',to:'toIndex',group:'groupIndex',recipient:'recipientIndex',issue:'issueIndex',allocation:'allocationIndex'},
 pondStandards:{entrySpecies:'speciesOptions[item.speciesIndex] && speciesOptions[item.speciesIndex].species_id===item.species_id?item.speciesIndex:-1',stage:'item.stageOptions[item.stageIndex] && item.stageOptions[item.stageIndex].standard_id===item.standard_id?item.stageIndex:-1',manualSpecies:'manualSpeciesIndex',manualStage:'manualStageIndex',severity:"item.severity==='WARNING'?0:item.severity==='CRITICAL'?1:-1",policy:"policyMode==='ALL_AUTHORIZED'?0:policyMode==='DISABLED'?1:-1"},
 'gallery/detail':{photoCategory:'photoCategories[categoryIndex] && photoCategories[categoryIndex].code===category?categoryIndex:-1',coordinateSystem:'coordinateSystems[coordinateSystemIndex] && coordinateSystems[coordinateSystemIndex].code===coordinateSystemDraft?coordinateSystemIndex:-1',assignmentUnit:'assignmentUnit && units[assignmentUnitIndex] && units[assignmentUnitIndex].unit_id===assignmentUnit.unit_id?assignmentUnitIndex:-1',assignmentCycle:'assignmentCycle && cycles[assignmentCycleIndex] && cycles[assignmentCycleIndex].cycle_id===assignmentCycle.cycle_id?assignmentCycleIndex:-1'},
 'company/species':{species:'formSpeciesIndex'}
}
for(const [route,handlers] of Object.entries(currentValues))for(const [handler,value] of Object.entries(handlers))cases[route][handler][2]=value
function attributes(tag){return Object.fromEntries([...tag.matchAll(/([\w:-]+)="([^"]*)"/g)].map(([,name,value])=>[name,value]))}
for(const [route,expected] of Object.entries(cases))test(route+' 大字号选择保留原选项、索引、条件和回调',()=>{
 const folder=path.join(root,'pages',route),html=fs.readFileSync(path.join(folder,'index.wxml'),'utf8'),config=JSON.parse(fs.readFileSync(path.join(folder,'index.json'),'utf8'))
 assert.equal(config.usingComponents['large-selector'],'/components/large-selector/index')
 assert(!/<picker\b/.test(html),'此页普通列表不再打开系统小字滚轮')
 const tags=html.match(/<large-selector\b(?:"[^"]*"|[^">])*>/g)||[]
 assert.equal(tags.length,Object.keys(expected).length);assert.equal((html.match(/<\/large-selector>/g)||[]).length,tags.length)
 const seen=new Set()
 for(const tag of tags){const attrs=attributes(tag),handler=attrs.bindchange,entry=expected[handler];assert(entry,'未知选择回调 '+handler);assert(!seen.has(handler));seen.add(handler)
  const [range,key,value,extra={}]=entry;assert.match(attrs.title,/[\u4e00-\u9fff]/);assert.notEqual(attrs.title,'选择选项')
  assert.deepEqual(attrs,{range:'{{'+range+'}}','range-key':key,...(value?{value:'{{'+value+'}}'}:{}),bindchange:handler,...extra,title:attrs.title})
 }
})

test('全部39处普通选择均覆盖，页面未遗留原生普通selector',()=>{
 assert.equal(Object.values(cases).reduce((count,entries)=>count+Object.keys(entries).length,0),39)
 const visit=folder=>{for(const entry of fs.readdirSync(folder,{withFileTypes:true})){const file=path.join(folder,entry.name);if(entry.isDirectory())visit(file);else if(entry.name.endsWith('.wxml'))for(const tag of fs.readFileSync(file,'utf8').match(/<picker\b(?:"[^"]*"|[^">])*>/g)||[]){assert.match(attributes(tag).mode||'',/^(date|time|multiSelector)$/,'遗留普通selector '+path.relative(root,file))}}}
 visit(path.join(root,'pages'))
 const config=JSON.parse(fs.readFileSync(path.join(root,'app.json'),'utf8'));assert(!config.usingComponents||!config.usingComponents['large-selector'],'选择框仅由实际使用页局部注册')
})

test('窄RETURN只读原仓且只选择一次原来源，旧分料选择器仍受原分支保护',()=>{
 const html=fs.readFileSync(path.join(root,'pages/feed/index.wxml'),'utf8');assert.match(html,/<view wx:if="\{\{narrowOptions && mode==='RETURN'\}\}"[^>]*>[\s\S]*?<large-selector wx:else range="\{\{narrowOptions\?toWarehouses:warehouses\}\}"/);assert.match(html,/<block wx:if="\{\{narrowOptions\}\}">[\s\S]*?bindchange="operationSource"[\s\S]*?<block wx:else><label/)
})

function selector(properties){
 const filename=path.join(root,'components/large-selector/index.js'),h=farm();let definition
 vm.runInNewContext(fs.readFileSync(filename,'utf8'),{Component:value=>{definition=value},require:()=>h.f},{filename})
 const events=[],c={...definition.methods,properties:{range:[],rangeKey:'',value:-1,disabled:false,...properties},data:structuredClone(definition.data),setData(value){Object.assign(this.data,value)},triggerEvent(name,detail){events.push({name,detail})}}
 definition.lifetimes.attached.call(c)
 return {c,events,detach:()=>definition.lifetimes.detached.call(c)}
}
test('添加类列表没有当前项；取消、空列表和禁用不触发业务写入',()=>{
 const s=selector({range:[{name:'估算'},{name:'实测'}],rangeKey:'name'});assert.equal(s.c.data.currentIndex,-1);assert.equal(s.c.data.currentLabel,'');assert.equal(s.events.length,0)
 s.c.open();s.c.close();assert.equal(s.events.length,0);s.c.properties.disabled=true;s.c.open();assert.equal(s.c.data.visible,false);assert.equal(s.events.length,0);s.detach()
 const empty=selector({range:[],value:0});empty.c.open();empty.c.choose({currentTarget:{dataset:{index:0,ticket:empty.c.data.ticket}}});assert.equal(empty.c.data.currentIndex,-1);assert.equal(empty.events.length,0);empty.detach()
})
test('照片等已有选中索引保持，明确点击才给原回调传detail.value数字索引',()=>{
 const s=selector({range:[{name:'普通照片'},{name:'死亡照片'}],rangeKey:'name',value:1});assert.equal(s.c.data.currentIndex,1);s.c.open();assert.equal(s.events.length,0);s.c.choose({currentTarget:{dataset:{index:1,ticket:s.c.data.ticket}}});assert.equal(s.events.length,1);assert.equal(s.events[0].name,'change');assert.equal(s.events[0].detail.value,1);s.detach()
})
function selectedValue(route,handler,data){
 const html=fs.readFileSync(path.join(root,'pages',route,'index.wxml'),'utf8'),tag=(html.match(/<large-selector\b(?:"[^"]*"|[^">])*>/g)||[]).find(value=>attributes(value).bindchange===handler),value=attributes(tag).value
 return value===undefined?-1:Function('data','with(data){return ('+value.slice(2,-2)+')}')(data)
}
test('数量依据选非首项再打开，当前项跟随实际业务值而不是默认0',()=>{
 const h=farm(),p=page('daily',h.f);p.basis({detail:{value:2}});assert.equal(p.data.form.measurement_basis,'MEASURED')
 const s=selector({range:p.data.bases,rangeKey:'name',value:selectedValue('daily','basis',p.data)});s.c.open();assert.equal(s.c.data.currentIndex,2);assert.equal(s.c.data.currentLabel,'实测');assert.equal(s.events.length,0);s.detach()
})
function assertCurrent(route,handler,data,range,key,index){
 const s=selector({range,rangeKey:key,value:selectedValue(route,handler,data)});s.c.open();assert.equal(s.c.data.currentIndex,index,route+' '+handler);assert.equal(s.events.length,0);s.detach()
}
test('生产类型、物种、原批次和模板按实际code/ID定位，离线草稿恢复和目录改序不认错项',async()=>{
 const unit={unit_id:'pond-a',station_id:'base-a',name:'一号塘'},species=[{species_id:'a',name:'甲'},{species_id:'b',name:'乙'}],batches=[{batch_id:'ba',batch_code:'甲批'},{batch_id:'bb',batch_code:'乙批'}],templates=[{template_id:'ta',name:'甲模板',status:'ACTIVE',current_version:1},{template_id:'tb',name:'乙模板',status:'ACTIVE',current_version:1}]
 let reversed=false,disconnected=false,removed=false
 const h=farm(url=>{if(disconnected)throw offline();const order=rows=>reversed?[...rows].reverse():rows;return url==='/species'?{items:removed?[species[0]]:order(species)}:url.endsWith('/workspace')?{source_batches:order(batches),current_cycle:{cycle_id:'cycle'}}:url==='/templates'?{items:order(templates)}:/\/templates\/(ta|tb)\/versions/.test(url)?{items:[{template_id:url.split('/')[2],version:1,fields:[]}]}:{items:[]}})
 const boot=h.f.session.load('bootstrap',{});h.f.session.save('bootstrap',{...boot,species});h.f.setUnit(unit)
 const p=page('daily',h.f);p.onLoad({type:'STOCK'});await p.reload();p.species({detail:{value:1}});p.batch({detail:{value:1}});await p.template({detail:{value:1}});p.basis({detail:{value:2}})
 for(const [handler,rows,key,index] of [['type',p.data.types,'name',2],['species',p.data.species,'name',1],['batch',p.data.batches,'batch_code',1],['template',p.data.templates,'name',1]])assertCurrent('daily',handler,p.data,rows,key,index)
 const form=JSON.stringify(p.data.form);p.onHide();assert(h.f.session.load('draft:event:pond-a',null))
 disconnected=true;const restored=page('daily',h.f);restored.onLoad({});await restored.reload();assert.equal(JSON.stringify(restored.data.form),form)
 for(const [handler,rows,key] of [['species',restored.data.species,'name'],['batch',restored.data.batches,'batch_code'],['template',restored.data.templates,'name']])assertCurrent('daily',handler,restored.data,rows,key,1)
 assertCurrent('daily','basis',restored.data,restored.data.bases,'name',2)
 disconnected=false;reversed=true;await restored.reload()
 for(const [handler,rows,key] of [['species',restored.data.species,'name'],['batch',restored.data.batches,'batch_code'],['template',restored.data.templates,'name']])assertCurrent('daily',handler,restored.data,rows,key,0)
 h.permissions(['production.stock','species.read','production.read','templates.read']);await restored.reload();assertCurrent('daily','type',restored.data,restored.data.types,'name',0);assert.equal(restored.data.form.event_type,'STOCK')
 removed=true;await restored.reload();assertCurrent('daily','species',restored.data,restored.data.species,'name',-1);assert.equal(restored.data.form.species_id,'b');assert.equal(h.f.queue.list().length,0)
})
test('领退料动作、仓库和领用对象按真实ID高亮，目录重排/离线重读/新一笔清空均一致',async()=>{
 const warehouses=[{warehouse_id:'wa',name:'甲仓'},{warehouse_id:'wb',name:'乙仓'}],units=[{unit_id:'ua',name:'甲塘'},{unit_id:'ub',name:'乙塘'}],groups=[{group_id:'ga',name:'甲组'},{group_id:'gb',name:'乙组'}],issues=[{line_id:'ia',lot_id:'la',recipient_unit_id:'ua'},{line_id:'ib',lot_id:'lb',recipient_unit_id:'ub'}],allocations=[{allocation_id:'aa',source_issue_line_id:'ia',to_unit_id:'ua'},{allocation_id:'ab',source_issue_line_id:'ib',to_unit_id:'ub'}]
 let reversed=false,disconnected=false;const h=farm(url=>{if(disconnected)throw offline();const rows={'/warehouses':warehouses,'/material-issues':issues,'/material-allocations':allocations}[url]||[];return{items:reversed?[...rows].reverse():rows}});h.f.session.save('directory',{units,groups});const p=page('feed',h.f);await p.reload()
 p.mode({detail:{value:2}});p.from({detail:{value:1}});p.to({detail:{value:1}});p.group({detail:{value:1}});assertCurrent('feed','group',p.data,p.data.groups,'name',1);p.recipient({detail:{value:1}});assertCurrent('feed','group',p.data,p.data.groups,'name',-1);p.issue({detail:{value:1}});p.allocation({detail:{value:1}})
 for(const [handler,rows,key,index] of [['mode',p.data.modes,'name',2],['from',p.data.warehouses,'name',1],['to',p.data.warehouses,'name',1],['recipient',p.data.units,'name',1],['issue',p.data.issues,'label',1],['allocation',p.data.allocations,'label',1]])assertCurrent('feed',handler,p.data,rows,key,index)
 reversed=true;h.f.session.save('directory',{units:[...units].reverse(),groups:[...groups].reverse()});await p.reload()
 for(const [handler,rows,key] of [['from',p.data.warehouses,'name'],['to',p.data.warehouses,'name'],['recipient',p.data.units,'name'],['issue',p.data.issues,'label'],['allocation',p.data.allocations,'label']])assertCurrent('feed',handler,p.data,rows,key,0)
 disconnected=true;await p.reload();assert.equal(p.data.offline,true);assertCurrent('feed','from',p.data,p.data.warehouses,'name',0);h.permissions(['inventory.read','inventory.return']);await p.reload();assertCurrent('feed','mode',p.data,p.data.modes,'name',0);assert.equal(p.data.mode,'RETURN')
 await p.nextRecord();for(const [handler,rows,key] of [['from',p.data.warehouses,'name'],['to',p.data.warehouses,'name'],['recipient',p.data.units,'name'],['issue',p.data.issues,'label'],['allocation',p.data.allocations,'label']])assertCurrent('feed',handler,p.data,rows,key,-1);assert.equal(h.f.queue.list().length,0)
})
test('手动鱼种和阶段、预警等级/通知方式以及公司鱼种使用实际当前值',()=>{
 const h=farm(),species=[{species_id:'a',name:'甲'},{species_id:'b',name:'乙'}],stages=[{species_id:'b',standard_id:'by',stage_name:'鱼苗'},{species_id:'b',standard_id:'ba',stage_name:'成鱼'}],p=page('pondStandards',h.f);p.generation=h.f.session.snapshot().generation;p.hidden=false;p.setData({available:true,canManage:true,canRules:true,rulesReady:true,speciesOptions:species,standardCatalog:stages,ruleRows:[{severity:'WARNING'}]})
 p.manual();p.manualSpecies({detail:{value:1}});p.manualStage({detail:{value:1}});assertCurrent('pondStandards','manualSpecies',p.data,p.data.speciesOptions,'name',1);assertCurrent('pondStandards','manualStage',p.data,p.data.manualStages,'stage_name',1)
 p.manualSpecies({detail:{value:0}});assertCurrent('pondStandards','manualStage',p.data,p.data.manualStages,'stage_name',-1);assert.equal(p.data.manualStandardId,null)
 p.severity({currentTarget:{dataset:{index:0}},detail:{value:1}});assertCurrent('pondStandards','severity',{...p.data,item:p.data.ruleRows[0]},p.data.severities,'name',1);assertCurrent('pondStandards','policy',p.data,p.data.policies,'name',1);p.policy({detail:{value:0}});assertCurrent('pondStandards','policy',p.data,p.data.policies,'name',0)
 const c=page('company/species',h.f);c.generation=h.f.session.snapshot().generation;c.hidden=false;c.setData({available:true,canManage:true,speciesOptions:species});c.newStandard();assertCurrent('company/species','species',c.data,c.data.speciesOptions,'name',-1);c.species({detail:{value:1}});assertCurrent('company/species','species',c.data,c.data.speciesOptions,'name',1)
 c.openForm({formOpen:true,formSpeciesId:'b'});assertCurrent('company/species','species',c.data,c.data.speciesOptions,'name',1);c.clear();assert.equal(c.data.formSpeciesIndex,-1);assert.equal(h.f.queue.list().length,0)
})
test('未选/未知或目录不匹配不伪装首项当前，真实全部哨兵仍为0',()=>{
 const categories=[{code:'NORMAL',name:'普通照片'}],coordinates=[{code:'GCJ02',name:'地图坐标'}],units=[{unit_id:'a',name:'甲塘',pickerLabel:'甲基地 / 甲塘'}],cycles=[{cycle_id:'a',opened_at:'原始时刻',label:'甲轮'}],data={photoCategories:categories,category:'UNKNOWN',categoryIndex:0,coordinateSystems:coordinates,coordinateSystemDraft:'',coordinateSystemIndex:0,assignmentUnit:null,assignmentUnitIndex:0,units,assignmentCycle:null,assignmentCycleIndex:0,cycles}
 for(const [handler,rows,key] of [['photoCategory',categories,'name'],['coordinateSystem',coordinates,'name'],['assignmentUnit',units,'pickerLabel'],['assignmentCycle',cycles,'label']])assertCurrent('gallery/detail',handler,data,rows,key,-1)
 assertCurrent('gallery/detail','assignmentUnit',{...data,assignmentUnit:{unit_id:'b'}},units,'pickerLabel',-1);assertCurrent('gallery/detail','assignmentCycle',{...data,assignmentCycle:{cycle_id:'b'}},cycles,'label',-1)
 assertCurrent('home','weatherBase',{weatherStationId:'',weatherStationIndex:0},[{name:'甲基地'}],'name',-1)
 assertCurrent('daily','alertStage',{form:{alert_standard_id:null},alertStageIndex:0,alertStageOptions:[{standard_id:'a',stage_name:'鱼苗'}]},[{stage_name:'鱼苗'}],'stage_name',-1)
 assertCurrent('pondStandards','entrySpecies',{speciesOptions:[{species_id:'a'}],item:{speciesIndex:0,species_id:'b'}},[{name:'甲鱼'}],'name',-1)
 assertCurrent('pondStandards','stage',{item:{stageIndex:0,standard_id:'removed',stageOptions:[{standard_id:null}]}},[{stage_name:'阶段待补充'}],'stage_name',-1)
 assertCurrent('gallery','photoUnit',{unitIndex:0},[{unit_id:'',name:'全部归属单元'}],'name',0);assertCurrent('unitGallery/day','dateFilter',{dateIndex:0},[{date:'',name:'全部拍摄日期'}],'name',0)
 assert.equal(data.category,'UNKNOWN');assert.equal(data.coordinateSystemDraft,'');assert.equal(data.assignmentUnit,null)
})
test('六个添加类选项不传受控value，多次添加仍没有虚假的当前项',()=>{
 for(const [route,handlers] of Object.entries({daily:['target','feed'],feed:['target','lot'],pondStandards:['addRule'],'company/species':['addMetric']}))for(const handler of handlers)assert.equal(selectedValue(route,handler,{}),-1)
 const h=farm(),p=page('daily',h.f);p.setData({units:[{unit_id:'a',name:'甲塘'},{unit_id:'b',name:'乙塘'}]});p.target({detail:{value:1}});assert.equal(p.data.form.destinations[0].unit_id,'b');assertCurrent('daily','target',p.data,p.data.units,'name',-1);assert.equal(h.f.queue.list().length,0)
})
test('本机分料没有服务端ID时按原命令行定位，同步后仍对应回执中的同一行',()=>{
 const h=farm(),p=page('feed',h.f),issue={line_id:'issue',revision_id:'issue-revision',recipient_group_id:'g',lot_id:'lot'},command=h.f.queue.add({path:'/material-allocations',payload:{issue_line_id:'issue',source_binding_revision_id:'issue-revision',allocations:[{unit_id:'a',quantity_kg:'1'},{unit_id:'b',quantity_kg:'2'}]}})
 h.f.feedSources.save({issues:[issue],allocations:[]});p.showSources(true);p.allocation({detail:{value:0}});assert.equal(p.data.allocation.allocation_ref.position,0);assertCurrent('feed','allocation',p.data,p.data.allocations,'label',0);p.allocation({detail:{value:1}});assert.equal(p.data.allocation.allocation_id,undefined);assert.equal(p.data.allocation.allocation_ref.position,1);const original=JSON.stringify(h.f.queue.list()[0].payload)
 assertCurrent('feed','allocation',p.data,p.data.allocations,'label',1)
 h.f.feedSources.save({allocations:[{allocation_id:'older',source_issue_line_id:'issue'}]});p.showSources(true);assertCurrent('feed','allocation',p.data,p.data.allocations,'label',2)
 h.f.queue.update(command.id,{state:'SYNCED',result:{records:[{record_id:'real-a'},{record_id:'real-b'}]}});const read=h.f.feedSources.beginRead();h.f.feedSources.save({allocations:[{allocation_id:'real-b',source_issue_line_id:'issue'},{allocation_id:'real-a',source_issue_line_id:'issue'}]},read);p.showSources(false)
 assert.equal(p.data.allocations[0].allocation_ref,undefined);assertCurrent('feed','allocation',p.data,p.data.allocations,'label',0);assert.equal(p.data.allocation.allocation_id,undefined);assert.equal(JSON.stringify(h.f.queue.list()[0].payload),original)
 h.f.feedSources.save({allocations:[{allocation_id:'other',source_issue_line_id:'issue'}]},h.f.feedSources.beginRead());p.showSources(false);assertCurrent('feed','allocation',p.data,p.data.allocations,'label',-1)
})
