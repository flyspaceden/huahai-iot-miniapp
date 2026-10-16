const assert=require('node:assert/strict')
const {createApi}=require('../miniprogram/services/api')
const session={snapshot:()=>({userId:'user',organizationId:'company',token:'local-test',generation:1})}
async function run(){
 for(const platformMessage of ['request:fail','request:fail timeout','']){
  const api=createApi({request:options=>options.fail({errMsg:platformMessage})},()=>({apiBaseUrl:'http://127.0.0.1:8941',localTest:true}),session)
  await assert.rejects(api.get('/photos'),error=>error.reason_code==='NETWORK_ERROR'&&error.retryable===true&&error.message.includes('网络暂时连接不上')&&error.detail.platform_error===platformMessage)
 }
 console.log('PASS: network failures show Chinese recovery guidance and retain platform diagnostics')
}
run().catch(error=>{console.error(error);process.exitCode=1})
