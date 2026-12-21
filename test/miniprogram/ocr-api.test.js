/**
 * 拍照识别接口封装回归：POST /api/ocr/invoice 与 GET /api/ocr/jobs。
 *
 *   node test/miniprogram/ocr-api.test.js
 */

let failCount = 0
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) failCount++
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name +
    (ok ? '' : '\n      期望 ' + JSON.stringify(expected) + '\n      实际 ' + JSON.stringify(actual)))
}

const storage = {}
let lastRequest = null
let lastUpload = null
let uploadHandler = function () {}
let requestHandler = function () {}

global.wx = {
  getStorageSync(k) { return storage[k] },
  setStorageSync(k, v) { storage[k] = v },
  uploadFile(options) { lastUpload = options; uploadHandler(options) },
  request(options) { lastRequest = options; requestHandler(options) }
}

const lanservice = require('../../miniprogram/utils/lanservice')
lanservice.setBase('192.168.1.20:8765')
lanservice.setPIN('4321')

async function main() {
  console.log('--- 上传照片：立刻拿 job_id ---')
  uploadHandler = function (o) {
    o.success({ statusCode: 202, data: JSON.stringify({ job_id: 'ocr-1', name: 'photo-1.jpg', duplicate: false }) })
  }
  const created = await lanservice.uploadOCRPhoto('/tmp/photo.jpg', 'photo-1.jpg')
  check('地址', lastUpload.url, 'http://192.168.1.20:8765/api/ocr/invoice')
  check('字段名是 file', lastUpload.name, 'file')
  check('文件名', lastUpload.fileName, 'photo-1.jpg')
  check('文件路径', lastUpload.filePath, '/tmp/photo.jpg')
  check('带 PIN', lastUpload.header['X-PIN'], '4321')
  check('设备 id 前缀', lastUpload.formData.device_id.indexOf('mp-') === 0, true)
  check('来源标成 photo', lastUpload.formData.source, 'photo')
  check('返回解析成对象', created, { job_id: 'ocr-1', name: 'photo-1.jpg', duplicate: false })

  console.log('\n--- 上传失败给出可读原因 ---')
  uploadHandler = function (o) {
    o.success({ statusCode: 503, data: JSON.stringify({ error: '识别队列已满，请稍后再拍' }) })
  }
  let err = null
  try { await lanservice.uploadOCRPhoto('/tmp/a.jpg', 'a.jpg') } catch (e) { err = e }
  check('优先取后端 error 文案', err && err.message, '识别队列已满，请稍后再拍')

  uploadHandler = function (o) { o.success({ statusCode: 502, data: '<html>bad gateway</html>' }) }
  err = null
  try { await lanservice.uploadOCRPhoto('/tmp/a.jpg', 'a.jpg') } catch (e) { err = e }
  check('非 JSON 报 HTTP 状态码', err && err.message, 'HTTP 502')

  uploadHandler = function (o) { o.fail({ errMsg: 'uploadFile:fail timeout' }) }
  err = null
  try { await lanservice.uploadOCRPhoto('/tmp/a.jpg', 'a.jpg') } catch (e) { err = e }
  check('网络失败带 errMsg', err && err.message, 'uploadFile:fail timeout')

  console.log('\n--- 批量查询任务 ---')
  requestHandler = function (o) {
    o.success({ statusCode: 200, data: { jobs: [{ id: 'ocr-1', status: 'done', fields: { number: 'N1' } }] } })
  }
  const jobs = await lanservice.fetchOCRJobs(['ocr-1', 'ocr-2'])
  check('查询地址编码 ids', lastRequest.url, 'http://192.168.1.20:8765/api/ocr/jobs?ids=ocr-1%2Cocr-2')
  check('GET 请求', lastRequest.method, 'GET')
  check('带 PIN 头', lastRequest.header['X-PIN'], '4321')
  check('返回任务列表', jobs.jobs.length, 1)

  await lanservice.fetchOCRJobs([])
  check('空数组也发空 ids', lastRequest.url, 'http://192.168.1.20:8765/api/ocr/jobs?ids=')

  console.log('\n--- 未配置电脑地址 ---')
  lanservice.setBase('')
  err = null
  try { await lanservice.uploadOCRPhoto('/tmp/a.jpg', 'a.jpg') } catch (e) { err = e }
  check('未连接时拒绝上传', err && err.message, '未配置桌面端地址')
  err = null
  try { await lanservice.fetchOCRJobs(['x']) } catch (e) { err = e }
  check('未连接时拒绝查询', err && err.message, '未配置桌面端地址')

  console.log('\n' + (failCount === 0 ? '全部通过' : failCount + ' 项失败'))
  process.exit(failCount === 0 ? 0 : 1)
}

main().catch(function (e) {
  console.error('测试异常：', e)
  process.exit(1)
})
