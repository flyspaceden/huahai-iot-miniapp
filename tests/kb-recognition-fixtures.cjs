// AI 拍照识别测试夹具：接口示例逐字段照三端约定（§3.1 配置、§4 Job），页面测试用的假 farm / 假 wx 也放在这里。
// 不是 .test.cjs，CI 不单独跑；不 require config.js。
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path')

const ROOT = path.join(__dirname, '../miniprogram')
const clone = value => value === undefined ? undefined : structuredClone(value)
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve() }

// 约定 §4 的 Job 示例（SUCCEEDED、一个 ich 候选、WRONG + 车轮虫 + 李四 + COMPANY）
function job(overrides = {}) {
  return {
    job_id: 'job-1',
    species_key: 'fish', species_name: '鱼类',
    unit_id: null, unit_name: null,
    note: '',
    origin: 'MINIAPP',
    state: 'SUCCEEDED',
    state_label: '已完成',
    message: '',
    created_at: '2026-12-05T08:00:00Z', finished_at: '2026-12-05T08:00:07Z',
    created_by: { name: '张三', is_me: true },
    retry_of: null,
    images: [{ index: 1, asset_id: 'asset-1', width: 3000, height: 4000 }],
    result: {
      outcome: 'CANDIDATES',
      image_kind: 'MICROSCOPE',
      candidates: [
        { species_key: 'fish', entry_id: 'ich', name: '小瓜虫', latin: 'Ichthyophthirius multifiliis',
          likelihood: 'HIGH', likelihood_label: '可能性较高',
          reason: '圆形虫体，可见马蹄形大核',
          thumb: 'ich-1-thumb.webp',
          detail_available: true }],
      no_match_reason: null },
    review: {
      verdict: 'WRONG',
      answer: { type: 'ENTRY', species_key: 'fish', entry_id: 'trichodina', name: '车轮虫' },
      reviewer_origin: 'COMPANY', reviewer_name: '李四', reviewed_at: '2026-12-05T09:00:00Z' },
    caps: { retry: true, review: true },
    ...overrides,
  }
}

// 等待中的记录：排队中、没有结果、没判过、还不能判
function pendingJob(id = 'job-1', overrides = {}) {
  return job({ job_id: id, state: 'QUEUED', state_label: '排队中', finished_at: null, result: null, review: null, caps: { retry: true, review: false }, ...overrides })
}

// 约定 §3.1 的配置示例
function config(overrides = {}) {
  return {
    enabled: true,
    max_images: 3,
    species: [{ key: 'fish', name: '鱼类' }, { key: 'tilapia', name: '罗非鱼' },
      { key: 'lychee', name: '荔枝' }, { key: 'longan', name: '龙眼' },
      { key: 'cherry_tomato', name: '圣女果' }, { key: 'agarwood', name: '沉香' }],
    disclaimer: 'AI 识别结果仅供参考，请结合现场检查确认',
    caps: { create: true, review: false },
    ...overrides,
  }
}

const httpError = (status, reason_code, message = '请求失败') => Object.assign(new Error(message), { status, reason_code })
const notFound = () => httpError(404, 'RESOURCE_NOT_FOUND', '资源不存在或当前不可访问')

// 照 tests/knowledge-species.test.cjs 的 vm 加载法；rel 相对 miniprogram/，require('…/farm') 换成假 f
function mount(rel, f, wx = {}) {
  let def; const filename = path.join(ROOT, rel)
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { Page: x => { def = x }, wx, console, require: name => name.endsWith('/farm') ? f : require(path.resolve(path.dirname(filename), name)) })
  const p = def
  p.data = structuredClone(p.data)
  p.setData = values => { for (const [key, value] of Object.entries(values)) { const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.'); let t = p.data; for (const part of parts.slice(0, -1)) t = t[part]; t[parts.at(-1)] = value } }
  return p
}

// 假时钟：now 可推进；later 只记下回调，fire() 触发已到期的
function fakeClock(start = 0) {
  let current = start, seq = 0
  const timers = new Map()
  return {
    now: () => current,
    later(fn, ms) { const id = ++seq; timers.set(id, { fn, at: current + ms }); return id },
    cancel(id) { timers.delete(id) },
    advance(ms) { current += ms },
    fire() {
      const due = [...timers.entries()].filter(([, timer]) => timer.at <= current).sort((a, b) => a[1].at - b[1].at)
      due.forEach(([id]) => timers.delete(id))
      due.forEach(([, timer]) => timer.fn())
      return due.length
    },
    pending: () => timers.size,
  }
}

// 假 farm + 假 wx。routes：{ '/path': value | (body, url) => value }，POST 用 'POST /path' 作键；
// 返回值会深拷贝；处理函数抛错即接口报错；没配的路径一律 404。
function harness({ permissions = { 'kb_recognition.create': true }, authMode = 'TOKEN', routes = {} } = {}) {
  const current = { userId: 'u1', organizationId: 'A', generation: 1, mode: authMode }
  const calls = [], navigations = [], toasts = [], modals = [], sheets = [], previews = [], uploads = [], captures = [], downloads = [], loads = [], errors = []
  const stored = new Map()
  let uuidSeq = 0
  const answer = async (key, body, url) => {
    const handler = routes[key]
    if (handler === undefined) throw notFound()
    const value = typeof handler === 'function' ? await handler(body, url) : handler
    return clone(value)
  }
  const f = {
    session: { snapshot: () => ({ ...current }), load: (key, fallback) => stored.has(key) ? stored.get(key) : fallback, save: (key, value) => stored.set(key, value) },
    permissions: () => permissions,
    requireCompany: () => true,
    route: url => navigations.push(url),
    error: (page, error) => { errors.push(error); page.setData({ error: error && error.message || String(error) }) },
    uuid: () => 'id-' + (++uuidSeq),
    words: () => ({ unit: '塘' }),
    api: {
      calls,
      get: async url => { calls.push(['GET', url]); return answer(url, undefined, url) },
      post: async (url, body) => { calls.push(['POST', url, clone(body)]); return answer('POST ' + url, clone(body), url) },
    },
    files: {
      capture: async options => { captures.push(options); return [] },
      upload: async (file, options) => { uploads.push([file, options]); return { asset_id: 'asset-' + uploads.length } },
      download: async (assetId, options) => { downloads.push([assetId, options]); return '/tmp/' + assetId },
    },
    knowledgeMedia: { load: async file => { loads.push(file); return '/tmp/' + file } },
  }
  const wx = {
    redirectTo: options => navigations.push(['redirectTo', options.url]),
    navigateTo: options => navigations.push(['navigateTo', options.url]),
    previewImage: options => previews.push(options),
    showToast: options => toasts.push(options),
    showActionSheet: options => { sheets.push(options); if (options.fail) options.fail({ errMsg: 'showActionSheet:fail cancel' }) },
    showModal: options => { modals.push(options); if (options.success) options.success({ confirm: true, cancel: false }) },
    setNavigationBarTitle() {},
  }
  return { f, wx, current, calls, navigations, toasts, modals, sheets, previews, uploads, captures, downloads, loads, errors, stored }
}

module.exports = { job, pendingJob, config, notFound, httpError, flush, mount, fakeClock, harness, ROOT }
