/**
 * 抬头设置弹窗与「仅看抬头不符」筛选回归。
 *
 * 弹窗沿用全站的关闭保护：只能靠按钮关，改过内容要确认；
 * 保存后立刻刷新台账（后端按新基准重算每张票的标）。
 *
 *   node test/desktop/buyer-setting.test.js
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
  const listeners = {}
  return {
    id, value: '', textContent: '', innerHTML: '', checked: false, hidden: true,
    addEventListener(type, fn) { (listeners[type] || (listeners[type] = [])).push(fn) },
    fire(type, event) { (listeners[type] || []).forEach((fn) => fn(event)) },
    setAttribute() {}, removeAttribute() {}, focus() {},
    querySelectorAll() { return [] },
    classList: { add() {}, remove() {}, toggle() {} }
  }
}
global.$ = function (id) { return elements[id] || (elements[id] = makeEl(id)) }

const clickHandlers = []
global.document = {
  getElementById: global.$,
  addEventListener(type, fn) { if (type === 'click') clickHandlers.push(fn) },
  querySelectorAll() { return [] },
  createElement() { return makeEl('created') },
  body: { appendChild() {} }
}
global.window = { refresh: null, addEventListener() {} }
const alertMessages = []
global.alert = function (message) { alertMessages.push(String(message)) }
global.setInterval = function () { return 0 }
global.confirm = function () { throw new Error('不应退回原生 confirm') }

let buyerProfile = { name: '', tax_no: '' }
let buyerGetError = null
const savedProfiles = []
let fetchInvoicesCalls = 0
global.fetchBuyerProfile = async function () {
  if (buyerGetError) throw buyerGetError
  return buyerProfile
}
global.saveBuyerProfile = async function (profile) {
  savedProfiles.push(profile)
  return profile
}
global.fetchInvoices = async function () {
  fetchInvoicesCalls++
  return { items: [], duplicates: [], total: 0 }
}
global.fetchNumberWarning = async function () { return null }

for (const file of ['render.js', 'time.js', 'suggest.js', 'modal-guard.js', 'form-validate.js',
  'ledger-render.js', 'ledger-stats.js', 'drag-select.js', 'ledger-app.js']) {
  vm.runInThisContext(fs.readFileSync(path.join(WEB, file), 'utf8'), { filename: file })
}

const run = (code) => vm.runInThisContext(code)
run('bindLedgerEvents()')

const modal = () => $('buyerModal')
const confirmModal = () => $('confirmModal')
const flush = () => new Promise((resolve) => setImmediate(resolve))
function clickButton(id) {
  clickHandlers.forEach((fn) => fn({
    target: { closest: (sel) => (sel === '#' + id ? { id } : null) }
  }))
}

;(async () => {
  console.log('--- 打开时带入当前配置 ---')
  buyerProfile = { name: '深圳市甲有限公司', tax_no: '91440300MA5TEST001' }
  await run('openBuyerSetting()')
  check('弹窗打开', modal().hidden, false)
  check('带入抬头', $('buyerNameInput').value, '深圳市甲有限公司')
  check('带入税号', $('buyerTaxInput').value, '91440300MA5TEST001')
  check('打开即建立快照', run('!!buyerSnapshot'), true)
  check('没改不算脏', run('fieldsDirty(buyerSnapshot, BUYER_FIELDS)'), false)

  console.log('\n--- 读取失败不打开弹窗 ---')
  run('closeBuyerModal()')
  buyerGetError = new Error('服务未启动')
  await run('openBuyerSetting()')
  check('读取失败弹窗不打开', modal().hidden, true)
  check('读取失败给出提示', /读取抬头设置失败：服务未启动/.test(alertMessages[alertMessages.length - 1]), true)
  buyerGetError = null

  console.log('\n--- 没改直接关 ---')
  buyerProfile = { name: '甲公司', tax_no: '' }
  await run('openBuyerSetting()')
  const closing = run('requestCloseBuyerModal()')
  await closing
  check('没改过：点取消直接关', modal().hidden, true)
  check('没改过：不弹确认框', confirmModal().hidden, true)

  console.log('\n--- 改过要确认 ---')
  await run('openBuyerSetting()')
  $('buyerNameInput').value = '改过的名字'
  const closingDirty = run('requestCloseBuyerModal()')
  await flush()
  check('改过后弹确认框', confirmModal().hidden, false)
  check('底层弹窗还没关', modal().hidden, false)
  clickButton('confirmKeepBtn')
  await closingDirty
  check('继续填写：弹窗留着', modal().hidden, false)
  const closingDirty2 = run('requestCloseBuyerModal()')
  await flush()
  clickButton('confirmDiscardBtn')
  await closingDirty2
  check('放弃内容：弹窗关闭', modal().hidden, true)
  check('放弃内容：快照清空', run('buyerSnapshot'), null)

  console.log('\n--- 保存：去首尾空白、关窗、刷新台账 ---')
  buyerProfile = { name: '', tax_no: '' }
  await run('openBuyerSetting()')
  $('buyerNameInput').value = ' 深圳市乙有限公司 '
  $('buyerTaxInput').value = ' 91440300MA5B '
  savedProfiles.length = 0
  fetchInvoicesCalls = 0
  await run('saveBuyerSetting()')
  check('PUT 带清洗后的值', savedProfiles[0], { name: '深圳市乙有限公司', tax_no: '91440300MA5B' })
  check('保存后关窗', modal().hidden, true)
  check('保存后快照清空', run('buyerSnapshot'), null)
  check('保存后刷新台账', fetchInvoicesCalls >= 1, true)
  check('保存后给提示', $('toast').textContent, '抬头设置已保存')
  check('提示可见', $('toast').hidden, false)

  console.log('\n--- 两项都空 = 关闭校验 ---')
  await run('openBuyerSetting()')
  $('buyerNameInput').value = ''
  $('buyerTaxInput').value = ''
  savedProfiles.length = 0
  await run('saveBuyerSetting()')
  check('空配置也保存', savedProfiles[0], { name: '', tax_no: '' })
  check('空配置提示不同', $('toast').textContent, '已关闭抬头校验')

  console.log('\n--- 保存失败不关窗 ---')
  await run('openBuyerSetting()')
  $('buyerNameInput').value = '丙公司'
  const originalSave = global.saveBuyerProfile
  global.saveBuyerProfile = async function () { throw new Error('磁盘满') }
  await run('saveBuyerSetting()')
  check('保存失败弹窗留着', modal().hidden, false)
  check('保存失败给出提示', /保存抬头设置失败：磁盘满/.test(alertMessages[alertMessages.length - 1]), true)
  global.saveBuyerProfile = originalSave
  run('closeBuyerModal()')

  console.log('\n--- 筛选勾选：带上 only_buyer_mismatch 并刷新 ---')
  fetchInvoicesCalls = 0
  $('invOnlyBuyerMismatch').checked = false
  run('syncFilterCount()')
  check('未勾选不显示计数', $('filterCount').hidden, true)
  $('invOnlyBuyerMismatch').checked = true
  $('invOnlyBuyerMismatch').fire('change', {})
  await flush()
  check('勾选后计数为 1', $('filterCount').textContent, 1)
  check('勾选后计数可见', $('filterCount').hidden, false)
  check('勾选后刷新台账', fetchInvoicesCalls >= 1, true)
  const params = run('buildInvoiceParams()')
  check('查询参数带 only_buyer_mismatch', params.get('only_buyer_mismatch'), '1')

  console.log('\n--- 页面接线 ---')
  const html = fs.readFileSync(path.join(WEB, 'index.html'), 'utf8')
  check('抬头入口按钮', html.includes('id="buyerSettingBtn"'), true)
  check('抬头设置弹窗', html.includes('id="buyerModal"'), true)
  check('弹窗有单位抬头输入', html.includes('id="buyerNameInput"'), true)
  check('弹窗有税号输入', html.includes('id="buyerTaxInput"'), true)
  check('筛选面板有仅看抬头不符', html.includes('id="invOnlyBuyerMismatch"'), true)
  const app = fs.readFileSync(path.join(WEB, 'ledger-app.js'), 'utf8')
  check('打开按钮接上', /buyerSettingBtn'\)\) return openBuyerSetting\(\)/.test(app), true)
  check('保存按钮接上', /saveBuyerBtn'\)\) return saveBuyerSetting\(\)/.test(app), true)
  check('关闭按钮走保护', /closeBuyerBtn'\) \|\| event\.target\.closest\('#cancelBuyerBtn'\)\)[\s\S]{0,40}requestCloseBuyerModal/.test(app), true)
  check('关闭确认走页面内确认框', /allowDiscard\(fieldsDirty\(buyerSnapshot/.test(app), true)
  const api = fs.readFileSync(path.join(WEB, 'ledger-api.js'), 'utf8')
  check('API 读 /api/buyer', /fetchBuyerProfile[\s\S]{0,60}'\/api\/buyer'/.test(api), true)
  check('API 写 PUT /api/buyer', /saveBuyerProfile[\s\S]{0,120}method: 'PUT'/.test(api), true)
  const css = fs.readFileSync(path.join(WEB, 'style.css'), 'utf8')
  check('徽章样式存在', /\.badge\.buyer\s*\{/.test(css), true)

  console.log(failCount === 0 ? '\n全部通过' : '\n失败 ' + failCount + ' 项')
  process.exit(failCount === 0 ? 0 : 1)
})().catch((e) => {
  console.error('测试异常：', e)
  process.exit(1)
})
