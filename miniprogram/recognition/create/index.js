// AI 拍照识别发起页：选品种、拍或选 1～3 张原图、可关联塘、可写备注，逐张上传后建识别任务，成功跳到结果页。
// 参数：species（品种 key，不在清单里选第一个；清单里有锦鲤时一律默认锦鲤）。清单只有一项（如锦鲤公司只剩锦鲤）时不显示品种卡片，直接用这一项。识别不走离线队列：没网就提示，照片留在页面上，再点重试。
// client_job_id 第一次提交时生成并保存在页面上，失败后再点沿用；改了照片、品种、塘或备注，或 409 内容不一致后清掉换新的。
// 账号或公司切换（generation 变化）后，迟到的选图 / 上传 / 建任务结果一律不写页面、不跳转。
// 被 AI 会员拒绝（402 AI_*）：显示后台的中文提示和入口（denial），不走“识别失败”文案，照片留在页面上。
const f = require('../../services/farm')
const recognition = require('../../services/recognition')
const aiDenial = require('../../services/ai-denial')
const quota = require('../../services/quota-bar')

const NO_UNIT = { unit_id: '', name: '不关联' }
const cancelled = error => /cancel/i.test(String(error && (error.errMsg || error.message) || ''))
// 本地文件只留上传要用的字段
const pick = file => ({ local_path: file.local_path, size: file.size, mime: file.mime, client_asset_id: file.client_asset_id, complete_command_id: file.complete_command_id, owner_user_id: file.owner_user_id, owner_organization_id: file.owner_organization_id })

