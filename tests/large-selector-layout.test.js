// 底部选择面板（large-selector）：style v2 内置按钮样式 wx-button:not([size=mini]){width:184px;margin:auto}
// 会把选项挤成屏幕中间一列；组件里用两级类选择器盖过它，水产与锦鲤页面共用、无需额外属性。
const assert=require('node:assert/strict'),test=require('node:test')
const fs=require('node:fs'),path=require('node:path')
const ROOT=path.join(__dirname,'../miniprogram')
const read=file=>fs.readFileSync(path.join(ROOT,file),'utf8')
// 取某条独立规则（前面是样式表开头、换行或上一条的 }）的声明块，并要求它只出现一次
const only=(css,selector)=>{const marks=[];for(let at=css.indexOf(selector+'{');at!==-1;at=css.indexOf(selector+'{',at+1))if(at===0||/[}\n]/.test(css[at-1]))marks.push(at);assert.equal(marks.length,1,selector+' 应只出现一次');const start=marks[0]+selector.length+1;return css.slice(start,css.indexOf('}',start))}

test('app.json 开启 style v2（内置按钮默认 184px 宽，需组件自行覆盖）',()=>{
 assert.equal(JSON.parse(read('app.json')).style,'v2')
})

test('触发区、选项与取消按钮用两级类选择器占满宽度，优先级高于内置 wx-button:not([size=mini])',()=>{
 const css=read('components/large-selector/index.wxss')
 for(const selector of ['.selector-options .selector-option','.selector-header .selector-cancel','.selector-trigger.selector-trigger']){
  const body=only(css,selector)
  assert.match(body,/(^|;)width:100%(;|$)/,selector+' 宽度')
  assert.match(body,/(^|;)max-width:none(;|$)/,selector+' 最大宽度')
  assert.match(body,/(^|;)margin:0(;|$)/,selector+' 外边距')
 }
 // 组件 wxss 不用标签／属性选择器（微信不建议，会报警告）
 assert(!/(^|[}\s,])button[.{:\[]/.test(css),'不应出现 button 标签选择器')
})

test('选项文字 20px、“当前”标记 16px，原有基础规则保留',()=>{
 const css=read('components/large-selector/index.wxss')
 const option=only(css,'.selector-option')
 assert.match(option,/font-size:20px/)
 assert.match(option,/width:100%/)
 assert.match(option,/min-height:76px/)
 assert.match(only(css,'.selector-current-mark'),/font-size:16px/)
 assert.match(only(css,'.selector-cancel'),/font-size:22px/)
 assert.match(only(css,'.selector-trigger'),/width:100%;min-height:48px;height:auto;margin:0;padding:0;border:0;border-radius:6px;background:transparent;color:#153F35;text-align:left;font-size:17px/)
 assert.match(only(css,'.selector-header'),/grid-template-columns:76px minmax\(0,1fr\) 76px/)
})

test('组件不新增宽度开关属性，水产与锦鲤页面的 large-selector 都不传 wide',()=>{
 const js=read('components/large-selector/index.js'),wxml=read('components/large-selector/index.wxml')
 assert(!/\bwide\s*:/.test(js),'组件不应有 wide 属性')
 assert(!wxml.includes('selector-wide'))
 const files=[]
 const walk=dir=>{for(const name of fs.readdirSync(path.join(ROOT,dir))){const rel=path.join(dir,name);if(fs.statSync(path.join(ROOT,rel)).isDirectory())walk(rel);else if(name.endsWith('.wxml'))files.push(rel)}}
 for(const dir of ['pages','koi','components'])walk(dir)
 const users=files.filter(file=>read(file).includes('<large-selector'))
 assert(users.some(file=>file.startsWith('pages/')),'应有水产页面使用')
 assert(users.some(file=>file.startsWith('koi/')||file.startsWith('components/koi-')),'应有锦鲤页面使用')
 for(const file of users)for(const tag of read(file).match(/<large-selector\b[^>]*>/g))assert(!/\swide(\s|=|>|\/)/.test(tag),file+' 不应传 wide')
})

test('不可选项用三级类选择器重申颜色，盖过内置 wx-button[disabled]:not([type])（0,2,1）',()=>{
 const css=read('components/large-selector/index.wxss')
 const body=only(css,'.selector-options .selector-option.selector-option-unavailable')
 assert.match(body,/(^|;)color:#526C62(;|$)/)
 assert.match(body,/(^|;)background:#F6F9F7(;|$)/)
 assert.match(body,/(^|;)opacity:1(;|$)/)
 // 原有两级规则保留不动
 assert.match(only(css,'.selector-option.selector-option-unavailable'),/^color:#526C62;opacity:1;background:#F6F9F7$/)
 assert.match(read('components/large-selector/index.wxml'),/disabled="\{\{item\.unavailable\}\}"/)
})
