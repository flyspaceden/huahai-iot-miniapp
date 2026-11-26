const f = require('../../services/farm')
const { displayError } = require('../../services/labels')
const NOT_OPEN = '鱼档案功能还没开通，请联系平台'
const fish = require('../../services/koi-fish')

// 锦鲤“我的鱼”：顶部条数 + 新建入口、在养/已离场/全部筛选、按编号搜索、鱼卡片（小图、标题、资料行、照片数）。
// 每次读取都记下账号/公司快照和序号，账号公司已切或又发起了新读取时丢弃旧结果；小图同时最多下 4 张。
const FILTERS = [{ code: 'KEEPING', name: '在养' }, { code: 'GONE', name: '已离场' }, { code: 'ALL', name: '全部' }]
const SEARCH_DELAY = 300
const MAX_DOWNLOADS = 4

function cardView(row = {}) {
  const asset = row.cover ? fish.thumbOf(row.cover) : ''
  return {
    id: row.fish_id || '',
    title: fish.fishTitle(row),
    line: fish.fishLine(row),
    photoText: (Number(row.photo_count) || 0) + ' 张照片',
    statusLabel: row.status && row.status !== 'KEEPING' ? (row.status_label || '') : '',
    hasPhoto: !!asset, asset, thumb: '', thumbFailed: false,
  }
}

Component({
  data: {
    filters: FILTERS, status: 'KEEPING', query: '',
    loading: false, loaded: false, error: '', cards: [], countText: '', canManage: false, truncated: false, empty: false, noFish: false, emptyText: '',
  },
  lifetimes: {
    attached() { this.gone = false; this.downloads = []; this.downloading = 0 },
    detached() { this.gone = true; this.sequence = (this.sequence || 0) + 1; this.downloads = []; if (this.searchTimer) clearTimeout(this.searchTimer) },
  },
  pageLifetimes: {
    // 页面切走后丢弃还在路上的读取和小图下载；回来时页面 onShow 会重新读取
    hide() { this.sequence = (this.sequence || 0) + 1; this.downloads = []; if (this.searchTimer) { clearTimeout(this.searchTimer); this.searchTimer = null } },
  },
  methods: {
    // gallery 页 onShow（锦鲤公司）调这里：照片数、封面会变，每次显示都重读
    async reload() {
      if (this.searchTimer) { clearTimeout(this.searchTimer); this.searchTimer = null }
      const sequence = this.sequence = (this.sequence || 0) + 1, scope = f.session.snapshot()
      const active = () => !this.gone && sequence === this.sequence && f.session.matches(scope)
      this.downloads = []
      this.setData({ loading: true, error: '' })
      try {
        const result = (await fish.api.list(f, { status: this.data.status, q: this.data.query.trim() })) || {}
        if (!active()) return
        // 封面没变（同一条鱼、同一张图）且已下好的卡片沿用旧临时文件，不再重下，返回页面时不闪白
        const old = new Map(this.data.cards.filter(c => c.thumb).map(c => [c.id + '|' + c.asset, c.thumb]))
        const cards = f.items(result).map(cardView).map(c => old.has(c.id + '|' + c.asset) ? { ...c, thumb: old.get(c.id + '|' + c.asset) } : c), counts = result.counts || {}
        const total = Number(counts.total) || 0
        this.setData({
          cards, loaded: true, canManage: result.can_manage === true, truncated: result.truncated === true,
          countText: '在养 ' + (Number(counts.keeping) || 0) + ' 条 · 已建档 ' + total + ' 条',
          empty: !cards.length, noFish: total === 0, emptyText: total === 0 ? '还没有鱼档案' : '没有符合条件的鱼',
        })
        cards.forEach(card => { if (card.asset && !card.thumb) this.downloads.push({ id: card.id, asset: card.asset, scope, active }) })
        this.pump()
      } catch (error) {
        if (!active()) return
        // 404：后端还没上鱼档案接口（或没开通），给一句能看懂的话；其它错误照旧。
        this.setData({ error: error && error.status === 404 ? NOT_OPEN : displayError(error), cards: [], empty: false })
        if (error && error.reason_code === 'AUTH_REQUIRED') f.error(this, error)
      } finally {
        if (active()) this.setData({ loading: false })
      }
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
      return this.reload()
    },
    // 输入停 300 毫秒后再查，连续输入只查最后一次
    searchInput(e) {
      this.setData({ query: (e && e.detail && e.detail.value) || '' })
      if (this.searchTimer) clearTimeout(this.searchTimer)
      this.searchTimer = setTimeout(() => { this.searchTimer = null; this.reload() }, SEARCH_DELAY)
    },
    search() { return this.reload() },
    retry() { return this.reload() },
    create() { if (this.data.canManage) f.route('/koi/fish/edit/index') },
    open(e) { const id = e.currentTarget.dataset.id; if (id) f.route('/koi/fish/detail/index?fish_id=' + encodeURIComponent(id)) },
  },
})
