// 识别结果页：轮询、离开即停、重新识别丢弃旧响应、候选显示与跳转、照片大图、判对错。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path')
const r = require('../miniprogram/services/recognition')
const { job, pendingJob, config, httpError, flush, mount, fakeClock, harness, ROOT } = require('./kb-recognition-fixtures.cjs')

const realClock = { ...r.clock }
let clock, h
const tap = (key, value) => ({ currentTarget: { dataset: { [key]: value } } })
const deferred = () => { let resolve; const promise = new Promise(ok => { resolve = ok }); return { promise, resolve } }
const getCount = url => h.calls.filter(call => call[0] === 'GET' && call[1] === url).length
const posts = () => h.calls.filter(call => call[0] === 'POST').map(call => [call[1], call[2]])

test.beforeEach(() => {
  const fake = fakeClock(0)
  let lastDelay = null
  clock = { ...fake, later: (fn, ms) => { lastDelay = ms; return fake.later(fn, ms) }, lastDelay: () => lastDelay, fireAll() { while (fake.fire() > 0) {} } }
  Object.assign(r.clock, { now: clock.now, later: clock.later, cancel: clock.cancel })
})
test.afterEach(() => { Object.assign(r.clock, realClock) })

// responses：依次返回，最后一个一直重复
async function open(id, responses = [pendingJob(id)], { permissions, routes = {} } = {}) {
  let n = 0
  h = harness({ permissions, routes: { ['/kb-recognition-jobs/' + id]: () => responses[Math.min(n++, responses.length - 1)], ...routes } })
  const p = mount('recognition/result/index.js', h.f, h.wx)
  p.onLoad({ id })
  await p.onShow(); await flush()
  return p
}

test('识别中按 1 秒、3 秒轮询，满 180 秒停止并提示', async () => {
  const p = await open('job-1', [pendingJob('job-1', { message: '第一次识别没有成功，正在换用备用模型再识别一次' })])
  assert.equal(p.data.job.pending, true); assert.equal(p.data.job.message, '第一次识别没有成功，正在换用备用模型再识别一次')
  clock.advance(1000); clock.fire(); await flush(); assert.equal(getCount('/kb-recognition-jobs/job-1'), 2)
  clock.advance(59000); clock.fireAll(); await flush(); assert.equal(clock.lastDelay(), 3000)
  clock.advance(121000); clock.fireAll(); await flush()
  assert.equal(p.data.pollNotice, '仍在识别，可稍后在识别记录里查看'); assert.equal(clock.pending(), 0)
})

test('离开页面后不再轮询', async () => {
  const p = await open('job-1', [pendingJob('job-1')]); p.onUnload()
  const before = h.calls.length; clock.advance(5000); clock.fireAll(); await flush()
  assert.equal(h.calls.length, before); assert.equal(clock.pending(), 0)
})

test('重新识别后旧记录的迟到响应不写入页面', async () => {
  const failed = job({ state: 'UNKNOWN', state_label: '结果未知', message: '这次识别结果未知', result: null, review: null, caps: { retry: true, review: false } })
  const p = await open('job-1', [failed], { routes: { '/kb-recognition-jobs/job-2': pendingJob('job-2', { retry_of: 'job-1' }), 'POST /kb-recognition-jobs/job-1/retry': () => pendingJob('job-2', { retry_of: 'job-1' }) } })
  const slow = deferred(), get = h.f.api.get
  // 回到页面重新读取 job-1，这次请求挂起
  h.f.api.get = async url => url === '/kb-recognition-jobs/job-1' ? (h.calls.push(['GET', url]), slow.promise) : get(url)
  p.onHide(); const reloading = p.onShow()
  await p.retry(); await flush()
  slow.resolve(job({ job_id: 'job-1' })); await reloading; await flush()
  assert.equal(p.data.job.jobId, 'job-2'); assert.equal(p.data.job.pending, true)
  assert.deepEqual(posts()[0], ['/kb-recognition-jobs/job-1/retry', { client_job_id: 'id-1' }])
  // 新记录接着轮询
  clock.advance(1000); clock.fire(); await flush(); assert.equal(getCount('/kb-recognition-jobs/job-2'), 1)
})

test('完成后显示候选、可能性文字和免责声明；点候选进条目详情', async () => {
  const p = await open('job-1', [job({ review: null })], { routes: { '/kb-recognition/config': config() } })
  assert.equal(p.data.job.candidates[0].likelihoodLabel, '可能性较高'); assert.equal(p.data.disclaimer, 'AI 识别结果仅供参考，请结合现场检查确认')
  assert.equal(p.data.thumbs['fish:ich'], '/tmp/ich-1-thumb.webp')
  p.openCandidate(tap('key', 'fish:ich')); assert.deepEqual(h.navigations, ['/pages/knowledge/pathogen?id=ich'])
  assert.doesNotMatch(fs.readFileSync(path.join(ROOT, 'recognition/result/index.wxml'), 'utf8'), /%/)
  assert.doesNotMatch(JSON.stringify(p.data), /confidence|%/)
})

