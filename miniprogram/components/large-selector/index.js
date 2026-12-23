const f=require('../../services/farm')
const {named}=require('../../services/list-view')
// 选项多（上百口塘、批次）时先给一个输入框找名字；一次画 60 个，往下滑接着画
const MANY=12,BATCH=60
const scopeKey=()=>{const value=f.session.snapshot();return [value.userId,value.organizationId,value.generation].join(':')}
Component({
 properties:{range:{type:Array,value:[]},rangeKey:{type:String,value:''},value:{type:Number,value:-1},disabled:{type:Boolean,value:false},title:{type:String,value:'选择选项'}},
 data:{visible:false,many:false,options:[],currentIndex:-1,currentLabel:'',ticket:0},
 observers:{'range,rangeKey,value,disabled':function(){this.sync()}},
 lifetimes:{attached(){this.hidden=false;this.sync();this.unsubscribe=f.session.subscribe?f.session.subscribe(()=>this.close()):null},detached(){this.hidden=true;this.close();if(this.unsubscribe)this.unsubscribe()}},
 pageLifetimes:{hide(){this.hidden=true;this.close()},show(){this.hidden=false;this.sync()}},
 methods:{
    setTabBarOverlay(open) {
      if (open && !this.pickerTabBar) {
        const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [], page = pages[pages.length - 1]
        this.pickerTabBar = page && typeof page.getTabBar === 'function' ? page.getTabBar() : null
      }
      const bar = this.pickerTabBar
      if (bar && typeof bar.setPickerOpen === 'function') bar.setPickerOpen(this, open)
      if (!open) this.pickerTabBar = null
    },

  signature(){return JSON.stringify([this.properties.range,this.properties.rangeKey])},
  sync(){this.close();const raw=this.properties.value,index=raw===null||raw===undefined||raw===''?-1:Number(raw),range=this.properties.range||[],valid=Number.isInteger(index)&&index>=0&&index<range.length,row=valid?range[index]:null;this.setData({currentIndex:valid?index:-1,currentLabel:valid?this.label(row):''})},
  label(row){if(row&&typeof row==='object')return typeof row[this.properties.rangeKey]==='string'?row[this.properties.rangeKey]:'选项名称待核对';return row===null||row===undefined?'选项名称待核对':String(row)},
  open(){if(this.properties.disabled||this.hidden)return;this.setTabBarOverlay(true);const ticket=this.data.ticket+1;this.openScope=scopeKey();this.openSignature=this.signature();this.word='';this.all=(this.properties.range||[]).map((row,index)=>({index,label:this.label(row),unavailable:!!(row&&typeof row==='object'&&(row.unavailable===true||row.disabled===true))}));this.setData({visible:true,ticket,many:this.all.length>MANY,options:this.lay(this.data.currentIndex+BATCH)})},
  // index 始终是原来第几项：找到以后点的还是那一项
  lay(limit){const rows=this.word?this.all.filter(row=>named(row.label,this.word)):this.all;this.found=rows.length;return rows.slice(0,Math.max(BATCH,limit))},
  find(event){if(!this.data.visible)return;this.word=(event.detail&&event.detail.value)||'';this.setData({options:this.lay(BATCH)})},
  more(){const shown=this.data.options.length;if(this.data.visible&&shown<this.found)this.setData({options:this.lay(shown+BATCH)})},
  close(){this.openScope=null;this.openSignature=null;this.all=[];this.setData({visible:false,options:[],ticket:(this.data.ticket||0)+1});this.setTabBarOverlay(false)},
  choose(event){const index=Number(event.currentTarget.dataset.index),ticket=Number(event.currentTarget.dataset.ticket);if(!this.data.visible||this.properties.disabled||this.hidden||ticket!==this.data.ticket||this.openScope!==scopeKey()||this.openSignature!==this.signature()){this.close();return}const row=this.all[index];if(!Number.isInteger(index)||!row||row.unavailable)return;this.close();this.triggerEvent('change',{value:index})},
  preventPageScroll(){}
 }
})
