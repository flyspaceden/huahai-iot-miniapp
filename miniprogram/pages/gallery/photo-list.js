// 照片、单元照片、日期相册共用的照片墙：每批 30 张，按拍摄日分组，同一天只有一个标题。
// 一格的内容只存在 photoGroups 里；缩略图下好一张只改那一格。
const { createList, listQuery, blank, compare } = require('../../services/list-view')
const { UNKNOWN, photoView, groups } = require('../../services/photo-dates')
const CATEGORIES = [{ code: 'NORMAL', name: '普通' }, { code: 'ABNORMAL', name: '异常' }, { code: 'FEED', name: '饲料' }, { code: 'MORTALITY', name: '死亡' }, { code: 'OTHER', name: '其他' }]
const SORTS = [{ key: '-created_at', label: '最近上传的在前' }, { key: '-capture_at', label: '最近拍的在前' }, { key: 'capture_at', label: '最早拍的在前' }]
const UNNAMED = '所选照片归属'
const category = more => ({ key: 'category_code', label: '类别', options: CATEGORIES.map(({ code, name }) => ({ value: code, label: name })), ...more })
const UNIT = { key: 'unit_id', label: '塘口' }
// day：一打开就看哪一天，UNKNOWN 是拍摄日期不明的
const days = (day = '') => [
  { key: 'time', label: '拍摄日期', kind: 'time', initial: day && day !== UNKNOWN ? day + '~' + day : '' },
  { key: 'capture_date', label: '日期不明', single: true, options: [{ value: UNKNOWN, label: '拍摄日期不明的' }], initial: day === UNKNOWN ? UNKNOWN : '' },
]
function arrange(photos, sort) {
  const out = groups(photos)
  return sort === 'capture_at' ? out.filter(group => group.day !== UNKNOWN).reverse().concat(out.filter(group => group.day === UNKNOWN)) : out
}

const photoWall = f => ({
  // key 变了（换账号、公司、塘）就重开：筛选和旧照片都不带过去
  openPhotos(key, spec) {
    if (this.list && this.listKey === key) return
    this.closePhotos(); this.listKey = key; this.units = new Map()
    this.list = createList({ setData: change => this.paintPhotos(change) }, 'list', {
      name: '照片', unit: '张', id: 'photo_id', batch: 30, search: '塘名、备注', empty: '这里还没有照片', sorts: SORTS, scope: () => f.session.snapshot().generation,
      errorText: f.displayError, view: row => this.photoCell(row), load: query => this.readPhotos(query), ...spec,
    })
  },
  closePhotos() {
    if (!this.list) return
    this.list.stop(); this.list = null; this.thumbs = null
    this.setData({ photoGroups: [], list: blank() })
  },
  async readPhotos(query) {
    // 从头读就作废上一轮还没下的缩略图
    if (!query.offset) { this.sequence = (this.sequence || 0) + 1; this.sort = query.sort }
    const scope = f.session.snapshot(), sequence = this.sequence
    try {
      const result = await f.api.get('/photos?' + listQuery(query)), items = await f.photoItems(result, this, scope, sequence)
      if (sequence === this.sequence) this.showUnits(items)
      return { ...result, items }
    } catch (error) { this.photoError(error, scope.generation, sequence); throw error }
  },
  // 塘口选项：本机目录里的，加上照片里见过的（可能已停用）
  showUnits(seen, wanted) {
    if (!this.list || !this.units) return
    const units = this.units, boot = f.session.load('bootstrap', {}) || {}, directory = f.session.load('directory', {}) || {}
    let fresh = false
    const add = (id, name) => { if (id && (!units.has(id) || name && units.get(id) === UNNAMED)) { units.set(id, name || UNNAMED); fresh = true } }
    for (const unit of (boot.units || []).concat(directory.units || [], seen || [])) add(unit.unit_id, unit.unit_name || unit.name || '归属单元 ' + String(unit.unit_id).slice(-6))
    add(wanted)
    if (fresh) this.list.options('unit_id', [...units].map(([value, label]) => ({ value, label })).sort((a, b) => compare(a.label, b.label)))
  },
  photoCell(row) {
    const photo = photoView(row), kept = this.thumbs && this.thumbs.seen[row.photo_id + '|' + row.asset_id] || {}
    const cell = { photo_id: row.photo_id, thumbnail_url: kept.thumbnail_url, preview_error: kept.preview_error }
    for (const key of ['unit_name', 'note', 'assignment_state', 'cycleNotice', 'captureDay', 'captureTimeLabel', 'captureZoneLabel', 'captureDateHint']) cell[key] = photo[key]
    for (const key in cell) cell[key] = cell[key] || ''
    return cell
  },
  photoLoaded({ photo_id, thumbnail_url, preview_error }) {
    this.data.photoGroups.some((group, g) => {
      const i = group.photos.findIndex(photo => photo.photo_id === photo_id), cell = 'photoGroups[' + g + '].photos[' + i + '].'
      if (i >= 0) this.setData({ [cell + 'thumbnail_url']: thumbnail_url, [cell + 'preview_error']: preview_error })
      return i >= 0
    })
  },
  // 列表给的是一张张照片，这里归到各天：接着加载时只传新来的，天的前后变了才整块换
  paintPhotos(change) {
    const patch = {}, fresh = [], sort = this.sort
    for (const key in change) {
      if (key === 'list.items') patch.photoGroups = arrange(change[key], sort)
      else if (key.startsWith('list.items[')) fresh.push(change[key])
      else patch[key] = change[key]
    }
    const bar = change['list.bar'], old = this.data.photoGroups
    if (bar && bar.tabs[0]) patch.filter = bar.tabs[0].value
    if (fresh.length) {
      const next = arrange(old.reduce((all, group) => all.concat(group.photos), []).concat(fresh), sort)
      if (old.some((group, g) => next[g].day !== group.day)) patch.photoGroups = next
      else next.forEach((group, g) => {
        if (!old[g]) patch['photoGroups[' + g + ']'] = group
        else for (let i = old[g].photos.length; i < group.photos.length; i++) patch['photoGroups[' + g + '].photos[' + i + ']'] = group.photos[i]
      })
    }
    this.setData(patch)
  },
  // 登录过期、没权限：照片全部收起；别的错误由列表末尾说
  photoError(error, generation, sequence) {
    const current = f.session.snapshot()
    if (sequence !== this.sequence || (current.generation !== generation && !(error.status === 401 && current.generation === generation + 1 && !current.userId && !current.organizationId && !current.token))) return
    if (error.status === 401 || error.status === 403) { this.sequence++; this.closePhotos(); this.setData({ permissions: {}, ...(this.denied ? this.denied(error) : {}) }) }
    else if (error.reason_code !== 'AUTH_REQUIRED') return
    f.error(this, error)
  },
  changeList(e) {
    if (!this.list) return undefined
    const detail = e.detail, values = { ...detail.values }
    // “日期不明”和时间段只能要一个，后选的算
    if (values.time && values.capture_date) values[this.list.values.time ? 'time' : 'capture_date'] = ''
    return this.list.change(detail.values ? { ...detail, values } : detail)
  },
  tapListFoot() { return this.list && this.list.tap() },
  onReachBottom() { return this.list ? this.list.more() : undefined },
  onHide() { this.hidden = true; this.sequence = (this.sequence || 0) + 1; if (this.list) this.list.stop() },
  onUnload() { this.onHide() },
  open(e) { f.route('/pages/gallery/detail/index?id=' + encodeURIComponent(e.currentTarget.dataset.id)) },
  sync() { f.route('/pages/sync/index') },
})
module.exports = { photoWall, category, days, UNIT, CATEGORIES, blank }
