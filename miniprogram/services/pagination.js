async function allItems(api, path) {
  const rows = [], seen = new Set()
  let cursor
  for (let page = 0; page < 200; page++) {
    const result = await api.get(path + (cursor ? (path.includes('?') ? '&' : '?') + 'cursor=' + encodeURIComponent(cursor) : ''))
    const items = Array.isArray(result) ? result : result && result.items
    if (!Array.isArray(items)) throw new Error('列表返回格式异常，请重试；本机缓存仍保留。')
    if (rows.length + items.length > 20000) break
    rows.push(...items)
    if (!result.has_more) return rows
    cursor = result.next_cursor
    if (typeof cursor !== 'string' || !cursor || seen.has(cursor)) throw new Error('列表分页异常，请重试；本机缓存仍保留。')
    seen.add(cursor)
  }
  throw new Error('记录较多，请按基地或日期缩小范围后重试；本机缓存仍保留。')
}
module.exports = { allItems }
