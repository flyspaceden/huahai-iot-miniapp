const test=require('node:test'),assert=require('node:assert/strict')
const {farm,page}=require('./production-page-harness')
function fixture(mime){
 const h=farm(()=>{throw Error('本机预览不得联网')}),document=mime==='application/pdf';h.f.queue.add({kind:document?'document':'photo',path:document?'/document-jobs':'/photos',payload:document?{name:'保留原PDF任务'}:{note:'保留原命令'},files:[{local_path:'/persistent/file-with-no-extension',mime}]})
 const before=JSON.stringify(h.f.queue.list()),calls=[],wx={openDocument:options=>calls.push(options),previewImage:options=>calls.push(options)},p=page('sync',h.f,wx)
 return{...h,p,calls,before,open(){p.preview({currentTarget:{dataset:{path:'/persistent/file-with-no-extension'}}})}}
}
test('本机无后缀PDF明确使用pdf类型，不当成图片或改变原队列',()=>{
 const h=fixture('application/pdf');h.open();assert.equal(h.calls.length,1);assert.equal(h.calls[0].fileType,'pdf');assert.equal(h.calls[0].filePath,'/persistent/file-with-no-extension');assert.equal(JSON.stringify(h.f.queue.list()),h.before);assert.equal(h.requests.length,0)
})
for(const mime of ['application/pdf','image/jpeg'])test(mime+'本机预览失败显示中文，换公司后旧失败不覆盖新页面',()=>{
 const h=fixture(mime);h.open();assert.equal(typeof h.calls[0].fail,'function');h.calls[0].fail({errMsg:'preview:fail ENOENT /private/raw'});assert.match(h.p.data.error,/本机.*(?:无法打开|无法预览|暂时无法)/);assert.doesNotMatch(h.p.data.error,/ENOENT|private|fail/);assert.equal(JSON.stringify(h.f.queue.list()),h.before)
 h.f.session.select({access_token:'B-only'},{organization_id:'B'});h.p.setData({error:'新公司提示'});h.calls[0].fail({errMsg:'late old failure'});assert.equal(h.p.data.error,'新公司提示');assert.equal(h.requests.length,0)
})
