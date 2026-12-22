/**
 * 小程序扫码结果发送到电脑台账的回归测试。
 *
 *   node test/miniprogram/invoicesend.test.js
 */

let failCount = 0
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) failCount++
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name +
    (ok ? '' : '\n      期望 ' + JSON.stringify(expected) + '\n      实际 ' + JSON.stringify(actual)))
}

const storage = { desktop_base_url: 'http://192.168.1.20:8765' }
let stubMatches = {}
let dupChoice = []
let limitConfirm = false
let lastSendPayload = null
let lastCheckPayload = null
let lastModal = null
let many = []

global.wx = {
  getStorageSync(k) { return storage[k] },
  setStorageSync(k, v) { storage[k] = v },
  request(options) {
    if (options.url.indexOf('/api/invoices/check') >= 0) {
      lastCheckPayload = options.data
      return options.success({ statusCode: 200, data: { matches: stubMatches } })
    }
    lastSendPayload = options.data
    options.success({ statusCode: 200, data: { added: options.data.invoices.length, batch: 'B-TEST' } })
  },
  showModal(options) {
    lastModal = options
    options.success({ confirm: limitConfirm })
  }
}

const invoicesend = require('../../miniprogram/utils/invoicesend')
const draftMaker = require('../../miniprogram/utils/draft')

invoicesend.setDuplicateChooser(function () { return dupChoice })

function draft(number) {
  return {
    number: number,
    code: '',
    kind: '数电票',
    issue_date: '2026-08-01',
    total_cent: 10500,
    reimburser: ''
  }
}

function sentNumbers() {
  return lastSendPayload.invoices.map(function (item) { return item.number })
}

const converted = draftMaker.toInvoice(draft('N1'))
check('转换发票号码', converted.number, 'N1')
check('转换价税合计', converted.total, '105.00')
check('转换报销人', converted.reimburser, '')
check('扫码草稿卖方字段以空串发送（不造假数据）', converted.seller_name, '')
check('金额为 0 时留空', draftMaker.toInvoice({ number: 'N0', total_cent: 0 }).total, '')

stubMatches = { N1: { number: 'N1', total: '105.00' } }
dupChoice = []
invoicesend.send([draft('N1'), draft('N2')]).then(function (summary) {
  check('全不勾时发送数', summary.sent, 1)
  check('全不勾时跳过数', summary.skipped, 1)
  check('只发未重复的', sentNumbers(), ['N2'])
  check('查重带上代码字段', lastCheckPayload.invoices[0], { number: 'N1', code: '' })

  stubMatches = { N1: { number: 'N1', total: '105.00' } }
  dupChoice = ['N1']
  return invoicesend.send([draft('N1'), draft('N5')])
}).then(function (summary) {
  check('勾选重复票后发送数', summary.sent, 2)
  check('勾选重复票后跳过数', summary.skipped, 0)

  stubMatches = { N1: { number: 'N1' }, N2: { number: 'N2' } }
  dupChoice = ['N2']
  return invoicesend.send([draft('N1'), draft('N2'), draft('N3')])
}).then(function (summary) {
  check('部分勾选时发送数', summary.sent, 2)
  check('部分勾选时跳过数', summary.skipped, 1)
  check('只发勾了的那张', sentNumbers(), ['N2', 'N3'])

  invoicesend.setDuplicateChooser(null)
  stubMatches = { N1: { number: 'N1' } }
  return invoicesend.send([draft('N1')])
}).then(function (summary) {
  check('没有选择器时不发送', summary.sent, 0)
  check('没有选择器时记为跳过', summary.skipped, 1)

  invoicesend.setDuplicateChooser(function () { return dupChoice })

  stubMatches = {}
  dupChoice = []
  return invoicesend.send([draft('N3'), draft('N4')])
}).then(function (summary) {
  check('无重复时发送数', summary.sent, 2)
  check('无重复时跳过数', summary.skipped, 0)

  for (let i = 0; i < 205; i++) many.push(draft('B' + i))
  limitConfirm = false
  return invoicesend.send(many)
}).then(function (summary) {
  check('超限取消不再发送', summary.cancelled, true)
  check('超限有明确提示', lastModal.title, '超出单次发送限制')

  limitConfirm = true
  return invoicesend.send(many)
}).then(function (summary) {
  check('超限只发送前200张', lastSendPayload.invoices.length, 200)
  check('超限发送数', summary.sent, 200)
  check('超限剩余张数', summary.left, 5)

  console.log(failCount === 0 ? '\n全部通过' : '\n失败 ' + failCount + ' 项')
  process.exit(failCount === 0 ? 0 : 1)
})
