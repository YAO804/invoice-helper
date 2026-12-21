/**
 * 拍照识别页壳：连接状态、队列挂载、核对数据刷新、退出保护与移除/重试。
 *
 * 拍摄动作在 ./camera-side.js，发送与重复票面板在 ./send-side.js，
 * 业务逻辑都在 utils/photo*.js；这里只做数据组装与事件转发。
 */

const photo = require('../../utils/photo')
const photoview = require('../../utils/photoview')
const invoicesend = require('../../utils/invoicesend')
const lanservice = require('../../utils/lanservice')
const ledger = require('../../utils/ledger')
const hint = require('../../utils/connect-hint')

const cameraSide = require('./camera-side')
const sendSide = require('./send-side')

function toast(title) {
  wx.showToast({ title: title, icon: 'none', duration: 2500 })
}

const page = {
  data: {
    status: 'none',
    statusBadge: '未连接',
    statusTone: 'badge-grey',
    statusHint: '还没连电脑。小程序不存台账，必须先连上电脑才能收票。',
    needConnect: true,
    ready: false,
    baseText: '',
    syncedAt: 0,
    syncing: false,
    ledgerCount: 0,
    mode: 'shoot',
    retakeId: '',
    retakeIndex: 0,
    shutterLock: false,
    cameraError: false,
    items: [],
    summary: { total: 0, done: 0, pending: 0, failed: 0, sendable: 0, mismatch: 0, hint: '对准发票按快门，拍一张自动传一张' },
    sendCount: 0,
    sending: false,
    dupPanel: false,
    dupItems: []
  },

  onLoad() {
    const that = this
    this.queue = photo.createQueue({
      onChange: function (items) { that.applyQueue(items) }
    })
    invoicesend.setDuplicateChooser(this.chooseDuplicates.bind(this))
  },

  onShow() {
    this.refresh()
  },

  onUnload() {
    if (this.queue) this.queue.stop()
    clearTimeout(this.shutterTimer)
    if (typeof wx.disableAlertBeforeUnload === 'function') wx.disableAlertBeforeUnload({})
  },

  /** 状态与文案统一由 hint.viewState 产出，页面只负责把状态摆对 */
  setState(patch) {
    this.setData(hint.viewState(this.data, patch))
  },

  refresh() {
    const base = lanservice.getBase()
    if (!base) {
      this.setState({ status: 'none', baseText: '', ledgerCount: 0, syncing: false })
      return Promise.resolve()
    }
    this.setState({ status: 'checking', baseText: base })
    return this.syncLedger()
  },

  syncLedger() {
    const that = this
    this.setState({ syncing: true })
    return ledger.sync({}).then(function (snap) {
      that.setState({ status: 'ok', ledgerCount: snap.total, syncedAt: Date.now(), syncing: false })
    }).catch(function () {
      that.setState({ status: 'fail', ledgerCount: 0, syncing: false })
    })
  },

  requireReady() {
    if (this.data.ready) return true
    toast('还没连上电脑，先点顶部状态条去连接')
    return false
  },

  /** 队列每次变化：刷新核对卡片、统计与退出保护 */
  applyQueue(items) {
    this.setData({
      items: photoview.toCards(items),
      summary: photoview.summary(items),
      sendCount: photoview.toDrafts(items).length
    })
    this.guardUnload(items.length)
  },

  guardUnload(count) {
    if (count > 0) {
      if (this.unloadGuard === count) return
      this.unloadGuard = count
      if (typeof wx.enableAlertBeforeUnload === 'function') {
        wx.enableAlertBeforeUnload({ message: '还有 ' + count + ' 张照片没发到台账，离开后会丢失。' })
      }
      return
    }
    if (!this.unloadGuard) return
    this.unloadGuard = 0
    if (typeof wx.disableAlertBeforeUnload === 'function') wx.disableAlertBeforeUnload({})
  },

  onRetry(e) {
    if (!this.queue.retry(e.currentTarget.dataset.id)) toast('这张现在不能重试')
  },

  onRemove(e) {
    const id = e.currentTarget.dataset.id
    const that = this
    wx.showModal({
      title: '移除这张照片？',
      content: '这张照片和识别结果会从本批里去掉。',
      confirmText: '移除',
      confirmColor: '#b42318',
      success: function (res) {
        if (res.confirm) that.queue.remove(id)
      }
    })
  },

  noop() {}
}

Object.assign(page, cameraSide, sendSide)
Page(page)
