/**
 * 电脑端补录弹窗的购买方抬头 / 税号两栏回归。
 *
 * 小程序拍照识别页只做核对，识别错的抬头/税号要回电脑端改，所以补录弹窗必须能编辑这两栏：
 * 打开时带入原值、保存时去空白、清空要真的把空串发给接口（不能省略字段，否则后端会沿用旧值）。
 *
 *   node test/desktop/buyer-edit.test.js
 */

const fs = require('fs')
const path = require('path')
const vm = require('vm')

const WEB = path.join(__dirname, '../../desktop/web')

let failCount = 0
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) failCount++
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name +
    (ok ? '' : '\n      期望 ' + JSON.stringify(expected) + '\n      实际 ' + JSON.stringify(actual)))
}

const elements = {}
function makeEl(id) {
  return {
    id, value: '', textContent: '', innerHTML: '', checked: false, hidden: true,
    addEventListener() {}, setAttribute() {}, removeAttribute() {}, focus() {},
    classList: { add() {}, remove() {}, toggle() {} },
    querySelectorAll() { return [] }
  }
}
global.$ = function (id) { return elements[id] || (elements[id] = makeEl(id)) }

let alerts = []
let updated = []
let created = []
global.document = {
  getElementById: global.$,
  addEventListener() {},
  querySelectorAll() { return [] },
  createElement() { return makeEl('created') },
  body: { appendChild() {} }
}
global.window = { refresh: null, addEventListener() {} }
global.alert = function (message) { alerts.push(message) }
global.confirm = function () { return true }
global.setInterval = function () { return 0 }
global.setTimeout = function (fn) { fn(); return 0 }
global.createInvoice = async function (payload) { created.push(payload); return { number_warning: '' } }
global.updateInvoice = async function (id, payload) { updated.push({ id, payload }); return { number_warning: '' } }
global.deleteInvoices = async function () {}
global.refreshLedger = async function () {}
global.fetchInvoices = async function () { return { items: [], duplicates: [] } }
global.fetchNumberWarning = async function () { return null }

vm.runInThisContext(fs.readFileSync(path.join(WEB, 'suggest.js'), 'utf8'), { filename: 'suggest.js' })
vm.runInThisContext(fs.readFileSync(path.join(WEB, 'modal-guard.js'), 'utf8'), { filename: 'modal-guard.js' })
vm.runInThisContext(fs.readFileSync(path.join(WEB, 'form-validate.js'), 'utf8'), { filename: 'form-validate.js' })
vm.runInThisContext(fs.readFileSync(path.join(WEB, 'ledger-app.js'), 'utf8'), { filename: 'ledger-app.js' })

const run = (code) => vm.runInThisContext(code)
function reset() { alerts = []; updated = []; created = [] }
const item = {
  id: 7, number: 'B1001', code: '044031900111', kind: '增值税电子普通发票',
  issue_date: '2026-11-10', total: '88.00', reimburser: '',
  buyer_name: '深圳市甲有限公司', buyer_tax_no: '91440300MA5TEST001'
}
vm.runInThisContext('var invoiceForBuyerEditTest = ' + JSON.stringify(item))

