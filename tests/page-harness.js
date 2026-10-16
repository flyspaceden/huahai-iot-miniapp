const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path')
function page(route,f){let p;const filename=path.join(__dirname,'../miniprogram/pages',route+'/index.js');vm.runInNewContext(fs.readFileSync(filename,'utf8'),{Page:x=>p=x,require:name=>name.endsWith('/farm')?f:require(path.resolve(path.dirname(filename),name)),console});p.data=structuredClone(p.data);p.setData=values=>{for(const [key,value] of Object.entries(values)){const parts=key.replace(/\[(\d+)\]/g,'.$1').split('.');let target=p.data;for(const part of parts.slice(0,-1))target=target[part];target[parts.at(-1)]=value}};return p}
const pick=value=>({detail:{value:String(value)}}),input=(field,value,index)=>({currentTarget:{dataset:{field,index}},detail:{value}})
module.exports={page,pick,input}
