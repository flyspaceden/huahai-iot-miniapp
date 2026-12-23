// 小程序长列表的统一做法：搜索 → 筛选 → 排序 → 一批一批往下接。
// 滑到底自动接着显示下一批，不用页码；从详情返回时停在原来的地方。
// 数据在接口里的给 load，每批去取；已经一次读全的用 set(rows)，在本机筛、排、分批画。两种画出来一样：
// 列表上面放 components/list-bar，下面放 components/list-foot，页面自己只画 items（busy 时整块加 list-busy 变淡）。
const BATCH = 20
// 这么几条一眼就看完，不摆搜索和筛选
const FEW = 8
// 接口一次最多给多少条：从详情返回时按已显示的条数重读
const READ_MAX = 200
// 连着这么多批一条新的都没有就先停，等人再往下滑
const IDLE = 5
const DAY = 86400000, CHINA = 8 * 3600000

const chinaDay = ms => new Date(ms + CHINA).toISOString().slice(0, 10)
const dayStart = day => Date.parse(day + 'T00:00:00+08:00')
const PRESETS = [{ value: 'today', label: '今天', days: 1 }, { value: '7d', label: '近 7 天', days: 7 }, { value: '30d', label: '近 30 天', days: 30 }]
// 时间条件（today / 7d / 30d / 2026-12-01~2026-12-20，两头都可以空）→ 起止日期，两头都算在内
function dayRange(value, now = Date.now()) {
  const preset = PRESETS.find(item => item.value === value)
  if (preset) return { from: chinaDay(now - (preset.days - 1) * DAY), to: '' }
  const [from = '', to = ''] = String(value || '').split('~')
  return { from, to }
}
function timeText(value) {
  const preset = PRESETS.find(item => item.value === value)
  if (preset) return preset.label
  const { from, to } = dayRange(value)
  return from && to ? (from === to ? from : from + ' 到 ' + to) : from ? from + ' 以后' : to + ' 以前'
}
// 接口参数：键就是接口的参数名；时间筛选的键固定叫 time，换成 date_from / date_to
function listQuery({ q, values = {}, sort, limit, offset, cursor }) {
  const { time, ...rest } = values, { from, to } = dayRange(time)
  const pairs = { limit, offset: cursor === undefined ? offset : undefined, cursor: cursor || undefined, q, sort, ...rest, date_from: from, date_to: to }
  return Object.keys(pairs).filter(key => pairs[key] !== undefined && pairs[key] !== null && pairs[key] !== '').map(key => key + '=' + encodeURIComponent(pairs[key])).join('&')
}

const none = value => value === null || value === undefined || value === '' || Number.isNaN(value)
// “2 号塘”排在“10 号塘”前面；没有值的不论正反都在最后
// 名字里的数字按大小排（2号塘在10号塘前）：有的手机没有 Intl，localeCompare 的 numeric 不管用，自己拆开比
// “二组”“十二号塘”先换成“2组”“12号塘”，中文数字也按大小排
const DIGITS = '零一二三四五六七八九'
const numbered = text => text.replace(/([一二三四五六七八九]?)(十?)([一二三四五六七八九]?)(?=[组号塘池棚区队班期场排栋舍园片块])/g, (_, a, ten, b) =>
  ten ? String((DIGITS.indexOf(a) || 1) * 10 + DIGITS.indexOf(b)) : a && `${DIGITS.indexOf(a)}${b && DIGITS.indexOf(b)}`)
function natural(a, b) {
  const x = numbered(a).split(/(\d+)/), y = numbered(b).split(/(\d+)/)
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const order = i % 2 ? x[i] - y[i] : x[i] === y[i] ? 0 : x[i].localeCompare(y[i], 'zh-CN')
    if (order) return order
  }
  return x.length - y.length
}
function compare(a, b, down) {
  if (none(a) || none(b)) return none(a) === none(b) ? 0 : none(a) ? 1 : -1
  const order = typeof a === 'number' && typeof b === 'number' ? a - b : natural(String(a), String(b))
  return down ? -order : order
}
const plain = text => String(text).replace(/\s+/g, '').toLowerCase()
const listOf = value => (Array.isArray(value) ? value : [value]).filter(item => !none(item)).map(String)

const blank = () => ({ items: [], bar: { visible: false }, foot: { state: 'loading', text: '' }, busy: false })

