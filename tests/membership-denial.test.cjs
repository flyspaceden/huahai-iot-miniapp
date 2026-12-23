// AI 功能被 AI 会员拒绝（402 AI_*）时：显示后台中文提示和入口，不显示“识别失败”，不清照片；普通成员只被引到总览页。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path')
const { config, harness, mount, flush, httpError } = require('./kb-recognition-fixtures.cjs')
const { farm } = require('./production-page-harness')
const recognition = require('../miniprogram/services/recognition')
const reportView = require('../miniprogram/services/report-view')
const aiDenial = require('../miniprogram/services/ai-denial')
const { displayError } = require('../miniprogram/services/labels')

const ROOT = path.join(__dirname, '../miniprogram')
const tap = (key, value) => ({ currentTarget: { dataset: { [key]: value } } })

test('test_recognition_denied_shows_entry：拍照识别被拒 → 后台提示 + 去开通，照片不清', async () => {
  const h = harness({ routes: {
    '/kb-recognition/config': config(),
    '/ai-membership': { status: 'NONE', can_manage: true },
    'POST /kb-recognition-jobs': () => { throw httpError(402, 'AI_NOT_ENTITLED', '这口塘还没开通 AI 会员') },
  } })
  h.f.session.save('bootstrap', { units: [{ unit_id: 'unit-3', name: '3 号塘' }] })
  let seq = 0
  h.f.files.capture = async () => [1, 2].map(() => { seq++; return { local_path: '/local/p' + seq + '.jpg', size: 1000, mime: 'image/jpeg', client_asset_id: 'ca-' + seq } })
  const p = mount('recognition/create/index.js', h.f, h.wx)
  p.onLoad({ species: 'fish' }); p.onShow(); await flush()
  await p.choose(tap('source', 'camera'))
  await p.submit(); await flush()
  assert.deepEqual(p.data.denial, { message: '这口塘还没开通 AI 会员', entryText: '去开通', entryUrl: '/membership/open/index?kind=OPEN' })
  assert.equal(p.data.error, '')
  assert.equal(p.data.files.length, 2)
  p.openDenial()
  assert.deepEqual(h.navigations, ['/membership/open/index?kind=OPEN'])
  // 改了照片等内容后提示收起
  p.inputNote({ detail: { value: '再试' } })
  assert.equal(p.data.denial, null)
})

test('锦鲤评分页被拒（本周额度用完）且不是最高权限 → 请联系公司管理员，只引到总览，不发办理类请求', async () => {
  const h = farm((url, method) => {
    if (url === '/ai-membership') return { status: 'ACTIVE', can_manage: false }
    if (method === 'POST') throw Object.assign(new Error('本周 AI 额度已用完，周一 0 点重置'), { status: 402, reason_code: 'AI_QUOTA_EXHAUSTED' })
    return { photo_id: 'p1', available: true, can_manage: true, score: { state: 'FAILED', failure_text: '评分没有完成' } }
  })
  h.f.uuid = () => 'cmd-1'
  const filename = path.join(ROOT, 'koi/fish/score/index.js')
  let def
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { Page: x => { def = x }, wx: { setNavigationBarTitle() {}, showToast() {} }, console, setTimeout, clearTimeout, require: name => name.endsWith('/farm') ? h.f : require(path.resolve(path.dirname(filename), name)) })
  const p = { ...def, data: structuredClone(def.data) }
  p.setData = values => { Object.assign(p.data, values) }
  p.onLoad({ photo_id: 'p1' }); await flush()
  await p.rescore(tap('kind', 'retry')); await flush()
  assert.deepEqual(p.data.denial, { message: '本周 AI 额度已用完，周一 0 点重置', entryText: '请联系公司管理员', entryUrl: '/membership/index/index' })
  assert.equal(p.data.actionError, '')
  assert.deepEqual(h.requests.filter(r => r.path.startsWith('/ai-membership')).map(r => r.method + ' ' + r.path), ['GET /ai-membership'])
  p.openDenial()
  assert.deepEqual(h.routes, ['/membership/index/index'])
})

