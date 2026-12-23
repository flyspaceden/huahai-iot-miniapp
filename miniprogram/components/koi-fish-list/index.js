const f = require('../../services/farm')
const { displayError } = require('../../services/labels')
const NOT_OPEN = '鱼档案功能还没开通，请联系平台'
const fish = require('../../services/koi-fish')

// 锦鲤“我的鱼”：顶部条数 + 新建入口、在养/已离场/全部筛选、鱼池/品种筛选、排序、按编号搜索、鱼卡片（小图、标题、资料行、照片数）。
// 每批读 50 条，页面触底时调 loadMore() 读下一批；改筛选、排序、搜索、页面重新显示时从第一批重读。
// 每次重读都记下账号/公司快照和序号，账号公司已切或又发起了新读取时丢弃旧结果（含还在路上的“加载更多”）。
// 小图只下载进入（或接近）可见区的卡片，同时最多下 4 张。
const FILTERS = [{ code: 'KEEPING', name: '在养' }, { code: 'GONE', name: '已离场' }, { code: 'ALL', name: '全部' }]
const ALL_POOL = { unit_id: '', name: '全部鱼池' }
const ALL_VARIETY = { code: '', label: '全部品种' }
// 排序：默认按编号，不带参数；没有这项资料的鱼后端排在最后
const SORTS = [{ key: '', name: '按编号', label: '按编号' }, { key: '-photo', name: '最近拍照', label: '最近拍照的在前' }, { key: '-length', name: '体长', label: '体长大的在前' }, { key: '-birth_year', name: '出生年份', label: '出生晚的在前' }]
const SEARCH_DELAY = 300
const MAX_DOWNLOADS = 4
const PAGE_SIZE = 50
const MAX_LIMIT = 100 // 返回页面恢复已加载条数时每批读的条数（接口上限）
const MORE_FAILED = '加载失败，点这里重试'

function cardView(row = {}) {
  const asset = row.cover ? fish.thumbOf(row.cover) : ''
  return {
    id: row.fish_id || '',
    title: fish.fishTitle(row),
    line: fish.fishLine(row),
    // “3 张照片”，有视频时加“ · 1 段视频”；photo_count 只数照片
    photoText: (Number(row.photo_count) || 0) + ' 张照片' + ((Number(row.video_count) || 0) > 0 ? ' · ' + Number(row.video_count) + ' 段视频' : ''),
    statusLabel: row.status && row.status !== 'KEEPING' ? (row.status_label || '') : '',
    hasPhoto: !!asset, asset, thumb: '', thumbFailed: false,
  }
}

// 去重：跳过已显示的和本批里重复的 fish_id（两批之间有人新建/删除时会错位重复）
function freshCards(rows, have) {
  const out = []
  for (const card of rows.map(cardView)) {
    if (!card.id || have.has(card.id)) continue
    have.add(card.id); out.push(card)
  }
  return out
}

// 下一批的起点：必须比本批起点大，否则当作没有下一批，防止原地反复请求
function nextOf(result, offset) { const n = result && result.next_offset; return Number.isInteger(n) && n > offset ? n : null }
const countLine = counts => '在养 ' + (Number(counts.keeping) || 0) + ' 条 · 已建档 ' + (Number(counts.total) || 0) + ' 条'

