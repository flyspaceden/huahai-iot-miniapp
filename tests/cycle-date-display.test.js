const assert=require('node:assert/strict'),test=require('node:test'),fs=require('node:fs'),path=require('node:path')
const {cycleView}=require('../miniprogram/pages/history/display')

test('日期矛盾醒目显示但不把已结束轮次重开，未知码不冒充正常',()=>{
 const original={cycle_id:'cycle',state:'CLOSED',opened_at:'2026-10-17T00:00:00Z',closed_at:'2026-10-16T00:00:00Z',date_issue_codes:['CYCLE_START_AFTER_END','CYCLE_DATE_OVERLAP']},view=cycleView(original)
 assert.equal(view.state,'CLOSED');assert.equal(view.state_text,'已结束');assert.equal(view.date_issue_text,'开始晚于结束；养殖轮次重叠');assert.equal(original.date_issue_text,undefined)
 assert.equal(cycleView({...original,date_issue_codes:['NEW_CODE']}).date_issue_text,'日期需核对');assert.equal(cycleView({...original,date_issue_codes:undefined}).date_issue_text,'')
 for(const page of ['unit','batch/detail'])assert.match(fs.readFileSync(path.join(__dirname,'../miniprogram/pages',page,'index.wxml'),'utf8'),/wx:if="\{\{item.date_issue_text\}\}"[^>]*>\{\{item.date_issue_text\}\} · 待负责人核对/)
})
