const assert=require('node:assert/strict'),test=require('node:test'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm')
const {farm,page}=require('./production-page-harness')
function selector(f,properties={}){
 const filename=path.resolve(__dirname,'../miniprogram/components/large-selector/index.js');let definition
 vm.runInNewContext(fs.readFileSync(filename,'utf8'),{Component:value=>{definition=value},require:name=>name.endsWith('/farm')?f:require(path.resolve(path.dirname(filename),name))},{filename})
 const events=[],c={...definition.methods,data:structuredClone(definition.data),properties:Object.fromEntries(Object.entries(definition.properties).map(([key,value])=>[key,structuredClone(value.value)])),setData(value){Object.assign(this.data,value)},triggerEvent(name,detail){events.push({name,detail})}}
 Object.assign(c.properties,properties);definition.lifetimes.attached.call(c)
 return {c,events,definition,props(value){Object.assign(c.properties,value);definition.observers['range,rangeKey,value,disabled'].call(c)},tap(index,ticket=c.data.ticket){c.choose({currentTarget:{dataset:{index,ticket}}})},hide(){definition.pageLifetimes.hide.call(c)},show(){definition.pageLifetimes.show.call(c)},detach(){definition.lifetimes.detached.call(c)}}
}

test('普通选择默认未选，打开/取消不写首项，显式当前项与change索引正确',()=>{
 const h=farm(),s=selector(h.f,{range:['适用范围','判断条件']});assert.equal(s.c.data.currentIndex,-1);s.c.open();assert.equal(s.c.data.currentIndex,-1);assert.equal(s.events.length,0);s.c.close();assert.equal(s.events.length,0);s.props({value:1});assert.equal(s.c.data.currentLabel,'判断条件');s.c.open();s.tap(0);assert.equal(s.events.length,1);assert.equal(s.events[0].name,'change');assert.equal(s.events[0].detail.value,0);assert.equal(s.c.data.visible,false);s.detach()
})

test('disabled和不可用旧值不提交；换选项、公司、离页令旧索引事件失效',()=>{
 const h=farm(),s=selector(h.f,{range:[{name:'旧指标不可用',unavailable:true},{name:'当前指标'}],rangeKey:'name',value:0,disabled:true});s.c.open();assert.equal(s.c.data.visible,false);s.props({disabled:false});s.c.open();s.tap(0);assert.equal(s.events.length,0);const old=s.c.data.ticket;s.props({range:[{name:'新范围的指标'}]});assert.equal(s.c.data.visible,false);s.c.open();s.tap(1,old);assert.equal(s.events.length,0);s.c.open();const companyTicket=s.c.data.ticket;h.f.session.select({}, {organization_id:'company-b'});assert.equal(s.c.data.visible,false);assert.equal(s.c.data.options.length,0);s.tap(0,companyTicket);assert.equal(s.events.length,0);s.c.open();const hidden=s.c.data.ticket;s.hide();s.tap(0,hidden);s.c.open();assert.equal(s.c.data.visible,false);s.show();s.c.open();assert.equal(s.c.data.visible,true);s.detach();assert.equal(s.c.data.visible,false)
})

test('普通selector回调保持detail.value索引，页面原data-path/data-field仍映射真实metric code',async()=>{
 const h=farm(url=>url==='/alert-rules'?{items:[],unit_options:[],metric_options:[{code:41201,label:'水温',unit:'°C'},{code:41206,label:'溶氧',unit:'mg/L'}],permissions:{can_edit:true},capabilities:{}}:{items:[]});h.permissions(['iot.alert_rules.edit']);const p=page('alertRuleEdit',h.f);p.onLoad({});await p.reload();p.showDefinition({title:'编辑指标',unit_ids:[],condition:{op:'compare',source:'WATER',metric_code:41201,statistic:'LATEST',comparison:'LT',value:'4'}});const node=p.data.nodes[0],s=selector(h.f,{range:node.metricOptions,rangeKey:'label',value:node.metricIndex});s.c.triggerEvent=(name,detail)=>{assert.equal(name,'change');p.nodeSelect({currentTarget:{dataset:{path:node.path,field:'metric_code'}},detail})};s.c.open();s.tap(1);assert.equal(p.data.definition.condition.metric_code,41206);assert.equal(p.data.nodes[0].metricIndex,1);s.detach()
})

test('新页普通选择器和日期时分分别注册，原数据属性保留',()=>{
 const names=['alertResources','alertSettings','alertRules','alertRuleEdit','alertPlan','alertExplanation','alertSimulation','alertSources','alertBaselineEdit','alertWeatherEdit'];let ordinary=0,timeCount=0,dateCount=0
 for(const name of names){const folder=path.resolve(__dirname,'../miniprogram/pages',name),wxml=fs.readFileSync(path.join(folder,'index.wxml'),'utf8'),config=JSON.parse(fs.readFileSync(path.join(folder,'index.json')));assert(!/<picker\b/.test(wxml),name+' leaked native small-text selector');for(const tag of wxml.match(/<time-only-picker\b[^>]*>/g)||[]){assert.equal(config.usingComponents['time-only-picker'],'/components/time-only-picker/index');assert(tag.includes('time-zone="Asia/Shanghai"'));timeCount++}if(wxml.includes('<large-selector')){assert.equal(config.usingComponents['large-selector'],'/components/large-selector/index');ordinary+=(wxml.match(/<large-selector\b/g)||[]).length}if(wxml.includes('<date-only-picker')){assert.equal(config.usingComponents['date-only-picker'],'/components/date-only-picker/index');dateCount+=(wxml.match(/<date-only-picker\b/g)||[]).length}}
 assert.equal(ordinary,18);assert.equal(timeCount,4);assert.equal(dateCount,4);assert.equal(timeCount+dateCount,8);const editor=fs.readFileSync(path.resolve(__dirname,'../miniprogram/pages/alertRuleEdit/index.wxml'),'utf8');assert(editor.includes('data-path="{{item.path}}"'));assert(editor.includes('data-field="metric_code"'));assert(editor.includes('value="{{item.metricIndex}}"'))
})


test('新增测点和来源阶段页复用公共选择器，日期时间保留独立控件',()=>{
 for(const [name,count] of [['alertPoints',2],['sourceStages',3]]){
  const folder=path.resolve(__dirname,'../miniprogram/pages',name),wxml=fs.readFileSync(path.join(folder,'index.wxml'),'utf8'),config=JSON.parse(fs.readFileSync(path.join(folder,'index.json')))
  assert.equal(config.usingComponents['large-selector'],'/components/large-selector/index')
  assert.equal((wxml.match(/<large-selector\b/g)||[]).length,count)
  assert(!/<picker\b/.test(wxml),name+' leaked native small-text selector')
 }
 const points=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../miniprogram/pages/alertPoints/index.json'),'utf8'));assert.equal(points.usingComponents['record-time'],'/components/record-time/index');const stage=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../miniprogram/pages/sourceStages/index.json'),'utf8'));assert.equal(stage.usingComponents['date-only-picker'],'/components/date-only-picker/index')
})
test('组件禁用外观通过条件class，原生禁用和语义保持且无不支持的属性选择器',()=>{
 const root=path.resolve(__dirname,'../miniprogram/components/large-selector'),wxml=fs.readFileSync(path.join(root,'index.wxml'),'utf8'),css=fs.readFileSync(path.join(root,'index.wxss'),'utf8')
 assert(!/[^{}]*\[[^\]]+\][^{}]*\{/.test(css),'component attribute selectors are unsupported')
 assert(wxml.includes("disabled?'selector-trigger-disabled':''"));assert(css.includes('.selector-trigger.selector-trigger-disabled{opacity:1;color:#526C62!important}'))
 assert(wxml.includes("item.unavailable?'selector-option-unavailable':''"));assert(css.includes('.selector-option.selector-option-unavailable{color:#526C62;opacity:1;background:#F6F9F7}'))
 assert(wxml.includes('disabled="{{disabled}}"'));assert(wxml.includes('disabled="{{item.unavailable}}"'));assert(wxml.includes('aria-expanded="{{visible}}"'));assert(wxml.includes('aria-checked="{{currentIndex===index}}"'))
})