;(async () => {
  console.log('--- 打开弹窗带入买方字段 ---')
  reset()
  run('openForm(invoiceForBuyerEditTest)')
  check('带入抬头', $('editBuyerName').value, '深圳市甲有限公司')
  check('带入税号', $('editBuyerTaxNo').value, '91440300MA5TEST001')

  console.log('\n--- 改买方字段算脏，改回不算 ---')
  check('刚打开不算脏', run('fieldsDirty(editSnapshot, EDIT_FIELDS)'), false)
  $('editBuyerName').value = '别的公司'
  check('改抬头算脏', run('fieldsDirty(editSnapshot, EDIT_FIELDS)'), true)
  $('editBuyerName').value = '深圳市甲有限公司'
  check('改回原样不算脏', run('fieldsDirty(editSnapshot, EDIT_FIELDS)'), false)
  $('editBuyerTaxNo').value = '91440300MA5TEST009'
  check('改税号也算脏', run('fieldsDirty(editSnapshot, EDIT_FIELDS)'), true)

  console.log('\n--- 保存补录：去空白并把两栏发给接口 ---')
  reset()
  run('openForm(invoiceForBuyerEditTest)')
  $('editBuyerName').value = '  别的公司  '
  $('editBuyerTaxNo').value = ' 91440300MA5TEST009 '
  await run('saveEdit()')
  check('调了更新接口', updated.length, 1)
  check('抬头去空白', updated[0].payload.buyer_name, '别的公司')
  check('税号去空白', updated[0].payload.buyer_tax_no, '91440300MA5TEST009')
  check('其余字段照常带上', updated[0].payload.number, 'B1001')
  check('保存不报警', alerts, [])

  console.log('\n--- 清空两栏：发空串而不是省略字段 ---')
  reset()
  run('openForm(invoiceForBuyerEditTest)')
  $('editBuyerName').value = ''
  $('editBuyerTaxNo').value = ''
  await run('saveEdit()')
  check('清空也走更新', updated.length, 1)
  check('显式带 buyer_name 空串', Object.prototype.hasOwnProperty.call(updated[0].payload, 'buyer_name') && updated[0].payload.buyer_name === '', true)
  check('显式带 buyer_tax_no 空串', Object.prototype.hasOwnProperty.call(updated[0].payload, 'buyer_tax_no') && updated[0].payload.buyer_tax_no === '', true)

  console.log('\n--- 新增发票也能带买方字段 ---')
  reset()
  run('editingId = 0')
  $('editNumber').value = 'B1002'
  $('editCode').value = '044031900111'
  $('editKind').value = '数电票（普通发票）'
  $('editIssueDate').value = '2026-12-03'
  $('editTotal').value = '176.99'
  $('editBuyerName').value = ' 深圳市乙有限公司 '
  $('editBuyerTaxNo').value = ' 91440300MA5BTEST009 '
  await run('saveEdit()')
  check('调了新增接口', created.length, 1)
  check('新增带抬头', created[0].buyer_name, '深圳市乙有限公司')
  check('新增带税号', created[0].buyer_tax_no, '91440300MA5BTEST009')

  console.log('\n--- 行内编辑报销人时也保留买方字段 ---')
  const payload = run("invoicePayload(" + JSON.stringify(Object.assign({}, item, { reimburser: '' })) + ", { reimburser: '李四' })")
  check('行内更新保留抬头', payload.buyer_name, '深圳市甲有限公司')
  check('行内更新保留税号', payload.buyer_tax_no, '91440300MA5TEST001')
  check('行内更新改了报销人', payload.reimburser, '李四')

  console.log('\n--- 页面结构 ---')
  const html = fs.readFileSync(path.join(WEB, 'index.html'), 'utf8')
  const start = html.indexOf('id="invoiceEditModal"')
  const end = html.indexOf('id="batchReimburserModal"')
  const modalHtml = html.slice(start, end)
  check('弹窗里有购买方抬头输入框', /<span class="field-label">购买方抬头<\/span> <input id="editBuyerName"/.test(modalHtml), true)
  check('弹窗里有购买方税号输入框', /<span class="field-label">购买方税号<\/span> <input id="editBuyerTaxNo"/.test(modalHtml), true)
  check('买方两栏不带必填星号', /购买方抬头[^<]*<span class="required">/.test(modalHtml) || /购买方税号[^<]*<span class="required">/.test(modalHtml), false)

  console.log(failCount === 0 ? '\n全部通过' : '\n失败 ' + failCount + ' 项')
  process.exit(failCount === 0 ? 0 : 1)
})().catch((e) => {
  console.error('测试异常：', e)
  process.exit(1)
})
