const assert = require('node:assert/strict')
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path')
const { page } = require('./page-harness')
const DISCLAIMER = '以上用药为参考建议，不构成诊疗处方。用药前请核对药品说明书，并咨询执业兽医；处方药须凭执业兽医处方使用。因用药产生的后果由使用者自行承担，平台不承担法律责任。'
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
// 详情页文件名是 pathogen.js，不走 page-harness 的 index.js 约定。
function detailPage(f, wx = {}) {
  let p; const filename = path.join(__dirname, '../miniprogram/pages/knowledge/pathogen.js')
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { Page: x => p = x, wx, require: name => name.endsWith('/farm') ? f : require(path.resolve(path.dirname(filename), name)), console })
  p.data = structuredClone(p.data)
  p.setData = values => { for (const [key, value] of Object.entries(values)) { const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.'); let target = p.data; for (const part of parts.slice(0, -1)) target = target[part]; target[parts.at(-1)] = value } }
  return p
}
const drug = detail => ({ name: '硫酸铜硫酸亚铁粉', type: 'CHEMICAL', prescription: false, applies_to: '淡水养殖鱼类', indication: '车轮虫病', basis: [{ id: 'mbz', title: '明白纸', locator: '1号' }], ...(detail ? { dose: '见产品说明书', course: '1次', withdrawal: '500度日', not_for: '鲟', notes: '晴天上午用' } : {}) })
const payload = (detail, withImages = true) => ({ items: [{ id: 'protein', title: '蛋白质', facts: ['事实甲'] }], version: 'k1', pathogens: { version: 'p1', detail_enabled: detail,
  drug_guide: { version: 'g1', reviewed_on: '2026-11-28', mingbaizhi_edition: '2025', disclaimer: DISCLAIMER, banned: [{ name: '孔雀石绿', basis: [{ id: 'moa-gg250', title: '农业农村部公告第250号', locator: '' }] }] },
  categories: [{ id: 'parasite', name: '寄生虫' }, { id: 'virus', name: '病毒' }],
  entries: [
    { id: 'trichodina', name: '车轮虫', latin: 'Trichodina', category: 'parasite', hosts: '草鱼、鲤等', signs: '体表黏液多，鳃丝发白', confirmation: '镜检', images: withImages ? [{ file: 'trichodina-1.webp', thumb: 'trichodina-1-thumb.webp', kind: 'MICROSCOPE', caption: '镜下', credit: '张三', license: 'CC BY 4.0', source_url: 'https://example.org/a' }, { file: 'trichodina-2.webp', thumb: 'trichodina-2-thumb.webp', kind: 'FISH', caption: '病鱼', credit: '李四', license: 'CC0', source_url: 'https://example.org/b' }] : [], treatment: { status: 'APPROVED_DRUGS', summary: '有国家批准药物', drugs: [drug(detail)], prevention: ['合理放养'], basis: [{ id: 'mbz', title: '明白纸', locator: '1号' }] } },
    { id: 'gcrv', name: '草鱼出血病', latin: 'GCRV', category: 'virus', hosts: '草鱼', signs: '肌肉出血', confirmation: 'PCR', images: [], treatment: { status: 'VACCINE_PREVENTION', summary: '以疫苗预防为主', drugs: [], prevention: ['接种疫苗'], basis: [] } },
  ] } })
function setup(response, load = async file => '/tmp/' + file) {
  const current = { userId: 'farmer', organizationId: 'A', generation: 1 }, routes = [], loads = []
  const session = { snapshot: () => ({ ...current }) }
  const f = { session, permissions: () => ({ 'iot.knowledge.read': true }), requireCompany: () => true, error: (p, error) => p.setData({ error: error.message }), route: url => routes.push(url),
    // 列表页会同时读品种清单；这里模拟还没有品种接口的后端（404），页面应与原来一致。
    api: { get: async url => { if (url === '/knowledge/species') throw Object.assign(new Error('资源不存在或当前不可访问'), { status: 404 }); assert.equal(url, '/knowledge'); return structuredClone(response) } }, knowledgeMedia: { load: (file, scope) => { loads.push([file, scope.organizationId]); return load(file) } } }
  return { f, routes, loads }
}
async function run() {
  { // 1 新后端：默认病害页签，按分类筛选
    const env = setup(payload(false)), p = page('knowledge', env.f, {})
    await p.onShow()
    assert.equal(p.data.tab, 'pathogens'); assert.equal(p.data.showTabs, true); assert.equal(p.data.filtered.length, 2); assert.equal(p.data.items.length, 1)
    assert.equal(p.data.showSpecies, false); assert.equal(p.data.species, 'fish')
    p.selectCategory({ currentTarget: { dataset: { id: 'virus' } } })
    assert.deepEqual(p.data.filtered.map(item => item.id), ['gcrv'])
    p.openPathogen({ currentTarget: { dataset: { id: 'gcrv' } } }); assert.deepEqual(env.routes, ['/pages/knowledge/pathogen?id=gcrv'])
  }
  { // 2 旧后端：没有 pathogens，只显示饲料知识
    const old = payload(false); delete old.pathogens
    const env = setup(old), p = page('knowledge', env.f, {})
    await p.onShow()
    assert.equal(p.data.error, ''); assert.equal(p.data.tab, 'feed'); assert.equal(p.data.showTabs, false); assert.equal(p.data.items[0].title, '蛋白质')
  }
  { // 3 开关关闭不带剂量；打开带剂量和休药期；免责声明全文
    const off = setup(payload(false)), p = detailPage(off.f, {})
    p.onLoad({ id: 'trichodina' }); await p.onShow(); await flush()
    assert.equal(p.data.entry.name, '车轮虫'); assert.equal(p.data.entry.hosts, '草鱼、鲤等'); assert.equal(p.data.entry.signsText, '体表黏液多，鳃丝发白'); assert.equal(p.data.banned[0].basis, '农业农村部公告第250号'); assert.equal(p.data.drugs.length, 1); assert.equal(p.data.drugs[0].indication, '车轮虫病')
    assert.equal('dose' in p.data.drugs[0], false); assert.equal('withdrawal' in p.data.drugs[0], false)
    assert.equal(p.data.disclaimer, DISCLAIMER)
    assert(fs.readFileSync(path.join(__dirname, '../miniprogram/pages/knowledge/pathogen.wxml'), 'utf8').includes(DISCLAIMER))
    const on = setup(payload(true)), q = detailPage(on.f, {})
    q.onLoad({ id: 'trichodina' }); await q.onShow(); await flush()
    assert.equal(q.data.drugs[0].dose, '见产品说明书'); assert.equal(q.data.drugs[0].withdrawal, '500度日')
  }
  { // 4 图片下载失败：该图占位，其余照常
    const env = setup(payload(true), async file => { if (file === 'trichodina-1.webp') throw new Error('断网'); return '/tmp/' + file })
    const p = detailPage(env.f, {})
    p.onLoad({ id: 'trichodina' }); await p.onShow(); await flush()
    assert.equal(p.data.images[0].url, ''); assert.equal(p.data.images[0].failed, true)
    assert.equal(p.data.images[1].url, '/tmp/trichodina-2.webp'); assert.equal(p.data.images[1].failed, false)
    assert.equal(p.data.error, ''); assert.equal(p.data.drugs[0].name, '硫酸铜硫酸亚铁粉'); assert.deepEqual(env.loads[0], ['trichodina-1.webp', 'A'])
  }
  console.log('knowledge pathogen tests passed')
}
run().catch(error => { console.error(error); process.exit(1) })
