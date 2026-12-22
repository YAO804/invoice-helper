/**
 * 台账筛选面板：参数拼装与「已删掉的条件别再回来」。
 *
 * 2026-11-18 调整：去掉全局搜索与录入批次，改加录入时间起止；
 * 批次这个概念对用户没意义，筛选一律走录入时间。
 *
 *   node test/desktop/filter-panel.test.js
 */

const fs = require('fs')
const path = require('path')
const vm = require('vm')

const WEB = path.join(__dirname, '../../desktop/web')

let pass = 0
let fail = 0

function check(name, actual, expected) {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  if (a === e) {
    pass++
    console.log('PASS ' + name)
    return
  }
  fail++
  console.log('FAIL ' + name)
  console.log('  实际: ' + a)
  console.log('  期望: ' + e)
}

const elements = {}
function makeEl(id) {
  return {
    id, value: '', textContent: '', innerHTML: '', checked: false, hidden: true,
    addEventListener() {}, setAttribute() {}, classList: { add() {}, remove() {} }
  }
}
global.$ = function (id) { return elements[id] || (elements[id] = makeEl(id)) }
global.document = {
  getElementById: global.$,
  addEventListener() {},
  querySelectorAll() { return [] },
  createElement() { return makeEl('created') }
}
global.window = {}
global.alert = function () {}

vm.runInThisContext(fs.readFileSync(path.join(WEB, 'suggest.js'), 'utf8'), { filename: 'suggest.js' })
vm.runInThisContext(fs.readFileSync(path.join(WEB, 'ledger-api.js'), 'utf8'), { filename: 'ledger-api.js' })
vm.runInThisContext(fs.readFileSync(path.join(WEB, 'modal-guard.js'), 'utf8'), { filename: 'modal-guard.js' })
vm.runInThisContext(fs.readFileSync(path.join(WEB, 'form-validate.js'), 'utf8'), { filename: 'form-validate.js' })
vm.runInThisContext(fs.readFileSync(path.join(WEB, 'ledger-app.js'), 'utf8'), { filename: 'ledger-app.js' })

const params = () => vm.runInThisContext('buildInvoiceParams()')

console.log('--- 查询参数 ---')
// 空面板只带排序和分页（分页是常驻参数，不受筛选影响）
$('invSort').value = 'created'
let p = params()
check('空面板只有 sort 和分页', p.toString(), 'sort=created&page=1&page_size=20')

// 录入时间起止
$('invCreatedFrom').value = '2026-11-18'
$('invCreatedTo').value = '2026-11-18'
p = params()
check('录入时间起', p.get('created_from'), '2026-11-18')
check('录入时间止', p.get('created_to'), '2026-11-18')

// 不再发送 keyword / batch
$('invNumber').value = 'N001'
$('invReimburser').value = '张三'
$('invOnlyDuplicates').checked = true
$('invOnlyBuyerMismatch').checked = true
p = params()
check('发票号码照旧', p.get('number'), 'N001')
check('报销人照旧', p.get('reimburser'), '张三')
check('仅看重复照旧', p.get('only_duplicates'), '1')
check('仅看抬头不符', p.get('only_buyer_mismatch'), '1')
check('不再发送 keyword', p.has('keyword'), false)
check('不再发送 batch', p.has('batch'), false)

console.log('\n--- 筛选计数与重置 ---')
// 发票号码 + 报销人 + 录入时间起止 + 仅看重复 + 仅看抬头不符 = 6
check('计数含录入时间两项与勾选', vm.runInThisContext('activeFilterCount()'), 6)

vm.runInThisContext('resetFilters()')
check('重置清空录入时间起', $('invCreatedFrom').value, '')
check('重置清空录入时间止', $('invCreatedTo').value, '')
check('重置清空发票号码', $('invNumber').value, '')
check('重置清空勾选', $('invOnlyDuplicates').checked, false)
check('重置清空抬头不符勾选', $('invOnlyBuyerMismatch').checked, false)

