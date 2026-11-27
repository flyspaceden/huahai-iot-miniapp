// 锦鲤鱼视频播放页：下载成功后播临时文件；同一次打开小程序内同一段视频不重复下载；离开后晚到的结果丢弃；本机待传视频直接播。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path')
const { farm, deferred } = require('./production-page-harness')

const flush = async () => { for (let i = 0; i < 24; i++) await Promise.resolve() }
const ROOT = path.join(__dirname, '../miniprogram')

// 页面脚本只执行一次（同小程序里模块只加载一次）；open() 每次按页面定义新建一个实例，模拟再次打开这个页面。
function load(download) {
  const h = farm(() => ({}))
  h.f.session.save('bootstrap', { organization: { business_type: 'KOI' }, member: { permissions: ['photos.read', 'koi.fish.manage'] }, units: [] })
  const downloads = []
  h.f.files.download = (assetId, opts) => { downloads.push(assetId); return download(assetId, opts) }
  const filename = path.join(ROOT, 'koi/fish/play/index.js')
  let def
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { Page: x => { def = x }, wx: { setNavigationBarTitle() {}, showToast() {} }, console, require: name => name.endsWith('/farm') ? h.f : require(path.resolve(path.dirname(filename), name)) })
  function open(options) {
    const p = { ...def, data: structuredClone(def.data) }
    p.setData = (values, cb) => { Object.assign(p.data, values); if (cb) cb() }
    p.onLoad(options); if (p.onShow) p.onShow()
    return p
  }
  return { ...h, open, downloads }
}

test('先显示封面和“正在下载…”，下载成功后 src 是临时路径；再次打开同一段不再下载', async () => {
  const slow = deferred()
  const h = load(id => id === 'av1' ? slow.promise : Promise.resolve('/tmp/' + id))
  const p = h.open({ asset_id: 'av1', thumb: 'tv1', duration: '18' })
  await flush()
  assert.equal(p.data.loading, true)
  assert.equal(p.data.src, '')
  assert.equal(p.data.cover, '/tmp/tv1')
  assert.equal(p.data.durationLabel, '0:18')
  slow.resolve('/tmp/video-av1.mp4'); await flush()
  assert.equal(p.data.src, '/tmp/video-av1.mp4')
  assert.equal(p.data.loading, false)
  p.onUnload()
  const again = h.open({ asset_id: 'av1', thumb: 'tv1', duration: '18' })
  await flush()
  assert.equal(again.data.src, '/tmp/video-av1.mp4')
  assert.equal(h.downloads.filter(x => x === 'av1').length, 1)
})

test('页面卸载后晚到的下载结果不 setData', async () => {
  const slow = deferred()
  const h = load(id => id === 'av2' ? slow.promise : Promise.resolve('/tmp/' + id))
  const p = h.open({ asset_id: 'av2', duration: '9' })
  await flush()
  p.onUnload()
  let writes = 0
  p.setData = () => { writes++ }
  slow.resolve('/tmp/late.mp4'); await flush()
  assert.equal(writes, 0)
})

test('下载失败显示错误，点重试再下一次', async () => {
  let n = 0
  const h = load(() => { n++; return n === 1 ? Promise.reject(new Error('网络不好')) : Promise.resolve('/tmp/ok.mp4') })
  const p = h.open({ asset_id: 'av3', duration: '5' })
  await flush()
  assert.equal(p.data.error, '网络不好')
  assert.equal(p.data.src, '')
  await p.retry(); await flush()
  assert.equal(p.data.src, '/tmp/ok.mp4')
  assert.equal(p.data.error, '')
})

test('本机待传视频：直接播本机路径，不下载', async () => {
  const h = load(() => Promise.resolve('/tmp/x'))
  const p = h.open({ local: '/local/v.mp4', duration: '18' })
  await flush()
  assert.equal(p.data.src, '/local/v.mp4')
  assert.equal(h.downloads.length, 0)
})
