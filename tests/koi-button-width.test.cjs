// 锦鲤分包页（根节点 class="page koi-…"）没有水产页 .screen button 的兜底；style v2 内置
// wx-button:not([size=mini]){width:184px;margin-left:auto;margin-right:auto}（0,1,1）会盖过单类宽度，
// 满宽按钮被挤成中间一条。各页用“页根类 + 按钮类”（0,2,0）重申宽度；横排里的内容宽度小按钮不改。
const assert=require('node:assert/strict'),test=require('node:test')
const fs=require('node:fs'),path=require('node:path')
const ROOT=path.join(__dirname,'../miniprogram')
const read=file=>fs.readFileSync(path.join(ROOT,file),'utf8')
// 取某条独立规则（前面是样式表开头、换行或上一条的 }）的声明块，并要求它只出现一次
const only=(css,selector)=>{const marks=[];for(let at=css.indexOf(selector+'{');at!==-1;at=css.indexOf(selector+'{',at+1))if(at===0||/[}\n]/.test(css[at-1]))marks.push(at);assert.equal(marks.length,1,selector+' 应只出现一次');const start=marks[0]+selector.length+1;return css.slice(start,css.indexOf('}',start))}
const FULL=/^width:100%;max-width:none;margin-left:0;margin-right:0$/

const CASES=[
 {page:'koi/manual/index',root:'koi-manual',selector:'.koi-manual .kmn-save',buttons:['kmn-save']},
 {page:'koi/fish/edit/index',root:'koi-fish-edit',selector:'.koi-fish-edit .kfe-save',buttons:['kfe-save']},
 {page:'koi/fish/status/index',root:'koi-fish-status',selector:'.koi-fish-status .kfs-save',buttons:['kfs-save']},
 {page:'koi/fish/show/index',root:'koi-fish-show',selector:'.koi-fish-show .kfw-save',buttons:['kfw-save']},
 {page:'koi/fish/photo/index',root:'koi-fish-photo',selector:'.koi-fish-photo .kfp-action,.koi-fish-photo .kfp-rechoose,.koi-fish-photo .kfp-save',buttons:['kfp-action','kfp-rechoose','kfp-save']},
]

for(const c of CASES)test(c.page+' 满宽按钮用两级类选择器占满宽度',()=>{
 const wxml=read(c.page+'.wxml'),css=read(c.page+'.wxss')
 assert.match(wxml,new RegExp('^(?:<hh-quota-bar/>\\n)?<view class="page '+c.root+'">'),'页根类应为 '+c.root)
 for(const cls of c.buttons)assert.match(wxml,new RegExp('<button[^>]*class="[^"]*\\b'+cls+'\\b'),cls+' 应是原生 button')
 assert.match(only(css,c.selector),FULL)
 assert(!/(^|[}\s,])button[.{:\[]/.test(css),'不应出现 button 标签选择器')
})

test('原有单类满宽规则保留不动',()=>{
 assert.match(only(read('koi/manual/index.wxss'),'.kmn-save'),/^width:100%;margin-top:var\(--sp-2\)$/)
 assert.match(only(read('koi/fish/edit/index.wxss'),'.kfe-save'),/^width:100%;margin-top:var\(--sp-3\)$/)
 assert.match(only(read('koi/fish/status/index.wxss'),'.kfs-save'),/^width:100%;margin-top:var\(--sp-3\)$/)
 assert.match(only(read('koi/fish/show/index.wxss'),'.kfw-save'),/^width:100%;margin-top:var\(--sp-3\)$/)
 const photo=read('koi/fish/photo/index.wxss')
 assert.match(only(photo,'.kfp-action'),/^width:100%;margin:0$/)
 assert.match(only(photo,'.kfp-save'),/^width:100%;margin-top:var\(--sp-3\)$/)
 assert.match(only(photo,'.kfp-rechoose'),/^width:100%;min-height:88rpx;/)
})

const AUTO=/^flex:0 0 auto;width:auto;max-width:none;margin-left:0;margin-right:0$/
test('作废与重试按钮恢复内容宽度，选项片恢复 margin:0（末行靠左），都不改成满宽',()=>{
 const manual=read('koi/manual/index.wxss')
 assert.match(only(manual,'.koi-manual .kmn-void,.koi-manual .ui-feedback>.ui-action'),AUTO)
 assert.match(only(manual,'.koi-manual .kmn-chip'),/^margin-left:0;margin-right:0$/)
 assert.match(only(manual,'.kmn-void'),/;margin:0;/)
 assert.match(only(manual,'.kmn-chip'),/;margin:0;/)
 for(const [page,root] of [['koi/metric/index','koi-metric'],['koi/fish/edit/index','koi-fish-edit'],['koi/fish/status/index','koi-fish-status']]){
  assert.match(read(page+'.wxml'),/<button[^>]*class="ui-action"/,page+' 有重试按钮')
  assert.match(only(read(page+'.wxss'),'.'+root+' .ui-feedback>.ui-action'),AUTO)
 }
 assert(!/\.kmn-(chip|void)[^{]*\{[^}]*width:100%/.test(manual),'选项片和作废不应满宽')
 const metric=read('koi/metric/index.wxss')
 assert.match(only(metric,'.km-actions .btn'),/^flex:1;min-width:0$/)
 assert(!/\.koi-metric \.(km-range|btn)/.test(metric),'指标页 flex 等分按钮不加覆盖')
})
