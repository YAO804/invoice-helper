/**
 * 拍照识别页 · 核对发送侧：把识别完成的票发到电脑台账，重复票走共用面板。
 *
 * 以对象形式导出，由页面壳 Object.assign 混入 Page；方法里的 this 仍是页面实例。
 */

const photoview = require('../../utils/photoview')
const invoicesend = require('../../utils/invoicesend')
const lanservice = require('../../utils/lanservice')
const dup = require('../../utils/dup')

function toast(title) {
  wx.showToast({ title: title, icon: 'none', duration: 2500 })
}

module.exports = {
  chooseDuplicates(matches) {
    const that = this
    this.setData({ sending: false, dupPanel: true, dupItems: dup.toPanelItems(matches) })
    return new Promise(function (resolve) { that.dupResolve = resolve })
  },

  onDupConfirm(e) {
    this.closeDuplicates((e && e.detail && e.detail.numbers) || [], true)
  },

  onDupSkip() {
    this.closeDuplicates([], false)
  },

  closeDuplicates(numbers, sending) {
    const resolve = this.dupResolve
    this.dupResolve = null
    this.setData({ dupPanel: false, sending: sending, dupItems: [] })
    if (resolve) resolve(numbers)
  },

  onSend() {
    if (this.data.sending) return
    const drafts = photoview.toDrafts(this.queue.items())
    if (!drafts.length) return toast('还没有识别完成、可发送的发票')
    if (!lanservice.getBase()) return toast('请先到「设置」连接电脑')
    this.setData({ sending: true })
    const that = this
    invoicesend.send(drafts).then(function (summary) {
      that.setData({ sending: false })
      if (summary.error) {
        return wx.showModal({
          title: '发送失败',
          content: summary.error + '\n\n这批票还在，可以再点一次发送。',
          showCancel: false
        })
      }
      if (summary.cancelled) return
      that.afterSent(summary)
    })
  },

  afterSent(summary) {
    // 可发送项都已有结论（发了或用户选择跳过），从本批移走，避免重复发
    const ids = this.queue.items()
      .filter(photoview.canSend)
      .map(function (item) { return item.localId })
    if (ids.length) this.queue.removeMany(ids)
    this.syncLedger()

    const sent = summary.sent || 0
    const skipped = summary.skipped || 0
    if (!sent) {
      return wx.showModal({
        title: '没有发送到电脑',
        content: '这 ' + skipped + ' 张发票在电脑台账里已经有了，已按你的选择跳过。',
        showCancel: false
      })
    }
    const modal = {
      title: '已发送到电脑台账',
      content: '成功发送 ' + sent + ' 张' +
        (skipped ? '\n按你的选择跳过重复 ' + skipped + ' 张' : '') +
        '\n电脑台账会把报销人为空的标成待补录。',
      success: function (res) {
        if (!res.confirm || !summary.batch) return
        const app = typeof getApp === 'function' ? getApp() : null
        if (app && app.globalData) app.globalData.pendingBatch = summary.batch
        wx.switchTab({ url: '/pages/list/list' })
      }
    }
    if (summary.batch) {
      modal.confirmText = '查看这批票'
      modal.cancelText = '留在此页'
    } else {
      modal.showCancel = false
    }
    wx.showModal(modal)
  }
}