test('条目已不在知识库时只显示名字、点了不跳转', async () => {
  const p = await open('job-1', [job({ result: { ...job().result, candidates: [{ ...job().result.candidates[0], detail_available: false }] } })])
  assert.equal(p.data.job.candidates[0].name, '小瓜虫')
  p.openCandidate(tap('key', 'fish:ich')); assert.deepEqual(h.navigations, [])
})

test('照片可点开大图', async () => {
  const p = await open('job-1', [job()]); await flush(); p.previewPhoto(tap('index', 1))
  assert.deepEqual(JSON.parse(JSON.stringify(h.previews[0])), { current: '/tmp/asset-1', urls: ['/tmp/asset-1'] })
})

test('说错了：选别的品种的条目提交；库里没有要填名称', async () => {
  const lychee = { species: { key: 'lychee', group: 'CROP' }, entries: [{ id: 'litchi-downy-blight', name: '荔枝霜疫霉病', kind: 'DISEASE', aliases: [] }] }
  const p = await open('job-1', [job({ review: null })], { permissions: { 'kb_recognition.review': true }, routes: {
    '/kb-recognition/config': config({ caps: { create: true, review: true } }),
    '/knowledge': { pathogens: { entries: [{ id: 'ich', name: '小瓜虫' }] } },
    '/knowledge/species/lychee': lychee,
    'POST /kb-recognition-jobs/job-1/reviews': body => job({ review: { verdict: body.verdict, answer: { ...body.answer, name: '荔枝霜疫霉病' }, reviewer_origin: 'COMPANY', reviewer_name: '张三', reviewed_at: '2026-12-05T09:00:00Z' } }),
  } })
  await p.openWrong(); await flush()
  assert.equal(p.data.panel.open, true); assert.equal(p.data.panel.speciesKey, 'fish'); assert.equal(p.data.panel.entries[0].entryId, 'ich')
  await p.pickSpecies(tap('key', 'lychee')); await flush()
  p.pickEntry(tap('id', 'litchi-downy-blight')); await p.submitReview(); await flush()
  assert.deepEqual(posts().at(-1), ['/kb-recognition-jobs/job-1/reviews', { client_command_id: 'id-1', verdict: 'WRONG', answer: { type: 'ENTRY', species_key: 'lychee', entry_id: 'litchi-downy-blight' } }])
  assert.equal(p.data.panel.open, false); assert.equal(p.data.job.review.answerText, '荔枝霜疫霉病')
  await p.openWrong(); p.pickType(tap('type', 'NOT_IN_LIBRARY')); await p.submitReview(); assert.equal(p.data.panel.error, '请填写名称（1～60 字）')
})

test('判断冲突后换新的幂等编号', async () => {
  let n = 0
  const p = await open('job-1', [job({ review: null })], { routes: { 'POST /kb-recognition-jobs/job-1/reviews': () => { if (n++ === 0) throw httpError(409, 'COMMAND_PAYLOAD_CONFLICT'); return job() } } })
  await p.openWrong(); p.pickType(tap('type', 'UNCLEAR')); await p.submitReview(); await flush()
  assert.equal(p.data.panel.error, '这次提交和上一次内容不一致，请重试')
  await p.submitReview(); await flush()
  assert.deepEqual(posts().map(item => item[1].client_command_id), ['id-1', 'id-2'])
})

test('说对了：多个候选时问是哪一个；看不清的结果不带答案', async () => {
  const two = job().result.candidates.concat({ ...job().result.candidates[0], entry_id: 'trichodina', name: '车轮虫', likelihood: 'MEDIUM', likelihood_label: '可能性中等' })
  const p = await open('job-1', [job({ review: null, result: { ...job().result, candidates: two } })], { routes: { 'POST /kb-recognition-jobs/job-1/reviews': () => job() } })
  h.wx.showActionSheet = options => { h.sheets.push(options); options.success({ tapIndex: 1 }) }
  await p.markCorrect(); await flush()
  assert.deepEqual(h.sheets[0].itemList, ['小瓜虫', '车轮虫'])
  assert.deepEqual(posts().at(-1)[1], { client_command_id: 'id-1', verdict: 'CORRECT', answer: { type: 'ENTRY', species_key: 'fish', entry_id: 'trichodina' } })

  // 只有一个可显示候选：也明确带上它
  const one = await open('job-1', [job({ review: null })], { routes: { 'POST /kb-recognition-jobs/job-1/reviews': () => job() } })
  await one.markCorrect(); await flush()
  assert.deepEqual(posts().at(-1)[1], { client_command_id: 'id-1', verdict: 'CORRECT', answer: { type: 'ENTRY', species_key: 'fish', entry_id: 'ich' } })

  const q = await open('job-1', [job({ review: null, result: { outcome: 'UNCLEAR', image_kind: 'UNKNOWN', candidates: [], no_match_reason: '照片太模糊' } })], { routes: { 'POST /kb-recognition-jobs/job-1/reviews': () => job({ review: { verdict: 'CORRECT', answer: { type: 'UNCLEAR' }, reviewer_origin: 'COMPANY', reviewer_name: '张三', reviewed_at: '2026-12-05T09:00:00Z' } }) } })
  await q.markCorrect(); await flush()
  assert.equal(h.sheets.length, 0); assert.deepEqual(posts().at(-1)[1], { client_command_id: 'id-1', verdict: 'CORRECT' })
})

