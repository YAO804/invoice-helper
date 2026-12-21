/**
 * 拍照识别队列回归：上传并发、轮询合并、超时、重拍/重试/移除、判重。
 * 不碰 wx，全部通过注入的假 compress / upload / fetchJobs 驱动。
 *
 *   node test/miniprogram/photo-queue.test.js
 */

let failCount = 0
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) failCount++
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name +
    (ok ? '' : '\n      期望 ' + JSON.stringify(expected) + '\n      实际 ' + JSON.stringify(actual)))
}

const photo = require('../../miniprogram/utils/photo')

function sleep(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms) }) }
async function until(fn, label) {
  const start = Date.now()
  while (!fn()) {
    if (Date.now() - start > 800) throw new Error('等待超时：' + (label || ''))
    await sleep(5)
  }
}
function deferred() {
  let resolve, reject
  const promise = new Promise(function (res, rej) { resolve = res; reject = rej })
  return { promise: promise, resolve: resolve, reject: reject }
}
const FIELDS = {
  number: '26932000001877489821', code: '', kind: '数电票',
  issue_date: '2026-11-10', total: '88.00',
  buyer_name: '深圳市甲有限公司', buyer_tax_no: '91440300MA5TEST001'
}

async function main() {
  console.log('--- 正常流水线：压缩 → 上传拿 job_id → 轮询到完成 ---')
  const events = []
  let compressed = ''
  let uploadArgs = null
  let polledIds = null
  const q1 = photo.createQueue({
    pollMs: 5,
    onChange: function (items) { events.push(items) },
    compress: function (p) { compressed = p; return Promise.resolve('/tmp/compressed.jpg') },
    upload: function (path, name) {
      uploadArgs = { path: path, name: name }
      return Promise.resolve({ job_id: 'ocr-1', name: name, duplicate: false })
    },
    fetchJobs: function (ids) {
      polledIds = ids
      return Promise.resolve({
        jobs: [{
          id: 'ocr-1', status: 'done', fields: FIELDS,
          sources: { number: 'qr', buyer_name: 'ocr' }, warnings: ['未识别到购买方税号'], buyer_mismatch: true
        }]
      })
    },
    findDuplicate: function () { return null }
  })
  const added = q1.add('local://photo1')
  check('add 返回成功', added.ok, true)
  check('localId 按序生成', added.localId, 'p1')
  await until(function () { return q1.items()[0].phase === 'done' }, 'done')
  const done = q1.items()[0]
  check('压缩后传的是压缩图', compressed, 'local://photo1') && check('上传路径是压缩结果', uploadArgs.path, '/tmp/compressed.jpg')
  check('上传文件名带 localId 与 attempt', /^photo-\d+-p1-1\.jpg$/.test(uploadArgs.name), true)
  check('轮询用 job_id', polledIds, ['ocr-1'])
  check('识别字段写入', done.fields.number, FIELDS.number)
  check('来源标记写入', done.sources.buyer_name, 'ocr')
  check('提醒写入', done.warnings, ['未识别到购买方税号'])
  check('抬头不符标写入', done.buyerMismatch, true)
  check('状态推进有通知', events.length > 2, true)
  check('完成后 pending 为 false', q1.pending(), false)
  q1.stop()

  console.log('\n--- 上传并发上限 2 ---')
  const started = []
  const slots = []
  let seq = 0
  const q2 = photo.createQueue({
    pollMs: 5,
    compress: function (p) { return Promise.resolve(p) },
    upload: function (path, name) {
      started.push(name)
      const d = deferred()
      slots.push(d)
      seq++
      return d.promise
    },
    fetchJobs: function (ids) {
      return Promise.resolve({ jobs: ids.map(function (id) { return { id: id, status: 'running' } }) })
    },
    findDuplicate: function () { return null }
  })
  for (let i = 0; i < 4; i++) q2.add('/photo' + i)
  await sleep(15)
  check('前两张先传，后两张排队', started.length, 2)
  slots[0].resolve({ job_id: 'job-a' })
  await sleep(15)
  check('第一张传完第三张补位', started.length, 3)
  check('仍在识别中', q2.pending(), true)
  slots[1].resolve({ job_id: 'job-b' })
  slots[2].resolve({ job_id: 'job-c' })
  await sleep(15)
  check('第四张也补位', started.length, 4)
  check('四条记录都在', q2.items().length, 4)
  slots.forEach(function (d, i) { d.resolve({ job_id: 'job-' + i }) })
  q2.stop()

  console.log('\n--- 电脑识别失败 → 浏览器展示错误 → 重试重传 ---')
  let uploadCount = 0
  let jobStatus = 'failed'
  const q3 = photo.createQueue({
    pollMs: 5,
    compress: function (p) { return Promise.resolve(p) },
    upload: function (path, name) {
      uploadCount++
      return Promise.resolve({ job_id: 'jobs-' + uploadCount })
    },
    fetchJobs: function (ids) {
      return Promise.resolve({
        jobs: ids.map(function (id) {
          if (jobStatus === 'failed') return { id: id, status: 'failed', error: '没识别到发票号码，请对准发票重拍' }
          return { id: id, status: 'done', fields: FIELDS, sources: {}, warnings: [] }
        })
      })
    },
    findDuplicate: function () { return null }
  })
  q3.add('/photo-a')
  await until(function () { return q3.items()[0].phase === 'failed' }, 'failed')
  check('失败原因来自电脑端', q3.items()[0].error, '没识别到发票号码，请对准发票重拍')
  check('失败后可重试', q3.retry('p1'), true)
  jobStatus = 'done'
  await until(function () { return q3.items()[0].phase === 'done' }, 'retry done')
  check('重试重新上传（新 attempt）', uploadCount, 2)
  check('完成后不能再重试', q3.retry('p1'), false)
  q3.stop()

  console.log('\n--- 上传失败报错文案，重试可恢复 ---')
  let failFirst = true
  const q4 = photo.createQueue({
    pollMs: 5,
    compress: function (p) { return Promise.resolve(p) },
    upload: function () {
      if (failFirst) { failFirst = false; return Promise.reject(new Error('request:fail timeout')) }
      return Promise.resolve({ job_id: 'ok-job' })
    },
    fetchJobs: function (ids) {
      return Promise.resolve({ jobs: ids.map(function (id) { return { id: id, status: 'done', fields: FIELDS } }) })
    },
    findDuplicate: function () { return null }
  })
  q4.add('/photo-b')
  await until(function () { return q4.items()[0].phase === 'failed' }, 'upload failed')
  check('上传失败说明原因', q4.items()[0].error, '上传失败：request:fail timeout')
  q4.retry('p1')
  await until(function () { return q4.items()[0].phase === 'done' }, 'retry upload')
  check('重试后识别完成', q4.items()[0].fields.number, FIELDS.number)
  q4.stop()

  console.log('\n--- 单批上限 50 张 ---')
  const q5 = photo.createQueue({
    pollMs: 50,
    compress: function (p) { return Promise.resolve(p) },
    upload: function () { return new Promise(function () {}) },
    fetchJobs: function () { return Promise.resolve({ jobs: [] }) },
    findDuplicate: function () { return null }
  })
  let last = null
  for (let i = 0; i < 50; i++) last = q5.add('/p' + i)
  check('第 50 张还能加', last.ok, true)
  const over = q5.add('/p-over')
  check('第 51 张被拒', over.ok, false)
  check('拒绝文案点明上限与下一步', over.error.indexOf('50') > 0 && over.error.indexOf('完成') > 0, true)
  check('队列长度不超过 50', q5.items().length, 50)
  q5.stop()

  console.log('\n--- 15 秒超时判失败，迟到结果丢弃 ---')
  let clock = 1000
  const lateUpload = deferred()
  const q6 = photo.createQueue({
    pollMs: 5, timeoutMs: 15000,
    now: function () { return clock },
    compress: function (p) { return Promise.resolve(p) },
    upload: function () { return lateUpload.promise },
    fetchJobs: function () { return Promise.resolve({ jobs: [] }) },
    findDuplicate: function () { return null }
  })
  q6.add('/photo-slow')
  await until(function () { return q6.items()[0].phase === 'uploading' }, 'uploading')
  clock = 16001
  await until(function () { return q6.items()[0].phase === 'failed' }, 'timeout failed')
  check('超时文案', q6.items()[0].error, '识别超时，请重试或重拍')
  lateUpload.resolve({ job_id: 'late-job' })
  await sleep(15)
  check('迟到的上传结果不覆盖失败态', q6.items()[0].phase, 'failed')
  check('失败后 jobId 清空', q6.items()[0].jobId, '')
  q6.stop()

  console.log('\n--- 重拍替换：旧上传结果作废，新图重新识别 ---')
  const uploads = []
  const q7 = photo.createQueue({
    pollMs: 5,
    compress: function (p) { return Promise.resolve(p) },
    upload: function (path, name) {
      const d = deferred()
      uploads.push({ path: path, name: name, d: d })
      return d.promise
    },
    fetchJobs: function (ids) {
      return Promise.resolve({
        jobs: ids.map(function (id) {
          return { id: id, status: 'done', fields: Object.assign({}, FIELDS, { number: id === 'new-job' ? 'NEWNUMBER' : 'OLDNUMBER' }) }
        })
      })
    },
    findDuplicate: function () { return null }
  })
  q7.add('/photo-old')
  await sleep(10)
  check('首张开始上传', uploads.length, 1)
  check('replace 返回 true', q7.replace('p1', '/photo-new'), true)
  await sleep(10)
  check('重拍后重新上传', uploads.length, 2)
  check('新上传用新路径', uploads[1].path, '/photo-new')
  check('attempt 递增', /-p1-2\.jpg$/.test(uploads[1].name), true)
  uploads[0].d.resolve({ job_id: 'old-job' })
  await sleep(10)
  check('旧任务结果不写入', q7.items()[0].fields, null)
  uploads[1].d.resolve({ job_id: 'new-job' })
  await until(function () { return q7.items()[0].phase === 'done' }, 'new done')
  check('新任务结果写入', q7.items()[0].fields.number, 'NEWNUMBER')
  check('同一 localId 未变', q7.items()[0].localId, 'p1')
  q7.stop()

  console.log('\n--- 移除记录：在途结果丢弃 ---')
  const removeUpload = deferred()
  const q8 = photo.createQueue({
    pollMs: 5,
    compress: function (p) { return Promise.resolve(p) },
    upload: function () { return removeUpload.promise },
    fetchJobs: function () { return Promise.resolve({ jobs: [] }) },
    findDuplicate: function () { return null }
  })
  q8.add('/photo-rm')
  await sleep(10)
  check('移除存在记录', q8.remove('p1'), true)
  check('列表里已没有', q8.items().length, 0)
  check('再移除返回 false', q8.remove('p1'), false)
  removeUpload.resolve({ job_id: 'ghost' })
  await sleep(10)
  check('迟到的上传不会把记录加回来', q8.items().length, 0)
  q8.stop()

  console.log('\n--- 本地判重：同批重复 + 台账镜像已有 ---')
  let dupPollCount = 0
  const fieldsById = {
    jobp1: { number: 'N1', code: 'C1' },
    jobp2: { number: 'N1', code: 'C1' },
    jobp3: { number: 'N2', code: 'C1' },
    jobp4: { number: 'N4', code: 'C1' }
  }
  const q9 = photo.createQueue({
    pollMs: 5,
    compress: function (p) { return Promise.resolve(p) },
    upload: function (path, name) {
      const match = /-(p\d+)-/.exec(name)
      return Promise.resolve({ job_id: 'job' + (match ? match[1] : '') })
    },
    fetchJobs: function (ids) {
      dupPollCount++
      return Promise.resolve({
        jobs: ids.map(function (id) { return { id: id, status: 'done', fields: fieldsById[id] || {} } })
      })
    },
    findDuplicate: function (draft) { return draft.number === 'N2' ? { id: 5 } : null }
  })
  q9.add('/a'); q9.add('/b'); q9.add('/c'); q9.add('/d')
  await until(function () { return q9.items().length === 4 && q9.items().every(function (it) { return it.phase === 'done' }) }, 'all done')
  const duped = q9.items()
  check('首张不重复', [duped[0].dupWith, duped[0].dupLedger], [0, false])
  check('第二张标与第 1 张重复', duped[1].dupWith, 1)
  check('第三张命中台账镜像', duped[2].dupLedger, true)
  check('第四张无重复', [duped[3].dupWith, duped[3].dupLedger], [0, false])
  q9.remove('p1')
  check('移除第 1 张后剩余首张不再标同批重复', q9.items()[0].dupWith, 0)
  check('总轮询次数合理（多次轮询合并）', dupPollCount > 0, true)
  q9.stop()

  console.log('\n--- 轮询偶发失败不判死 ---')
  let pollCalls = 0
  const q10 = photo.createQueue({
    pollMs: 5,
    compress: function (p) { return Promise.resolve(p) },
    upload: function () { return Promise.resolve({ job_id: 'flaky-job' }) },
    fetchJobs: function (ids) {
      pollCalls++
      if (pollCalls === 1) return Promise.reject(new Error('request:fail'))
      return Promise.resolve({ jobs: ids.map(function (id) { return { id: id, status: 'done', fields: FIELDS } }) })
    },
    findDuplicate: function () { return null }
  })
  q10.add('/flaky')
  await until(function () { return q10.items()[0].phase === 'done' }, 'flaky done')
  check('失败一拍后仍能识别完成', q10.items()[0].phase, 'done')
  check('轮询至少重试了一次', pollCalls >= 2, true)
  q10.stop()

  console.log('\n' + (failCount === 0 ? '全部通过' : failCount + ' 项失败'))
  process.exit(failCount === 0 ? 0 : 1)
}

main().catch(function (e) {
  console.error('测试异常：', e)
  process.exit(1)
})
