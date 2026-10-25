const assert=require('node:assert/strict'),test=require('node:test'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm')
const {farm,page}=require('./production-page-harness')
const root=path.resolve(__dirname,'../miniprogram')
function component(properties={}){
 const filename=path.join(root,'components/date-only-picker/index.js');let definition
 class FixedDate extends Date{constructor(...args){super(...(args.length?args:['2026-10-21T22:30:00Z']))}}
 vm.runInNewContext(fs.readFileSync(filename,'utf8'),{Component:value=>{definition=value},Date:FixedDate,require:name=>require(path.resolve(path.dirname(filename),name))},{filename})
 const c={properties:{value:'2026-10-22',timeZone:'Asia/Shanghai',disabled:false,...properties},data:structuredClone(definition.data),events:[],updates:[],setData(update){this.updates.push(update);for(const [key,value]of Object.entries(update)){const column=/^dateRange\[(\d+)\]$/.exec(key);if(column)this.data.dateRange[+column[1]]=value;else this.data[key]=value}},triggerEvent(name,detail){this.events.push({name,...detail})}}
 Object.assign(c,definition.methods);definition.lifetimes.attached.call(c);return{c,definition,change(props){Object.assign(c.properties,props);definition.observers['value,timeZone,disabled'].call(c)}}
}
test('三个页面六处纯日期使用年月日组件，保留原字段、时区和权限禁用绑定',()=>{
 let count=0
 for(const [name,fields,zone]of [['alertBaselineEdit',['startDate','endDate'],'Asia/Shanghai'],['alertSimulation',['startDate','endDate'],'Asia/Shanghai'],['sourceStages',['actualDate','instantDate'],'{{value.timezone}}']]){
  const wxml=fs.readFileSync(path.join(root,'pages',name,'index.wxml'),'utf8'),config=JSON.parse(fs.readFileSync(path.join(root,'pages',name,'index.json'),'utf8'));assert(!wxml.includes('mode="date"'),name+' must not send YYYY-MM-DD to native date parsing');assert.equal(config.usingComponents['date-only-picker'],'/components/date-only-picker/index')
  const tags=wxml.match(/<date-only-picker\b[^>]*>/g)||[];assert.equal(tags.length,fields.length)
  for(const field of fields){const tag=tags.find(item=>item.includes('data-field="'+field+'"'));assert(tag);assert(tag.includes('bindchange="'+(field==='instantDate'?'instantTime':'input')+'"'));assert(tag.includes('time-zone="'+zone+'"'));assert(tag.includes('pending'));assert(tag.includes('saving'));assert(tag.includes('disabled='));count++}
 }
 assert.equal(count,6)
 const wxml=fs.readFileSync(path.join(root,'components/date-only-picker/index.wxml'),'utf8');assert(wxml.includes('<large-wheel-picker'));assert(!/<picker\b/.test(wxml));assert(wxml.includes('bindopen="open"'));assert(wxml.includes('bindcancel="cancel"'));assert.equal(require('../miniprogram/components/date-only-picker/index.json').usingComponents['large-wheel-picker'],'/components/large-wheel-picker/index')
})
test('共用日历只按年月日与索引转换，闰月及完整年份校验不依赖当地时区',()=>{
 const cal=require('../miniprogram/services/calendar-date');assert.equal(cal.years.length,9999);assert.equal(cal.monthDays(2024,2),29);assert.equal(cal.monthDays(1900,2),28);assert.equal(cal.monthDays(2000,2),29);assert.equal(cal.checkedDate([2025,9,21]),'2026-10-22');assert.equal(cal.checkedDate([0,0,0]),'0001-01-01');assert.equal(cal.checkedDate([9998,11,30]),'9999-12-31')
 for(const bad of [null,[],[2025,1,28],[-1,0,0],[9999,0,0],[2025,12,0],[2025,9,31],[2025,'9',21]])assert.throws(()=>cal.checkedDate(bad))
})
test('纽约与北京环境22日打开不滚直接确认仍22日，不产生变更',()=>{
 const previous=process.env.TZ
 try{for(const zone of ['America/New_York','Asia/Shanghai']){process.env.TZ=zone;const {c}=component();assert.deepEqual(Array.from(c.data.dateIndexes),[2025,9,21]);c.open();c.confirm({detail:{value:Array.from(c.data.dateIndexes)}});assert.equal(c.currentValue,'2026-10-22');assert.equal(c.events.length,0)}}finally{if(previous===undefined)delete process.env.TZ;else process.env.TZ=previous}
})
test('滚动取消不写日期，取消后的晚确认失效；真正选择23日才发日期字符串',()=>{
 const {c}=component();c.open();c.columnChange({detail:{column:2,value:22}});assert.equal(c.currentValue,'2026-10-22');c.cancel();assert.deepEqual(Array.from(c.data.dateIndexes),[2025,9,21]);c.confirm({detail:{value:[2025,9,22]}});assert.equal(c.events.length,0);c.open();c.confirm({detail:{value:Array.from(c.data.dateIndexes)}});assert.equal(c.events.length,0);c.open();c.columnChange({detail:{column:2,value:22}});c.confirm({detail:{value:Array.from(c.data.dateIndexes)}});assert.equal(c.currentValue,'2026-10-23');assert.deepEqual(c.events,[{name:'change',value:'2026-10-23'}])
})
test('跨月和闰年只调整草稿日范围，交互不重复发送年/月大数组',()=>{
 const {c}=component({value:'2024-01-31'}),yearColumn=c.data.dateRange[0];c.open();c.columnChange({detail:{column:1,value:1}});assert.equal(c.data.dateRange[2].length,29);assert.deepEqual(Array.from(c.data.dateIndexes),[2023,1,28]);c.columnChange({detail:{column:0,value:2024}});assert.equal(c.data.dateRange[2].length,28);assert.deepEqual(Array.from(c.data.dateIndexes),[2024,1,27]);assert.equal(c.currentValue,'2024-01-31');assert.equal(c.events.length,0);c.confirm({detail:{value:Array.from(c.data.dateIndexes)}});assert.equal(c.events[0].value,'2025-02-28');assert.equal(c.data.dateRange[0],yearColumn)
 for(const update of c.updates){assert(!Object.keys(update).some(key=>key==='dateRange'||/^dateRange\[[01]\]$/.test(key)));assert(Buffer.byteLength(JSON.stringify(update))<2000)}
})
test('无效日期或索引不改原值，disabled与值/时区变更不能复活旧弹窗',()=>{
 for(const bad of [null,[],[2025,9,31],[2025,1,28],[2025,'9',21]]){const {c}=component();c.open();c.confirm({detail:{value:bad}});assert.equal(c.currentValue,'2026-10-22');assert.equal(c.events.length,0);assert(c.data.error)}
 for(const properties of [{value:'2026-02-30'},{value:'2026-10-22T00:00:00Z'}]){const {c}=component(properties);assert.equal(c.data.canPick,false);c.open();c.confirm({detail:{value:[2025,9,22]}});assert.equal(c.events.length,0)}
 for(const props of [{disabled:true},{value:'2026-11-01'},{timeZone:'America/New_York'}]){const {c,change}=component();c.open();change(props);c.confirm({detail:{value:[2025,9,22]}});assert.equal(c.events.length,0);assert.equal(c.currentValue,c.properties.value)}
 const {c,change}=component();c.open();change({value:'2026-11-01'});change({value:'2026-10-22'});c.confirm({detail:{value:[2025,9,22]}});assert.equal(c.events.length,0)
})
test('页面隐藏或销毁后旧确认无效，返回只从当前属性重新显示',()=>{
 for(const kind of ['hide','detach']){const {c,definition}=component();c.open();if(kind==='hide')definition.pageLifetimes.hide.call(c);else definition.lifetimes.detached.call(c);c.confirm({detail:{value:[2025,9,22]}});assert.equal(c.events.length,0);assert.equal(c.currentValue,'2026-10-22');if(kind==='hide'){definition.pageLifetimes.show.call(c);c.open();c.confirm({detail:{value:[2025,9,21]}});assert.equal(c.events.length,0)}}
})
test('空日期只预定位基地当日，取消仍空；明确确认才填，未知时区不猜日期',()=>{
 const {c}=component({value:''});assert.equal(c.currentValue,'');assert.equal(c.events.length,0);c.open();assert.deepEqual(Array.from(c.data.dateIndexes),[2025,9,21]);c.cancel();assert.equal(c.currentValue,'');c.open();c.confirm({detail:{value:Array.from(c.data.dateIndexes)}});assert.equal(c.events[0].value,'2026-10-22')
 for(const timeZone of ['', 'Mars/Unknown']){const {c}=component({value:'',timeZone});assert.equal(c.data.canPick,false);c.open();c.confirm({detail:{value:[2025,9,21]}});assert.equal(c.currentValue,'');assert.equal(c.events.length,0)}
})
test('基线日期不改确认或取消表单不写API，不改固定版本/值/原精确有效期',async()=>{
 const row={baseline_id:'baseline-date',version:3,unit_id:'pond-a',metric_code:41206,value:'4',unit:'mg/L',status:'CONFIRMED',provenance:'原依据',valid_from:'2026-10-22T06:46:58.417362+00:00',valid_until:'2026-10-24T06:46:58.417362+00:00'},original=structuredClone(row),h=farm(url=>url==='/alert-baselines'?{items:[row],permissions:{can_edit_baselines:true},unit_options:[{unit_id:'pond-a',name:'34号塘'}],metric_options:[{code:41206,label:'溶氧',unit:'mg/L'}]}:{items:[row]});h.permissions(['iot.alert_baselines.edit']);const p=page('alertBaselineEdit',h.f);p.onLoad({id:row.baseline_id});await p.onShow();p.editCandidate();assert.equal(p.data.startDate,'2026-10-22');const {c}=component({value:p.data.startDate});c.triggerEvent=(name,detail)=>p.input({currentTarget:{dataset:{field:'startDate'}},detail});c.open();c.confirm({detail:{value:Array.from(c.data.dateIndexes)}});assert.equal(p.data.startDate,'2026-10-22');c.open();c.columnChange({detail:{column:2,value:22}});c.cancel();p.onHide();assert.equal(p.data.baseline.version,3);assert.deepEqual(row,original);assert(h.requests.every(req=>req.method==='GET'))
})
