// AI 拍照识别服务模块：轮询节奏、权限、接口路径、结果整理、答案校验、错误文字。接口用假数据（约定 §3、§4）。
const test = require('node:test')
const assert = require('node:assert/strict')
const r = require('../miniprogram/services/recognition')
const { job, pendingJob, config, notFound, httpError } = require('./kb-recognition-fixtures.cjs')

const apiReturning = value => ({ get: async () => structuredClone(value), post: async () => structuredClone(value) })
const apiThrowing = error => ({ get: async () => { throw error }, post: async () => { throw error } })

test('轮询间隔：60 秒内 1 秒，之后 3 秒，满 180 秒停止', () => {
  assert.equal(r.pollDelay(0), 1000); assert.equal(r.pollDelay(59999), 1000)
  assert.equal(r.pollDelay(60000), 3000); assert.equal(r.pollDelay(179999), 3000)
  assert.equal(r.pollDelay(180000), null)
  assert.equal(r.POLL_TIMEOUT_TEXT, '仍在识别，可稍后在识别记录里查看')
  assert.equal(r.DISCLAIMER, 'AI 识别结果仅供参考，请结合现场检查确认')
})

test('等待中带提示语：继续轮询并显示这句话，RUNNING 回到 QUEUED 不算结束', () => {
  const message = '第一次识别没有成功，正在换用备用模型再识别一次'
  assert.equal(r.isPending(pendingJob('j1', { state: 'RUNNING', state_label: '识别中' })), true)
  const back = pendingJob('j1', { message })
  assert.equal(r.isPending(back), true)
  const v = r.jobView(back)
  assert.equal(v.pending, true); assert.equal(v.message, message); assert.equal(v.stateLabel, '排队中')
  assert.equal(r.isPending(job()), false); assert.equal(r.isPending(job({ state: 'UNKNOWN' })), false)
})

test('本地权限码只决定要不要请求配置', () => {
  assert.equal(r.mayAsk({}), false); assert.equal(r.mayAsk({ 'iot.knowledge.read': true }), false)
  assert.equal(r.mayAsk({ 'kb_recognition.review': true }), true); assert.equal(r.mayAsk({ 'kb_recognition.create': true }), true)
})

test('配置里的 caps 以服务端为准，缺失或非 true 一律 false', async () => {
  assert.deepEqual((await r.getConfig(apiReturning(config({ caps: { create: false, review: true } })))).caps, { create: false, review: true })
  assert.deepEqual((await r.getConfig(apiReturning(config({ caps: undefined })))).caps, { create: false, review: false })
  assert.deepEqual((await r.getConfig(apiReturning(config({ caps: { create: 'yes', review: 1 } })))).caps, { create: false, review: false })
  const full = await r.getConfig(apiReturning(config()))
  assert.equal(full.enabled, true); assert.equal(full.maxImages, 3); assert.equal(full.disclaimer, r.DISCLAIMER)
  assert.deepEqual(full.species[0], { key: 'fish', name: '鱼类' })
})

test('请求路径与请求体照约定', async () => {
  const gets = [], posts = []
  const api = { get: async url => { gets.push(url); return url.startsWith('/kb-recognition-jobs?') ? { items: [job()], next_cursor: null } : job() },
    post: async (url, body) => { posts.push([url, body]); return job() } }
  // createJob 不传空 unit_id / note
  await r.createJob(api, { clientJobId: 'c1', speciesKey: 'fish', assetIds: ['a1', 'a2'], unitId: null, note: '' })
  assert.deepEqual(posts[0], ['/kb-recognition-jobs', { client_job_id: 'c1', species_key: 'fish', asset_ids: ['a1', 'a2'] }])
  await r.createJob(api, { clientJobId: 'c2', speciesKey: 'lychee', assetIds: ['a1'], unitId: 'u1', note: '叶子发黄' })
  assert.deepEqual(posts[1], ['/kb-recognition-jobs', { client_job_id: 'c2', species_key: 'lychee', asset_ids: ['a1'], unit_id: 'u1', note: '叶子发黄' }])
  // listJobs 三种筛选的查询串
  const page = await r.listJobs(api, { filter: 'mine' })
  assert.equal(page.items.length, 1); assert.equal(page.nextCursor, null)
  await r.listJobs(api, { filter: 'all' })
  await r.listJobs(api, { filter: 'pending', cursor: 'n1' })
  assert.deepEqual(gets, ['/kb-recognition-jobs?scope=mine&limit=20', '/kb-recognition-jobs?scope=all&limit=20',
    '/kb-recognition-jobs?scope=all&state=SUCCEEDED&reviewed=no&limit=20&cursor=n1'])
  // id 做 URL 编码
  await r.getJob(api, 'a/b')
  await r.retryJob(api, 'a/b', 'c3')
  await r.reviewJob(api, 'a/b', { clientCommandId: 'c4', verdict: 'CORRECT' })
  assert.equal(gets.at(-1), '/kb-recognition-jobs/a%2Fb')
  assert.deepEqual(posts.slice(2), [['/kb-recognition-jobs/a%2Fb/retry', { client_job_id: 'c3' }], ['/kb-recognition-jobs/a%2Fb/reviews', { client_command_id: 'c4', verdict: 'CORRECT' }]])
  assert.equal(await r.getConfig(apiThrowing(notFound())), null)
})

