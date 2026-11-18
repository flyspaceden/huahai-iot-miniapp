const f=require('../../../services/farm'),s=require('../../../services/reports')
const {createRulePage}=require('../../../services/rule-page'),api=s.createReports(f.api)
Page(createRulePage(f,{
 data:{access:{},canAdd:false,rows:[],units:[],batches:[],targetLabel:'全部授权资料',cursor:null,hasMore:false},
 load:async function(scope,sequence){const options=await api.options();if(!this.current(scope,sequence))return;if(!options.permissions.can_read_lab&&!options.permissions.can_edit_lab)throw Object.assign(Error('暂无检测资料查看或编辑权限'),{status:403})
  const unit=options.unit_options.find(row=>row.unit_id===this.options.unit_id),batch=options.batch_options.find(row=>row.batch_id===this.options.batch_id)
  if(this.options.unit_id&&!unit||this.options.batch_id&&!batch)throw Error('原塘口或批次已不在当前资料授权范围，请从我的重新进入')
  this.filter=unit?{unit_id:unit.unit_id}:batch?{batch_id:batch.batch_id}:{}
  this.setData({access:options.permissions,canAdd:options.permissions.can_edit_lab&&(unit?[unit]:batch?[batch]:[...options.unit_options,...options.batch_options]).some(row=>row.can_edit_lab),targetLabel:unit?unit.choiceLabel:batch?batch.choiceLabel:'全部授权资料'})
  await this.read(scope,sequence)
 },methods:{
  async read(scope=f.session.snapshot(),sequence=this.sequence,cursor=''){const request=this.listRequest=(this.listRequest||0)+1,active=()=>this.current(scope,sequence)&&request===this.listRequest
   this.setData({loading:true,error:''});if(!cursor)this.cursors=new Set()
   try{if(cursor&&this.cursors.has(cursor))throw Error('资料分页没有继续，请重新读取');const value=await api.labs({...this.filter,cursor,limit:20});if(!active())return;if(!value.permissions.can_read_lab&&!value.permissions.can_edit_lab)throw Object.assign(Error('检测资料权限已变化，请重新读取'),{status:403});if(cursor)this.cursors.add(cursor)
    this.setData({rows:cursor?this.data.rows.concat(value.items.filter(row=>!this.data.rows.some(old=>old.document_id===row.document_id))):value.items,access:value.permissions,cursor:value.next_cursor,hasMore:value.has_more})
   }catch(error){if(active())this.fail(error,scope,sequence)}finally{if(active())this.setData({loading:false})}
  },
  more(){if(!this.hidden&&!this.data.loading&&this.data.hasMore)return this.read(f.session.snapshot(),this.sequence,this.data.cursor)},
  add(){if(this.hidden||this.loadedGeneration!==f.session.snapshot().generation||!this.data.access.can_edit_lab||!this.data.canAdd)return;f.route('/pages/reports/materials/edit/index'+f.query(this.filter))},
  open(e){if(this.hidden||this.loadedGeneration!==f.session.snapshot().generation)return;const row=this.data.rows.find(item=>item.document_id===e.currentTarget.dataset.id);if(row&&(this.data.access.can_read_lab||this.data.access.can_edit_lab))f.route('/pages/reports/materials/edit/index'+f.query({id:row.document_id}))}
 }
}))
