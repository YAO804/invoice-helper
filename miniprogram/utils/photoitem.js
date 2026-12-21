/**
 * 单张拍照记录的状态流转与字段处理（纯数据，不碰定时器和网络）。
 *
 * phase：queued（等上传槽）→ uploading（压缩+上传）→ recognizing（等电脑识别）→ done / failed
 * 每次重拍 / 重试 / 判失败都会让 attempt 递增，迟到的上传或轮询回调据此失效。
 */

function isActive(item) {
  return item.phase !== 'done' && item.phase !== 'failed'
}

function find(items, localId) {
  for (let i = 0; i < items.length; i++) {
    if (items[i].localId === localId) return items[i]
  }
  return null
}

function copyItem(item) { return Object.assign({}, item) }

function newItem(seq, path, now) {
  return {
    localId: 'p' + seq,
    path: path,
    attempt: 1,
    startedAt: now,
    phase: 'queued',
    jobId: '',
    fields: null,
    sources: null,
    warnings: [],
    buyerMismatch: false,
    error: '',
    dupWith: 0,
    dupLedger: false,
    photoDuplicate: false
  }
}

/** 重拍 / 重试：旧上传和旧轮询的结果一律作废，占位重新走一遍流水线 */
function resetItem(item, path, now) {
  item.attempt++
  item.path = path
  item.startedAt = now
  item.phase = 'queued'
  item.jobId = ''
  item.fields = null
  item.sources = null
  item.warnings = []
  item.buyerMismatch = false
  item.error = ''
  item.dupWith = 0
  item.dupLedger = false
  item.photoDuplicate = false
}

function markFailed(item, message) {
  item.attempt++
  item.phase = 'failed'
  item.jobId = ''
  item.error = message
}

/** 电脑端任务结果 → 单张记录；返回是否有变化 */
function applyJob(item, job) {
  if (job.status === 'done') {
    const fields = job.fields || {}
    if (!fields.number) {
      markFailed(item, '没识别到发票号码，请对准发票重拍')
      return true
    }
    item.phase = 'done'
    item.jobId = ''
    item.fields = fields
    item.sources = job.sources || {}
    item.warnings = job.warnings || []
    item.buyerMismatch = !!job.buyer_mismatch
    item.error = ''
    return true
  }
  if (job.status === 'failed') {
    markFailed(item, job.error || '识别失败，请重拍')
    return true
  }
  return false
}

function keyOf(fields) {
  return (fields.code || '') + '|' + (fields.number || '')
}

/**
 * 给已识别的票打两类重复标：
 *   dupWith  —— 与同批前面第几张同号（1 起算，0 表示不重复）
 *   dupLedger —— 电脑台账镜像里已有同号同码
 * 只提示不拦截，发不发由用户在清单里勾。
 */
function recomputeDuplicates(items, findDuplicate) {
  items.forEach(function (item, index) {
    if (item.phase !== 'done' || !item.fields) return
    const key = keyOf(item.fields)
    item.dupWith = 0
    for (let k = 0; k < index; k++) {
      const prev = items[k]
      if (prev.phase === 'done' && prev.fields && keyOf(prev.fields) === key) {
        item.dupWith = k + 1
        break
      }
    }
    item.dupLedger = !!findDuplicate({
      code: item.fields.code || '',
      number: item.fields.number || ''
    })
  })
}

module.exports = {
  isActive: isActive,
  find: find,
  copyItem: copyItem,
  newItem: newItem,
  resetItem: resetItem,
  markFailed: markFailed,
  applyJob: applyJob,
  recomputeDuplicates: recomputeDuplicates
}
