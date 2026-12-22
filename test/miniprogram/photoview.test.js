/**
 * 核对页视图模型回归：字段行与来源标、标签、统计播报、发送草稿、重复清单映射。
 *
 *   node test/miniprogram/photoview.test.js
 */

let failCount = 0
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) failCount++
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name +
    (ok ? '' : '\n      期望 ' + JSON.stringify(expected) + '\n      实际 ' + JSON.stringify(actual)))
}

const view = require('../../miniprogram/utils/photoview')
const dup = require('../../miniprogram/utils/dup')

const doneItem = {
  localId: 'p1', path: '/tmp/a.jpg', phase: 'done',
  fields: {
    number: '26932000001877489821', code: '', kind: '数电票',
    issue_date: '2026-11-10', total: '10500.00',
    buyer_name: '深圳市甲有限公司', buyer_tax_no: '91440300MA5TEST001',
    seller_name: '成都市乙商贸有限公司', seller_tax_no: '91510100MA6TEST002'
  },
  sources: {
    number: 'qr', code: '', kind: 'qr', issue_date: 'qr', total: 'qr',
    buyer_name: 'ocr', buyer_tax_no: 'ocr',
    seller_name: 'ocr', seller_tax_no: 'ocr'
  },
  warnings: ['未识别到发票代码'], buyerMismatch: true,
  error: '', dupWith: 0, dupLedger: false, photoDuplicate: false
}

console.log('--- 字段行与来源标 ---')
const card = view.toCard(doneItem, 0)
check('标题优先用抬头', card.title, '深圳市甲有限公司')
check('状态文字', card.statusText, '已识别')
check('不符票 tone 为 warn', card.tone, 'warn')
check('字段行固定九行', card.rows.length, 9)
check('号码带二维码来源', card.rows[0], { label: '发票号码', value: doneItem.fields.number, empty: false, source: '二维码' })
check('抬头带票面识别来源', card.rows[5], { label: '购买方抬头', value: '深圳市甲有限公司', empty: false, source: '票面识别' })
check('销方抬头带票面识别来源', card.rows[7], { label: '销售方抬头', value: '成都市乙商贸有限公司', empty: false, source: '票面识别' })
check('销方税号带票面识别来源', card.rows[8], { label: '销售方税号', value: '91510100MA6TEST002', empty: false, source: '票面识别' })
check('空字段显示未识别且无来源', card.rows[1], { label: '发票代码', value: '未识别', empty: true, source: '' })
check('抬头不符进标签', card.tags, [{ text: '抬头不符', tone: 'badge-warn' }])
check('提醒带上', card.warnings, ['未识别到发票代码'])
check('完成且有号码可发送', card.canSend, true)
check('完成的不显示重试', card.canRetry, false)

console.log('\n--- 重复与照片重复标签 ---')
const dupCard = view.toCard(Object.assign({}, doneItem, {
  buyerMismatch: false, dupWith: 2, dupLedger: true, photoDuplicate: true
}), 1)
check('三种重复标签都在', dupCard.tags, [
  { text: '台账里已有', tone: 'badge-warn' },
  { text: '与第 2 张重复', tone: 'badge-warn' },
  { text: '同一照片已传过', tone: 'badge-grey' }
])
check('不重复且完成 tone 为 ok', dupCard.tone, 'ok')

console.log('\n--- 进行中与失败 ---')
const waitCard = view.toCard({ localId: 'p2', path: '/tmp/b.jpg', phase: 'uploading' }, 1)
check('等待/上传中标题是序号', waitCard.title, '第 2 张')
check('上传中文案', waitCard.statusText, '正在上传…')
check('进行中无字段行', waitCard.rows, [])
check('进行中 mark 是省略号', waitCard.mark, '…')
check('排队文案', view.statusText({ phase: 'queued' }), '等待上传…')
check('识别中文案', view.statusText({ phase: 'recognizing' }), '电脑正在识别…')

const failCard = view.toCard({ localId: 'p3', phase: 'failed', error: '识别超时，请重试或重拍' }, 2)
check('失败文案', failCard.statusText, '识别失败')
check('失败 tone 为 bad', failCard.tone, 'bad')
check('失败可重试', failCard.canRetry, true)
check('失败不可发送', failCard.canSend, false)
check('失败原因展示', failCard.error, '识别超时，请重试或重拍')

console.log('\n--- 统计与播报 ---')
const empty = view.summary([])
check('空队列提示怎么拍', empty.hint.indexOf('按快门') > 0 && empty.total === 0 && empty.sendable === 0, true)
const mixed = view.summary([
  doneItem,
  { localId: 'p2', phase: 'recognizing' },
  { localId: 'p3', phase: 'failed' },
  { localId: 'p4', phase: 'done', fields: { number: 'N4' }, buyerMismatch: false }
])
check('总数/完成/进行中/失败', [mixed.total, mixed.done, mixed.pending, mixed.failed], [4, 2, 1, 1])
check('可发送数与不符数', [mixed.sendable, mixed.mismatch], [2, 1])
check('有进行中时不报不符', mixed.hint, '已拍 4 张，识别中 1 张，完成 2 张，失败 1 张')
const allDone = view.summary([doneItem, { localId: 'p9', phase: 'done', fields: { number: 'N9' }, buyerMismatch: false }])
check('全部完成后播报不符数', allDone.hint, '已拍 2 张，完成 2 张，抬头不符 1 张')

console.log('\n--- 发送草稿 ---')
const drafts = view.toDrafts([doneItem, { phase: 'failed' }, { phase: 'done', fields: {} }, { phase: 'recognizing' }])
check('只发送识别完成且有号码的', drafts.length, 1)
check('草稿字段', drafts[0], {
  number: '26932000001877489821', code: '', kind: '数电票',
  issue_date: '2026-11-10', total_cent: 1050000, reimburser: '',
  buyer_name: '深圳市甲有限公司', buyer_tax_no: '91440300MA5TEST001',
  seller_name: '成都市乙商贸有限公司', seller_tax_no: '91510100MA6TEST002'
})
const centsDraft = view.toDraft({ phase: 'done', fields: { number: 'N2', total: '13.5', kind: '' } })
check('金额转成分', centsDraft.total_cent, 1350)
check('没有票种兜底未知票种', centsDraft.kind, '未知票种')
check('空金额算 0 分', view.toDraft({ phase: 'done', fields: { number: 'N3', total: '' } }).total_cent, 0)

console.log('\n--- 重复清单数据映射 ---')
const panel = dup.toPanelItems({
  N1: { total: '10.00', issue_date: '2026-11-01' },
  N2: {}
})
check('按号码生成面板项', panel, [
  { number: 'N1', total: '10.00', date: '2026-11-01', checked: false },
  { number: 'N2', total: '', date: '', checked: false }
])
check('空 matches 返回空数组', dup.toPanelItems(null), [])

console.log('\n' + (failCount === 0 ? '全部通过' : failCount + ' 项失败'))
process.exit(failCount === 0 ? 0 : 1)