console.log('\n--- 面板结构 ---')
const html = fs.readFileSync(path.join(WEB, 'index.html'), 'utf8')
check('没有全局搜索', html.includes('全局搜索'), false)
check('没有 invKeyword', html.includes('invKeyword'), false)
check('没有录入批次筛选', html.includes('invBatchFilter'), false)
check('没有批次列', html.includes('col-batch'), false)
check('表头没有录入批次', html.includes('<th>录入批次</th>'), false)
check('有录入时间起', html.includes('id="invCreatedFrom"'), true)
check('有录入时间止', html.includes('id="invCreatedTo"'), true)
check('有最近录入卡片', html.includes('id="invLatestDate"'), true)
check('卡片文案不再叫批次', html.includes('最新批次'), false)
check('筛选面板有仅看抬头不符', html.includes('id="invOnlyBuyerMismatch"'), true)
check('页面有抬头设置入口', html.includes('id="buyerSettingBtn"'), true)
check('页面有抬头设置弹窗', html.includes('id="buyerModal"'), true)

// 表头与行的列数必须对得上：13 个 th（勾选 + 11 个数据列 + 操作），行里也是 13 个 td。
// 2026-12-22 起列宽改由 CSS 固定列宽 + JS 计算表格最小宽度（列可隐藏），不再用 colgroup。
// 页面里还有文件列表等别的表，必须先定位到台账这张。
const tableStart = html.indexOf('<table class="invoice-table">')
const tableEnd = html.indexOf('</table>', tableStart)
const table = html.slice(tableStart, tableEnd)
const thead = table.slice(table.indexOf('<thead>'), table.indexOf('</thead>'))
check('不再使用 colgroup', table.includes('<colgroup>'), false)
// <th 会匹配到 <thead 本身，所以要带上后一个字符一起判断
check('表头 13 列', (thead.match(/<th[ >]/g) || []).length, 13)
for (const key of ['number', 'code', 'kind', 'issue_date', 'total', 'buyer_name', 'buyer_tax_no', 'seller_name', 'seller_tax_no', 'reimburser', 'created_at']) {
  check('表头带 data-col ' + key, thead.includes('data-col="' + key + '"'), true)
}

console.log('\n--- 表头对齐 ---')
// 表头默认跟本列内容同一种对齐：文字列左、金额右。
// 之前统一居中，宽列上标签悬在内容中间（号码列占 17%，标签离第一个号码差半个列宽），
// 看过去就是「表头和内容没对齐」。这条规则被改回 center 要能立刻发现。
// 例外是「操作」：这列数据是两个窄按钮，右对齐后标签离按钮组还有一截，所以居中。
const css = fs.readFileSync(path.join(WEB, 'style.css'), 'utf8')
check('文字列表头左对齐', /\.invoice-table thead th\s*\{[^}]*text-align:\s*left/.test(css), true)
check('金额表头右对齐', /\.invoice-table td\.num,\s*\.invoice-table th\.num\s*\{[^}]*text-align:\s*right/.test(css), true)
check('操作表头居中', /\.invoice-table thead th\.col-actions[^{]*\{[^}]*text-align:\s*center/.test(css), true)
check('除操作外不统一居中', /\.invoice-table thead th\s*\{[^}]*text-align:\s*center/.test(css), false)
check('金额表头与单元格同样的右内边距', /\.invoice-table td\.num,\s*\.invoice-table th\.num\s*\{[^}]*padding-right:\s*14px/.test(css), true)
// 操作列数据贴右边界，通用 6px 会让按钮压在表格边缘上
check('操作列补 14px 右内边距',
  /\.invoice-table td\.col-actions\s*\{[^}]*padding-right:\s*14px/.test(css), true)
// 表头居中时右内边距必须回到通用的 6px，否则文字被顶得整体左偏 4px
check('操作表头右内边距回到 6px（居中才不偏）',
  /\.invoice-table thead th\.col-actions[^{]*\{[^}]*padding-right:\s*6px/.test(css), true)
check('报销人单元格不加左内边距（否则表头对不齐）',
  /\.invoice-table \.reimburser-cell\s*\{[^}]*padding-left/.test(css), false)

console.log('\n合计 ' + (pass + fail) + ' 项：PASS ' + pass + ' · FAIL ' + fail)
if (fail) process.exitCode = 1
