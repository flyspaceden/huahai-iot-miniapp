// 自定义底栏不在 page 节点下，拿不到 app.wxss 里 page 上的设计令牌；漏声明会变成透明底、黑字，页面内容透出来压在底栏上。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path')

test('自定义底栏自己声明用到的设计令牌，且与 app.wxss 同值', () => {
  const bar = fs.readFileSync(path.join(__dirname, '../miniprogram/custom-tab-bar/index.wxss'), 'utf8')
  const app = fs.readFileSync(path.join(__dirname, '../miniprogram/app.wxss'), 'utf8')
  const used = [...new Set([...bar.matchAll(/var\((--[a-z0-9-]+)/g)].map(m => m[1]))]
  assert.ok(used.includes('--surface'))
  for (const name of used) {
    const own = bar.match(new RegExp('\\.tabbar\\{[^}]*' + name + ':([^;}]+)'))
    const page = app.match(new RegExp(name + ':([^;}]+)'))
    assert.ok(own, name + ' 未在底栏声明')
    assert.equal(own[1].trim(), page[1].trim(), name + ' 与 app.wxss 不一致')
  }
})