test('后台没回中文时用兜底文字；识别记录和质量报告解读按被拒显示，不说失败', async () => {
  assert.equal(displayError({ reason_code: 'AI_EXPIRED', status: 402, message: '' }), 'AI 会员已到期')
  assert.equal(displayError({ reason_code: 'AI_QUOTA_EXHAUSTED', status: 402 }), '本周 AI 额度已用完，周一 0 点重置')
  // 402 没带中文 message 时 api.js 给的是通用文字，被拒提示改用按原因码的中文；付费期中没开通的塘 → 加塘
  const view = await aiDenial.denialView(farm(() => ({ status: 'ACTIVE', can_manage: true })).f, Object.assign(new Error('服务请求失败，请稍后重试'), { status: 402, reason_code: 'AI_NOT_ENTITLED' }))
  assert.deepEqual(view, { message: '还没开通 AI 会员', entryText: '加塘', entryUrl: '/membership/open/index?kind=ADD_OBJECT' })
  // 带了 error_code 但不是 AI 拒绝的任务，即使 message 碰巧一样也不算被拒
  assert.equal(recognition.jobView({ job_id: 'j4', state: 'FAILED', state_label: '识别失败', message: '还没开通 AI 会员', error_code: 'EXECUTION_FAILED' }).aiDenied, false)

  const job = recognition.jobView({ job_id: 'j1', state: 'FAILED_BEFORE_ATTEMPT', state_label: '识别失败', message: '还没开通 AI 会员' })
  assert.equal(job.aiDenied, true)
  assert.equal(recognition.jobView({ job_id: 'j3', state: 'UNKNOWN', state_label: '结果未知', message: '', error_code: 'KB_RECOGNITION_AI_EXPIRED' }).message, 'AI 会员已到期')
  assert.equal(recognition.jobView({ job_id: 'j2', state: 'FAILED_BEFORE_ATTEMPT', state_label: '识别失败', message: '识别没有开始' }).aiDenied, false)

  const narrative = reportView.narrativeView({ state: 'REJECTED', error_code: 'AI_EXPIRED', reason: 'AI 会员已到期，未生成综合解读，程序分析已保留', items: [] })
  assert.equal(narrative.aiDenied, 'AI_EXPIRED')
  assert.equal(narrative.reason, 'AI 会员已到期，未生成综合解读，程序分析已保留')
  assert.equal(reportView.narrativeView({ state: 'REJECTED', error_code: 'AI_EXPIRED', reason: '', items: [] }).reason, 'AI 会员已到期')
  assert.equal(reportView.narrativeView({ state: 'FAILED', error_code: 'EXECUTION_FAILED', reason: 'x', items: [] }).aiDenied, '')
})

test('识别记录里被拒的不写“识别失败”；鱼详情页被拒弹窗给普通成员“查看会员”去总览', async () => {
  const denied = { job_id: 'j9', species_key: 'fish', species_name: '鱼类', state: 'FAILED_BEFORE_ATTEMPT', state_label: '识别失败', message: '还没开通 AI 会员', error_code: 'KB_RECOGNITION_AI_NOT_ENTITLED', created_by: { is_me: true } }
  const r = harness({ routes: { '/kb-recognition/config': config(), '/kb-recognition-jobs?scope=mine&limit=20': { items: [denied], next_cursor: null } } })
  const records = mount('recognition/records/index.js', r.f, r.wx)
  records.onLoad(); await records.onShow(); await flush()
  assert.deepEqual([records.data.list.items[0].title, records.data.list.items[0].summary], ['鱼类', '还没开通 AI 会员'])

  const h = farm(url => url === '/ai-membership' ? { status: 'EXPIRED', can_manage: false } : {})
  const modals = [], filename = path.join(ROOT, 'koi/fish/detail/index.js')
  let def
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { Page: x => { def = x }, wx: { showModal: x => { modals.push(x); x.success({ confirm: true }) }, showToast() {} }, console, setTimeout, clearTimeout, require: name => name.endsWith('/farm') ? h.f : require(path.resolve(path.dirname(filename), name)) })
  const p = { ...def, data: structuredClone(def.data) }
  p.setData = values => { Object.assign(p.data, values) }
  await p.showDenial(Object.assign(new Error('AI 会员已到期'), { status: 402, reason_code: 'AI_EXPIRED' })); await flush()
  assert.deepEqual([modals[0].confirmText, h.routes], ['查看会员', ['/membership/index/index']])
})
