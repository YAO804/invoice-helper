/**
 * 收票页发送成功回看闭环：弹窗给入口，批次号交给台账页。
 *
 *   node test/miniprogram/collect-send.test.js
 */

let failCount = 0
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) failCount++
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name +
    (ok ? '' : '\n      期望 ' + JSON.stringify(expected) + '\n      实际 ' + JSON.stringify(actual)))
}

let modal = null
let navigated = null
global.wx = {
  getStorageSync() { return '' },
  setStorageSync() {},
  showModal(o) { modal = o },
  showToast() {},
  switchTab(o) { navigated = o.url },
  scanCode() {},
  chooseMessageFile() {},
  getFileSystemManager() { return { readFileSync() { return '' } } }
}

let pageConfig = null
global.Page = function (config) { pageConfig = config }
require('../../miniprogram/pages/collect/collect')

const app = { globalData: {} }
global.getApp = function () { return app }

const that = {
  data: {},
  syncLedger() {},
  setData(patch) { Object.assign(this.data, patch) }
}

console.log('--- 有批次号：给一键回看 ---')
pageConfig.showSentResult.call(that, { sent: 3, batch: 'B-BATCH-001', skipped: 1 })
check('确认按钮是查看这批票', modal.confirmText, '查看这批票')
check('取消按钮是稍后', modal.cancelText, '稍后')
check('文案含成功张数', modal.content.indexOf('成功发送 3 张') === 0, true)
check('文案含跳过重复', modal.content.indexOf('跳过重复 1 张') > 0, true)
check('文案不含批次号（内部概念不露给用户）', modal.content.indexOf('B-BATCH-001'), -1)
check('页面上留下发送痕迹', that.data.lastSent.indexOf('上次发送：3 张') === 0, true)

modal.success({ confirm: true })
check('批次号交给台账页', app.globalData.pendingBatch, 'B-BATCH-001')
check('跳到台账页', navigated, '/pages/list/list')

console.log('\n--- 点稍后：不跳不走 ---')
app.globalData.pendingBatch = ''
navigated = null
modal.success({ confirm: false })
check('不写批次', app.globalData.pendingBatch, '')
check('不跳转', navigated, null)

console.log('\n--- 无批次号：保持单按钮 ---')
modal = null
pageConfig.showSentResult.call(that, { sent: 1 })
check('只有一个按钮', modal.showCancel, false)
modal.success({ confirm: true })
check('不写批次', app.globalData.pendingBatch, '')
check('不跳转', navigated, null)

console.log('\n--- 一张都没进电脑：不许装成已发送 ---')
modal = null
that.data.lastSent = ''
pageConfig.showSentResult.call(that, { sent: 0, skipped: 5 })
check('标题是没发送', modal.title, '没有发送到电脑')
check('说明全是重复票', modal.content.indexOf('全部跳过') > 0, true)
check('标题不出现已发送', modal.title.indexOf('已发送'), -1)
check('不写发送痕迹', that.data.lastSent, '')

console.log('\n--- 零张且没有重复：也不装成功 ---')
modal = null
pageConfig.showSentResult.call(that, { sent: 0 })
check('标题是没发送', modal.title, '没有发送到电脑')
check('说明无票可发', modal.content, '没有可发送的发票。')

console.log('\n--- 本地去重丢掉的张数也算进"跳过重复" ---')
modal = null
// 扫了 5 次同一张：1 张收下发出，另外 4 次在扫码阶段就被去重了
pageConfig.showSentResult.call(that, { sent: 1, skipped: 0 }, 4)
check('跳过重复 = 服务端没勾的 + 本地丢的', modal.content.indexOf('跳过重复 4 张') > 0, true)
check('成功张数照实说', modal.content.indexOf('成功发送 1 张') === 0, true)

console.log('\n' + (failCount === 0 ? '全部通过' : failCount + ' 项失败'))
process.exit(failCount === 0 ? 0 : 1)
