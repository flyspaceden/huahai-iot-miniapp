// 锦鲤品相评分结果页：轮询、离开停止、四种结果、重新评分按钮的显示和命令编号。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path')
const { farm } = require('./production-page-harness')

const flush = async () => { for (let i = 0; i < 40; i++) await Promise.resolve() }
const ROOT = path.join(__dirname, '../miniprogram')
const DIR = path.join(ROOT, 'koi/fish/score')

// 可手动推进的假定时器。
function fakeTimers() {
  let now = 0, seq = 0
  const pending = new Map()
  return {
    setTimeout: (fn, ms) => { const id = ++seq; pending.set(id, { at: now + ms, fn }); return id },
    clearTimeout: id => { pending.delete(id) },
    tick(ms) {
      const end = now + ms
      for (;;) {
        const next = [...pending.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
        if (!next) break
        pending.delete(next[0]); now = next[1].at; next[1].fn()
      }
      now = end
    },
    active: () => pending.size,
  }
}

const VIEW = { photo_id: 'p1', fish_id: 'f1', asset_id: 'a1', thumb_asset_id: 't1', taken_at: '2026-10-31T20:00:00Z', variety_label: '紅白', length_cm: 45, available: true, can_manage: true }
const score = (extra = {}) => ({ score_id: 's1', photo_id: 'p1', state: 'SUCCEEDED', score: 82, band: 'TOP25', band_label: '前 25%', reference_count: 153, length_cm: 45, length_stale: false, model_version: 'koi-rank-20261205', current_model: true, reject_reasons: [], failure_text: null, ...extra })

function load(handler) {
  const h = farm(handler)
  h.f.session.save('bootstrap', { organization: { business_type: 'KOI' }, member: { permissions: ['photos.read', 'koi.fish.manage'] }, units: [] })
  h.f.files.download = assetId => Promise.resolve('/tmp/' + assetId)
  let n = 0
  h.f.uuid = () => 'cmd-' + (++n)
  const timers = fakeTimers()
  const filename = path.join(DIR, 'index.js')
  let def
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { Page: x => { def = x }, wx: { setNavigationBarTitle() {}, showToast() {} }, console, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout, require: name => name.endsWith('/farm') ? h.f : require(path.resolve(path.dirname(filename), name)) })
  const p = { ...def, data: structuredClone(def.data) }
  p.setData = (values, cb) => { Object.assign(p.data, values); if (cb) cb() }
  const open = () => { p.onLoad({ photo_id: 'p1' }); if (p.onShow) p.onShow(); return p }
  return { ...h, p, open, timers }
}
const gets = h => h.requests.filter(r => r.method === 'GET' && r.path === '/koi/fish-photos/p1/score').length
const posts = h => h.requests.filter(r => r.method === 'POST' && r.path === '/koi/fish-photos/p1/scores')

test('排队中：每 3 秒读一次，出分后停止并显示分数和档位', async () => {
  let n = 0
  const h = load(() => (++n === 1 ? { ...VIEW, score: score({ state: 'QUEUED', score: null, band: null, band_label: null }) } : { ...VIEW, score: score() }))
  const p = h.open(); await flush()
  assert.equal(p.data.pending, true)
  assert.match(p.data.pendingText, /大约需要 1 分钟/)
  h.timers.tick(3000); await flush()
  assert.equal(gets(h), 2)
  assert.equal(p.data.pending, false)
  assert.equal(p.data.scoreText, '82 分')
  assert.match(p.data.rankText, /前 25%/)
  assert.equal(p.data.thumb, '/tmp/t1')
  assert.equal(p.data.infoLine, '紅白 · 体长 45cm · 2026-11-01')
  assert.equal(h.timers.active(), 0)
})

test('REST 档写“后 50%”；排队超过 5 分钟停止并提示稍后再看', async () => {
  const h = load(() => ({ ...VIEW, score: score({ score: 30, band: 'REST', band_label: '后 50%' }) }))
  const p = h.open(); await flush()
  assert.match(p.data.rankText, /大约排在后 50%。$/)
  const q = load(() => ({ ...VIEW, score: score({ state: 'RUNNING', score: null, band: null }) }))
  const r = q.open(); await flush()
  for (let i = 0; i < 110; i++) { q.timers.tick(3000); await flush() }
  assert.equal(r.data.pending, false)
  assert.equal(r.data.pendingText, '还在排队，稍后回来看')
  assert.equal(q.timers.active(), 0)
  assert.ok(gets(q) <= 101)
})

test('离开页面后不再轮询，晚到的结果丢弃', async () => {
  let release
  const h = load(() => gets(h) === 1 ? { ...VIEW, score: score({ state: 'QUEUED' }) } : new Promise(r => { release = r }))
  const p = h.open(); await flush()
  h.timers.tick(3000); await flush()
  assert.equal(gets(h), 2)
  p.onUnload()
  let writes = 0
  p.setData = () => { writes++ }
  release({ ...VIEW, score: score() }); await flush()
  h.timers.tick(30000); await flush()
  assert.equal(writes, 0)
  assert.equal(gets(h), 2)
  assert.equal(h.timers.active(), 0)
})

