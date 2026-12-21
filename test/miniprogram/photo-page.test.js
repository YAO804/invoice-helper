/**
 * 拍照识别页回归：结构（页内相机、只读核对、无编辑入口）、快门防抖、
 * 重拍/移除/重试、退出未发送保护、发送后清队列与结果弹窗。
 *
 *   node test/miniprogram/photo-page.test.js
 */

const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '../../miniprogram')
const dir = path.join(ROOT, 'pages/photo')

let failCount = 0
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) failCount++
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name +
    (ok ? '' : '\n      期望 ' + JSON.stringify(expected) + '\n      实际 ' + JSON.stringify(actual)))
}
const sleep = (ms) => new Promise(function (r) { setTimeout(r, ms) })
function exists(rel) { return fs.existsSync(path.join(ROOT, rel)) }

console.log('--- 四件套与页面注册 ---')
;['photo.js', 'photo.json', 'photo.wxml', 'photo.wxss'].forEach(function (f) {
  check('文件齐全：' + f, exists('pages/photo/' + f), true)
})
const appJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'))
check('app.json 注册拍照页', appJson.pages.indexOf('pages/photo/photo') >= 0, true)
const html = fs.readFileSync(path.join(dir, 'photo.wxml'), 'utf8')
const pageJs = fs.readFileSync(path.join(dir, 'photo.js'), 'utf8')
const cameraJs = fs.readFileSync(path.join(dir, 'camera-side.js'), 'utf8')
const sendJs = fs.readFileSync(path.join(dir, 'send-side.js'), 'utf8')
const allJs = pageJs + cameraJs + sendJs

console.log('\n--- 页内相机与模式切换 ---')
check('用页内 camera 组件', html.indexOf('<camera') >= 0, true)
check('相机用后置镜头', /<camera[^>]*device-position="back"/.test(html), true)
check('相机就绪与出错有绑定', html.indexOf('bindinitdone="onCameraReady"') >= 0 && html.indexOf('binderror="onCameraError"') >= 0, true)
check('拍摄模式与核对模式用 wx:if 切换（离开展开即释放相机）', html.indexOf('wx:if="{{mode === \'shoot\'}}"') >= 0 && html.indexOf('wx:else class="review"') >= 0, true)
check('相机权限出错时显示引导', html.indexOf('wx:if="{{!cameraError}}"') >= 0 && html.indexOf('wx:else class="cam-fail"') >= 0, true)
check('未授权可去设置', html.indexOf('bindtap="onOpenSetting"') >= 0 && cameraJs.indexOf('wx.openSetting') >= 0, true)
check('也可以从相册选', html.indexOf('bindtap="onAlbum"') >= 0 && cameraJs.indexOf('wx.chooseMedia') >= 0, true)
check('右上角完成带数量', /bindtap="onFinish">完成（\{\{summary\.total\}\}）/.test(html), true)

