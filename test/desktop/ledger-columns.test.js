/**
 * 台账「显示列」偏好回归：选中隐藏、写入 localStorage、下次打开沿用、恢复默认、至少留一列、隐私模式降级。
 *
 *   node test/desktop/ledger-columns.test.js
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

function makeNode(extra) {
  const classes = new Set()
  return Object.assign({
    id: '', innerHTML: '', textContent: '', checked: false, hidden: true, dataset: {},
    attrs: {},
    classList: {
      toggle(name, force) {
        if (force === undefined) force = !classes.has(name)
        if (force) classes.add(name)
        else classes.delete(name)
        return force
      },
      add(name) { classes.add(name) },
      remove(name) { classes.delete(name) },
      contains(name) { return classes.has(name) }
    },
    setAttribute(key, value) { this.attrs[key] = String(value) },
    getAttribute(key) { return this.attrs[key] }
  }, extra || {})
}

const elements = {}
global.$ = function (id) { return elements[id] || (elements[id] = makeNode({ id })) }
global.esc = function (value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}
let toasts = []
global.showToast = function (message) { toasts.push(message) }

let colNodes = []
let toggleNodes = []
const tableNode = { style: { minWidth: '' } }
global.document = {
  getElementById: global.$,
  querySelectorAll(selector) {
    if (selector === '.invoice-table [data-col]') return colNodes
    if (selector === '.invoice-column-toggle') return toggleNodes
    return []
  },
  querySelector(selector) {
    if (selector === '.invoice-table') return tableNode
    return null
  }
}

const storageData = {}
let storageBroken = false
const fakeStorage = {
  getItem(key) { return Object.prototype.hasOwnProperty.call(storageData, key) ? storageData[key] : null },
  setItem(key, value) { storageData[key] = String(value) },
  removeItem(key) { delete storageData[key] }
}
global.window = {}
Object.defineProperty(global.window, 'localStorage', {
  get() {
    if (storageBroken) throw new Error('SecurityError: localStorage is disabled')
    return fakeStorage
  }
})

vm.runInThisContext(fs.readFileSync(path.join(WEB, 'ledger-columns.js'), 'utf8'), { filename: 'ledger-columns.js' })
const run = (code) => vm.runInThisContext(code)

const KEYS = run('INVOICE_COLUMNS.map((c) => c.key)')
const ALL_WIDTH = run('INVOICE_FIXED_COLUMNS_WIDTH + INVOICE_COLUMNS.reduce((s, c) => s + c.width, 0)')

// 模拟表格里的 11 个数据列节点
colNodes = KEYS.map((key) => makeNode({ dataset: { col: key } }))
toggleNodes = KEYS.map((key) => makeNode({ dataset: { columnKey: key }, checked: true }))
function hiddenSet() {
  return colNodes.filter((node) => node.classList.contains('is-hidden')).map((node) => node.dataset.col)
}
function reloadFromStorage() {
  run('visibleInvoiceColumnKeys = null')
  run('applyInvoiceColumnVisibility()')
}

console.log('--- 默认全显 ---')
run('initInvoiceColumnControls()')
const togglesHtml = elements.invoiceColumnToggles.innerHTML
check('面板渲染 11 个勾选框', (togglesHtml.match(/class="invoice-column-toggle"/g) || []).length, 11)
check('勾选框带中文列名', togglesHtml.includes('销售方税号'), true)
check('默认没有隐藏列', hiddenSet(), [])
check('默认全部勾选', toggleNodes.every((node) => node.checked), true)
check('默认隐藏数为 0 且不显示徽标', [elements.invoiceHiddenColumnCount.textContent, elements.invoiceHiddenColumnCount.hidden], ['0', true])
check('默认按钮提示', elements.invoiceColumnsBtn.title, '选择台账里显示哪些列')
check('默认表格最小宽度', tableNode.style.minWidth, ALL_WIDTH + 'px')

console.log('\n--- 隐藏一列并写入偏好 ---')
check('隐藏销售方税号返回生效', run("setInvoiceColumnVisible('seller_tax_no', false)"), true)
check('该列加上 is-hidden', hiddenSet(), ['seller_tax_no'])
check('其余列仍显示', caseInsensitiveNoOtherHidden(), true)
function caseInsensitiveNoOtherHidden() {
  return colNodes.filter((node) => node.dataset.col !== 'seller_tax_no')
    .every((node) => !node.classList.contains('is-hidden'))
}
check('偏好写进 localStorage', JSON.parse(storageData.ih_invoice_columns),
  KEYS.filter((key) => key !== 'seller_tax_no'))
check('对应勾选框取消', toggleNodes.find((node) => node.dataset.columnKey === 'seller_tax_no').checked, false)
check('隐藏数变 1 并显示', [elements.invoiceHiddenColumnCount.textContent, elements.invoiceHiddenColumnCount.hidden], ['1', false])
check('按钮提示带隐藏数', elements.invoiceColumnsBtn.title, '已隐藏 1 列，点击选择要显示的列')
check('表格最小宽度扣掉该列', tableNode.style.minWidth, (ALL_WIDTH - 155) + 'px')
check('其他勾选框仍勾着', toggleNodes.filter((node) => node.dataset.columnKey !== 'seller_tax_no').every((node) => node.checked), true)

console.log('\n--- 下次打开沿用用户选择 ---')
reloadFromStorage()
check('重新加载后仍隐藏销售方税号', hiddenSet(), ['seller_tax_no'])
check('重新加载后最小宽度一致', tableNode.style.minWidth, (ALL_WIDTH - 155) + 'px')
check('重新加载后计数一致', elements.invoiceHiddenColumnCount.textContent, '1')

console.log('\n--- 再隐藏一列、顺序按固定列顺序保存 ---')
run("setInvoiceColumnVisible('code', false)")
run("setInvoiceColumnVisible('seller_tax_no', true)")
run("setInvoiceColumnVisible('seller_name', false)")
check('当前隐藏 code 与 seller_name', hiddenSet(), ['code', 'seller_name'])
check('保存顺序与台账列顺序一致', JSON.parse(storageData.ih_invoice_columns),
  KEYS.filter((key) => key !== 'code' && key !== 'seller_name'))

console.log('\n--- 恢复默认 ---')
run('resetInvoiceColumnVisibility()')
check('恢复后全显', hiddenSet(), [])
check('恢复后存储也是全部列', JSON.parse(storageData.ih_invoice_columns), KEYS)
check('恢复后最小宽度回默认', tableNode.style.minWidth, ALL_WIDTH + 'px')
check('恢复后计数回 0', [elements.invoiceHiddenColumnCount.textContent, elements.invoiceHiddenColumnCount.hidden], ['0', true])

console.log('\n--- 至少保留一列 ---')
const lastKey = KEYS[KEYS.length - 1]
for (const key of KEYS.slice(0, KEYS.length - 1)) run("setInvoiceColumnVisible('" + key + "', false)")
check('只剩最后一列', hiddenSet(), KEYS.slice(0, KEYS.length - 1))
toasts = []
check('隐藏最后一列被拒绝', run("setInvoiceColumnVisible('" + lastKey + "', false)"), false)
check('最后一列仍显示', hiddenSet().includes(lastKey), false)
check('给出提示', toasts, ['至少保留一列'])
check('存储仍保留最后一列', JSON.parse(storageData.ih_invoice_columns), [lastKey])
check('未知列名被拒绝', run("setInvoiceColumnVisible('not_a_column', false)"), false)

console.log('\n--- 存储里的脏数据降级 ---')
storageData.ih_invoice_columns = '{坏 JSON'
reloadFromStorage()
check('非法 JSON 回默认全显', hiddenSet(), [])
storageData.ih_invoice_columns = '[]'
reloadFromStorage()
check('空数组回默认全显', hiddenSet(), [])
storageData.ih_invoice_columns = JSON.stringify(['seller_name', 'removed_column'])
reloadFromStorage()
check('忽略未知列只保留已知列', hiddenSet(), KEYS.filter((key) => key !== 'seller_name'))
storageData.ih_invoice_columns = JSON.stringify({ seller_name: true })
reloadFromStorage()
check('不是数组回默认全显', hiddenSet(), [])

console.log('\n--- 隐私模式 localStorage 抛错 ---')
delete storageData.ih_invoice_columns
storageBroken = true
reloadFromStorage()
check('无法读取时默认全显', hiddenSet(), [])
check('无法写入时仍可当次隐藏', run("setInvoiceColumnVisible('total', false)"), true)
check('当次隐藏生效', hiddenSet(), ['total'])
check('不因存储失败报错', tableNode.style.minWidth, (ALL_WIDTH - 86) + 'px')
storageBroken = false

console.log('\n--- 面板开合 ---')
$('invoiceColumnsPanel').hidden = true
run('toggleInvoiceColumnsPanel()')
check('首次点击展开面板', [elements.invoiceColumnsPanel.hidden, elements.invoiceColumnsBtn.attrs['aria-expanded']], [false, 'true'])
run('toggleInvoiceColumnsPanel()')
check('再次点击收起面板', [elements.invoiceColumnsPanel.hidden, elements.invoiceColumnsBtn.attrs['aria-expanded']], [true, 'false'])

console.log('\n' + (failCount === 0 ? '全部通过' : failCount + ' 项失败'))
process.exit(failCount === 0 ? 0 : 1)
