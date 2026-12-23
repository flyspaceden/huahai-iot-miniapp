const f=require('../../services/farm')
const {displayError}=require('../../services/labels')
const {photoWall,category,days,UNIT,CATEGORIES,blank}=require('./photo-list')
const setTitle=title=>{if(typeof wx!=='undefined'&&wx&&typeof wx.setNavigationBarTitle==='function')wx.setNavigationBarTitle({title})}
const wall=photoWall(f)
const localPhotos=()=>f.queue.list().filter(x=>x.kind==='photo'&&x.state!=='SYNCED').reverse()
const FILTERS=[{key:'assignment_state',label:'归档状态',kind:'tabs',always:true,options:[{value:'ASSIGNED',label:'已归档'},{value:'UNASSIGNED',label:'未归档'},{value:'LOCAL',label:'待同步'},{value:'RETRACTED',label:'已撤销'}]},UNIT,category(),...days()]
Page({...wall,
 data:{isKoi:false,photoGroups:[],list:blank(),local:[],filter:'',note:'',noteExpanded:false,category:'NORMAL',categoryIndex:0,categories:CATEGORIES,error:'',localError:'',capturing:false},
 onShow(){this.hidden=false;f.tab(this,2);const generation=f.session.snapshot().generation;if(this.galleryGeneration!==undefined&&this.galleryGeneration!==generation){this.captureSequence=(this.captureSequence||0)+1;this.setData({capturing:false})}this.galleryGeneration=generation;this.reload()},onReachBottom(){return this.data.isKoi?this.loadMoreKoi():wall.onReachBottom.call(this)},
 // 锦鲤公司触底：让鱼列表组件读下一批
 loadMoreKoi(){const list=typeof this.selectComponent==='function'?this.selectComponent('#fish'):null;return list&&typeof list.loadMore==='function'?list.loadMore():undefined},
 // 退出登录连本机资料的页面副本一起收起；只是没权限时，本人的本机照片留着
 denied(e){return e.status===401?{local:[],note:'',noteExpanded:false,capturing:false}:{}},
 // 锦鲤公司：照片页换成“我的鱼”列表，不读农事照片；从锦鲤公司切回水产公司时标题改回“农事照片”（水产公司一直是 index.json 里的标题，不调用）。
 async reload(){if(f.isKoi())return this.reloadKoi();if(this.data.isKoi){this.setData({isKoi:false});setTitle('农事照片')}const scope=f.session.snapshot(),company=scope.userId+':'+scope.organizationId;if(this.companyKey!==undefined&&this.companyKey!==company){this.sequence=(this.sequence||0)+1;this.closePhotos();this.setData({filter:'',note:'',noteExpanded:false,category:'NORMAL',categoryIndex:0,local:[],error:'',localError:''})}this.companyKey=company;if(!f.requireCompany(this))return;this.sequence=(this.sequence||0)+1;let local=[],localError='';try{local=localPhotos()}catch(error){localError=displayError(error,'本机照片恢复记录暂不可读，请保留原件后重试')}this.setData({local,localError,error:''});if(this.data.permissions&&!this.data.permissions['photos.read']){this.closePhotos();this.setData({error:'当前账号没有公司照片查看权限，本机照片仍保留，可到待同步查看'});return}this.openPhotos(company,{filters:FILTERS,
  // “待同步”只看本机的，不问接口
  load:query=>query.values.assignment_state==='LOCAL'?(this.sequence++,{items:[],total:0}):this.readPhotos(query)});this.showUnits();return this.list.refresh()},
 // 等 wx:if 把 <koi-fish-list> 渲染出来（setData 回调）再取组件，切公司后组件是新建的也能拿到。
 reloadKoi(){this.closePhotos();if(!f.requireCompany(this))return;f.tab(this,2);setTitle('我的鱼');return new Promise(resolve=>this.setData({isKoi:true},()=>{const list=typeof this.selectComponent==='function'?this.selectComponent('#fish'):null;resolve(list?list.reload():undefined)}))},
 input(e){this.setData({note:e.detail.value})},toggleNote(){this.setData({noteExpanded:!this.data.noteExpanded})},category(e){this.setData({category:this.data.categories[Number(e.detail.value)].code,categoryIndex:Number(e.detail.value)})},
 async capture(e){if(this.data.capturing)return;const generation=f.session.snapshot().generation,captureSequence=(this.captureSequence||0)+1;this.captureSequence=captureSequence;this.setData({capturing:true,error:''});try{await f.capturePhotos({source:e.currentTarget.dataset.source,category:this.data.category,note:this.data.note});if(generation!==f.session.snapshot().generation)return;await this.reload();await f.queue.synchronize();if(generation===f.session.snapshot().generation)this.reload()}catch(e){if(captureSequence===this.captureSequence&&(generation===f.session.snapshot().generation||e.reason_code==='CONTEXT_CHANGED')&&!String(e.errMsg||e.message||'').includes('cancel')){if(e.refresh_local_photos&&generation===f.session.snapshot().generation){try{const local=localPhotos();if(local.length){this.setData({local,filter:'LOCAL'});if(this.list)await this.list.change({type:'pick',values:{assignment_state:'LOCAL'}})}}catch(_){}}f.error(this,e)}}finally{if(captureSequence===this.captureSequence)this.setData({capturing:false})}},openDay(e){f.route('/pages/unitGallery/day/index'+f.query({scope:'COMPANY',unit_id:this.list&&this.list.values.unit_id||'',date:e.currentTarget.dataset.date}))}
})
