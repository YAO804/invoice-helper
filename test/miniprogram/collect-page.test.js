/**
 * 收票页结构回归测试：按意图分卡，删掉冗余入口。
 *
 *   node test/miniprogram/collect-page.test.js
 */

let failCount = 0
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) failCount++
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name +
    (ok ? '' : '\n      期望 ' + JSON.stringify(expected) + '\n      实际 ' + JSON.stringify(actual)))
}

const fs = require('fs')
const path = require('path')
const dir = path.join(__dirname, '../../miniprogram/pages/collect')
const wxml = fs.readFileSync(path.join(dir, 'collect.wxml'), 'utf8')
const js = fs.readFileSync(path.join(dir, 'collect.js'), 'utf8')
const wxss = fs.readFileSync(path.join(dir, 'collect.wxss'), 'utf8')

console.log('--- 入口齐全（功能一个不砍）---')
const handlers = []
const bindRe = /bindtap="([^"]+)"/g
let m
while ((m = bindRe.exec(wxml)) !== null) handlers.push(m[1])

// 只认卡片里的主入口；重复票清单那些按钮属于面板内部，单独管
const entries = ['onImport', 'onScan', 'onPhoto', 'onSettings', 'onTransfer']
check('五张卡片入口齐全', entries.every(function (h) { return handlers.indexOf(h) >= 0 }), true)

const methods = new Set()
const methodRe = /^\s{2}(on[A-Za-z0-9_]+)\s*\(/gm
while ((m = methodRe.exec(js)) !== null) methods.add(m[1])
check('每个 bindtap 都有对应方法', handlers.every(function (h) { return methods.has(h) }), true)

console.log('\n--- 扫码只有一个入口，没有单次/批量之分 ---')
check('没有批量扫码按钮', /onBatchScan|批量连续扫码/.test(wxml + js), false)
check('扫码按钮只有一个', (wxml.match(/bindtap="onScan"/g) || []).length, 1)
check('不再有"每扫一张会问是否继续"的旧文案', wxml.indexOf('每扫一张会问') === -1, true)
check('说明里讲清怎么结束', wxml.indexOf('点左上角 × 结束') > 0, true)
check('页面不再自己弹继续确认', /scanbatch|askNext/.test(js), false)

console.log('\n--- 重复票交给用户逐张挑（共用组件 dup-panel）---')
const panelJs = fs.readFileSync(path.join(__dirname, '../../miniprogram/components/dup-panel/dup-panel.js'), 'utf8')
check('收票页接入共用清单组件', wxml.indexOf('<dup-panel') >= 0 && wxml.indexOf('dupPanel') > 0, true)
check('清单默认一张不勾', panelJs.indexOf('checked: false') > 0, true)
check('不再有"仍然发送 / 跳过重复"的二选一',
  wxml.indexOf('仍然发送') === -1 && js.indexOf('confirmDuplicates') === -1, true)
check('重复票面板有确认与全部跳过',
  /bindconfirm="onDupConfirm"/.test(wxml) && /bindskip="onDupSkip"/.test(wxml), true)
check('一张没勾就点发送要给下一步提示，不能静默 return',
  /if \(!this\.data\.count\) \{[\s\S]{0,120}showToast/.test(panelJs), true)

console.log('\n--- 冗余入口已删除 ---')
check('无查看台账入口', /onLedger|查看台账/.test(wxml + js), false)
check('无 M0 技术验证入口', /onM0|M0 技术验证/.test(wxml + js), false)
check('无遗留 tech 样式', /\.tech/.test(wxss), false)
check('卡片数为连接/扫码/拍照/导入/归档五张', (wxml.match(/<view class="card">/g) || []).length, 5)
check('拍照识别入口在扫码下面', wxml.indexOf('>拍照识别<') > wxml.indexOf('>扫码<') && wxml.indexOf('>拍照识别<') < wxml.indexOf('>文件导入<'), true)

console.log('\n--- 说人话：导入与归档分得清 ---')
check('文件导入卡片在', wxml.indexOf('>文件导入<') >= 0, true)
check('文件归档卡片在', wxml.indexOf('>文件归档<') >= 0, true)
check('导入说明点明 XML 自动填全', wxml.indexOf('XML 能自动填全') >= 0, true)
check('导入说明点明 OFD/PDF 只取名', wxml.indexOf('OFD / PDF 只取到文件名') >= 0, true)
check('归档说明点明与导入的区别', wxml.indexOf('和上面的「文件导入」不同') >= 0, true)
const cards = wxml.split('<view class="card">').slice(1)
const importCard = cards.filter(function (c) { return c.indexOf('>文件导入<') >= 0 })[0] || ''
check('传原件按钮不在文件导入卡片内', /onTransfer|把原件发到电脑/.test(importCard), false)

console.log('\n' + (failCount === 0 ? '全部通过' : failCount + ' 项失败'))
process.exit(failCount === 0 ? 0 : 1)
