/**
 * 拍照识别的轮询与超时：每 500ms 问一次仍在识别的任务，超时的判失败。
 *
 * 任务结果只存在电脑端内存里，电脑重启后旧 jobId 会返回 failed，
 * 这里照常把错误展示出来，用户重拍/重试即可。
 */

const itemApi = require('./photoitem')

function stopTimer(q) {
  if (!q.timer) return
  clearTimeout(q.timer)
  q.timer = null
}

/** 只要还有未终态的照片，就排下一次 tick；上传中也靠它兜住 15 秒超时 */
function scheduleNext(q) {
  if (q.stopped || q.timer || q.polling) return
  if (!q.items.some(itemApi.isActive)) return
  q.timer = setTimeout(function () {
    q.timer = null
    tick(q)
  }, q.pollMs)
}

function tick(q) {
  expire(q)
  const refs = []
  q.items.forEach(function (item) {
    if (item.phase === 'recognizing' && item.jobId) {
      refs.push({ id: item.jobId, localId: item.localId, attempt: item.attempt })
    }
  })
  if (!refs.length) return scheduleNext(q)

  q.polling = true
  const ids = refs.map(function (ref) { return ref.id })
  q.fetchJobs(ids).then(function (data) {
    applyJobs(q, refs, (data && data.jobs) || [])
  }).catch(function () {
    // 网络抖一下不判死，下一拍再问；单张超时由 expire 兜底
  }).then(function () {
    q.polling = false
    scheduleNext(q)
  })
}

function expire(q) {
  const current = q.now()
  let changed = false
  q.items.forEach(function (item) {
    if (!itemApi.isActive(item)) return
    if (current - item.startedAt <= q.timeoutMs) return
    itemApi.markFailed(item, '识别超时，请重试或重拍')
    changed = true
  })
  if (changed) emit(q)
}

function applyJobs(q, refs, jobs) {
  const byId = {}
  jobs.forEach(function (job) { if (job && job.id) byId[job.id] = job })
  let changed = false
  refs.forEach(function (ref) {
    const item = itemApi.find(q.items, ref.localId)
    const job = byId[ref.id]
    if (!item || !job || item.attempt !== ref.attempt || item.jobId !== ref.id) return
    if (itemApi.applyJob(item, job)) changed = true
  })
  if (!changed) return
  itemApi.recomputeDuplicates(q.items, q.findDuplicate)
  emit(q)
}

function emit(q) {
  if (q.stopped) return
  q.emit(q.items.map(itemApi.copyItem))
}

module.exports = {
  stopTimer: stopTimer,
  scheduleNext: scheduleNext,
  tick: tick,
  emit: emit
}
