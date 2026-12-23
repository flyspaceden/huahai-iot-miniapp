const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path')
const {createPhotoCapture}=require('../miniprogram/services/photos')
const {createSession}=require('../miniprogram/services/session'),{createQueue}=require('../miniprogram/services/queue'),{createFiles}=require('../miniprogram/services/files')
const store=new Map(),platform={getStorageSync:k=>store.get(k),setStorageSync:(k,v)=>store.set(k,structuredClone(v))},session=createSession(platform)
function choose(company){session.login({user:{user_id:'farmer'},access_token:'identity'});session.select({access_token:'company-token'},{organization_id:company})}
function loadPage(file,farm,wx){let page;vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../miniprogram/pages',file),'utf8'),{require:name=>name.endsWith('photo-list')?require('../miniprogram/pages/gallery/photo-list'):farm,Page:p=>page=p,wx,console,Date});page.data=structuredClone(page.data);page.setData=values=>Object.assign(page.data,values);return page}
async function run(){
 choose('A');const queue=createQueue(platform,session,{},()=>{}),frozen=session.snapshot();choose('B');assert.throws(()=>queue.add({path:'/photos',payload:{},frozen}),/切换/);assert.equal(queue.list().length,0)
 choose('A');let locationCallback;const locationWait=new Promise(resolve=>locationCallback=resolve)
 const file={local_path:'/persistent/A.jpg',owner_user_id:'farmer',owner_organization_id:'A'}
 const farm={session,queue,files:{capture:async()=>[file]},error:(page,e)=>page.setData({error:e.message}),requireCompany:()=>true,items:()=>[],photoItems:async()=>[],api:{get:async()=>({items:[]})},query:()=>'',tab:()=>{}}
 farm.capturePhotos=createPhotoCapture({getLocation:opts=>locationCallback(opts)},session,farm.files,queue)
 const gallery=loadPage('gallery/index.js',farm,{})
 const capture=gallery.capture({currentTarget:{dataset:{source:'camera'}}});const opts=await locationWait;choose('B');opts.success({latitude:23,longitude:112,accuracy:1});await capture;assert.equal(queue.list().length,0);assert.match(gallery.data.error,/原账号和原公司/);choose('A');assert.equal(queue.list().length,1,'photo survives account/company change during GPS wait');assert.equal(queue.list()[0].files[0].local_path,'/persistent/A.jpg')
 choose('A');let saveCallback;platform.getFileSystemManager=()=>({saveFile:options=>saveCallback=options});const files=createFiles(platform,{},session,()=>({apiBaseUrl:'https://farm.example/api'}));const saving=files.save('/temp/a.jpg','a.jpg',3,'image/jpeg');choose('B');saveCallback.success({savedFilePath:'/persistent/a.jpg'});await assert.rejects(saving,e=>e.reason_code==='CONTEXT_CHANGED')
 choose('A');let network=0;platform.getFileSystemManager=()=>({readFile:o=>o.success({data:Buffer.from('abc')})});platform.request=()=>network++
 const unsafe=createFiles(platform,{post:async()=>({asset_id:'one',upload_url:'https://attacker.example/content',upload_method:'PUT'})},session,()=>({apiBaseUrl:'https://farm.example/api'}));await assert.rejects(unsafe.upload({local_path:'/x',client_asset_id:'a',mime:'image/jpeg',size:3},'photo'),/保护登录会话/);assert.equal(network,0,'unknown upload origin must receive no token or bytes')
 let chosen;const pdfWx={chooseMessageFile:opts=>{chosen=opts}},pdfFarm={session,requireAction:()=>{},files:createFiles({...platform,getFileSystemManager:()=>({saveFile:o=>o.success({savedFilePath:'/persistent/pdf'})})},{},session,()=>({})),error:(page,e)=>page.setData({error:e.message})}
 const pdf=loadPage('pdfMerge/index.js',pdfFarm,pdfWx);const picking=pdf.files();choose('B');chosen.success({tempFiles:[{name:'A.pdf',path:'/temp/A.pdf',size:3}]});await picking;assert.equal(pdf.data.files.length,0);assert.match(pdf.data.error,/切换/)
 const login=fs.readFileSync(path.join(__dirname,'../miniprogram/pages/login/index.wxml'),'utf8');assert.match(login,/data-id="\{\{item\.organization_id\}\}" bindtap="apply"/);assert.match(login,/data-id="\{\{item\.request_id\}\}"/)
 console.log('PASS: 相机定位期间切公司、PDF选取期间切公司、持久化期间切公司、旧公司文件拒绝、跨源上传零Bearer零字节、申请公司与申请ID')
}
run().catch(e=>{console.error(e);process.exitCode=1})
