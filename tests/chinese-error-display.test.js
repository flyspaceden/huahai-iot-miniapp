const test=require('node:test')
const assert=require('node:assert/strict')
const {displayError}=require('../miniprogram/services/labels')
const {farm,page}=require('./production-page-harness')

test('中文业务含指标、单位、编号、协议及被引用品牌时保留原文',()=>{
 for(const message of ['单塘只能调严，不能放宽鱼种保护边界','请核对 pH、TDS、mg/L 与 MQTT/Modbus；盒子 HaaS506-ED1，编号0034','品牌“Network Error”在本塘暂无可用领料来源','编号TIMEOUT-GW请核对'])assert.equal(displayError(new Error(message)),message)
})

test('英文及中英混合的网络、平台和校验错误只显示中文，不改原错误',()=>{
 for(const message of ['Network Error','请求失败: Network Error','request:fail timeout','timeout','读取失败：TypeError: Cannot read properties of undefined','填写失败: Value error, Input should be a valid number']){
  const error=Object.assign(new Error(message),{reason_code:'ORIGINAL_CODE',status:503,trace_id:'trace-original',detail:{message}}),before={message:error.message,...error}
  const text=displayError(error);assert.match(text,/[\u3400-\u9fff]/);assert.doesNotMatch(text,/Network Error|request:fail|TypeError|Input should/);assert.deepEqual({message:error.message,...error},before)
 }
 assert.match(displayError({errMsg:'getLocation:fail auth deny'}),/定位/)
 assert.match(displayError({errMsg:'chooseMessageFile:fail unknown'}),/选择文件/)
})

test('未知英文按明确错误码或状态显示，未知对象和继承属性不能变成可见文本',()=>{
 assert.match(displayError({message:'Forbidden',status:403,reason_code:'UNKNOWN'}),/没有这项权限/)
 assert.match(displayError({message:'Conflict',reason_code:'VERSION_CONFLICT',status:409}),/重新读取/)
 for(const value of [new Error('unexpected provider reply'),null,{}, {message:'__proto__',reason_code:'__proto__'}])assert.equal(displayError(value,'读取未完成，请重试'),'读取未完成，请重试')
})

test('统一页面错误只转展示文字，原status/code/详情及本机队列不改变',()=>{
 const h=farm(()=>({})),p={setData(value){this.data=value}},error=Object.assign(new Error('Request failed with status code 403'),{status:403,reason_code:'SCOPE_FORBIDDEN',trace_id:'trace-id',detail:{raw:'Forbidden'}}),before=JSON.stringify(h.f.queue.list())
 h.f.error(p,error);assert.match(p.data.error,/无权|权限/);assert.equal(error.message,'Request failed with status code 403');assert.equal(error.reason_code,'SCOPE_FORBIDDEN');assert.equal(error.status,403);assert.equal(error.detail.raw,'Forbidden');assert.equal(JSON.stringify(h.f.queue.list()),before)
})

test('同步页中文投影不改原失败诊断、命令、现场数据及队列分类',()=>{
 const h=farm(()=>({})),command=h.f.queue.add({path:'/production/events',payload:{event_type:'FEED',occurred_at:'2026-10-25T08:00:00.123456+08:00',feeds:[{quantity_kg:'2'}]}})
 h.f.queue.update(command.id,{state:'NEEDS_ATTENTION',error:'请求失败: Network Error',reason_code:'NETWORK_ERROR',trace_id:'original-trace'})
 const before=JSON.stringify(h.f.queue.list()),p=page('sync',h.f);p.reload();assert.match(p.data.items[0].error,/网络/);assert.doesNotMatch(p.data.items[0].error,/Network Error/);assert.equal(JSON.stringify(h.f.queue.list()),before);assert.equal(p.data.items[0].id,command.id);assert.equal(p.data.items[0].state,'NEEDS_ATTENTION');assert.equal(h.requests.length,0)
})


test('精确功能权限拒绝不泄漏内部动作字符串，业务中文和原Error诊断保持',()=>{
 for(const [permission,expected] of [['iot.alert_rules.read','没有查看预警规则的权限，请联系公司负责人'],['iot.alert_rules.edit','没有此操作权限，请联系公司负责人'],['inventory.issue','没有此操作权限，请联系公司负责人']]){
  const message='没有此功能动作权限: '+permission,error=Object.assign(new Error(message),{reason_code:'SCOPE_FORBIDDEN',status:403,trace_id:'private-trace',details:{permission}}),before={message:error.message,...error};assert.equal(displayError(error),expected);assert(!displayError(error).includes(permission));assert.deepEqual({message:error.message,...error},before)
 }
 const business='请核对编号iot.alert_rules.read后再提交';assert.equal(displayError(new Error(business)),business)
})

test('未接入读取适配显示用户可理解的中文，仅映射明确错误码或精确原文',()=>{
 for(const error of [Object.assign(new Error('知识读取适配尚未配置'),{reason_code:'IOT_READ_UNAVAILABLE',status:503}),Object.assign(new Error('upstream reader absent'),{reason_code:'IOT_READ_UNAVAILABLE',status:503}),new Error('物联网读取适配尚未配置')]){const before={message:error.message,...error};assert.equal(displayError(error),'资料尚未接入，请联系公司负责人');assert.deepEqual({message:error.message,...error},before)}
 const original='原文中提到“知识读取适配尚未配置”，请核对资料';assert.equal(displayError(new Error(original)),original)
})
