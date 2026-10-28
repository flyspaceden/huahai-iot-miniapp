const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm')
const {page,input,pick}=require('./page-harness')
const ALL=['structure.station.read','structure.group.read','structure.unit.read','species.read','templates.read','production.read','inventory.read','production.stock','production.supplement','production.transfer','production.harvest','production.mortality','production.feed','production.close_cycle','production.observation','records.correct','records.void','inventory.issue','inventory.purchase','inventory.transfer','inventory.return','allocations.create']
function farm(handler=()=>({items:[]})){
 const stored=new Map(),requests=[],routes=[];let responder=handler
 const platform={getStorageSync:k=>structuredClone(stored.get(k)),setStorageSync:(k,v)=>stored.set(k,structuredClone(v)),navigateTo:x=>routes.push(x.url),switchTab:x=>routes.push(x.url),request:options=>{const url=new URL(options.url),route=url.pathname.replace(/^\/api\/iot\/farm\/v1\/organizations\/[^/]+/,'')+url.search;requests.push({path:route,method:options.method,body:structuredClone(options.data)});Promise.resolve().then(()=>responder(route,options.method,options.data)).then(data=>options.success({statusCode:200,data:{data,trace_id:'page-test'}})).catch(error=>error.reason_code==='NETWORK_ERROR'?options.fail({errMsg:error.message}):options.success({statusCode:error.status||503,data:{error:{reason_code:error.reason_code||'TEST_ERROR',message:error.message}}}))}}
 const filename=path.resolve(__dirname,'../miniprogram/services/farm.js'),module={exports:{}}
 vm.runInNewContext(fs.readFileSync(filename,'utf8'),{module,exports:module.exports,wx:platform,require:name=>name==='../config'?{apiBaseUrl:'https://page-test.invalid/api/iot/farm/v1'}:require(path.resolve(path.dirname(filename),name))},{filename})
 const f=module.exports;f.session.login({user:{user_id:'page-user'},access_token:'page-token'});f.session.select({}, {organization_id:'company-a',name:'测试公司A'});f.session.save('bootstrap',{member:{permissions:ALL},species:[]});f.session.save('directory',{stations:[],groups:[],units:[]})
 return{f,platform,requests,routes,stored,respond:next=>{responder=next},permissions:codes=>f.session.save('bootstrap',{member:{permissions:codes},species:[]})}
}
const offline=()=>Object.assign(new Error('离线测试'),{reason_code:'NETWORK_ERROR'})
const failure=(reason_code='SCOPE_FORBIDDEN',status=403)=>Object.assign(new Error('权限或范围已变化'),{reason_code,status})
function deferred(){let resolve,reject;const promise=new Promise((r,j)=>{resolve=r;reject=j});return{promise,resolve,reject}}
module.exports={farm,page,input,pick,ALL,offline,failure,deferred}
