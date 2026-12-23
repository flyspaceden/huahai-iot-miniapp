const p=require('../shared')
const { listEvents } = require('../../services/list-view')
// 全部公司管理：每行直接“进入”；点公司名从底部弹出卡片（列表再长也在眼前）；搜索在服务端全部公司里找。
const initial={companies:p.blank(),forPeople:false,editor:false,editing:false,target:'',name:'',credit:'',adminName:'',adminPhone:'',version:0,detail:null}
const base=p.define(initial,async function(ctx){
 // 公司卡片还没读出资料就离开了：回来时收起，点一下重新读
 if(this.data.editor&&this.data.target&&!this.data.detail)this.close()
 ctx.set({forPeople:!!this.forPeople,loading:false});await this.companies.refresh()
},function(){if(this.companies)this.companies.stop();this.companies=p.companyList(this,'companies')})
Page({...base,...listEvents,
 onLoad(options={}){base.onLoad.call(this,options);this.forPeople=options.next==='people'},
 onReachBottom(){return this.companies.more()},
 noop(){},
 create(){if(this.data.busy||this.data.unknown)return;this.detailSequence=(this.detailSequence||0)+1;this.setData({editor:true,editing:false,target:'',name:'',credit:'',adminName:'',adminPhone:'',version:0,detail:null,error:'',notice:''})},
 row(e){const target=p.id(e.currentTarget.dataset.id);return target&&this.companies.rows.find(item=>item.organization_id===target)||null},
 // 行右侧“进入”：一步进入公司（“人员”入口则进入人员名单），不再弹确认框。
 quickEnter(e){if(this.data.busy||this.data.unknown)return;const row=this.row(e);if(!row)return;if(row.status==='INACTIVE')return this.setData({error:'公司已停用，不能进入。'});return this.enterCompany(row,this.forPeople?'/people/list/index':'/pages/home/index')},
 // 点公司名：先弹出卡片显示“正在读取”，再填详情，点了立刻有反应。
 async open(e){if(this.data.busy||this.data.unknown)return;const row=this.row(e);if(!row)return;if(this.forPeople)return this.quickEnter(e);const target=row.organization_id;const ticket=this.detailSequence=(this.detailSequence||0)+1;const ctx=this.ctx;ctx.set({editor:true,editing:false,detail:null,target,name:row.name,credit:'',version:0,loading:true,error:'',notice:''});try{const detail=p.company(await ctx.admin('/organizations/'+encodeURIComponent(target)));if(ticket!==this.detailSequence)return;ctx.set({detail,name:detail.name,credit:detail.credit_subject_ref,version:detail.version})}catch(e){if(ticket===this.detailSequence)ctx.set({error:p.err(e)})}finally{if(ticket===this.detailSequence)ctx.set({loading:false})}},
 close(){if(this.data.busy)return;this.detailSequence=(this.detailSequence||0)+1;this.setData({editor:false,editing:false,detail:null,target:'',loading:false,error:''})},
 startEdit(){if(!this.data.busy&&!this.data.unknown&&this.data.detail)this.setData({editing:true,error:''})},
 cancelEdit(){const detail=this.data.detail;if(this.data.busy||this.data.unknown||!detail)return;this.setData({editing:false,name:detail.name,credit:detail.credit_subject_ref,error:''})},
 async save(){if(this.data.busy||this.data.unknown||!this.data.editor)return;if(!this.data.target)return this.openCompany();if(!this.data.detail||!this.data.editing)return;const name=this.data.name.trim(),credit=this.data.credit.trim();if(!name||Array.from(name).length>256||Array.from(credit).length>256){this.setData({error:'公司名称为1–256字，确权引用最多256字。'});return}const target=this.data.target;const data={name,credit_subject_ref:credit||null,version:this.data.version};const result=await p.mutate(this,{channel:'admin',path:'/organizations/'+encodeURIComponent(target),method:'PATCH',data,ifMatch:String(this.data.version),label:'保存公司资料：'+name,kind:'company',target});if(result&&this.ctx.active()){this.setData({editor:false,editing:false,detail:null,target:'',notice:'公司资料已保存。'});await this.companies.refresh()}},
 async openCompany(){const name=this.data.name.trim(),adminName=this.data.adminName.trim(),phone=this.data.adminPhone.replace(/\s/g,'');if(!name||Array.from(name).length>256){this.setData({error:'请填写公司名称（1–256字）。'});return}if(!adminName||Array.from(adminName).length>64){this.setData({error:'请填写公司超级管理员姓名。'});return}if(!/^1[3-9]\d{9}$/.test(phone)){this.setData({error:'请填写正确的 11 位手机号'});return}const result=await p.mutate(this,{channel:'admin',path:'/organizations/open',method:'POST',data:{name,super_admin_name:adminName,super_admin_phone:phone},label:'开通公司：'+name,kind:'open'});if(result&&this.ctx.active()){this.setData({editor:false,editing:false,detail:null,target:'',notice:result.name+'已开通'});await this.companies.refresh()}},
 async enter(){if(this.data.busy||this.data.unknown||!this.data.detail)return;return this.enterCompany(this.data.detail,'/pages/home/index')},
 async enterCompany(company,url){const ctx=this.ctx;if(!ctx||!company||!ctx.active())return;ctx.set({busy:true,error:''});try{await p.f.enterPlatformCompany(company);if(!this.hidden)wx.reLaunch({url})}catch(e){if(!this.hidden)this.setData({error:p.err(e)})}finally{if(!this.hidden)this.setData({busy:false})}},
 section(e){const value=e.currentTarget.dataset.page;if(!['people','devices'].includes(value)||!this.data.detail||this.data.busy||this.data.unknown)return;if(value==='people')return this.enterCompany(this.data.detail,'/people/list/index');p.f.route('/platform/devices/index?org='+encodeURIComponent(this.data.detail.organization_id))},
 async retryOriginal(){const result=await p.retry(this);if(this.ctx.active()&&(result||!this.data.unknown&&this.data.notice)){this.setData({editor:false,editing:false,detail:null,target:'',...(result&&result.super_admin?{notice:result.name+'已开通'}:{})});await this.companies.refresh()}}
})