test('结果整理：只有文字可能性，没有百分比', () => {
  const v = r.jobView(job({ result: { ...job().result, candidates: [{ ...job().result.candidates[0], confidence: 0.92, score: '92%' }] } }))
  assert.deepEqual(Object.keys(v.candidates[0]).sort(), ['detailAvailable', 'entryId', 'key', 'latin', 'likelihoodLabel', 'name', 'reason', 'route', 'speciesKey', 'thumb'])
  assert.equal(v.candidates[0].likelihoodLabel, '可能性较高')
  assert.doesNotMatch(JSON.stringify(v), /%|0\.92/)
  assert.equal(v.imageKindLabel, '显微照片'); assert.equal(v.createdText, '12-05 16:00')
})

test('库里没有 / 看不清 / 失败 / 未知状态的显示', () => {
  assert.equal(r.jobView(job({ result: { outcome: 'NO_MATCH', image_kind: 'PHONE_PHOTO', candidates: [], no_match_reason: '不像库里任何一种' } })).outcomeText, '库里没有匹配的')
  assert.equal(r.jobView(job({ result: { outcome: 'UNCLEAR', image_kind: 'UNKNOWN', candidates: [], no_match_reason: '太模糊' } })).outcomeText, '照片看不清或不像病害照片，建议重拍')
  const failed = r.jobView(job({ state: 'UNKNOWN', state_label: '结果未知', message: '请重新识别', result: null }))
  assert.equal(failed.pending, false); assert.equal(failed.candidates.length, 0)
  assert.equal(r.jobView(job({ state: 'WEIRD', state_label: undefined, result: null })).stateLabel, '状态待核对')
})

test('条目跳转：鱼类走病原详情，其他走品种详情，不在库里不能点', () => {
  assert.equal(r.detailRoute('fish', 'ich'), '/pages/knowledge/pathogen?id=ich')
  assert.equal(r.detailRoute('lychee', 'litchi-downy-blight'), '/pages/knowledge/species?species=lychee&id=litchi-downy-blight')
  const gone = r.jobView(job({ result: { ...job().result, candidates: [{ ...job().result.candidates[0], detail_available: false }] } }))
  assert.equal(gone.candidates[0].route, '')
})

test('判错答案校验', () => {
  assert.deepEqual(r.buildAnswer({ type: 'ENTRY', speciesKey: 'fish', entryId: 'trichodina' }), { type: 'ENTRY', species_key: 'fish', entry_id: 'trichodina' })
  assert.deepEqual(r.buildAnswer({ type: 'NOT_IN_LIBRARY', name: '  白点 ' }), { type: 'NOT_IN_LIBRARY', name: '白点' })
  assert.throws(() => r.buildAnswer({ type: 'NOT_IN_LIBRARY', name: ' ' }), /请填写名称（1～60 字）/)
  assert.throws(() => r.buildAnswer({ type: 'NOT_IN_LIBRARY', name: 'a'.repeat(61) }), /1～60 字/)
  assert.deepEqual(r.buildAnswer({ type: 'UNCLEAR' }), { type: 'UNCLEAR' })
})

test('判断结果显示：平台专家优先显示来源', () => {
  const v = r.jobView(job()) // 约定示例：WRONG + 车轮虫 + 李四 + COMPANY
  assert.deepEqual(v.review, { verdictText: '说错了', answerText: '车轮虫', whoText: '李四 · 12-05 17:00' })
  assert.match(r.jobView(job({ review: { ...job().review, reviewer_origin: 'PLATFORM' } })).review.whoText, /^平台专家 李四/)
  // 判“说对了”且 AI 结果本来就是库里没有 / 看不清（约定 §3.6）
  const correct = answer => r.jobView(job({ review: { ...job().review, verdict: 'CORRECT', answer } })).review
  assert.equal(correct({ type: 'NOT_IN_LIBRARY', name: null }).answerText, '库里没有')
  assert.equal(correct({ type: 'NOT_IN_LIBRARY', name: '白点' }).answerText, '库里没有：白点')
  assert.equal(correct({ type: 'UNCLEAR' }).answerText, '照片看不清')
  assert.equal(correct({ type: 'UNCLEAR' }).verdictText, '说对了')
})

test('错误码转中文', () => {
  assert.equal(r.errorText(httpError(503, 'KB_RECOGNITION_DISABLED')), 'AI 识别暂未开放')
  assert.equal(r.errorText(httpError(409, 'KB_RECOGNITION_NOT_REVIEWABLE')), '这条记录还不能判断')
  assert.equal(r.errorText(httpError(404, 'KB_RECOGNITION_UNIT_NOT_FOUND')), '这个塘现在看不到了，请重新选择')
  assert.equal(r.errorText(httpError(409, 'COMMAND_PAYLOAD_CONFLICT')), '这次提交和上一次内容不一致，请重试')
  assert.equal(r.errorText({ reason_code: 'NETWORK_ERROR' }), '网络不通，照片还在页面上，联网后再试')
})

test('锦鲤：条目跳锦鲤病害详情，判错条目取锦鲤库，黄框文字进页面数据', async () => {
  assert.equal(r.detailRoute('koi', 'khv'), '/koi/disease/detail/index?id=khv')
  const api = { get: async url => { assert.equal(url, '/koi/disease-knowledge'); return { entries: [{ id: 'khv', name: '锦鲤疱疹病毒病', latin: 'CyHV-3' }, { id: '', name: '坏条目' }] } } }
  assert.deepEqual(await r.entryOptions(api, 'koi'), [{ entryId: 'khv', name: '锦鲤疱疹病毒病', sub: 'CyHV-3' }])
  assert.equal(r.jobView(job({ result: { ...job().result, report_notice: '疑似二类动物疫病：…' } })).reportNotice, '疑似二类动物疫病：…')
  assert.equal(r.jobView(job()).reportNotice, '')
  assert.equal(r.jobView(job({ result: { ...job().result, outcome: 'NO_MATCH', candidates: [], report_notice: 'x' } })).reportNotice, '')
})
