// 识别结果页：读一条识别记录，等待中按约定轮询；看候选、判对错、重新识别。
// 在途请求（轮询、照片、缩略图、条目列表）都按 scope + sequence 核对，过期结果不写页面。
const f = require('../../services/farm')
const r = require('../../services/recognition')
const aiDenial = require('../../services/ai-denial')
const quota = require('../../services/quota-bar')

const same = scope => { const now = f.session.snapshot(); return now.userId === scope.userId && now.organizationId === scope.organizationId && now.generation === scope.generation }
const LEVEL = { '可能性较高': 'HIGH', '可能性中等': 'MEDIUM', '可能性较低': 'LOW' }
const emptyPanel = () => ({ open: false, type: 'ENTRY', speciesKey: '', entries: [], entriesLoading: false, entriesError: '', entryId: '', name: '', error: '' })
const decode = value => { let text = typeof value === 'string' ? value : ''; try { text = decodeURIComponent(text) } catch (_) {} return text }

// Job → 页面数据；候选补一个样式级别（只用于配色，不是数字）
function view(job) {
  const v = r.jobView(job)
  v.candidates = v.candidates.map(item => ({ ...item, level: LEVEL[item.likelihoodLabel] || 'LOW' }))
  return v
}

Page({
  data: { loading: false, error: '', denied: false, job: null, photos: [], thumbs: {}, pollNotice: '', disclaimer: r.DISCLAIMER, retrying: false, denial: null, reviewing: false, speciesOptions: [], showSpeciesPicker: false, panel: emptyPanel() },
  onLoad(query) { this.jobId = decode(query && query.id) },
  onShow() { this.hidden = false; return this.reload() },
  onHide() {
    this.hidden = true; this.sequence = (this.sequence || 0) + 1; this.mediaSeq = (this.mediaSeq || 0) + 1; this.stopPoll()
    // 被打断的照片下载清掉进行中标记，下次 onShow 重新下载
    this.data.photos.forEach((photo, i) => { if (photo.loading) this.setData({ ['photos[' + i + '].loading']: false }) })
  },
  onUnload() { this.onHide() },

  async reload() {
    const sequence = this.sequence = (this.sequence || 0) + 1
    this.stopPoll()
    if (!f.requireCompany(this)) return
    // 两个识别权限码都没有：不发任何识别请求（403 会锁住公司会话）
    const denied = !r.mayAsk(f.permissions())
    this.setData({ error: '', denied, pollNotice: '' })
    if (denied) return
    if (!this.jobId) { this.setData({ error: '没有找到这条识别记录' }); return }
    const scope = f.session.snapshot(), jobId = this.jobId, active = () => !this.hidden && sequence === this.sequence && jobId === this.jobId && same(scope)
    if (!this.configLoaded) this.loadConfig(scope)
    this.setData({ loading: !this.data.job })
    try {
      const result = await r.getJob(f.api, jobId)
      if (!active() || !result || result.job_id !== jobId) return
      this.applyJob(result, scope)
    } catch (error) { if (active()) f.error(this, error) }
    finally { if (active()) this.setData({ loading: false }) }
  },

  // 配置只用来取免责声明和品种清单；读不到不影响看结果
  async loadConfig(scope) {
    try {
      const config = await r.getConfig(f.api)
      if (!same(scope) || !config) return
      this.configLoaded = true; this.config = config
      const patch = { disclaimer: config.disclaimer || r.DISCLAIMER }
      if (config.species.length) { patch.speciesOptions = config.species; patch.showSpeciesPicker = config.species.length > 1 }
      this.setData(patch)
      // 配置比“说错了”面板晚到：面板所选品种不在新清单里（如锦鲤公司打开旧鱼类记录），改成清单第一项并重读条目，
      // 否则品种选择隐藏后用户换不过来
      const panel = this.data.panel, species = config.species
      if (panel.open && species.length && !species.some(item => item.key === panel.speciesKey)) {
        const speciesKey = species[0].key
        this.setData({ 'panel.speciesKey': speciesKey, 'panel.entryId': '', 'panel.entries': [], 'panel.error': '' })
        if (panel.type === 'ENTRY') this.loadEntries(speciesKey)
      }
    } catch (_) {}
  },

  // 写入一条记录；等待中就开轮询，终态停轮询并补下载照片和缩略图
  // 页面隐藏时不写（重新识别 / 判断在隐藏后才返回），onShow 会按 this.jobId 重新读取
  applyJob(job, scope = f.session.snapshot()) {
    if (this.hidden) return
    const v = view(job)
    const species = this.config && this.config.species.length ? this.config.species : v.speciesKey ? [{ key: v.speciesKey, name: v.speciesName || v.speciesKey }] : []
    // 清单只有一项（如锦鲤公司只剩锦鲤）时“说错了”不显示品种选择，直接列这一项的条目
    this.setData({ job: v, speciesOptions: species, showSpeciesPicker: species.length > 1 })
    this.loadPhotos(v, scope)
    if (v.pending) { if (!this.pollScope) this.startPoll(v); this.sawPending = this.jobId }
    else {
      this.stopPoll(); this.loadThumbs(v, scope)
      // 本页看着它从等待变成结束（成功或失败）：额度已按结果扣完，让额度细线重读一次
      if (this.sawPending && this.sawPending === this.jobId) { this.sawPending = null; quota.invalidate() }
    }
  },

  startPoll(job) {
    this.stopPoll()
    this.pollScope = { jobId: job.jobId, generation: f.session.snapshot().generation, sequence: this.sequence, startedAt: r.clock.now() }
    this.setData({ pollNotice: '' })
    this.schedule(this.pollScope)
  },
  // 按已等待时长定下一次；满 180 秒停止并提示
  schedule(pollScope) {
    const delay = r.pollDelay(r.clock.now() - pollScope.startedAt)
    if (delay === null) { this.stopPoll(); this.setData({ pollNotice: r.POLL_TIMEOUT_TEXT }); return }
    this.pollTimer = r.clock.later(() => { this.pollTimer = null; this.pollOnce() }, delay)
  },
  stopPoll() {
    if (this.pollTimer) r.clock.cancel(this.pollTimer)
    this.pollTimer = null; this.pollScope = null
  },
  async pollOnce() {
    const pollScope = this.pollScope
    if (!pollScope || this.hidden) return
    const current = () => this.pollScope === pollScope && !this.hidden && this.jobId === pollScope.jobId && f.session.snapshot().generation === pollScope.generation
    let result
    try { result = await r.getJob(f.api, pollScope.jobId) } catch (error) {
      if (!current()) return
      // 记录看不到了就停；网络抖动等按原节奏继续
      if (error && error.status >= 400 && error.status < 500) { this.stopPoll(); f.error(this, error); return }
      this.schedule(pollScope); return
    }
    if (!current() || !result || result.job_id !== pollScope.jobId) return
    this.applyJob(result)
    if (this.pollScope === pollScope && this.data.job.pending) this.schedule(pollScope)
  },

  // 照片：同一组照片只下载一次（重新识别沿用同一组照片）
  loadPhotos(job, scope) {
    const key = job.images.map(item => item.assetId).join(',')
    if (key !== this.photoKey) { this.photoKey = key; this.mediaSeq = (this.mediaSeq || 0) + 1; this.setData({ photos: job.images.map(item => ({ index: item.index, assetId: item.assetId, url: '', failed: false, loading: false })) }) }
    const seq = this.mediaSeq, active = () => !this.hidden && seq === this.mediaSeq && this.photoKey === key && same(scope)
    this.data.photos.forEach((photo, i) => {
      if (photo.url || photo.loading) return
      this.setData({ ['photos[' + i + '].loading']: true, ['photos[' + i + '].failed']: false })
      f.files.download(photo.assetId, { scope, active }).then(url => { if (active()) this.setData({ ['photos[' + i + '].url']: url, ['photos[' + i + '].loading']: false }) },
        () => { if (active()) this.setData({ ['photos[' + i + '].failed']: true, ['photos[' + i + '].loading']: false }) })
    })
  },
  // 候选条目首图缩略图；失败只是不显示图
  loadThumbs(job, scope) {
    const jobId = job.jobId, seq = this.mediaSeq, active = () => !this.hidden && seq === this.mediaSeq && this.jobId === jobId && same(scope)
    job.candidates.forEach(item => {
      if (!item.thumb || this.data.thumbs[item.key]) return
      f.knowledgeMedia.load(item.thumb, scope).then(url => { if (active()) this.setData({ thumbs: { ...this.data.thumbs, [item.key]: url } }) }, () => {})
    })
  },

  previewPhoto(e) {
    const index = Number(e.currentTarget.dataset.index), photo = this.data.photos.find(item => item.index === index)
    if (!photo || !photo.url) return
    wx.previewImage({ current: photo.url, urls: this.data.photos.map(item => item.url).filter(Boolean) })
  },
  // 条目已不在知识库（detail_available=false）时不跳转
  openCandidate(e) {
    const key = e.currentTarget.dataset.key, job = this.data.job
    const item = job && job.candidates.find(candidate => candidate.key === key)
    if (item && item.detailAvailable && item.route) f.route(item.route)
  },

  // 重新识别：成功后本页切到新记录，旧记录的在途请求一律丢弃
  async retry() {
    const job = this.data.job
    if (!job || this.data.retrying || !job.caps.retry || job.pending) return
    const oldId = job.jobId
    // 失败重试沿用同一个幂等编号
    if (!this.retryCommand || this.retryCommand.jobId !== oldId) this.retryCommand = { jobId: oldId, id: f.uuid() }
    const scope = f.session.snapshot()
    this.setData({ retrying: true, denial: null })
    try {
      const result = await r.retryJob(f.api, oldId, this.retryCommand.id)
      this.retryCommand = null
      // 重新识别 = 又用了一次 AI：额度细线重新读取
      quota.invalidate()
      if (this.jobId !== oldId || !result || typeof result.job_id !== 'string' || !result.job_id) return
      this.stopPoll()
      this.jobId = result.job_id; this.sequence = (this.sequence || 0) + 1; this.reviewCommand = null; this.entrySeq = (this.entrySeq || 0) + 1
      this.setData({ thumbs: {}, pollNotice: '', error: '', panel: emptyPanel() })
      this.applyJob(result)
    } catch (error) {
      if (error && error.reason_code === 'COMMAND_PAYLOAD_CONFLICT') this.retryCommand = null
      // 被 AI 会员拒绝（402 AI_*）：和提交页一样显示后台提示 + 入口（按总览的 can_manage 和会员状态定），不弹通用提示
      const denial = await aiDenial.denialView(f, error)
      if (denial) { if (!this.hidden && this.jobId === oldId && same(scope)) this.setData({ denial }); return }
      wx.showToast({ title: r.errorText(error), icon: 'none' })
    } finally { this.setData({ retrying: false }) }
  },

  // 重新识别被拒提示上的按钮：最高权限去办理页，普通成员去总览页
  openDenial() {
    const denial = this.data.denial
    if (denial && denial.entryUrl) f.route(denial.entryUrl)
  },

  // 说对了：有候选时一律明确带上用户看到并选中的候选（一个就带那一个，多个先问是哪一个），
  // 不让后端默认取 AI 原始第一候选（可能是页面丢掉没显示的）；没有可显示候选时不提供说对了。
  // 库里没有 / 看不清时不带答案（约定 §3.6）
  markCorrect() {
    const job = this.data.job
    if (!job || !job.caps.review || this.data.reviewing) return
    if (job.outcome === 'CANDIDATES') {
      const pick = item => this.sendReview('CORRECT', { type: 'ENTRY', species_key: item.speciesKey, entry_id: item.entryId })
      if (!job.candidates.length) return
      if (job.candidates.length === 1) return pick(job.candidates[0])
      return new Promise(resolve => wx.showActionSheet({
        alertText: '是哪一个？', itemList: job.candidates.map(item => item.name),
        success: res => { const item = job.candidates[res.tapIndex]; resolve(item ? pick(item) : undefined) },
        fail: () => resolve(),
      }))
    }
    return this.sendReview('CORRECT')
  },
  // 说错了：展开面板，默认选条目、默认本条品种
  openWrong() {
    const job = this.data.job
    if (!job || !job.caps.review) return
    const options = this.data.speciesOptions, speciesKey = options.some(item => item.key === job.speciesKey) ? job.speciesKey : options.length ? options[0].key : job.speciesKey
    this.setData({ panel: { ...emptyPanel(), open: true, speciesKey } })
    return this.loadEntries(speciesKey)
  },
  pickType(e) {
    const type = e.currentTarget.dataset.type
    if (!['ENTRY', 'NOT_IN_LIBRARY', 'UNCLEAR'].includes(type)) return
    this.setData({ 'panel.type': type, 'panel.error': '' })
    if (type === 'ENTRY' && !this.data.panel.entries.length && !this.data.panel.entriesLoading) return this.loadEntries(this.data.panel.speciesKey)
  },
  pickSpecies(e) {
    const key = e.currentTarget.dataset.key
    if (!key || key === this.data.panel.speciesKey) return
    this.setData({ 'panel.speciesKey': key, 'panel.entryId': '', 'panel.error': '' })
    return this.loadEntries(key)
  },
  async loadEntries(speciesKey) {
    const seq = this.entrySeq = (this.entrySeq || 0) + 1, scope = f.session.snapshot()
    const active = () => !this.hidden && seq === this.entrySeq && this.data.panel.open && this.data.panel.speciesKey === speciesKey && same(scope)
    this.setData({ 'panel.entries': [], 'panel.entriesLoading': true, 'panel.entriesError': '' })
    try {
      const entries = await r.entryOptions(f.api, speciesKey)
      if (active()) this.setData({ 'panel.entries': entries, 'panel.entriesLoading': false })
    } catch (error) { if (active()) this.setData({ 'panel.entriesError': r.errorText(error), 'panel.entriesLoading': false }) }
  },
  pickEntry(e) { this.setData({ 'panel.entryId': e.currentTarget.dataset.id || '', 'panel.error': '' }) },
  inputName(e) { this.setData({ 'panel.name': e.detail.value, 'panel.error': '' }) },
  submitReview() {
    const panel = this.data.panel
    let answer
    try { answer = r.buildAnswer({ type: panel.type, speciesKey: panel.speciesKey, entryId: panel.entryId, name: panel.name }) } catch (error) { this.setData({ 'panel.error': error.message }); return }
    return this.sendReview('WRONG', answer)
  },
  closePanel() { this.entrySeq = (this.entrySeq || 0) + 1; this.setData({ panel: emptyPanel() }) },

  // 提交判断：同一内容失败重试沿用幂等编号；内容冲突（COMMAND_PAYLOAD_CONFLICT）后换新编号
  async sendReview(verdict, answer) {
    const job = this.data.job
    if (!job || this.data.reviewing) return
    const jobId = job.jobId, key = JSON.stringify([jobId, verdict, answer || null])
    if (!this.reviewCommand || this.reviewCommand.key !== key) this.reviewCommand = { key, id: f.uuid() }
    this.setData({ reviewing: true, 'panel.error': '' })
    try {
      const result = await r.reviewJob(f.api, jobId, { clientCommandId: this.reviewCommand.id, verdict, answer })
      this.reviewCommand = null
      if (this.jobId !== jobId || !result || result.job_id !== jobId) return
      this.setData({ panel: emptyPanel() })
      this.applyJob(result)
      wx.showToast({ title: '已记录判断', icon: 'success' })
    } catch (error) {
      if (error && error.reason_code === 'COMMAND_PAYLOAD_CONFLICT') this.reviewCommand = null
      if (this.data.panel.open) this.setData({ 'panel.error': r.errorText(error) })
      else wx.showToast({ title: r.errorText(error), icon: 'none' })
    } finally { this.setData({ reviewing: false }) }
  },

  // 从记录页点进来的：返回记录页，避免记录页 ↔ 结果页来回压栈撞上 10 层上限
  openRecords() {
    const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : []
    const previous = pages.length > 1 ? pages[pages.length - 2] : null
    if (previous && previous.route === 'recognition/records/index') return wx.navigateBack({ delta: 1 })
    f.route('/recognition/records/index')
  },
})