test('没有判断权限或记录未完成时不显示判断按钮；caps.retry=false 不显示重新识别', async () => {
  const wxml = fs.readFileSync(path.join(ROOT, 'recognition/result/index.wxml'), 'utf8')
  assert.match(wxml, /wx:if="\{\{job\.caps\.review\}\}"/); assert.match(wxml, /wx:if="\{\{job\.caps\.retry && !job\.pending\}\}"/)
  const p = await open('job-1', [job({ caps: { retry: false, review: false } })])
  assert.equal(p.data.job.caps.review, false); assert.equal(p.data.job.caps.retry, false)
  const q = await open('job-2', [pendingJob('job-2')])
  assert.equal(q.data.job.caps.review, false)
})

test('没有识别权限：不发任何识别请求', async () => {
  const p = await open('job-1', [job()], { permissions: {} })
  assert.equal(p.data.denied, true); assert.equal(h.calls.length, 0)
})

test('须报告疫病：黄框文字进页面数据，且显示在候选列表之前', async () => {
  const notice = '疑似二类动物疫病：照片只能提示疑似，确诊须送检（如 PCR）。疑似时请先向当地农业农村主管部门报告，不要自行用药，不要转移鱼和水。'
  const p = await open('job-1', [job({ review: null, result: { ...job().result, report_notice: notice } })], { routes: { '/kb-recognition/config': config() } })
  assert.equal(p.data.job.reportNotice, notice)
  const wxml = fs.readFileSync(path.join(ROOT, 'recognition/result/index.wxml'), 'utf8')
  const at = wxml.indexOf('job.reportNotice'), loop = wxml.indexOf('wx:for="{{job.candidates}}"')
  assert(at >= 0 && loop >= 0 && at < loop)
})

test('说错了：清单只有锦鲤时不显示品种选择，旧记录也只列锦鲤条目', async () => {
  const p = await open('job-1', [job({ review: null })], { permissions: { 'kb_recognition.review': true }, routes: {
    '/kb-recognition/config': config({ species: [{ key: 'koi', name: '锦鲤' }], caps: { create: true, review: true } }),
    '/koi/disease-knowledge': { entries: [{ id: 'khv', name: '锦鲤疱疹病毒病' }] },
    'POST /kb-recognition-jobs/job-1/reviews': () => job(),
  } })
  assert.equal(p.data.showSpeciesPicker, false)
  await p.openWrong(); await flush()
  assert.equal(p.data.panel.speciesKey, 'koi'); assert.equal(p.data.panel.entries[0].entryId, 'khv')
  p.pickEntry(tap('id', 'khv')); await p.submitReview(); await flush()
  assert.deepEqual(posts().at(-1)[1].answer, { type: 'ENTRY', species_key: 'koi', entry_id: 'khv' })
  const wxml = fs.readFileSync(path.join(ROOT, 'recognition/result/index.wxml'), 'utf8')
  assert.match(wxml, /<scroll-view wx:if="\{\{showSpeciesPicker\}\}" scroll-x class="rec-species">/)
})

test('先展开“说错了”、配置后到且只有锦鲤：面板品种改成锦鲤并重读条目', async () => {
  const cfg = deferred()
  const p = await open('job-1', [job({ review: null })], { permissions: { 'kb_recognition.review': true }, routes: {
    '/kb-recognition/config': () => cfg.promise,
    '/knowledge': { pathogens: { entries: [{ id: 'ich', name: '小瓜虫' }] } },
    '/koi/disease-knowledge': { entries: [{ id: 'khv', name: '锦鲤疱疹病毒病' }] },
  } })
  await p.openWrong(); await flush()
  assert.equal(p.data.panel.speciesKey, 'fish')
  cfg.resolve(config({ species: [{ key: 'koi', name: '锦鲤' }], caps: { create: true, review: true } })); await flush(); await flush()
  assert.equal(p.data.showSpeciesPicker, false)
  assert.equal(p.data.panel.speciesKey, 'koi'); assert.equal(p.data.panel.entries[0].entryId, 'khv')
})
