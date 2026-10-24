const assert=require('node:assert/strict'),test=require('node:test'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm')
function selector(properties={}){
 let definition,state={userId:'user',organizationId:'company-a',generation:1};const listeners=new Set(),f={session:{snapshot:()=>({...state}),subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn)}}},filename=path.resolve(__dirname,'../miniprogram/components/large-wheel-picker/index.js')
 vm.runInNewContext(fs.readFileSync(filename,'utf8'),{Component:value=>{definition=value},require:name=>name.endsWith('/farm')?f:require(path.resolve(path.dirname(filename),name))},{filename})
 const c={...definition.methods,data:structuredClone(definition.data),properties:Object.fromEntries(Object.entries(definition.properties).map(([key,value])=>[key,structuredClone(value.value)])),events:[],updates:[],setData(values){this.updates.push(values);Object.assign(this.data,values)},triggerEvent(name,detail){this.events.push({name,detail})}};Object.assign(c.properties,{range:[['甲','乙'],['01','02','03']],value:[0,1],contextKey:'old-value|Asia/Shanghai',title:'选择日期',...properties});definition.lifetimes.attached.call(c)
 return{c,definition,event(data={},ticket=c.data.ticket,renderTicket=c.data.renderTicket){return{currentTarget:{dataset:{...data,ticket,renderTicket}}}},props(props){Object.assign(c.properties,props);definition.observers['range,value,disabled,title,contextKey,triggerLabel'].call(c)},scope(){state={...state,organizationId:'company-b',generation:state.generation+1};for(const fn of listeners)fn()},hide(){definition.pageLifetimes.hide.call(c)},show(){definition.pageLifetimes.show.call(c)},detach(){definition.lifetimes.detached.call(c)}}
}
const changes=c=>c.events.filter(event=>event.name==='change'),columns=c=>c.events.filter(event=>event.name==='columnchange'),plain=value=>JSON.parse(JSON.stringify(value))
test('显式打开和不点选直接确认保留全局索引，打开不自动保存',()=>{
 const w=selector();w.c.open();assert(w.c.data.visible);assert.equal(w.c.events[0].name,'open');assert.equal(changes(w.c).length,0);w.c.confirm(w.event());assert.equal(w.c.data.visible,false);assert.deepEqual(plain(changes(w.c)[0].detail),{value:[0,1]});w.detach()
})
test('只有点具体行才逐列更新draft，确定前不发change，重复点当前项不重复通知',()=>{
 const w=selector();w.c.open();w.c.choose(w.event({column:0,index:1}));w.c.choose(w.event({column:1,index:2}));w.c.choose(w.event({column:1,index:2}));assert.deepEqual(plain(columns(w.c).map(row=>row.detail)),[{column:0,value:1},{column:1,value:2}]);assert.equal(w.c.data.selectedText,'乙 03');assert.equal(changes(w.c).length,0);w.c.confirm(w.event());assert.deepEqual(plain(changes(w.c)[0].detail),{value:[1,2]})
})
test('取消/遮罩不产生change；旧确认、旧行或旧取消不能作用新弹层',()=>{
 const w=selector();w.c.open();const old=w.event({column:0,index:1});w.c.choose(old);w.c.cancel(w.event());assert.equal(w.c.events.filter(row=>row.name==='cancel').length,1);assert.equal(changes(w.c).length,0);w.c.open();w.c.confirm(old);w.c.cancel(old);w.c.choose(old);assert(w.c.data.visible);assert.equal(w.c.data.selectedText,'甲 02');w.c.confirm(w.event());assert.deepEqual(plain(changes(w.c)[0].detail),{value:[0,1]})
})
test('disabled、context、会话、hide和detach关闭并失效旧ticket',()=>{
 for(const kind of ['disabled','context','scope','hide','detach']){const w=selector();w.c.open();const stale=w.event({column:0,index:1});if(kind==='disabled')w.props({disabled:true});if(kind==='context')w.props({contextKey:'another-value|UTC'});if(kind==='scope')w.scope();if(kind==='hide')w.hide();if(kind==='detach')w.detach();assert.equal(w.c.data.visible,false);w.c.choose(stale);w.c.confirm(stale);assert.equal(changes(w.c).length,0);if(kind==='hide'){w.c.open();assert.equal(w.c.data.visible,false);w.show();w.c.open();assert(w.c.data.visible)}}
})
test('父日期range/value clamp回流不关sheet，旧节点事件不能改新天数',()=>{
 const w=selector({range:[['2025年','2026年'],['一月','二月'],Array.from({length:31},(_,i)=>String(i+1)+'日')],value:[1,0,30]});w.c.open();const old=w.event({column:2,index:30}),emit=w.c.triggerEvent
 w.c.triggerEvent=function(name,detail){emit.call(this,name,detail);if(name==='columnchange'&&detail.column===1)w.props({range:[['2025年','2026年'],['一月','二月'],Array.from({length:28},(_,i)=>String(i+1)+'日')],value:[1,1,27]})}
 w.c.choose(w.event({column:1,index:1}));assert(w.c.data.visible);assert.deepEqual(Array.from(w.c.data.draftIndices),[1,1,27]);assert.equal(w.c.data.windows[2].rows.length,28);w.c.choose(old);w.c.confirm(old);assert.equal(changes(w.c).length,0);w.c.confirm(w.event());assert.deepEqual(plain(changes(w.c)[0].detail),{value:[1,1,27]})
})
test('9999年长列每组至多201行，0001与9999始终保留全局索引',()=>{
 const years=Array.from({length:9999},(_,i)=>String(i+1)+'年')
 for(const index of [0,2025,9998]){const w=selector({range:[years],value:[index]});w.c.open();assert(w.c.data.windows[0].rows.length<=201);assert(w.c.data.windows[0].rows.some(row=>row.index===index));assert.equal(w.c.data.selectedText,years[index]);w.c.confirm(w.event());assert.deepEqual(plain(changes(w.c)[0].detail),{value:[index]})}
})
test('翻组不选择、不发columnchange/change，summary保留原当前年，旧组ticket拒绝',()=>{
 const years=Array.from({length:9999},(_,i)=>String(i+1)+'年'),w=selector({range:[years],value:[2025]});w.c.open();const old=w.event({column:0,index:2026}),text=w.c.data.selectedText;w.c.pageGroup(w.event({column:0,direction:1}));assert.equal(w.c.data.windows[0].offset,2126);assert.equal(w.c.data.selectedText,text);assert.equal(columns(w.c).length,0);assert.equal(changes(w.c).length,0);w.c.choose(old);w.c.confirm(old);assert.equal(columns(w.c).length,0);assert.equal(changes(w.c).length,0);w.c.confirm(w.event());assert.deepEqual(plain(changes(w.c)[0].detail),{value:[2025]})
})
test('显式上一/下一组可达两端，只有点击0001/9999行才改变年份',()=>{
 const years=Array.from({length:9999},(_,i)=>String(i+1)+'年'),w=selector({range:[years],value:[5000]});w.c.open()
 for(let n=0;n<60&&w.c.data.windows[0].hasPrevious;n++)w.c.pageGroup(w.event({column:0,direction:-1}));assert.equal(w.c.data.windows[0].offset,0);assert.equal(w.c.data.selectedText,'5001年');assert.equal(columns(w.c).length,0);w.c.choose(w.event({column:0,index:0}));assert.equal(w.c.data.selectedText,'1年')
 for(let n=0;n<60&&w.c.data.windows[0].hasNext;n++)w.c.pageGroup(w.event({column:0,direction:1}));assert.equal(w.c.data.windows[0].rows.at(-1).index,9998);assert.equal(w.c.data.selectedText,'1年');w.c.choose(w.event({column:0,index:9998}));assert.equal(changes(w.c).length,0);assert.equal(w.c.data.selectedText,'9999年');w.c.confirm(w.event());assert.deepEqual(plain(changes(w.c)[0].detail),{value:[9998]})
})
test('坏range/空列/对象标签/非法indices不猜首项，失效数据仍可取消',()=>{
 for(const props of [{range:[]},{range:[[]]},{range:[[{name:'不猜标签'}]]},{value:[]},{value:[0]},{value:[-1,0]},{value:[0,3]},{value:['0',1]},{range:new Array(2)},{range:[['甲'],new Array(2)]},{value:new Array(2)}]){const w=selector(props);w.c.open();assert.equal(w.c.data.visible,false);assert(w.c.data.error);assert.equal(w.c.events.length,0)}
 const w=selector();w.c.open();for(const data of [{column:0,index:-1},{column:0,index:2},{column:2,index:0},{column:0,index:0.5},{}])w.c.choose(w.event(data));assert.equal(columns(w.c).length,0);w.props({range:[[]],value:[0]});assert(w.c.data.visible);assert.equal(w.c.data.valid,false);w.c.confirm(w.event());assert.equal(changes(w.c).length,0);w.c.cancel(w.event());assert.equal(w.c.data.visible,false)
})
test('range/value正常回流不关闭，context A→B→A也不能复活旧节点',()=>{
 const w=selector();w.c.open();w.props({value:[1,2]});assert(w.c.data.visible);assert.equal(w.c.data.selectedText,'乙 03');const old=w.event({column:0,index:0});w.props({contextKey:'B'});w.props({contextKey:'old-value|Asia/Shanghai'});w.c.open();w.c.choose(old);w.c.confirm(old);assert(w.c.data.visible);assert.equal(w.c.data.selectedText,'乙 03');assert.equal(changes(w.c).length,0)
})
test('列滚动只浏览且没有原生动画末事件/延时竞态，确定只提交已点选draft',()=>{
 const years=Array.from({length:9999},(_,i)=>String(i+1)+'年'),w=selector({range:[years],value:[2025]});w.c.open();w.c.pageGroup(w.event({column:0,direction:1}));w.c.pageGroup(w.event({column:0,direction:1}));assert.equal(w.c.data.selectedText,'2026年');assert.equal(columns(w.c).length,0);w.c.confirm(w.event());assert.deepEqual(plain(changes(w.c)[0].detail),{value:[2025]});const code=fs.readFileSync(require.resolve('../miniprogram/components/large-wheel-picker/index.js'),'utf8');assert(!/nextTick|setTimeout|pickEnd|wheelChange/.test(code))
})
test('triggerLabel优先保留原值/时区aria，已选summary独立显示草稿关键值',()=>{
 const w=selector({range:[['14时','15时'],['45分','46分']],value:[0,1],triggerLabel:'选择时间，当前14:46，北京时间'});assert.equal(w.c.data.ariaLabel,w.c.properties.triggerLabel);w.c.open();w.c.choose(w.event({column:0,index:1}));assert.equal(w.c.data.selectedText,'15时 46分');assert.equal(w.c.data.ariaLabel,'选择时间，当前14:46，北京时间');w.props({triggerLabel:'',value:[1,1]});assert.match(w.c.data.ariaLabel,/15时.*46分/)
})
test('替换range内容重建renderTicket，未改变上下文也拒绝旧标签行',()=>{
 const w=selector();w.c.open();const old=w.event({column:0,index:1});w.props({range:[['新甲','新乙'],['01','02','03']]});assert(w.c.data.visible);w.c.choose(old);w.c.confirm(old);assert.equal(columns(w.c).length,0);w.c.choose(w.event({column:0,index:1}));assert.equal(w.c.data.selectedText,'新乙 02')
})
test('WXML仅点选列、双ticket和已选summary；26px行64高、翻组20px、安全区且无属性selector',()=>{
 const dir=path.resolve(__dirname,'../miniprogram/components/large-wheel-picker'),markup=fs.readFileSync(path.join(dir,'index.wxml'),'utf8'),css=fs.readFileSync(path.join(dir,'index.wxss'),'utf8');assert(markup.includes('wx:key="id"'));assert(markup.includes('data-render-ticket="{{renderer.id}}"'));assert(markup.includes('bindtap="choose"'));assert(markup.includes('bindtap="pageGroup"'));assert(markup.includes('{{selectedText}}'));assert(markup.includes('aria-label="{{ariaLabel}}"'));assert(!/<picker-view|bindscroll|bindpickend|bindchange/.test(markup));assert(css.includes('font-size:26px'));assert(css.includes('height:64px'));assert(css.includes('font-size:22px'));assert(css.includes('font-size:20px'));assert(css.includes('env(safe-area-inset-bottom)'));assert(!/[^{}]*\[[^\]]+\][^{}]*\{/.test(css))
})
test('共享和三类页面底部列表保留大字、行高、换行及有效颜色声明',()=>{
 const root=path.resolve(__dirname,'../miniprogram'),declarations=(file,selector)=>{const css=fs.readFileSync(path.join(root,file),'utf8'),body=css.split(selector+'{')[1]?.split('}')[0];assert(body,selector);return Object.fromEntries(body.split(';').filter(Boolean).map(part=>{const at=part.indexOf(':');return[part.slice(0,at),part.slice(at+1)]}))}
 for(const[file,header,action,row]of[
 ['components/large-selector/index.wxss','.selector-title','.selector-cancel','.selector-option'],
 ['pages/pondMaps/index.wxss','.station-picker-title','.pond-maps-page button.station-picker-action','.pond-maps-page button.station-picker-option'],
 ['pages/pondRegistry/index.wxss','.registry-picker-heading','.pond-registry-page .registry-picker-heading button','.pond-registry-page .registry-picker-row'],
 ['pages/equipment/index.wxss','.equipment-picker-head','.equipment-page .equipment-picker-head button','.equipment-page .equipment-picker-row']]){assert.equal(declarations(file,header)['font-size'],'24px');assert.equal(declarations(file,action)['font-size'],'22px');const body=declarations(file,row);assert.equal(body['font-size'],'22px');assert.equal(body['min-height'],'76px');assert.equal(body['line-height'],'1.6');assert.equal(body['white-space'],'normal');assert.match(body.color,/^#[A-Fa-f0-9]{6}$/)}
 assert.equal(declarations('components/large-selector/index.wxss','.selector-current-mark')['font-size'],'18px')
})