test('REJECTED 列出原因和重拍建议；没有重试按钮', async () => {
  const h = load(() => ({ ...VIEW, score: score({ state: 'REJECTED', score: null, band: null, reject_reasons: [{ code: 'TOUCHES_BORDER', text: '鱼没有拍完整，碰到了照片边缘' }, { code: 'AREA_SMALL', text: '鱼在画面里太小，请靠近一些' }] }) }))
  const p = h.open(); await flush()
  assert.equal(p.data.state, 'REJECTED')
  assert.deepEqual(p.data.reasons, ['鱼没有拍完整，碰到了照片边缘', '鱼在画面里太小，请靠近一些'])
  assert.equal(p.data.canRetry, false)
  assert.equal(p.data.canRescoreLength, false)
  const wxml = fs.readFileSync(path.join(DIR, 'index.wxml'), 'utf8')
  assert.match(wxml, /这张照片没法评分/)
  assert.match(wxml, /请用蓝盆俯拍，整条鱼完整入画，头朝上或朝下都可以。/)
})

test('FAILED 显示重试；点了用新的命令编号重新发起', async () => {
  let fail = true
  const h = load((route, method) => {
    if (method === 'POST') {
      if (fail) { fail = false; return Promise.reject(Object.assign(new Error('评分服务暂不可用，请稍后再试'), { reason_code: 'KOI_SCORING_UNAVAILABLE', status: 503 })) }
      return score({ score_id: 's2', state: 'QUEUED', score: null })
    }
    return { ...VIEW, score: score({ state: 'FAILED', score: null, failure_text: '评分没有完成，请稍后重试' }) }
  })
  const p = h.open(); await flush()
  assert.equal(p.data.failureText, '评分没有完成，请稍后重试')
  assert.equal(p.data.canRetry, true)
  await p.rescore({ currentTarget: { dataset: { kind: 'retry' } } }); await flush()
  assert.equal(p.data.actionError, '评分服务暂不可用，请稍后再试')
  await p.rescore({ currentTarget: { dataset: { kind: 'retry' } } }); await flush()
  assert.deepEqual(posts(h).map(r => r.body.command_id), ['cmd-1', 'cmd-1'])
  assert.equal(p.data.pending, true)
  assert.equal(p.data.actionError, '')
  assert.equal(h.timers.active(), 1)
})

test('体长已改：显示提示和“按新体长重新评分”；available=false 或 can_manage=false 时不显示按钮', async () => {
  const stale = score({ length_stale: true, length_cm: 40, current_model: false })
  const h = load(() => ({ ...VIEW, score: stale }))
  const p = h.open(); await flush()
  assert.equal(p.data.staleText, '体长已改，这个分数是按 40cm 算的')
  assert.equal(p.data.oldModel, true)
  assert.equal(p.data.canRescoreLength, true)
  assert.equal(p.data.canRescoreModel, true)
  for (const flags of [{ available: false }, { can_manage: false }]) {
    const q = load(() => ({ ...VIEW, ...flags, score: stale }))
    const r = q.open(); await flush()
    assert.equal(r.data.staleText, '体长已改，这个分数是按 40cm 算的')
    assert.equal(r.data.canRescoreLength, false)
    assert.equal(r.data.canRescoreModel, false)
  }
  // 没法评分、旧模型、旧体长：也能重新评分，提示只写“体长已改”。
  const rej = load(() => ({ ...VIEW, score: score({ state: 'REJECTED', score: null, band: null, length_stale: true, length_cm: 40, current_model: false, reject_reasons: [{ code: 'AREA_SMALL', text: '鱼在画面里太小，请靠近一些' }] }) }))
  const rp = rej.open(); await flush()
  assert.equal(rp.data.staleText, '体长已改')
  assert.equal(rp.data.oldModel, true)
  assert.equal(rp.data.canRescoreLength, true)
  assert.equal(rp.data.canRescoreModel, true)
  await rp.rescore({ currentTarget: { dataset: { kind: 'model' } } }); await flush()
  assert.equal(posts(rej).length, 1)
  // 失败、旧模型、旧体长：只显示“重试”。
  const fl = load(() => ({ ...VIEW, score: score({ state: 'FAILED', score: null, band: null, length_stale: true, current_model: false, failure_text: '评分没有完成，请稍后重试' }) }))
  const fp = fl.open(); await flush()
  assert.equal(fp.data.canRetry, true)
  assert.equal(fp.data.oldModel, true)
  assert.equal(fp.data.canRescoreLength, false)
  assert.equal(fp.data.canRescoreModel, false)
  const wxml = fs.readFileSync(path.join(DIR, 'index.wxml'), 'utf8')
  assert.match(wxml, /按新体长重新评分/)
  assert.match(wxml, /用新模型重新评分/)
})

test('还没评过显示“这张照片还没有评分”', async () => {
  const h = load(() => ({ ...VIEW, score: null }))
  const p = h.open(); await flush()
  assert.equal(p.data.state, 'NONE')
  assert.match(fs.readFileSync(path.join(DIR, 'index.wxml'), 'utf8'), /这张照片还没有评分/)
})

test('wxml 和 js 里没有“概率”', () => {
  for (const name of ['index.wxml', 'index.js', 'index.json']) assert.ok(!fs.readFileSync(path.join(DIR, name), 'utf8').includes('概率'), name)
})

test('排队或评分中但服务暂停（available=false）：提示“评分服务暂停，恢复后会继续评分”，仍继续轮询', async () => {
  for (const state of ['QUEUED', 'RUNNING']) {
    const h = load(() => ({ ...VIEW, available: false, score: score({ state, score: null, band: null, band_label: null }) }))
    const p = h.open(); await flush()
    assert.equal(p.data.pending, true)
    assert.equal(p.data.pendingText, '评分服务暂停，恢复后会继续评分')
    assert.equal(h.timers.active(), 1)
  }
  const ok = load(() => ({ ...VIEW, score: score({ state: 'QUEUED', score: null }) }))
  const q = ok.open(); await flush()
  assert.match(q.data.pendingText, /大约需要 1 分钟/)
})
