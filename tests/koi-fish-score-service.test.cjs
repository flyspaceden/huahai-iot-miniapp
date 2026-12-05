// 锦鲤品相评分：接口封装（路径和 body）和角标文字。
const test = require('node:test')
const assert = require('node:assert/strict')
const fish = require('../miniprogram/services/koi-fish.js')

function fake() {
  const sent = []
  return { sent, uuid: () => 'uuid-1', api: { get: path => { sent.push(['GET', path]); return Promise.resolve({}) }, post: (path, body) => { sent.push(['POST', path, body]); return Promise.resolve({}) } } }
}

test('scoreBadge 各状态', () => {
  assert.equal(fish.scoreBadge(null), '')
  assert.equal(fish.scoreBadge({ state: 'SUCCEEDED', score: 82 }), '82 分')
  assert.equal(fish.scoreBadge({ state: 'QUEUED' }), '评分中')
  assert.equal(fish.scoreBadge({ state: 'RUNNING' }), '评分中')
  assert.equal(fish.scoreBadge({ state: 'REJECTED' }), '没法评分')
  assert.equal(fish.scoreBadge({ state: 'FAILED' }), '评分失败')
  assert.equal(fish.scorePending({ state: 'QUEUED' }), true)
  assert.equal(fish.scorePending({ state: 'RUNNING' }), true)
  assert.equal(fish.scorePending({ state: 'SUCCEEDED' }), false)
  assert.equal(fish.scorePending(null), false)
  assert.equal(fish.SCORE_PAGE, '/koi/fish/score/index')
})

test('requestScore / score 的路径和 body', async () => {
  const f = fake()
  await fish.api.requestScore(f, 'p/1', 'c1')
  await fish.api.score(f, 'p/1')
  assert.deepEqual(f.sent, [
    ['POST', '/koi/fish-photos/p%2F1/scores', { command_id: 'c1' }],
    ['GET', '/koi/fish-photos/p%2F1/score'],
  ])
})
