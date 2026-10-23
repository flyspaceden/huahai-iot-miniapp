function createRulePage(f,options){
 const initial={loading:false,saving:false,error:'',notice:'',permissions:{},...options.data}
 const page={
  data:initial,
  onLoad(values={}){this.options=values;if(options.onLoad)options.onLoad.call(this,values)},
  onShow(){this.hidden=false;const generation=f.session.snapshot().generation;if(f.session.subscribe)this.contextUnsubscribe=f.session.subscribe(()=>{if(!this.hidden&&f.session.snapshot().generation!==generation)this.clear('登录或公司已切换，请重新读取')});return this.reload()},
  onHide(){this.hidden=true;if(this.contextUnsubscribe){this.contextUnsubscribe();this.contextUnsubscribe=null}this.sequence=(this.sequence||0)+1},onUnload(){this.onHide()},
  current(scope,sequence){return !this.hidden&&this.sequence===sequence&&f.session.snapshot().generation===scope.generation},
  clear(message=''){this.sequence=(this.sequence||0)+1;this.setData({...JSON.parse(JSON.stringify(initial)),error:message})},
  fail(error,scope,sequence){if(this.current(scope,sequence)||f.sessionExpired(error,scope)){if([401,403].includes(error.status)){this.clear(error.message);return}this.setData({error:error.message||'读取失败，请重试'})}},
  async reload(){if(!f.requireCompany(this)){this.clear();return}const scope=f.session.snapshot(),sequence=this.sequence=(this.sequence||0)+1;this.loadedGeneration=scope.generation;this.setData({...JSON.parse(JSON.stringify(initial)),permissions:f.permissions(),loading:true});try{await options.load.call(this,scope,sequence)}catch(error){this.fail(error,scope,sequence)}finally{if(this.current(scope,sequence))this.setData({loading:false})}},
  go(e){if(this.loadedGeneration===f.session.snapshot().generation&&!this.hidden)f.route(e.currentTarget.dataset.url)},
  ...options.methods
 }
 return page
}
module.exports={createRulePage}
