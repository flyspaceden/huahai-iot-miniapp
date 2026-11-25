// 输入框共用小工具：按键只记值，草稿停顿后再落盘；setData 只发真的变了的字段，避免每个按键重渲染整页（安卓上会闪、跳、吞字）。
const DRAFT_SAVE_DELAY = 400
// 本页内存里筛选的搜索框：停顿后再刷新列表，打字期间保留旧列表
const SEARCH_FILTER_DELAY = 250

// 防抖执行：schedule 重新计时；flush 立即执行尚未执行的那一次（失焦 / 离开页面时用）；cancel 丢掉尚未执行的那一次（清草稿 / 提交后用）。
function debounce(run, wait = DRAFT_SAVE_DELAY) {
  let timer = null
  return {
    schedule() { if (timer) clearTimeout(timer); timer = setTimeout(() => { timer = null; run() }, wait) },
    flush() { if (!timer) return false; clearTimeout(timer); timer = null; run(); return true },
    cancel() { if (timer) { clearTimeout(timer); timer = null } },
    pending() { return !!timer }
  }
}

// 读 setData 风格的路径：'business.feeds[0].quantity_kg'
function readPath(data, key) {
  let target = data
  for (const part of String(key).replace(/\[(\d+)\]/g, '.$1').split('.')) {
    if (target === null || target === undefined) return undefined
    target = target[part]
  }
  return target
}

const same = (a, b) => a === b || (a !== null && b !== null && typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b))

// 只留下和当前 data 不同的字段；全都一样时返回 null，调用方就不 setData。
function changedOnly(data, change) {
  const result = {}
  let any = false
  for (const [key, value] of Object.entries(change)) if (!same(readPath(data, key), value)) { result[key] = value; any = true }
  return any ? result : null
}

// 只在有变化时 setData（例如每键清错误提示：已经是空就不再触发渲染）。
function setChanged(page, change) {
  const next = changedOnly(page.data, change)
  if (next) page.setData(next)
  return !!next
}

module.exports = { DRAFT_SAVE_DELAY, SEARCH_FILTER_DELAY, debounce, readPath, changedOnly, setChanged }