console.log('\n--- 核对页只读：只有重拍 / 移除（失败可重试）---')
const reviewHtml = html.slice(html.indexOf('wx:else class="review"'))
check('核对页没有输入框', /<input|<textarea/.test(reviewHtml), false)
check('没有编辑/保存类入口', /onEdit|bindtap="onSave|保存修改|编辑字段/.test(html + allJs), false)
check('提供重拍与移除', reviewHtml.indexOf('bindtap="onRetake"') >= 0 && reviewHtml.indexOf('bindtap="onRemove"') >= 0, true)
check('失败可重试', reviewHtml.indexOf('bindtap="onRetry"') >= 0, true)
check('字段带来源列', reviewHtml.indexOf('{{row.source}}') >= 0, true)
check('提示识别错去电脑端改', html.indexOf('电脑端台账里改') >= 0, true)
check('发送按钮带可发送张数', html.indexOf("'发送 ' + sendCount + ' 张到台账'") >= 0, true)
check('挂了连接状态条', html.indexOf('<conn-bar') >= 0, true)
check('挂了共用重复票面板', html.indexOf('<dup-panel') >= 0 && html.indexOf('bindconfirm="onDupConfirm"') >= 0, true)

console.log('\n--- 每个事件都有方法 ---')
const handlers = []
const bindRe = /bindtap="([^"]+)"/g
let m
while ((m = bindRe.exec(html)) !== null) handlers.push(m[1])
check('bindtap 都找得到实现', handlers.every(function (h) { return new RegExp('\\b' + h + '\\s*\\(').test(allJs) }), true)
check('重复面板事件有实现', /onDupConfirm\s*\(/.test(sendJs) && /onDupSkip\s*\(/.test(sendJs), true)
check('页面外壳混入两侧模块', pageJs.indexOf('Object.assign(page, cameraSide, sendSide)') >= 0, true)

console.log('\n--- 退出未发送保护 ---')
check('有未发送照片时启用离开提醒', pageJs.indexOf('enableAlertBeforeUnload') >= 0 && pageJs.indexOf('离开后会丢失') >= 0, true)
check('清空后关闭离开提醒', pageJs.indexOf('disableAlertBeforeUnload') >= 0, true)

console.log('\n--- 行为：快门防抖与震动 ---')
const calls = { toast: [], modal: [], navigateBack: [], switchTab: [], vibrate: 0, alertUnload: [], disableUnload: 0, openSetting: [] }
let openSettingHandler = null
let modalHook = null
global.wx = {
  getStorageSync() { return '' },
  setStorageSync() {},
  showToast(o) { calls.toast.push(o.title) },
  showModal(o) { calls.modal.push(o); if (modalHook) modalHook(o) },
  navigateBack(o) { calls.navigateBack.push(o) },
  switchTab(o) { calls.switchTab.push(o.url) },
  vibrateShort() { calls.vibrate++ },
  createCameraContext() { return this._ctx },
  enableAlertBeforeUnload(o) { calls.alertUnload.push(o.message) },
  disableAlertBeforeUnload() { calls.disableUnload++ },
  openSetting(o) { calls.openSetting.push(o); if (openSettingHandler) openSettingHandler(o) }
}
let pageConfig = null
global.Page = function (c) { pageConfig = c }
require('../../miniprogram/pages/photo/photo')

function newPage(patch) {
  const page = Object.assign({}, pageConfig)
  page.data = JSON.parse(JSON.stringify(pageConfig.data))
  Object.assign(page.data, patch || {})
  page.setData = function (p) { Object.assign(this.data, p) }
  return page
}

async function main() {
  let page = newPage({ mode: 'shoot', ready: true })
  const added = []
  page.requireReady = function () { return true }
  page.queue = { items: function () { return [] }, add: function (p) { added.push(p); return { ok: true, localId: 'p1' } } }
  let taken = 0
  page.cameraCtx = { takePhoto: function (o) { taken++; o.success({ tempImagePath: '/tmp/shot' + taken + '.jpg' }) } }
  calls.vibrate = 0
  page.onShoot()
  page.onShoot()
  check('防抖期间只拍一张', taken, 1)
  check('拍完立刻进队列', added, ['/tmp/shot1.jpg'])
  check('拍照有轻震反馈', calls.vibrate, 1)
  check('快门期间置灰', page.data.shutterLock, true)
  await sleep(540)
  check('500ms 后恢复可按', page.data.shutterLock, false)

  console.log('\n--- 行为：拍照失败给出提示并解锁 ---')
  page = newPage({ mode: 'shoot', ready: true })
  page.queue = { items: function () { return [] }, add: function () { return { ok: true } } }
  page.cameraCtx = { takePhoto: function (o) { o.fail({ errMsg: 'fail' }) } }
  calls.toast = []
  page.onShoot()
  check('失败提示', calls.toast, ['拍照失败，请再试一次'])
  await sleep(540)
  check('失败后也解锁', page.data.shutterLock, false)

  console.log('\n--- 行为：单批满 50 张拒绝再拍 ---')
  page = newPage({ mode: 'shoot', ready: true })
  page.queue = { items: function () { return new Array(50) }, add: function () { return { ok: true } } }
  let shot = 0
  page.cameraCtx = { takePhoto: function () { shot++ } }
  calls.toast = []
  page.onShoot()
  check('满 50 张不再拍', shot, 0)
  check('提示上限', calls.toast.length === 1 && calls.toast[0].indexOf('50') > 0, true)

  console.log('\n--- 行为：重拍进入相机，拍完替换并回核对页 ---')
  page = newPage({ mode: 'review' })
  const replaced = []
  page.queue = {
    items: function () { return [{ localId: 'p1' }, { localId: 'p2' }] },
    replace: function (id, p) { replaced.push([id, p]); return true },
    remove: function () { return true }
  }
  page.onRetake({ currentTarget: { dataset: { id: 'p2' } } })
  check('切到拍摄并记住重拍目标', [page.data.mode, page.data.retakeId, page.data.retakeIndex], ['shoot', 'p2', 2])
  calls.navigateBack = []
  page.onShootBack()
  check('取消重拍回核对页', [page.data.mode, page.data.retakeId, calls.navigateBack.length], ['review', '', 0])
  page.onRetake({ currentTarget: { dataset: { id: 'p2' } } })
  page.acceptPhoto('/tmp/new.jpg')
  check('新照片替换原记录', replaced, [['p2', '/tmp/new.jpg']])
  check('替换完回到核对页', [page.data.mode, page.data.retakeId], ['review', ''])

  console.log('\n--- 行为：核对页返回/完成/移除确认 ---')
  page = newPage({ mode: 'review' })
  page.queue = { items: function () { return [] }, remove: function () { return true } }
  calls.navigateBack = []
  page.onShootBack()
  check('不在重拍时左上返回上一页', calls.navigateBack.length, 1)
  calls.toast = []
  page.onFinish()
  check('一张没拍也能提示', calls.toast, ['还没拍照片，先拍一张'])
  let removed = []
  page.queue = {
    items: function () { return [{ localId: 'p1' }] },
    remove: function (id) { removed.push(id); return true }
  }
  page.onFinish()
  check('有照片后完成进核对', page.data.mode, 'review')
  calls.modal = []
  page.onRemove({ currentTarget: { dataset: { id: 'p1' } } })
  check('移除先确认', calls.modal.length === 1 && calls.modal[0].title.indexOf('移除') >= 0, true)
  check('移除按红色确认钮', calls.modal[0].confirmColor, '#b42318')
  calls.modal[0].success({ confirm: false })
  check('取消不移除', removed, [])
  calls.modal[0].success({ confirm: true })
  check('确认后移除', removed, ['p1'])

  console.log('\n--- 行为：相机报错与去设置恢复 ---')
  page = newPage({ mode: 'shoot' })
  page.onCameraError()
  check('相机出错置标', page.data.cameraError, true)
  openSettingHandler = function (o) { o.success({ authSetting: { 'scope.camera': true } }) }
  page.onOpenSetting()
  check('打开权限后恢复相机', page.data.cameraError, false)

  console.log('\n--- 行为：退出保护随队列条数变化 ---')
  page = newPage()
  calls.alertUnload = []
  calls.disableUnload = 0
  page.guardUnload(3)
  check('有照片时启用提醒', calls.alertUnload.length, 1)
  check('提醒写清几张与后果', calls.alertUnload[0].indexOf('3 张') > 0 && calls.alertUnload[0].indexOf('丢失') > 0, true)
  page.guardUnload(3)
  check('条数没变不重复设置', calls.alertUnload.length, 1)
  page.guardUnload(4)
  check('条数变化更新提醒', calls.alertUnload.length, 2)
  page.guardUnload(0)
  check('清空后关闭提醒', calls.disableUnload, 1)
  page.guardUnload(0)
  check('没提醒可关时不再调', calls.disableUnload, 1)

  console.log('\n--- 行为：发送成功后清掉可发送项并弹结果 ---')
  page = newPage()
  page.queue = {
    items: function () {
      return [
        { localId: 'p1', phase: 'done', fields: { number: 'N1' } },
        { localId: 'p2', phase: 'failed' },
        { localId: 'p3', phase: 'done', fields: {} }
      ]
    },
    removeMany: function (ids) { removedMany.push(ids) }
  }
  let removedMany = []
  let synced = 0
  page.syncLedger = function () { synced++ }
  calls.modal = []
  const app = { globalData: {} }
  global.getApp = function () { return app }
  calls.switchTab = []
  page.afterSent({ sent: 2, skipped: 1, batch: 'B20261210-001' })
  check('只移走可发送项', removedMany, [['p1']])
  check('发完重新同步台账', synced, 1)
  const sentModal = calls.modal[0]
  check('成功弹窗标题', sentModal.title, '已发送到电脑台账')
  check('文案含成功与跳过', sentModal.content.indexOf('成功发送 2 张') === 0 && sentModal.content.indexOf('跳过重复 1 张') > 0, true)
  check('有批次给查看入口', sentModal.confirmText, '查看这批票')
  sentModal.success({ confirm: true })
  check('批次号交给台账页', app.globalData.pendingBatch, 'B20261210-001')
  check('跳到台账页', calls.switchTab, ['/pages/list/list'])

  calls.modal = []
  page.afterSent({ sent: 0, skipped: 1 })
  check('一张没进台账不装成功', calls.modal[0].title, '没有发送到电脑')

  console.log('\n--- 行为：重复票面板勾选结果交回发送流程 ---')
  page = newPage()
  const pending = page.chooseDuplicates({ N1: { total: '10.00', issue_date: '2026-11-01' } })
  check('打开面板并生成清单', [page.data.dupPanel, page.data.dupItems.length], [true, 1])
  page.onDupConfirm({ detail: { numbers: ['N1'] } })
  const picked = await pending
  check('勾选号码交回', picked, ['N1'])
  check('面板关闭并清空', [page.data.dupPanel, page.data.dupItems.length], [false, 0])

  console.log('\n--- 行为：onLoad / onUnload 挂载与清理 ---')
  page = newPage()
  page.onLoad()
  check('onLoad 建好队列', !!page.queue && typeof page.queue.add === 'function', true)
  page.onUnload()
  check('onUnload 停掉队列定时器', page.queue.pending(), false)

  console.log('\n' + (failCount === 0 ? '全部通过' : failCount + ' 项失败'))
  process.exit(failCount === 0 ? 0 : 1)
}

main().catch(function (e) {
  console.error('测试异常：', e)
  process.exit(1)
})