Page({
  data: {
    denied: false, disabled: false, loading: true, error: '', loadFailed: false,
    speciesOptions: [], speciesIndex: 0, showSpecies: false,
    unitOptions: [NO_UNIT], unitIndex: 0, unitWord: '塘',
    note: '', noteMax: recognition.NOTE_MAX, maxImages: recognition.MAX_IMAGES, files: [],
    busy: false, selecting: false, progress: '', denial: null,
  },
  onLoad(query = {}) {
    this.speciesKey = query.species || ''
    this.clientJobId = null
    this.busy = false
    this.selecting = false
    this.generation = null
    // 选图单独计数：打开相机 / 相册时页面会先 onHide、回来再 onShow，所以只在 onUnload 作废选图结果
    this.captureSequence = 0
  },
  onShow() {
    this.hidden = false
    if (!f.requireCompany(this)) return
    const generation = f.session.snapshot().generation
    if (this.generation === generation) {
      // 上次读配置失败：回到页面时再读一次
      if (this.data.loadFailed && !this.data.loading) return this.reload()
      return
    }
    // 第一次进入或换了账号 / 公司：整页重来
    this.generation = generation
    this.clientJobId = null
    this.busy = false
    this.selecting = false
    this.captureSequence += 1
    this.setData({ denied: false, disabled: false, loading: true, error: '', loadFailed: false, speciesOptions: [], speciesIndex: 0, showSpecies: false, unitOptions: [NO_UNIT], files: [], note: '', unitIndex: 0, busy: false, selecting: false, progress: '', denial: null })
    return this.load()
  },
  onHide() { this.hidden = true },
  onUnload() { this.hidden = true; this.unloaded = true; this.captureSequence += 1 },

  active(generation) { return !this.unloaded && f.session.snapshot().generation === generation },

  async load() {
    const generation = this.generation
    // 本地两个权限码都没有：不请求任何识别接口
    if (!recognition.mayAsk(f.permissions())) { this.setData({ denied: true, loading: false }); return }
    let config
    try { config = await recognition.getConfig(f.api) } catch (error) {
      if (!this.active(generation)) return
      this.setData({ loading: false, loadFailed: true, error: recognition.errorText(error) })
      return
    }
    if (!this.active(generation)) return
    if (!config || !config.enabled || !config.species.length) { this.setData({ disabled: true, loading: false }); return }
    if (!config.caps.create) { this.setData({ denied: true, loading: false }); return }
    const speciesOptions = config.species
    // 锦鲤公司才有锦鲤：有就默认选它
    const koiIndex = speciesOptions.findIndex(item => item.key === 'koi')
    const units = (f.session.load('bootstrap', {}) || {}).units || []
    const unitOptions = [NO_UNIT].concat(units.filter(item => item && item.unit_id).map(item => ({ unit_id: item.unit_id, name: item.name || item.unit_id })))
    this.setData({
      loading: false, maxImages: config.maxImages,
      speciesOptions, speciesIndex: Math.max(0, speciesOptions.findIndex(item => item.key === (koiIndex >= 0 ? 'koi' : this.speciesKey))),
      // 按清单长度判断，不按公司类型写死：只有一项时没得选，整个品种卡片不显示
      showSpecies: speciesOptions.length > 1,
      unitOptions, unitIndex: 0, unitWord: f.words().unit,
    })
  },

  // 配置读取失败后点“重试”或回到页面：只重读配置
  reload() {
    if (this.data.loading || !this.data.loadFailed) return
    this.setData({ loading: true, loadFailed: false, error: '' })
    return this.load()
  },

  // 请求内容变了：下次提交换新的幂等编号
  changed(values) { this.clientJobId = null; this.setData({ ...values, error: '', denial: null }) },
  ready() { return !this.data.loading && !this.data.denied && !this.data.disabled && this.data.speciesOptions.length > 0 },

  selectSpecies(e) {
    if (this.busy || !this.ready()) return
    const index = Number(e.currentTarget.dataset.index)
    if (!Number.isInteger(index) || !this.data.speciesOptions[index] || index === this.data.speciesIndex) return
    this.changed({ speciesIndex: index })
  },

  // 拍照或从相册选：只选剩余张数，多张也强制原图
  async choose(e) {
    if (this.busy || this.selecting || !this.ready()) return
    const source = e.currentTarget.dataset.source === 'album' ? 'album' : 'camera'
    const count = this.data.maxImages - this.data.files.length
    if (count <= 0) return
    const generation = this.generation, ticket = this.captureSequence += 1
    const active = () => this.active(generation) && ticket === this.captureSequence
    this.selecting = true
    this.setData({ selecting: true, error: '' })
    let picked = [], failure = null
    try { picked = await f.files.capture([source], ['image'], count, null, { original: true }) } catch (error) {
      failure = error; picked = error && error.savedFiles || []
    }
    if (!active()) return
    this.selecting = false
    const room = this.data.maxImages - this.data.files.length
    const added = (Array.isArray(picked) ? picked : []).filter(file => file && file.local_path).slice(0, Math.max(0, room)).map(pick)
    const values = { selecting: false }
    if (added.length) { this.clientJobId = null; values.files = this.data.files.concat(added) }
    if (failure && !cancelled(failure)) values.error = recognition.errorText(failure)
    this.setData(values)
  },

  removePhoto(e) {
    if (this.busy) return
    const index = Number(e.currentTarget.dataset.index)
    if (!Number.isInteger(index) || !this.data.files[index]) return
    this.changed({ files: this.data.files.filter((_, i) => i !== index) })
  },

  previewPhoto(e) {
    const urls = this.data.files.map(file => file.local_path), current = urls[Number(e.currentTarget.dataset.index)]
    if (current) wx.previewImage({ current, urls })
  },

  unitChange(e) {
    if (this.busy) return
    const index = Number(e.detail.value)
    if (!Number.isInteger(index) || !this.data.unitOptions[index] || index === this.data.unitIndex) return
    this.changed({ unitIndex: index })
  },

  inputNote(e) {
    if (this.busy) return
    this.changed({ note: String(e.detail.value || '') })
  },

  async submit() {
    // 同步置位：连点只提交一次
    if (this.busy || this.selecting || !this.ready()) return
    if (!this.data.files.length) { this.setData({ error: '请先拍照或选择照片' }); return }
    if (this.data.note.length > recognition.NOTE_MAX) { this.setData({ error: recognition.errorText({ reason_code: 'KB_RECOGNITION_NOTE_TOO_LONG' }) }); return }
    const species = this.data.speciesOptions[this.data.speciesIndex]
    if (!species) return
    const generation = this.generation
    this.busy = true
    if (!this.clientJobId) this.clientJobId = f.uuid()
    const clientJobId = this.clientJobId, unit = this.data.unitOptions[this.data.unitIndex] || NO_UNIT, note = this.data.note
    this.setData({ busy: true, error: '', denial: null })
    try {
      // 逐张上传；已拿到 asset_id 的照片不重传
      const total = this.data.files.length
      for (let i = 0; i < total; i++) {
        if (this.data.files[i].asset_id) continue
        this.setData({ progress: `正在上传第 ${i + 1}/${total} 张…` })
        const result = await f.files.upload(this.data.files[i], 'kb_recognition')
        if (!this.active(generation)) return
        this.setData({ ['files[' + i + '].asset_id']: result.asset_id })
      }
      this.setData({ progress: '正在提交识别…' })
      const job = await recognition.createJob(f.api, { clientJobId, speciesKey: species.key, assetIds: this.data.files.map(file => file.asset_id), unitId: unit.unit_id, note })
      // 建好识别任务 = 用了一次 AI：额度细线下一次显示时重新读取
      quota.invalidate()
      if (!this.active(generation)) return
      wx.redirectTo({ url: '/recognition/result/index?id=' + encodeURIComponent(job.job_id) })
    } catch (error) {
      if (!this.active(generation)) return
      const code = error && error.reason_code
      // AI 会员拒绝：要不要显示办理入口按总览的 can_manage 定，读总览期间按钮仍是忙碌态
      const denial = await aiDenial.denialView(f, error)
      if (!this.active(generation)) return
      if (denial) { this.setData({ denial }); return }
      const values = { error: recognition.errorText(error) }
      // 所选塘看不到了：回到“不关联”，照片和已拿到的 asset_id 保留
      if (code === 'KB_RECOGNITION_UNIT_NOT_FOUND') { values.unitIndex = 0; this.clientJobId = null }
      // 同一幂等编号内容不同：下次提交换新的
      if (code === 'COMMAND_PAYLOAD_CONFLICT') this.clientJobId = null
      this.setData(values)
      if (code === 'AUTH_REQUIRED') f.error(this, error)
    } finally {
      if (this.active(generation)) { this.busy = false; this.setData({ busy: false, progress: '' }) }
    }
  },

  // 被拒提示上的按钮：最高权限去办理页，普通成员去总览页
  openDenial() {
    const denial = this.data.denial
    if (denial && denial.entryUrl) f.route(denial.entryUrl)
  },
})
