const p=require('../shared')
const { listEvents, compare } = require('../../services/list-view')
const { actionName } = require('./actions')
const components={api:'接口服务',postgresql:'业务数据库',tdengine:'时序数据库',worker:'任务进程',disk:'磁盘',backup:'备份',mqtt:'设备消息服务',redis:'缓存'}
const TABS=[{value:'health',label:'系统健康'},{value:'audit',label:'操作记录'}]
const RESULTS=[['SUCCESS','成功','ok'],['FAILED','失败','crit'],['DENIED','被拒绝','warn'],['CONFLICT','有冲突','warn'],['RATE_LIMITED','太频繁','warn'],['CHALLENGE','等待验证','muted'],['RECORDED','已记录','muted']]
const opaque=value=>/^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i.test(value)
// 记录里操作人、公司只有编号：账号和公司名单各读一次对成名字。记录先出来，名字到了再补上；读不到下次再试。
function names(page){return page.namesRead||(page.namesRead=(async()=>{
 const all=async read=>{const rows=[],seen=new Set();let cursor='';for(;;){const result=p.pageResult(await read(cursor));rows.push(...result.items);if(!result.has_more||seen.has(result.next_cursor))return rows;cursor=result.next_cursor;seen.add(cursor)}}
 const ctx=await p.context(page),safe=promise=>promise.catch(()=>{page.namesRead=null;return null})
 const [users,companies]=await Promise.all([safe(all(cursor=>ctx.adminPage('/users'+p.query({limit:200,cursor})))),safe(all(cursor=>ctx.admin('/organizations'+p.query({management_summary:'true',sort:'name',limit:200,cursor}))))])
 // 没读出来的那份照旧，不拿空名单去改写名字、去掉已选的条件；短信登录的账号，登录名是一长串内部编号，不显示
 if(users)page.users=new Map(users.map(user=>{const name=String(user.display_name||'').trim(),login=String(user.login_name||'').trim().replace(/^sms_.*/,'');return [user.user_id,name&&login&&name!==login?name+'（'+login+'）':name||login]}).filter(([,name])=>name))
 if(companies)page.orgs=new Map(companies.map(row=>[row.organization_id,row.name]))
 const options=map=>[...map].map(([value,label])=>({value,label})).sort((a,b)=>compare(a.label,b.label))
 if(users)page.audit.options('actor',options(page.users));if(companies)page.audit.options('organization_id',options(page.orgs));page.audit.repaint()
})())}
function auditList(page){return p.createList(page,'audit',{name:'操作记录',id:'event_id',scope:p.key,errorText:p.err,
 filters:[{key:'actor',label:'操作人'},{key:'result',label:'结果',options:RESULTS.slice(0,4).map(([value,label])=>({value,label}))},{key:'time',label:'时间',kind:'time'},{key:'organization_id',label:'公司'}],
 sorts:[{key:'new',label:'最近的在前'},{key:'old',label:'最早的在前'}],
 // 排序只有 oldest_first；总数在响应头里拿不到，满一批就当还有
 load:async query=>{const ctx=await p.context(page);names(page)
  const rows=await ctx.admin('/audit-logs?'+p.listQuery({...query,sort:''})+(query.sort==='old'?'&oldest_first=true':''))
  if(!Array.isArray(rows))throw Error('操作记录返回不完整');return {items:rows,has_more:rows.length===query.limit}},
 view:row=>{const actor=String(row.actor_hint||''),target=String(row.target_hint||''),[,result,tone]=RESULTS.find(([code])=>code===row.result)||['','待核对','muted']
  return {event_id:row.event_id,action:actionName(row.action),result,tone,open:!!row.open,line:[p.chinaTime(row.occurred_at),page.users&&page.users.get(actor)||(!actor?'系统':!opaque(actor)?actor:page.users?'未识别账号':''),page.orgs&&page.orgs.get(row.organization_id)||''].filter(Boolean).join(' · '),
   ...(row.open?{target:page.orgs&&page.orgs.get(target)||page.users&&page.users.get(target)||target||'未提供',code:row.action,reason:row.reason_code||''}:{})}}})}
Page({...p.define({tab:'health',tabs:null,health:[],audit:p.blank()},async function(ctx){
  const tab=this.systemTab||'health';ctx.set({tab,tabs:p.segment('tab',tab,TABS)})
  if(tab==='audit'){ctx.set({loading:false});return this.audit.refresh()}
  const rows=await ctx.admin('/system/health');if(!Array.isArray(rows))throw Error('系统健康返回不完整')
  ctx.set({health:rows.map(row=>({component:components[row.component]||'其他组件',status:p.label(row.status),at:p.chinaTime(row.checked_at),reason:row.reason_code||''}))})
 },function(){if(this.audit)this.audit.stop();this.namesRead=this.users=this.orgs=null;this.audit=auditList(this)}),...listEvents,
 onReachBottom(){if(this.data.tab==='audit')return this.audit.more()},
 onPullDownRefresh(){return Promise.resolve(this.reload()).finally(()=>wx.stopPullDownRefresh())},
 pickTab(e){const tab=e.detail.values&&e.detail.values.tab;if(!TABS.some(row=>row.value===tab)||tab===this.data.tab)return;this.systemTab=tab;this.setData({tab,tabs:p.segment('tab',tab,TABS),loading:tab==='health'&&!this.data.health.length});p.toTop();return this.reload()},
 expand(e){const row=this.audit.rows.find(row=>row.event_id===e.currentTarget.dataset.id);if(row)this.audit.patch(row.event_id,{open:!row.open})},
 retryOriginal(){return p.retry(this)}
})