Component({
  data: {
    filters: FILTERS, status: 'KEEPING', query: '',
    pools: [ALL_POOL], poolIndex: 0, unitId: '', varieties: [ALL_VARIETY], varietyIndex: 0, variety: '', sorts: SORTS, sortIndex: 0,
    loading: false, loaded: false, error: '', cards: [], countText: '', canManage: false, empty: false, noFish: false, emptyText: '',
    total: 0, nextOffset: null, loadingMore: false, moreError: '', endText: '',
  },
  lifetimes: {
    attached() { this.gone = false; this.downloads = []; this.downloading = 0; this.queued = new Set() },
    detached() { this.gone = true; this.sequence = (this.sequence || 0) + 1; this.downloads = []; this.disconnect(); if (this.searchTimer) clearTimeout(this.searchTimer) },
  },
  pageLifetimes: {
    // 页面切走后丢弃还在路上的读取和小图下载、断开可见区观察；回来时页面 onShow 会重新读取
    hide() { this.sequence = (this.sequence || 0) + 1; this.downloads = []; this.disconnect(); if (this.searchTimer) { clearTimeout(this.searchTimer); this.searchTimer = null } },
  },
  methods: {
    // gallery 页 onShow（锦鲤公司）调这里：照片数、封面、鱼池会变，每次显示都重读筛选项；
    // 同一会话、筛选没变时重读到之前已加载的条数为止（从详情返回不缩回第一批），否则只读第一批
    reload() { return this.refresh(true, true) },
    // 本次读取用的筛选条件快照：loadMore 用它接着读，不受搜索框里还没生效的输入影响
    filtersNow() { const d = this.data; return { status: d.status, unitId: d.unitId, variety: d.variety, q: d.query.trim(), sort: SORTS[d.sortIndex].key } },
    listKey(scope, filters) { return JSON.stringify([scope.userId, scope.organizationId, scope.generation, filters]) },
    fetch(filters, offset, limit = PAGE_SIZE) { return fish.api.list(f, { ...filters, offset, limit }) },
    // 从第一批重读；withOptions 时同时重读鱼池/品种选项（只改筛选时沿用已读到的选项）
    async refresh(withOptions, restore = false) {
      if (this.searchTimer) { clearTimeout(this.searchTimer); this.searchTimer = null }
      const sequence = this.sequence = (this.sequence || 0) + 1, scope = f.session.snapshot()
      const active = () => !this.gone && sequence === this.sequence && f.session.matches(scope)
      this.active = active; this.scope = scope
      this.downloads = []; this.queued = new Set(); this.disconnect()
      const org = scope.organizationId || ''
      // 换了公司：鱼池取这家公司记下的，品种回到全部，选项重读
      if (this.poolOrg !== org) {
        this.poolOrg = org; this.optionsReady = false; this.hasOptions = false
        this.setData({ unitId: fish.savedFishPool(org), pools: [ALL_POOL], poolIndex: 0, variety: '', varieties: [ALL_VARIETY], varietyIndex: 0 })
      }
      const filters = this.filters = this.filtersNow(), key = this.listKey(scope, filters)
      // 要恢复的条数：只在页面重新显示、同一会话、筛选没变且已加载超过一批时才多读
      const target = restore && this.shownKey === key ? this.data.cards.length : 0
      const many = target > PAGE_SIZE, limit = many ? MAX_LIMIT : PAGE_SIZE
      this.setData({ loading: true, error: '', moreError: '', loadingMore: false })
      try {
        // 选项单独兜底：这家公司以前读到过就沿用旧选项照常显示列表，下次再读；本公司第一次就失败才整页报错
        const optionsRead = withOptions || !this.optionsReady ? fish.api.options(f).catch(error => ({ failed: error })) : null
        const [options, result] = await Promise.all([optionsRead, this.fetch(filters, 0, limit)])
        if (!active()) return
        if (options && options.failed) {
          this.optionsReady = false
          if (!this.hasOptions) throw options.failed
        } else if (options && this.applyOptions(org, options)) return this.refresh(false)  // 鱼池/品种已不在选项里：回到“全部”后重读，这次结果作废
        let data = result || {}, items = Array.from(f.items(data)), nextOffset = nextOf(data, 0), moreError = ''
        // 恢复之前的条数：每批最多 100 条连续读，到原条数或到底为止；中途失败就先显示读到的，底部可重试
        while (many && nextOffset !== null && items.length < target) {
          try {
            const page = (await this.fetch(filters, nextOffset, MAX_LIMIT)) || {}
            if (!active()) return
            items = items.concat(Array.from(f.items(page))); data = page; nextOffset = nextOf(page, nextOffset)
          } catch (error) {
            if (!active()) return
            moreError = MORE_FAILED
            break
          }
        }
        // 多读出来的截到原条数，下一批从原条数接着读（触底再加载），保持用户看到的范围不变
        if (many && items.length > target) { items = items.slice(0, target); nextOffset = target }
        // 封面没变（同一条鱼、同一张图）且已下好的卡片沿用旧临时文件，不再重下，返回页面时不闪白
        const old = new Map(this.data.cards.filter(c => c.thumb).map(c => [c.id + '|' + c.asset, c.thumb]))
        const counts = data.counts || (result && result.counts) || {}, all = Number(counts.total) || 0
        const cards = freshCards(items, new Set()).map(c => old.has(c.id + '|' + c.asset) ? { ...c, thumb: old.get(c.id + '|' + c.asset) } : c)
        this.shownKey = key
        this.setData({
          cards, loaded: true, canManage: (result && result.can_manage) === true, countText: countLine(counts),
          empty: !cards.length, noFish: all === 0, emptyText: all === 0 ? '还没有鱼档案' : '没有符合条件的鱼',
          moreError, ...this.pageState(data, nextOffset, cards.length),
        }, () => this.observe())
      } catch (error) {
        if (!active()) return
        // 404：后端还没上鱼档案接口（或没开通），给一句能看懂的话；其它错误照旧。
        this.shownKey = null
        this.setData({ error: error && error.status === 404 ? NOT_OPEN : displayError(error), cards: [], empty: false, nextOffset: null, endText: '' })
        if (error && error.reason_code === 'AUTH_REQUIRED') f.error(this, error)
      } finally {
        if (active()) this.setData({ loading: false })
      }
    },
    // 分批状态：下一批起点、总条数、到底文字
    pageState(result, nextOffset, shown) {
      const raw = result.total
      const total = Number.isInteger(raw) && raw >= 0 ? raw : shown
      return { nextOffset, total, endText: nextOffset === null && shown > 0 ? '已经到底了（共 ' + total + ' 条）' : '' }
    },
    // 套用鱼池/品种选项；鱼池或品种已不在选项里时回到“全部”（鱼池同时清掉记忆），返回 true 表示条件变了要重读
    applyOptions(org, options) {
      const pools = [ALL_POOL].concat((Array.isArray(options.pools) ? options.pools : []).filter(p => p && p.unit_id))
      const varieties = [ALL_VARIETY].concat((Array.isArray(options.varieties) ? options.varieties : []).filter(v => v && v.code))
      const before = this.data.unitId, beforeVariety = this.data.variety
      const unitId = fish.checkFishPool(org, before, pools.slice(1))
      const variety = varieties.some(v => v.code && v.code === beforeVariety) ? beforeVariety : ''
      this.optionsReady = true; this.hasOptions = true
      this.setData({
        pools, varieties, unitId, variety,
        poolIndex: Math.max(0, pools.findIndex(p => p.unit_id === unitId)),
        varietyIndex: Math.max(0, varieties.findIndex(v => v.code === variety)),
      })
      return unitId !== before || variety !== beforeVariety
    },
    // 页面触底（gallery onReachBottom 锦鲤分支）或点“加载失败，点这里重试”时读下一批；失败不清空已显示的卡片
    async loadMore() {
      const d = this.data, active = this.active
      if (!active || !active() || !d.loaded || d.loading || d.loadingMore || d.error || d.nextOffset === null) return
      const offset = d.nextOffset, filters = this.filters
      this.setData({ loadingMore: true, moreError: '' })
      try {
        const result = (await this.fetch(filters, offset)) || {}
        if (!active()) return
        const cards = this.data.cards, rows = freshCards(f.items(result), new Set(cards.map(c => c.id)))
        // 只按下标追加新卡片，不整表 setData
        const patch = {}
        rows.forEach((card, k) => { patch['cards[' + (cards.length + k) + ']'] = card })
        if (result.counts) patch.countText = countLine(result.counts)
        if (typeof result.can_manage === 'boolean') patch.canManage = result.can_manage
        Object.assign(patch, this.pageState(result, nextOf(result, offset), cards.length + rows.length))
        this.setData(patch, () => this.observe())
      } catch (error) {
        if (!active()) return
        this.setData({ moreError: MORE_FAILED })
        if (error && error.reason_code === 'AUTH_REQUIRED') f.error(this, error)
      } finally {
        if (active()) this.setData({ loadingMore: false })
      }
    },
    // 卡片列表变化后重新观察：卡片进入（或接近，可见区下方 300px 内）才把它的小图排进下载队列
    observe() {
      this.disconnect()
      if (this.gone || !this.active || !this.active()) return
      // 基础库太老没有 IntersectionObserver：退回全部排队（仍最多 4 张同时下）
      if (typeof this.createIntersectionObserver !== 'function') { this.data.cards.forEach(card => this.enqueue(card)); return }
      const observer = this.observer = this.createIntersectionObserver({ observeAll: true })
      observer.relativeToViewport({ bottom: 300 })
      observer.observe('.kfl-card', res => {
        if (observer !== this.observer || !res || !(res.intersectionRatio > 0)) return
        const id = res.dataset && res.dataset.id, card = id && this.data.cards.find(c => c.id === id)
        if (card) this.enqueue(card)
      })
    },
    disconnect() {
      const observer = this.observer
      this.observer = null
      if (observer && typeof observer.disconnect === 'function') observer.disconnect()
    },
    // 排队下一张小图：已下好的、已失败的、本次读取已排过的都跳过
    enqueue(card) {
      const active = this.active
      if (!card || !card.asset || card.thumb || card.thumbFailed || !active || !active()) return
      const key = card.id + '|' + card.asset
      if (this.queued.has(key)) return
      this.queued.add(key)
      this.downloads.push({ id: card.id, asset: card.asset, scope: this.scope, active })
      this.pump()
    },
    // 小图：先取下载授权再带鉴权头下到临时文件（f.files.download），同时最多 4 张；失败显示占位底色
    pump() {
      while ((this.downloading || 0) < MAX_DOWNLOADS && this.downloads && this.downloads.length) {
        const job = this.downloads.shift()
        if (!job.active()) continue
        this.downloading = (this.downloading || 0) + 1
        Promise.resolve().then(() => f.files.download(job.asset, { scope: job.scope, active: job.active }))
          .then(path => this.patchCard(job, { thumb: path || '', thumbFailed: !path }))
          .catch(error => {
            if (error && error.reason_code === 'CONTEXT_CHANGED') return
            this.patchCard(job, { thumb: '', thumbFailed: true })
            if (error && error.reason_code === 'AUTH_REQUIRED' && job.active()) f.error(this, error)
          })
          .finally(() => { this.downloading--; this.pump() })
      }
    },
    patchCard(job, patch) {
      if (!job.active()) return
      // 只写这一张卡片的两个字段，不整表 setData
      const i = this.data.cards.findIndex(c => c.id === job.id && c.asset === job.asset)
      if (i < 0) return
      this.setData({ ['cards[' + i + '].thumb']: patch.thumb, ['cards[' + i + '].thumbFailed']: patch.thumbFailed })
    },
    pickStatus(e) {
      const code = e.currentTarget.dataset.code
      if (!FILTERS.some(x => x.code === code) || code === this.data.status) return
      this.setData({ status: code })
      return this.refresh(false)
    },
    // 鱼池：按公司记住（koi:fish-pool:<orgId>）
    pickPool(e) {
      const index = Number(e && e.detail && e.detail.value), pool = this.data.pools[index]
      if (!pool || pool.unit_id === this.data.unitId) return
      this.setData({ unitId: pool.unit_id, poolIndex: index })
      fish.rememberFishPool(f.session.snapshot().organizationId, pool.unit_id)
      return this.refresh(false)
    },
    // 品种：不记住，每次打开为全部品种
    pickVariety(e) {
      const index = Number(e && e.detail && e.detail.value), row = this.data.varieties[index]
      if (!row || row.code === this.data.variety) return
      this.setData({ variety: row.code, varietyIndex: index })
      return this.refresh(false)
    },
    pickSort(e) {
      const index = Number(e && e.detail && e.detail.value)
      if (!SORTS[index] || index === this.data.sortIndex) return
      this.setData({ sortIndex: index })
      return this.refresh(false)
    },
    // 输入停 300 毫秒后再查，连续输入只查最后一次
    searchInput(e) {
      this.setData({ query: (e && e.detail && e.detail.value) || '' })
      if (this.searchTimer) clearTimeout(this.searchTimer)
      this.searchTimer = setTimeout(() => { this.searchTimer = null; this.refresh(false) }, SEARCH_DELAY)
    },
    search() { return this.refresh(false) },
    retry() { return this.reload() },
    create() { if (this.data.canManage) f.route('/koi/fish/edit/index') },
    open(e) { const id = e.currentTarget.dataset.id; if (id) f.route('/koi/fish/detail/index?fish_id=' + encodeURIComponent(id)) },
  },
})
