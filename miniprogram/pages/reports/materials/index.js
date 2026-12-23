const f=require('../../../services/farm'),s=require('../../../services/reports'),c=require('../../../services/lab-category')
const {createRulePage}=require('../../../services/rule-page'),api=s.createReports(f.api)
const {createList,listEvents,blank}=require('../../../services/list-view')
const scopes=[{value:'COMPANY',label:'公司'},{value:'STATION',label:'基地'},{value:'UNIT',label:'塘口或地块'}]
// 离到期还有几天：和后端“30 天内到期”同一口径（按北京时间的今天，含当天和第 30 天）
const daysLeft=day=>Math.round((Date.parse(day)-Date.parse(c.shanghaiToday()))/86400000)
// 列表不放进页面初值：重新读取时整页回到初值，列表留在原处，从资料详情回来不跳回开头
const page=createRulePage(f,{
 data:{access:{},canAdd:false,targetLabel:'全部授权资料'},
 onLoad(){this.makeList()},
 load:async function(scope,sequence){const options=await api.options();if(!this.current(scope,sequence))return;this.catalog=options;if(!options.permissions.can_read_lab&&!options.permissions.can_edit_lab)throw Object.assign(Error('暂无检测资料查看或编辑权限'),{status:403})
  const unit=options.unit_options.find(row=>row.unit_id===this.options.unit_id),batch=options.batch_options.find(row=>row.batch_id===this.options.batch_id)
  if(this.options.unit_id&&!unit||this.options.batch_id&&!batch)throw Error('原塘口或批次已不在当前资料授权范围，请从我的重新进入')
  this.filter=unit?{unit_id:unit.unit_id}:batch?{batch_id:batch.batch_id}:{}
  this.setData({access:options.permissions,canAdd:options.permissions.can_edit_lab&&(!unit&&!batch&&(options.permissions.can_edit_company_lab===true||(options.station_options||[]).some(row=>row&&row.can_edit_lab===true))||(unit?[unit]:batch?[batch]:[...options.unit_options,...options.batch_options]).some(row=>row.can_edit_lab)),listOn:true,targetLabel:unit?unit.choiceLabel:batch?batch.choiceLabel:'全部授权资料'})
  // 只看一口塘、一个批次时不按归属筛
  this.labs.options('scope_level',unit||batch?[]:scopes)
  await this.labs.refresh()
 },methods:{...listEvents,
  makeList(){if(this.labs)this.labs.stop();this.labs=createList(this,'labs',{name:'资料',unit:'份',id:'document_id',search:'资料名称',empty:'还没有资质或检测资料',scope:()=>f.session.snapshot().generation,
    filters:[{key:'category',label:'分类',kind:'tabs',always:true,options:[{value:'QUALIFICATION',label:'资质证照'},{value:'LAB_REPORT',label:'检测报告'},{value:'OTHER',label:'其他'}]},{key:'expiry',label:'有效期',options:[{value:'expired',label:'已过期'},{value:'soon',label:'30 天内到期'}]},{key:'scope_level',label:'归属'}],
    sorts:[{key:'-created_at',label:'最近上传的在前'},{key:'valid_until',label:'先到期的在前'},{key:'title',label:'按名称'}],
    load:query=>this.readLabs(query),view:row=>this.rowView(row),errorText:f.displayError});this.setData({listOn:false,labs:blank()})},
  async readLabs({values,...rest}){const scope=f.session.snapshot(),sequence=this.sequence
   try{const value=await api.labs({...this.filter,...values,...rest});if(!value.permissions.can_read_lab&&!value.permissions.can_edit_lab)throw Object.assign(Error('检测资料权限已变化，请重新读取'),{status:403});if(this.current(scope,sequence))this.setData({access:value.permissions});return value
   }catch(error){if([401,403].includes(error.status))this.fail(error,scope,sequence);throw error}
  },
  // 单元级资料的归属标签按关联单元类型：全是地块写“地块”，塘口和地块都有写“塘口和地块”，其余保持“本塘”
  rowView(row){const left=row.valid_until?daysLeft(row.valid_until):null
   return{document_id:row.document_id,title:row.title,categoryLabel:row.categoryLabel,scopeLabel:row.scope_level==='UNIT'&&Array.isArray(row.unit_ids)?c.unitScopeLabel(row.unit_ids,(this.catalog||{}).unit_options,row.scopeLabel):row.scopeLabel,
    stopped:row.status!=='ACTIVE',versionLabel:row.current_version>1?'第 '+row.current_version+' 版':'',expired:row.expired,dueLabel:left===null?'':row.expired?'已过期':left===0?'今天到期':left<=30?'还有 '+left+' 天到期':'',validLabel:row.valid_until?'有效期至 '+row.valid_until:''}},
  onReachBottom(){if(this.data.listOn&&!this.hidden)return this.labs.more()},
  add(){if(this.hidden||this.loadedGeneration!==f.session.snapshot().generation||!this.data.access.can_edit_lab||!this.data.canAdd)return;f.route('/pages/reports/materials/edit/index'+f.query(this.filter))},
  open(e){if(this.hidden||this.loadedGeneration!==f.session.snapshot().generation)return;const row=this.labs.rows.find(item=>item.document_id===e.currentTarget.dataset.id);if(row&&(this.data.access.can_read_lab||this.data.access.can_edit_lab))f.route('/pages/reports/materials/edit/index'+f.query({id:row.document_id}))}
 }
})
// 登录、公司或权限变了：列表也一起清掉
const clear=page.clear;page.clear=function(message){this.makeList();clear.call(this,message)}
Page(page)
