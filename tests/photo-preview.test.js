const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path')

function fixture() {
  let p
  const state = { generation: 1 }, calls = { signs: 0, downloads: [], previews: [] }
  const f = { session: { snapshot: () => ({ ...state }) }, mediaUrl: value => 'https://farm.invalid' + value,
    api: { post: async (url, body) => { calls.signs++; assert.equal(url, '/media/asset/access-url'); assert.equal(body.purpose, 'VIEW'); return { url: '/private/fresh' } } },
    error: (page, error) => page.setData({ error: error.message }) }
  const wx = { downloadFile: options => calls.downloads.push(options), previewImage: options => { calls.previews.push(options); options.success({}) } }
  require('./media-download-stub').downloadStub(f, wx)
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../miniprogram/pages/gallery/detail/index.js'), 'utf8'), { Page: value => { p = value }, require: () => f, wx })
  p.data = { ...p.data, photo: { asset_id: 'asset' }, url: 'https://farm.invalid/private/old' }; p.sequence = 1
  p.setData = value => Object.assign(p.data, value)
  return { p, f, state, calls }
}
async function downloadStarted(h) { for (let i = 0; i < 10 && !h.calls.downloads.length; i++) await Promise.resolve(); assert.equal(h.calls.downloads.length, 1) }

test('原图预览重验当前权限，再下载临时原件并打开；重复点击不重复请求', async () => {
  const h = fixture(), preview = h.p.preview(); await downloadStarted(h)
  await h.p.preview(); assert.equal(h.calls.signs, 1)
  assert.equal(h.calls.downloads[0].url, 'https://farm.invalid/private/fresh')
  h.calls.downloads[0].success({ statusCode: 200, tempFilePath: '/wx-tmp/original.png' }); await preview
  assert.deepEqual(Array.from(h.calls.previews[0].urls), ['/wx-tmp/original.png'])
})
test('本机原件直接预览，不上传或申请私链', async () => {
  const h = fixture(); h.p.data.local = true; h.p.data.url = '/wx-local/kept.png'; await h.p.preview()
  assert.equal(h.calls.signs, 0); assert.equal(h.calls.downloads.length, 0)
  assert.deepEqual(Array.from(h.calls.previews[0].urls), ['/wx-local/kept.png'])
})
for (const result of [{ statusCode: 403 }, { statusCode: 200 }]) test('下载未成功不能打开空白预览：' + JSON.stringify(result), async () => {
  const h = fixture(), preview = h.p.preview(); await downloadStarted(h); h.calls.downloads[0].success(result); await preview
  assert.equal(h.calls.previews.length, 0); assert.match(h.p.data.error, /下载未完成|当前照片不可访问/); if(result.statusCode===403)assert.equal(h.p.data.url,'')
})
test('网络失败和原生预览失败显示可重试错误', async () => {
  const h = fixture(), first = h.p.preview(); await downloadStarted(h); h.calls.downloads[0].fail({ errMsg: 'raw upstream url' }); await first
  assert.equal(h.p.data.error, '文件下载失败，请检查网络后重试')
  h.p.data.local = true; h.p.data.url = '/wx-local/kept.png'; h.calls.previews.length = 0
  // 同一个页面逻辑捕获原生 API 的失败，不泄漏下载地址。
  const source = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/gallery/detail/index.js'), 'utf8')
  let p; vm.runInNewContext(source, { Page: value => { p = value }, require: () => h.f, wx: { previewImage: options => options.fail({}) } })
  p.data = { ...p.data, local: true, url: '/wx-local/kept.png' }; p.setData = value => Object.assign(p.data, value); await p.preview()
  assert.equal(p.data.error, '原图无法打开，请重试')
})
for (const change of ['company', 'reload', 'unload']) test(change + '后，旧下载不能弹出原图或覆盖新错误', async () => {
  const h = fixture(), preview = h.p.preview(); await downloadStarted(h)
  if (change === 'company') h.state.generation++; else if (change === 'unload') h.p.onUnload(); else h.p.sequence++
  h.p.data.error = '新页面状态'; h.calls.downloads[0].success({ statusCode: 200, tempFilePath: '/wx-tmp/old.png' }); await preview
  assert.equal(h.calls.previews.length, 0); assert.equal(h.p.data.error, '新页面状态')
})
test('签图失权不下载并清掉旧图与编辑入口', async () => {
  const h = fixture(); h.f.api.post = async () => { throw Object.assign(new Error('当前照片不可访问'), { status: 403 }) }
  await h.p.preview(); assert.equal(h.calls.downloads.length, 0); assert.equal(h.p.data.url, ''); assert.equal(h.p.data.canCorrect, false); assert.equal(h.p.data.canVoid, false)
})

for(const status of [401,403]) test('下载'+status+'清界面并保留原件，认证状态由共享helper处理',async()=>{
 const h=fixture();h.p.data.canCorrect=true;h.p.data.canVoid=true;h.p.data.history=[{note:'旧历史'}]
 const preview=h.p.preview();await downloadStarted(h);h.calls.downloads[0].success({statusCode:status});await preview
 assert.equal(h.p.data.url,'');assert.equal(h.p.data.history.length,0);assert.equal(h.p.data.canCorrect,false);assert.equal(h.p.data.canVoid,false);assert.equal(h.state.generation,1)
})
test('真实API签图401触发logout后仍清理旧照片；原本机队列不变',async()=>{
 const {farm,page,failure}=require('./production-page-harness'),h=farm(()=>{throw failure('AUTH_REQUIRED',401)})
 const p=page('gallery/detail',h.f);p.sequence=1;p.data.url='https://page-test.invalid/old';p.data.photo={photo_id:'p',asset_id:'a'};p.data.canCorrect=true;p.data.canVoid=true;p.data.history=[{note:'old'}]
 h.f.queue.add({path:'/photos',kind:'photo',payload:{note:'original'},files:[{local_path:'/kept.png'}]});const before=JSON.stringify([...h.stored.entries()].filter(([key])=>key.includes('queue:')))
 await p.preview();assert.equal(h.f.session.snapshot().userId,'');assert.equal(p.data.url,'');assert.equal(Object.keys(p.data.photo).length,0);assert.equal(p.data.history.length,0);assert.equal(p.data.canCorrect,false);assert.match(p.data.error,/变化/);assert.equal(JSON.stringify([...h.stored.entries()].filter(([key])=>key.includes('queue:'))),before)
})
