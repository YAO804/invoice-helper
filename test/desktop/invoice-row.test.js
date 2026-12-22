/**
 * 台账表格行渲染测试。
 *
 * 这一版为了「一行装下」重排了单元格：录入时间拆两行、重复标移到号码下面。
 * 也是这一版去掉了「录入批次」列——用户看不懂批次号，筛选改用录入时间。
 * 联调时最容易出的问题是拆行时丢了信息或被截断后无法回看，
 * 所以这里逐列断：信息还在、title 还在、列数没变。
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
function el(id) {
  if (!elements[id]) elements[id] = { id, innerHTML: '', textContent: '', hidden: true }
  return elements[id]
}
global.document = { getElementById: el, addEventListener() {} }

function load(file) {
  vm.runInThisContext(fs.readFileSync(path.join(WEB, file), 'utf8'), { filename: file })
}

load('render.js')
load('time.js')
load('ledger-render.js')

const row = {
  id: 7,
  number: '26932000001295659876',
  code: '044031900111',
  kind: '数电票',
  issue_date: '2026-08-02',
  total: '1288.00',
  reimburser: '张三',
  buyer_name: '宁波示例科技有限公司',
  buyer_tax_no: '91330200MA2ABCDE1X',
  seller_name: '成都示例商贸有限公司',
  seller_tax_no: '91510100MA6SELLER1',
  batch: 'B20261118-093729-174',
  created_at: '2026-11-18 09:10:18',
  duplicate: true,
  need_fill: false
}

function render(items, selected) {
  el('invoiceBody').innerHTML = ''
  vm.runInThisContext(
    'renderInvoiceTable(' + JSON.stringify(items) + ', new Set(' + JSON.stringify([...(selected || [])]) + '))'
  )
  return el('invoiceBody').innerHTML
}

const html = render([row], [7])

/* 1. 列数没变：13 个单元格（勾选 + 11 数据列 + 操作），否则表头和行会对不齐 */
check('一行 13 个单元格', (html.match(/<td/g) || []).length, 13)

/* 2. 录入时间拆成日期 + 时间两行，完整值留在 title */
check('录入时间拆行', html.includes('2026-08-02'), true)
check('录入时间第二行是时间', html.includes('<div class="muted tiny">09:10:18</div>'), true)
check('录入时间有 title', html.includes('title="2026-11-18 09:10:18"'), true)

/* 3. 重复标移到号码下面，不再向右撑宽 */
check('标在 cell-badges 里', html.includes('<div class="cell-badges"><span class="badge dup">重复</span></div>'), true)
check('号码列带 col-number', html.includes('class="col-number"'), true)

/* 4. 批次列已删掉：批次号不再出现在任何单元格里 */
check('不再有 col-batch', html.includes('col-batch'), false)
check('批次号不再渲染', html.includes('B20261118-093729-174'), false)

/* 5. 号码/代码可复制，文字包在 copy-text 里才能做省略号 */
check('号码包了 copy-text', html.includes('<span class="copy-text">26932000001295659876</span>'), true)
check('复制提示带原值', html.includes('title="点击复制 26932000001295659876"'), true)
check('代码也包了 copy-text', html.includes('<span class="copy-text">044031900111</span>'), true)

/* 6. 金额右对齐靠 num 类 */
check('金额列带 num', html.includes('class="col-total num"'), true)

/* 7. 每列都带上了列宽用的 class，CSS 才对得上 */
for (const name of ['col-check', 'col-number', 'col-code', 'col-kind', 'col-issued', 'col-total', 'col-created', 'col-actions']) {
  check('存在列 ' + name, html.includes('class="' + name), true)
}

/* 8. 转义：号码里的引号不能逃出属性 */
const risky = Object.assign({}, row, { number: 'A"B', code: 'C<D>' })
const riskyHtml = render([risky], [])
check('属性里的引号被转义', riskyHtml.includes('data-copy="A&quot;B"'), true)
check('代码里的尖括号被转义', riskyHtml.includes('C&lt;D&gt;'), true)

/* 9. 同时有重复和待补录时两个标都出来 */
const both = Object.assign({}, row, { need_fill: true })
const bothHtml = render([both], [])
check('两个标都在同一行', bothHtml.includes('badge dup') && bothHtml.includes('badge fill'), true)

/* 9.1 抬头不符徽章：只有 buyer_mismatch 为 true 才出现，hover 能看到票上信息 */
check('不是不符不渲染徽章', html.includes('badge buyer'), false)
const mismatched = Object.assign({}, row, {
  duplicate: false,
  buyer_mismatch: true,
  buyer_name: '别的公司',
  buyer_tax_no: '91440300MA5TEST009'
})
const mismatchHtml = render([mismatched], [])
check('抬头不符徽章出现', mismatchHtml.includes('<span class="badge buyer"'), true)
check('徽章文字', mismatchHtml.includes('>抬头不符</span>'), true)
check('徽章 title 带票上抬头与税号',
  mismatchHtml.includes('title="票上 抬头：别的公司 · 税号：91440300MA5TEST009"'), true)
check('徽章 title 里的引号被转义',
  render([Object.assign({}, mismatched, { buyer_name: 'A"B' })], []).includes('抬头：A&quot;B'), true)

/* 10. 没有 created_at 时不要渲染出空 div */
const noTime = Object.assign({}, row, { created_at: '' })
const noTimeHtml = render([noTime], [])
check('无录入时间不产生空行', noTimeHtml.includes('<div class="muted tiny">'), false)

/* 11. 购销方四列都渲染出来，缺省时输出空单元格不报错 */
check('购买方名称列', html.includes('<td class="col-buyer-name" data-col="buyer_name" title="宁波示例科技有限公司">宁波示例科技有限公司</td>'), true)
check('购买方税号列', html.includes('<td class="col-buyer-tax" data-col="buyer_tax_no" title="91330200MA2ABCDE1X">91330200MA2ABCDE1X</td>'), true)
check('销售方名称列', html.includes('<td class="col-seller-name" data-col="seller_name" title="成都示例商贸有限公司">成都示例商贸有限公司</td>'), true)
check('销售方税号列', html.includes('<td class="col-seller-tax" data-col="seller_tax_no" title="91510100MA6SELLER1">91510100MA6SELLER1</td>'), true)
const noParty = render([Object.assign({}, row, { buyer_name: undefined, seller_name: null })], [])
check('无购销方信息输出空单元格', noParty.includes('<td class="col-buyer-name" data-col="buyer_name"></td>'), true)
check('无卖方信息输出空单元格', noParty.includes('<td class="col-seller-name" data-col="seller_name"></td>'), true)

/* 12. 空列表占位要跨 13 列 */
check('空列表 colspan 为 13', render([], []), '<tr><td colspan="13" class="empty">没有匹配的发票</td></tr>')

console.log('\n合计 ' + (pass + fail) + ' 项：PASS ' + pass + ' · FAIL ' + fail)
if (fail) process.exitCode = 1
