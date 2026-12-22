/**
 * 拍照识别队列 → 页面视图模型。
 *
 * 核对页只读：把识别结果摆成逐行字段，带上来源标（二维码 / 票面识别），
 * 再附上抬头不符、重复、失败原因等提示；具体怎么改去电脑端。
 */

const draft = require('./draft')

const FIELD_ROWS = [
  ['number', '发票号码'],
  ['code', '发票代码'],
  ['kind', '票种'],
  ['issue_date', '开票日期'],
  ['total', '价税合计'],
  ['buyer_name', '购买方抬头'],
  ['buyer_tax_no', '购买方税号'],
  ['seller_name', '销售方抬头'],
  ['seller_tax_no', '销售方税号']
]
const SOURCE_TEXT = { qr: '二维码', ocr: '票面识别' }

function statusText(item) {
  if (item.phase === 'done') return '已识别'
  if (item.phase === 'failed') return '识别失败'
  if (item.phase === 'recognizing') return '电脑正在识别…'
  if (item.phase === 'uploading') return '正在上传…'
  return '等待上传…'
}

function toneOf(item) {
  if (item.phase === 'failed') return 'bad'
  if (item.phase !== 'done') return 'wait'
  return item.buyerMismatch ? 'warn' : 'ok'
}

function markOf(item) {
  if (item.phase === 'done') return '✓'
  if (item.phase === 'failed') return '!'
  return '…'
}

function rowsOf(item) {
  const fields = item.fields || {}
  const sources = item.sources || {}
  return FIELD_ROWS.map(function (row) {
    const value = fields[row[0]] || ''
    const source = SOURCE_TEXT[sources[row[0]]] || ''
    return { label: row[1], value: value || '未识别', empty: !value, source: value ? source : '' }
  })
}

function tagsOf(item) {
  const tags = []
  if (item.buyerMismatch) tags.push({ text: '抬头不符', tone: 'badge-warn' })
  if (item.dupLedger) tags.push({ text: '台账里已有', tone: 'badge-warn' })
  if (item.dupWith) tags.push({ text: '与第 ' + item.dupWith + ' 张重复', tone: 'badge-warn' })
  if (item.photoDuplicate) tags.push({ text: '同一照片已传过', tone: 'badge-grey' })
  return tags
}

function canSend(item) {
  return item.phase === 'done' && !!(item.fields && item.fields.number)
}

function toCard(item, index) {
  const fields = item.fields || {}
  const done = item.phase === 'done'
  const label = '第 ' + (index + 1) + ' 张'
  return {
    localId: item.localId,
    path: item.path,
    title: done ? (fields.buyer_name || fields.number || label) : label,
    statusText: statusText(item),
    tone: toneOf(item),
    mark: markOf(item),
    rows: done ? rowsOf(item) : [],
    tags: done ? tagsOf(item) : [],
    warnings: (item.warnings || []).slice(),
    error: item.error || '',
    canRetry: item.phase === 'failed',
    canSend: canSend(item)
  }
}

function toCards(items) {
  return (items || []).map(toCard)
}

function summary(items) {
  let done = 0
  let pending = 0
  let failed = 0
  let sendable = 0
  let mismatch = 0
  ;(items || []).forEach(function (item) {
    if (item.phase === 'done') {
      done++
      if (canSend(item)) sendable++
      if (item.buyerMismatch) mismatch++
    } else if (item.phase === 'failed') {
      failed++
    } else {
      pending++
    }
  })
  const total = (items || []).length
  let hint = '对准发票按快门，拍一张自动传一张'
  if (total) {
    hint = '已拍 ' + total + ' 张'
    if (pending) hint += '，识别中 ' + pending + ' 张'
    if (done) hint += '，完成 ' + done + ' 张'
    if (failed) hint += '，失败 ' + failed + ' 张'
    if (!pending && mismatch) hint += '，抬头不符 ' + mismatch + ' 张'
  }
  return { total: total, done: done, pending: pending, failed: failed, sendable: sendable, mismatch: mismatch, hint: hint }
}

/** 队列记录 → invoicesend 需要的草稿形态（金额转成整数分） */
function toDraft(item) {
  const fields = item.fields || {}
  return {
    number: fields.number || '',
    code: fields.code || '',
    kind: fields.kind || '未知票种',
    issue_date: fields.issue_date || '',
    total_cent: draft.toCents(fields.total),
    reimburser: '',
    buyer_name: fields.buyer_name || '',
    buyer_tax_no: fields.buyer_tax_no || '',
    seller_name: fields.seller_name || '',
    seller_tax_no: fields.seller_tax_no || ''
  }
}

function toDrafts(items) {
  return (items || []).filter(canSend).map(toDraft)
}

module.exports = {
  FIELD_ROWS: FIELD_ROWS,
  statusText: statusText,
  toCard: toCard,
  toCards: toCards,
  summary: summary,
  canSend: canSend,
  toDraft: toDraft,
  toDrafts: toDrafts
}
