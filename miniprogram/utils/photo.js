/**
 * 拍照识别队列：拍一张、压一张、传一张，电脑后台串行识别，小程序轮询结果。
 *
 * 页面只管按快门，这里负责整条流水线：
 *   - 占位记录立刻出现，状态（上传中/识别中/完成/失败）由队列异步推进
 *   - 上传并发上限 2，避免同时压传多张把手机和局域网拖慢
 *   - 每张从拍照起 15 秒没进终态就判失败（见 photopoll），避免一直转圈
 *   - 重拍 / 重试 / 移除让旧回调失效（attempt 递增），迟到的结果不会盖回新状态
 *   - 识别完成的票在本批内和电脑台账镜像里判重，只提示不拦截（见 photoitem）
 */

const lanservice = require('./lanservice')
const ledger = require('./ledger')
const itemApi = require('./photoitem')
const poll = require('./photopoll')

const MAX_BATCH = 50
const MAX_UPLOAD = 2
const POLL_MS = 500
const ITEM_TIMEOUT_MS = 15000
const SHUTTER_MS = 500

function defaultCompress(path) {
  return new Promise(function (resolve) {
    if (typeof wx === 'undefined' || typeof wx.compressImage !== 'function') return resolve(path)
    wx.compressImage({
      src: path,
      quality: 80,
      success: function (res) { resolve((res && res.tempFilePath) || path) },
      // 压缩只是省流量，失败就传原图，别卡住识别
      fail: function () { resolve(path) }
    })
  })
}

/** options 可注入 compress/upload/fetchJobs/now/findDuplicate/pollMs/timeoutMs，供测试用 */
function createQueue(options) {
  const opts = options || {}
  const q = {
    items: [],
    seq: 0,
    uploads: 0,
    timer: null,
    polling: false,
    stopped: false,
    emit: opts.onChange || function () {},
    now: opts.now || function () { return Date.now() },
    compress: opts.compress || defaultCompress,
    upload: opts.upload || lanservice.uploadOCRPhoto,
    fetchJobs: opts.fetchJobs || lanservice.fetchOCRJobs,
    findDuplicate: opts.findDuplicate || ledger.findDuplicate,
    pollMs: opts.pollMs || POLL_MS,
    timeoutMs: opts.timeoutMs || ITEM_TIMEOUT_MS
  }
  return {
    add: function (path) { return addItem(q, path) },
    replace: function (localId, path) { return replaceItem(q, localId, path) },
    retry: function (localId) { return retryItem(q, localId) },
    remove: function (localId) { return removeMany(q, [localId]) > 0 },
    removeMany: function (ids) { return removeMany(q, ids) },
    items: function () { return q.items.map(itemApi.copyItem) },
    pending: function () { return q.items.some(itemApi.isActive) },
    stop: function () {
      q.stopped = true
      poll.stopTimer(q)
    }
  }
}

function emit(q) {
  if (q.stopped) return
  q.emit(q.items.map(itemApi.copyItem))
}

function failItem(q, item, message) {
  itemApi.markFailed(item, message)
  emit(q)
}

function addItem(q, path) {
  if (q.items.length >= MAX_BATCH) {
    return { ok: false, error: '单批最多 ' + MAX_BATCH + ' 张，先点「完成」核对发送' }
  }
  q.seq++
  const item = itemApi.newItem(q.seq, path, q.now())
  q.items.push(item)
  emit(q)
  pump(q)
  return { ok: true, localId: item.localId }
}

function replaceItem(q, localId, path) {
  const item = itemApi.find(q.items, localId)
  if (!item) return false
  itemApi.resetItem(item, path, q.now())
  emit(q)
  pump(q)
  return true
}

function retryItem(q, localId) {
  const item = itemApi.find(q.items, localId)
  if (!item || item.phase !== 'failed') return false
  itemApi.resetItem(item, item.path, q.now())
  emit(q)
  pump(q)
  return true
}

function removeMany(q, ids) {
  const drop = {}
  ;(ids || []).forEach(function (id) { drop[id] = true })
  const before = q.items.length
  q.items = q.items.filter(function (item) { return !drop[item.localId] })
  if (q.items.length === before) return 0
  itemApi.recomputeDuplicates(q.items, q.findDuplicate)
  emit(q)
  if (!q.items.some(itemApi.isActive)) poll.stopTimer(q)
  return before - q.items.length
}

function pump(q) {
  if (q.stopped) return
  while (q.uploads < MAX_UPLOAD) {
    let next = null
    for (let i = 0; i < q.items.length; i++) {
      if (q.items[i].phase === 'queued') { next = q.items[i]; break }
    }
    if (!next) return
    startUpload(q, next)
  }
}

function startUpload(q, item) {
  item.phase = 'uploading'
  q.uploads++
  const attempt = item.attempt
  emit(q)
  poll.scheduleNext(q)

  q.compress(item.path).then(function (path) {
    if (!isCurrent(q, item, attempt)) return null
    const name = 'photo-' + q.now() + '-' + item.localId + '-' + attempt + '.jpg'
    return q.upload(path || item.path, name)
  }).then(function (res) {
    if (!isCurrent(q, item, attempt) || !res) return
    if (!res.job_id) return failItem(q, item, '上传成功但没拿到识别任务，请重试')
    item.phase = 'recognizing'
    item.jobId = res.job_id
    item.photoDuplicate = !!res.duplicate
    emit(q)
  }).catch(function (err) {
    if (isCurrent(q, item, attempt)) {
      failItem(q, item, '上传失败：' + ((err && err.message) || '请检查是否连上电脑'))
    }
  }).then(function () {
    q.uploads--
    pump(q)
  })
}

function isCurrent(q, item, attempt) {
  return item.attempt === attempt && itemApi.find(q.items, item.localId) === item && item.phase !== 'failed'
}

module.exports = {
  MAX_BATCH: MAX_BATCH,
  MAX_UPLOAD: MAX_UPLOAD,
  POLL_MS: POLL_MS,
  ITEM_TIMEOUT_MS: ITEM_TIMEOUT_MS,
  SHUTTER_MS: SHUTTER_MS,
  createQueue: createQueue
}