/**
 * page：页面或组件；field：data 里的字段名，写入 { items, bar, foot, busy }，初值用 blank()。
 * spec：
 *   name 叫什么（“作业”）、unit 量词、id 一行的编号字段或函数、view(row) 画一行要的内容
 *   search 搜索框提示；filters [{ key, label, options, kind }]，kind：choice 放进筛选面板（默认）/ time 时间 /
 *     tabs 直接铺开，带 all: false 就没有“全部”，initial 是一打开选哪个，always 是条数少时也摆出来；
 *     只有一种可选的不摆，本来就只有一个选项的写 single: true
 *   sorts [{ key, label }]，第一项是默认；key 前面加 - 是从大到小
 *   接口取：load({ q, values, sort, limit, offset, cursor }) → { items, total?, has_more?, next_cursor? }；只认游标的写 cursorOnly
 *   本机筛：text(row) 搜哪些字；filters 里加 of(row)；sorts 里加 by(row)，不写 by 就是原来的顺序；
 *     reload() 重新读数据：没读出来时点“重试”用
 *   scope() 账号、公司变了就不认旧结果；errorText(error) 出错说什么；onError(error) 登录过期等交给页面；empty 一条都没有时说什么
 */
function createList(page, field, spec) {
  const { name = '记录', unit = '条', batch = BATCH } = spec
  const idOf = typeof spec.id === 'function' ? spec.id : row => row[spec.id || 'id']
  const view = spec.view || (row => row), scope = spec.scope || (() => ''), sorts = spec.sorts || []
  let filters = (spec.filters || []).map(item => ({ kind: 'choice', options: [], ...item }))
  const firstSort = sorts.length ? sorts[0].key : ''
  const state = { q: '', values: {}, sort: firstSort }
  filters.forEach(item => { state.values[item.key] = item.initial || '' })
  // rows：接口取的是已取到的，本机筛的是全部；matched：符合条件的；shown：已经画出来几条；at：接口里读到第几条（重复跳过的也算）
  let rows = [], matched = [], shown = 0, at = 0, total, everything, hasMore = false, cursor
  let phase = 'loading', failure = '', retry = null, sequence = 0, readScope, painted = { bar: '', foot: '', busy: 'false' }
  // task：正在整列读取；queued：等它读完就接下一批；stops：离开过几次
  let task = null, queued = false, stops = 0
  // coming：本机筛的列表，数据还在一批批补进来
  let coming = false

  const local = () => !spec.load
  // 重读眼前这些没读成：内容还是旧的
  const outdated = () => phase === 'failed' && retry !== more
  // 分段是“看哪一类”，不算筛选：清空时留着
  const active = () => Boolean(state.q || filters.some(item => item.kind !== 'tabs' && state.values[item.key]))
  const chosen = () => { const out = {}; filters.forEach(item => { if (state.values[item.key]) out[item.key] = state.values[item.key] }); return out }

  // ———— 本机筛、排 ————
  const passes = (item, row) => {
    const value = state.values[item.key]
    if (!value) return true
    if (item.kind !== 'time') return listOf(item.of(row)).includes(value)
    const { from, to } = dayRange(value), at = Date.parse(item.of(row) || '')
    return Number.isFinite(at) && (!from || at >= dayStart(from)) && (!to || at < dayStart(to) + DAY)
  }
  function sift() {
    const words = state.q.toLowerCase().split(/\s+/).filter(Boolean)
    const found = words.length && spec.text ? rows.filter(row => { const hay = plain(listOf(spec.text(row)).join('|')); return words.every(word => hay.includes(word)) }) : rows
    matched = found.filter(row => filters.every(item => passes(item, row)))
    const order = sorts.find(item => item.key === state.sort)
    if (order && order.by) {
      const down = order.key.startsWith('-')
      matched = matched.map((row, index) => ({ row, index, value: order.by(row) })).sort((a, b) => compare(a.value, b.value, down) || a.index - b.index).map(item => item.row)
    }
    total = matched.length; everything = rows.length
    // 每个选项后面写选了它会看到几条（别的条件不变）
    filters.forEach(item => {
      if (item.kind === 'time') return
      const others = found.filter(row => filters.every(other => other === item || passes(other, row)))
      item.counts = {}; item.count = others.length
      others.forEach(row => listOf(item.of(row)).forEach(value => { item.counts[value] = (item.counts[value] || 0) + 1 }))
    })
  }

  // ———— 画 ————
  function bar() {
    const pick = item => ({
      key: item.key, label: item.label, kind: item.kind, value: state.values[item.key] || '',
      options: item.kind === 'time' ? PRESETS.map(({ value, label }) => ({ value, label })) : item.options.map(option => ({ value: String(option.value), label: option.label, ...(item.counts ? { count: item.counts[option.value] || 0 } : {}) })),
      ...(item.kind === 'tabs' ? { all: item.all === false ? '' : item.all || '全部', ...(item.counts ? { count: item.count } : {}) } : {}),
    })
    const visible = Boolean(spec.always || active() || (everything === undefined ? hasMore || rows.length > FEW : everything > FEW))
    const groups = filters.filter(item => item.kind !== 'tabs' && (item.kind === 'time' || item.options.length > (item.single ? 0 : 1) || state.values[item.key])).map(pick)
    const chips = groups.filter(item => item.value).map(item => ({ key: item.key, text: item.kind === 'time' ? timeText(item.value) : (item.options.find(option => option.value === item.value) || { label: item.label }).label }))
    return {
      visible, name, search: spec.search || '', q: state.q,
      tabs: filters.filter(item => item.kind === 'tabs' && (visible || item.always || state.values[item.key])).map(pick), groups, chips, picked: chips.length,
      sorts: sorts.map(({ key, label }) => ({ key, label })), sort: state.sort, sorted: state.sort !== firstSort,
      note: outdated() ? '没刷新成功，显示的是之前的内容' : '',
      active: active(), total: phase === 'loading' ? '正在读取…' : total === undefined || phase === 'error' ? '' : total + ' ' + unit,
    }
  }
  function foot() {
    if (phase === 'loading') return { state: 'loading', text: shown ? '' : '正在读取' + name + '…' }
    if (phase === 'error') return { state: 'error', text: failure, action: '重试' }
    if (!shown && coming) return { state: 'loading', text: '正在读取' + name + '…' }
    if (!shown) return active() ? { state: 'empty', text: '没有符合条件的' + name, action: '清空筛选' } : { state: 'empty', text: spec.empty || '还没有' + name }
    const top = shown > batch * 2
    if (phase === 'reading' || queued || coming && !hasMore) return { state: 'reading', text: '正在加载…', top }
    if (phase === 'failed') return { state: 'failed', text: '没有加载出来，点这里重试', top }
    if (hasMore) return { state: 'more', text: total === undefined ? '往下滑，接着看' : '还有 ' + (total - shown) + ' ' + unit + '，往下滑接着看', top }
    return { state: 'end', text: shown > FEW ? '已经到底了' + (total === undefined ? '' : '（共 ' + total + ' ' + unit + '）') : '', top }
  }
  // 从第几条开始重画：0 整列换掉，否则只追加，不把上千条重新传一遍
  function paint(from) {
    const change = {}
    const source = local() ? matched : rows
    if (from === 0) change[field + '.items'] = source.slice(0, shown).map(view)
    else if (from !== undefined) for (let index = from; index < shown; index++) change[field + '.items[' + index + ']'] = view(source[index])
    for (const [key, value] of [['bar', bar()], ['foot', foot()], ['busy', phase === 'loading' && shown > 0]]) {
      const text = JSON.stringify(value)
      if (text !== painted[key]) { painted[key] = text; change[field + '.' + key] = value }
    }
    if (Object.keys(change).length) page.setData(change)
  }

  // ———— 从接口取 ————
  const query = (limit, got) => ({ q: state.q, values: chosen(), sort: state.sort, limit, offset: got.at, ...(spec.cursorOnly ? { cursor: got.cursor || '' } : {}) })
  // 把取到的一批接在 got 后面；都取完整了才 commit，中途没读成不碰眼前的内容
  function take(result, got) {
    const items = Array.isArray(result) ? result : result && result.items
    if (!Array.isArray(items)) throw new Error('列表没有读完整，请重试')
    // 两批之间有人新增会错位，重复的跳过
    const have = new Set(got.rows.map(idOf))
    const fresh = items.filter(row => { const id = idOf(row); if (id !== undefined && have.has(id)) return false; have.add(id); return true })
    const next = result.next_cursor || undefined, sum = Number.isInteger(result.total) ? result.total : undefined, to = got.at + items.length
    return {
      rows: got.rows.concat(fresh), at: to, cursor: next, total: sum, idle: fresh.length ? 0 : got.idle + 1,
      hasMore: spec.cursorOnly ? Boolean(next) && next !== got.cursor : items.length > 0 && (sum === undefined ? Boolean(result.has_more) : to < sum),
    }
  }
  function commit(got) {
    ({ rows, at, cursor, total, hasMore } = got)
    shown = rows.length
    if (total !== undefined && !active()) everything = total
  }
  function broke(error, again, from) {
    // 登录失效、没有权限、已经不在了：眼前的内容也不留
    const refused = [401, 403, 404].includes(Number(error && error.status))
    if (again && rows.length && !refused) { phase = 'failed'; retry = again }
    else { phase = 'error'; rows = []; shown = at = 0; hasMore = false; failure = spec.errorText ? spec.errorText(error) : (error && error.message) || '没有读出来，请重试' }
    paint(phase === 'error' ? 0 : from)
    if (spec.onError) spec.onError(error)
  }
  // 换了账号或公司：旧的一眼都不留
  function enter() {
    const where = scope()
    if (readScope === where) return false
    readScope = where; rows = []; matched = []; shown = at = 0; total = everything = undefined; hasMore = false; painted = {}
    return true
  }
  // keep：已经显示了几条就重读几条（从详情返回、下拉刷新），不把人拉回开头
  function read(keep) {
    if (local()) {
      if (phase === 'loading' || phase === 'error') keep = false
      sift(); shown = Math.min(matched.length, Math.max(batch, keep ? shown : 0)); hasMore = shown < matched.length; phase = 'ready'; paint(0)
      return Promise.resolve()
    }
    const job = pull(keep), done = () => { if (task === job) task = null }
    task = job
    job.then(done, done)
    return job
  }
  async function pull(keep) {
    if (enter()) keep = false
    const mine = ++sequence, where = readScope, current = () => mine === sequence && where === scope()
    // 正在接下一批时要重读：连那一批一起读回来
    const wanted = keep ? Math.max(batch, shown + (phase === 'reading' ? batch : 0)) : batch
    // 换条件：旧的先变淡留着，新的到了一次换掉，不闪一下空白
    if (!keep) { phase = 'loading'; paint(shown ? undefined : 0) }
    try {
      let got = { rows: [], at: 0, idle: 0 }
      do {
        const result = await spec.load(query(spec.cursorOnly ? batch : Math.min(READ_MAX, wanted - got.rows.length), got))
        if (!current()) return
        got = take(result, got)
      } while (got.hasMore && got.rows.length < wanted && got.idle < IDLE)
      commit(got); phase = 'ready'; paint(0)
    } catch (error) {
      if (current()) broke(error, keep && (() => { phase = 'ready'; paint(); return read(true) }))
    }
  }
  async function more() {
    if (!hasMore && !outdated() || phase === 'loading' || phase === 'reading' || queued) return
    if (local()) { const from = shown; shown = Math.min(matched.length, shown + batch); hasMore = shown < matched.length; paint(from); return }
    if (task) {
      // 正在后台重读眼前这些：等它读完再接，不然新旧接在一起会漏、会重
      const born = stops
      queued = true; paint()
      while (task) await task.catch(() => {})
      queued = false
      if (born !== stops || !hasMore || phase !== 'ready') { paint(); return }
    } else if (outdated()) return retry()
    const mine = ++sequence, where = readScope, from = rows.length, current = () => mine === sequence && where === scope()
    let got = { rows, at, cursor, total, hasMore, idle: 0 }
    phase = 'reading'; paint()
    try {
      // 按权限筛过、或和前面重了的，一批可能只多出几条：不够看就接着取，免得页面滑不动、触不了底
      do {
        const result = await spec.load(query(batch, got))
        if (!current()) return
        got = take(result, got)
      } while (got.hasMore && got.rows.length - from < batch / 2 && got.idle < IDLE)
      commit(got); phase = 'ready'; paint(from)
    } catch (error) {
      if (!current()) return
      commit(got); broke(error, more, shown > from ? from : undefined)
    }
  }

  function change(detail = {}) {
    if (detail.type === 'retry') return outdated() ? retry() : undefined
    if (detail.type === 'search') state.q = String(detail.value || '').trim()
    else if (detail.type === 'pick') state.values = { ...state.values, ...detail.values }
    else if (detail.type === 'sort') state.sort = detail.value
    else if (detail.type === 'clear') { state.q = ''; filters.forEach(item => { if (item.kind !== 'tabs') state.values[item.key] = '' }) }
    else return undefined
    return read(false)
  }
  return {
    /** 本机筛的列表：换上全部数据；已经往下看了几条、选了什么条件都留着。more：还没读全，后面接着补。 */
    set(next, more) { enter(); rows = next || []; coming = Boolean(more); return read(true) },
    /** 本机筛的列表：开始读 / 没读出来。眼前有内容时不换成一整页“读取中”或报错。 */
    wait() { if (enter() || !rows.length) { phase = 'loading'; paint(0) } },
    fail(text) {
      if (enter() || !rows.length) { phase = 'error'; failure = text; paint(0) }
      // 换条件读到一半就离开了，回来又没连上：旧的不能一直变淡挂着，给个重试
      else if (phase === 'loading') { phase = 'failed'; retry = () => read(false); paint() }
    },
    /** 接口取的列表：从第一批读。 */
    load() { return read(false) },
    /** 重读已经显示的那些条。第一次用等于 load。 */
    refresh() { return read(phase === 'ready' || phase === 'failed' || phase === 'reading') },
    more,
    change,
    /** list-foot 被点了：没读出来就重试，筛完没有就清空，还有就接着加载。 */
    tap() {
      if (phase === 'error') return local() ? spec.reload && spec.reload() : read(false)
      if (phase === 'failed') return retry()
      return shown ? more() : active() ? change({ type: 'clear' }) : undefined
    },
    /** 选项后来才读到（塘名、品种）时补上；已选的那一项不在了就当没选。 */
    options(key, options) {
      filters = filters.map(item => item.key === key ? { ...item, options } : item)
      const gone = state.values[key] && !options.some(option => String(option.value) === state.values[key])
      if (gone) { state.values[key] = ''; return read(false) }
      paint()
      return undefined
    },
    /** 就地改一行 / 去掉一行（处理完一条预警、作废一条记录），不用整列重读。 */
    patch(id, next) {
      const index = rows.findIndex(row => idOf(row) === id)
      if (index < 0) return
      rows[index] = { ...rows[index], ...next }
      if (local()) { read(true); return }
      if (index < shown) page.setData({ [field + '.items[' + index + ']']: view(rows[index]) })
      if (task) read(phase !== 'loading')
    },
    remove(id) {
      const before = rows.length
      rows = rows.filter(row => idOf(row) !== id)
      if (rows.length === before) return
      if (local()) { read(true); return }
      shown = rows.length
      at = Math.max(0, at - 1)
      if (total !== undefined) total -= 1
      if (everything !== undefined) everything -= 1
      if (rows.length || !task && !hasMore) paint(0)
      // 正在路上的那次读取还带着这一行，不能接在后面：作废，按去掉以后的重新读
      if (task || !rows.length && hasMore) read(rows.length > 0 && phase !== 'loading')
      else if (phase === 'reading') { sequence++; phase = 'ready'; more() }
    },
    /** 本机筛的列表：保证某一行已经画出来，返回它是第几条；不在当前条件里返回 -1。 */
    reveal(id) {
      const index = matched.findIndex(row => idOf(row) === id)
      if (index >= shown) { const from = shown; shown = Math.min(matched.length, (Math.floor(index / batch) + 1) * batch); hasMore = shown < matched.length; paint(from) }
      return index
    },
    get rows() { return rows },
    /** 符合条件的全部行：全选、合计用。 */
    get matched() { return local() ? matched : rows },
    get values() { return chosen() },
    get q() { return state.q },
    /** 一行里要显示的名字后来才读到：照原样重画一遍，不重读。 */
    repaint() { if (shown) paint(0) },
    /** 本机筛的列表：勾选变了，只更新选项后面的条数，眼前的行不动。 */
    recount() { if (local()) { const rest = [matched, total]; sift(); [matched, total] = rest; paint() } },
    /** 离开页面：还在路上的读取作废；正在接的那一批不要了，回来能接着往下滑。 */
    stop() { sequence++; stops++; if (phase === 'reading') { phase = 'ready'; paint() } },
  }
}

// 页面写 Page({ ...listEvents, … })；wxml 里 data-list 写 this 上的列表名
const listEvents = {
  changeList(e) { const list = this[e.currentTarget.dataset.list]; return list && list.change(e.detail) },
  tapListFoot(e) { const list = this[e.currentTarget.dataset.list]; return list && list.tap() },
}

// 底部选择框里按名字找：空格隔开的几个词都要有。单独一段的面积（12.300亩）不算名字，找“12”只出 12号塘
const AREA = /(^|[/·])\s*[\d.]+\s*(?:亩|平方米|公顷)\s*(?=$|[/·])/g
function named(label, word) {
  const name = String(label).replace(AREA, '$1').toLowerCase().replace(/\s+/g, '')
  return String(word || '').toLowerCase().split(/\s+/).filter(Boolean).every(part => name.includes(part))
}

module.exports = { createList, listEvents, listQuery, blank, dayRange, timeText, chinaDay, compare, named }
