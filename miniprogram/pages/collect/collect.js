/**
 * 收票页：扫码 / 选文件 → 内存草稿 → 查重 → 发送到电脑台账。
 *
 * 小程序不落本地台账，所以每一步都是「当场发送」：
 * 发送失败或用户取消，这批草稿就丢了，需要重新扫。
 * 这是刻意取舍——只保留一份权威数据，避免两端对账。
 */

const collect = require('../../utils/collect')
const scanbatch = require('../../utils/scanbatch')
const invoicesend = require('../../utils/invoicesend')
const ledger = require('../../utils/ledger')
const lanservice = require('../../utils/lanservice')
const hint = require('../../utils/connect-hint')

Page({
  data: {
    // 状态只认「台账同步有没有成功」，存过地址不等于连上了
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
    sending: false,
    // 上一次发送的结果留一行在页面上：弹窗点掉之后就再没有"我到底发了几张"的痕迹
    lastSent: '',
    // 重复票清单：勾选哪些才发
    dupPanel: false,
    dupList: [],
    dupCount: 0
  },

  onShow() {
    // 重复票要不要发由本页画清单来问，utils 只负责把决定问出去
    invoicesend.setDuplicateChooser(this.chooseDuplicates.bind(this))
    this.refresh()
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
    // 同步台账就是最好的探活：这次请求成功才敢说「已连接」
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

  /** 需要电脑的操作统一先看 ready，别让用户扫完码才发现发不出去 */
  requireReady() {
    if (this.data.ready) return true
    wx.showToast({ title: '还没连上电脑，先点顶部状态条去连接', icon: 'none', duration: 2500 })
    return false
  },

  onScan() {
    if (!this.requireReady()) return
    const that = this
    collect.scanDrafts().then(function (r) {
      // 点「结束发送」和点 × 都走这里。一张都没收下也得说一声，
      // 否则用户点了按钮什么都没发生，会以为卡死了。
      if (!r.drafts.length) {
        return wx.showToast({ title: '没有扫到发票，未发送', icon: 'none', duration: 2000 })
      }
      that.send(r.drafts)
    })
  },

  onBatchScan() {
    if (!this.requireReady()) return
    const that = this
    scanbatch.notice().then(function (go) {
      if (!go) return
      return scanbatch.scanBatch().then(function (r) { that.finishBatch(r) })
    })
  },

  finishBatch(r) {
    if (!r.drafts.length) {
      const tip = r.duplicates ? '扫到的 ' + r.duplicates + ' 张都与已有票重复，已跳过' : '没有扫到发票'
      return wx.showToast({ title: tip, icon: 'none', duration: 2500 })
    }
    // 扫完直接发。中间再塞一个"确定"只会让人怀疑到底发没发出去，
    // 状态交给发送遮罩和结果弹窗说。
    this.send(r.drafts)
  },

  onImport() {
    if (!this.requireReady()) return
    const that = this
    collect.fileDrafts().then(function (r) {
      if (!r.ok) return wx.showToast({ title: r.message, icon: 'none', duration: 2500 })
      const drafts = r.results.filter(okDraft).map(toDraft)
      if (!drafts.length) {
        const failed = r.results.length
        return wx.showToast({
          title: failed ? failed + ' 个文件都没解析出号码' : '没有可发送的内容',
          icon: 'none',
          duration: 2500
        })
      }
      const skipped = r.results.length - drafts.length
      wx.showModal({
        title: '导入完成',
        content: '解析出 ' + drafts.length + ' 张' + (skipped ? '，跳过 ' + skipped + ' 个无号码文件' : '') + '。',
        showCancel: false,
        success: function () { that.send(drafts) }
      })
    })
  },

  /**
   * 重复票清单：把「发不发」交回给用户，默认一张都不勾。
   * 程序不替人决定要不要往台账里塞重复票，只负责把票摆出来。
   */
  chooseDuplicates(matches) {
    const that = this
    const list = Object.keys(matches).map(function (number) {
      const item = matches[number] || {}
      return {
        number: number,
        total: item.total || '',
        date: item.issue_date || '',
        checked: false
      }
    })
    // 选票期间不该挂着"正在发送"的遮罩，会挡住清单
    this.setData({ sending: false, dupPanel: true })
    this.applyDupList(list)

    return new Promise(function (resolve) {
      that.dupResolve = resolve
    })
  },

  onDupToggle(e) {
    const index = e.currentTarget.dataset.index
    const list = this.data.dupList.slice()
    list[index] = Object.assign({}, list[index], { checked: !list[index].checked })
    this.applyDupList(list)
  },

  onDupAll() {
    const all = this.data.dupList.every(function (item) { return item.checked })
    this.applyDupList(this.data.dupList.map(function (item) {
      return Object.assign({}, item, { checked: !all })
    }))
  },

  /** 勾了的号码交出去，没勾的跳过 */
  onDupConfirm() {
    // 按钮此时是灰的，但灰button点了没反应会让人以为卡住，得说一句下一步该干嘛
    if (!this.data.dupCount) {
      return wx.showToast({ title: '还没勾选，全部不发请点「全部跳过」', icon: 'none', duration: 2200 })
    }
    const numbers = this.data.dupList
      .filter(function (item) { return item.checked })
      .map(function (item) { return item.number })
    this.closeDuplicates(numbers, true)
  },

  onDupSkip() {
    this.closeDuplicates([], false)
  },

  closeDuplicates(numbers, sending) {
    const resolve = this.dupResolve
    this.dupResolve = null
    this.applyDupList([])
    this.setData({ dupPanel: false, sending: sending })
    if (resolve) resolve(numbers)
  },

  applyDupList(list) {
    this.setData({
      dupList: list,
      dupCount: list.filter(function (item) { return item.checked }).length
    })
  },

  /** 统一出口：没连电脑就先提示，连上后走查重 → 发送 → 重新同步 */
  send(drafts) {
    if (!drafts || !drafts.length) {
      return wx.showToast({ title: '没有可发送的内容', icon: 'none' })
    }
    if (!lanservice.getBase()) {
      return wx.showToast({ title: '请先到「设置」连接电脑', icon: 'none', duration: 2500 })
    }
    if (this.data.sending) return
    this.setData({ sending: true })

    const that = this
    invoicesend.send(drafts).then(function (summary) {
      that.setData({ sending: false })
      if (summary.error) {
        return wx.showModal({
          title: '发送失败',
          content: summary.error + '\n\n这批发票未保存，需要重新扫。',
          showCancel: false
        })
      }
      if (summary.cancelled) return
      that.showSentResult(summary)
    })
  },

  /** 发送成功提示：批次号只用来给「查看这批票」收敛列表，不写进文案 */
  showSentResult(summary) {
    const that = this

    // 一张都没进电脑时不装成"已发送"——那等于告诉用户成功，实际什么都没发生
    if (!summary.sent) {
      const why = summary.skipped
        ? '这 ' + summary.skipped + ' 张发票在电脑台账里已经有了，全部跳过。'
        : '没有可发送的发票。'
      return wx.showModal({
        title: '没有发送到电脑',
        content: why,
        showCancel: false,
        success: function () { that.syncLedger() }
      })
    }

    that.setData({ lastSent: '上次发送：' + summary.sent + ' 张 · ' + clock() })

    const tip = '成功发送 ' + summary.sent + ' 张' +
      (summary.skipped ? '\n跳过重复 ' + summary.skipped + ' 张' : '') +
      (summary.left ? '\n未发送 ' + summary.left + ' 张（单次上限 200 张）' : '') +
      '\n电脑台账会把报销人为空的标成待补录。'

    const modal = {
      title: '已发送到电脑台账',
      content: tip,
      success: function (res) {
        that.syncLedger()
        if (!res.confirm || !summary.batch) return
        const app = typeof getApp === 'function' ? getApp() : null
        if (app && app.globalData) app.globalData.pendingBatch = summary.batch
        wx.switchTab({ url: '/pages/list/list' })
      }
    }
    if (summary.batch) {
      modal.confirmText = '查看这批票'
      modal.cancelText = '稍后'
    } else {
      modal.showCancel = false
    }
    wx.showModal(modal)
  },

  onTransfer() {
    if (!this.requireReady()) return
    wx.switchTab({ url: '/pages/transfer/transfer' })
  },

  /** 发送遮罩上兜住滑动手势，别让底下的页面跟着滚 */
  noop() {},

  onSettings() {
    wx.switchTab({ url: '/pages/settings/settings' })
  }
})

function okDraft(r) { return r.ok }

function toDraft(r) { return r.draft }

/** 手机本地时间就够了；北京时区那套是给桌面端台账用的 */
function clock() {
  const now = new Date()
  return pad(now.getHours()) + ':' + pad(now.getMinutes())
}

function pad(value) {
  return value < 10 ? '0' + value : String(value)
}
