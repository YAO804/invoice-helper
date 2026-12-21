/**
 * 共用重复票清单组件回归：默认不勾、全选切换、零勾提示、事件对外。
 * 收票页与拍照核对页都挂这个组件，行为只能有一套。
 *
 *   node test/miniprogram/dup-panel.test.js
 */

const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '../../miniprogram')
let failCount = 0
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) failCount++
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name +
    (ok ? '' : '\n      期望 ' + JSON.stringify(expected) + '\n      实际 ' + JSON.stringify(actual)))
}

let toasts = []
global.wx = { showToast(o) { toasts.push(o.title) } }
let config = null
global.Component = function (c) { config = c }
require(path.join(ROOT, 'components/dup-panel/dup-panel'))

function newComp(items) {
  const comp = {
    data: Object.assign(JSON.parse(JSON.stringify(config.data)), { items: items || [] }),
    events: []
  }
  comp.setData = function (patch) { Object.assign(this.data, patch) }
  comp.triggerEvent = function (name, detail) { this.events.push({ name: name, detail: detail }) }
  Object.keys(config.methods).forEach(function (key) {
    comp[key] = config.methods[key].bind(comp)
  })
  comp.reset()
  return comp
}

console.log('--- 默认一张不勾 ---')
const comp = newComp([
  { number: 'N1', total: '10.00', date: '2026-11-01' },
  { number: 'N2', total: '20.00', date: '2026-11-02' }
])
check('清单长度', comp.data.list.length, 2)
check('默认勾选数为 0', comp.data.count, 0)
check('每项默认不勾', comp.data.list.every(function (item) { return item.checked === false }), true)

console.log('\n--- 勾选与全选 ---')
comp.onToggle({ currentTarget: { dataset: { index: 0 } } })
check('点一项变勾上', comp.data.list[0].checked, true)
check('计数跟着变', comp.data.count, 1)
comp.onSelectAll()
check('全选勾上所有项', comp.data.list.every(function (item) { return item.checked }), true)
check('计数等于总数', comp.data.count, 2)
comp.onSelectAll()
check('再点一次全不选', comp.data.count, 0)
comp.onToggle({ currentTarget: { dataset: { index: 1 } } })
comp.onToggle({ currentTarget: { dataset: { index: 1 } } })
check('再点同一项取消勾选', comp.data.count, 0)

console.log('\n--- 零勾点发送不静默，给下一步提示 ---')
toasts = []
comp.onConfirm()
check('不触发 confirm 事件', comp.events.length, 0)
check('提示点全部跳过', toasts.length === 1 && toasts[0].indexOf('全部跳过') > 0, true)

console.log('\n--- 有勾选才把号码交出去 ---')
comp.onToggle({ currentTarget: { dataset: { index: 0 } } })
comp.onConfirm()
check('confirm 事件带勾选号码', comp.events, [{ name: 'confirm', detail: { numbers: ['N1'] } }])

console.log('\n--- 全部跳过 ---')
comp.onSkip()
check('skip 事件不带号码', comp.events[1], { name: 'skip', detail: undefined })

console.log('\n--- 模板与注册 ---')
const wxml = fs.readFileSync(path.join(ROOT, 'components/dup-panel/dup-panel.wxml'), 'utf8')
check('按 visible 显隐', wxml.indexOf('wx:if="{{visible}}"') >= 0, true)
check('勾选框绑定 onToggle', wxml.indexOf('bindtap="onToggle"') >= 0, true)
check('全选绑定 onSelectAll', wxml.indexOf('bindtap="onSelectAll"') >= 0, true)
check('跳过与确认绑定', wxml.indexOf('bindtap="onSkip"') >= 0 && wxml.indexOf('bindtap="onConfirm"') >= 0, true)
const json = JSON.parse(fs.readFileSync(path.join(ROOT, 'components/dup-panel/dup-panel.json'), 'utf8'))
check('声明成组件', json.component, true)
const appJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'))
check('全局注册 dup-panel', appJson.usingComponents['dup-panel'], '/components/dup-panel/dup-panel')
const collectWxml = fs.readFileSync(path.join(ROOT, 'pages/collect/collect.wxml'), 'utf8')
const photoWxml = fs.readFileSync(path.join(ROOT, 'pages/photo/photo.wxml'), 'utf8')
check('收票页用共用组件', collectWxml.indexOf('<dup-panel') >= 0, true)
check('拍照页用共用组件', photoWxml.indexOf('<dup-panel') >= 0, true)

console.log('\n' + (failCount === 0 ? '全部通过' : failCount + ' 项失败'))
process.exit(failCount === 0 ? 0 : 1)
