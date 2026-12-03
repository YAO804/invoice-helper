const lanservice = require('./lanservice')
const draft = require('./draft')

const MAX_SEND = 200

// 重复票「发不发」由用户逐张决定，选择界面归页面（清单勾选），
// 这里只负责把决定问出去，不替用户预设答案。
let duplicateChooser = null

function setDuplicateChooser(fn) {
  duplicateChooser = typeof fn === 'function' ? fn : null
}

/**
 * 问用户要发送哪几张重复票，返回号码数组。
 *
 * 没注入选择器（或选择器出错）时一律不发：宁可让人重扫一次，
 * 也不能替用户把重复票悄悄塞进台账。
 */
function askDuplicates(matches) {
  if (!duplicateChooser) return Promise.resolve([])
  return Promise.resolve(duplicateChooser(matches)).then(function (chosen) {
    return Array.isArray(chosen) ? chosen : []
  }, function () {
    return []
  })
}

function confirmLimit(count) {
  return new Promise(function (resolve) {
    wx.showModal({
      title: '超出单次发送限制',
      content: '电脑端单次最多接收 ' + MAX_SEND + ' 张，本次共有 ' + count + ' 张。将只发送前 ' + MAX_SEND + ' 张，剩余 ' + (count - MAX_SEND) + ' 张不会发送。',
      confirmText: '发送前 ' + MAX_SEND + ' 张',
      cancelText: '取消',
      success: function (r) { resolve(!!r.confirm) },
      fail: function () { resolve(false) }
    })
  })
}

function postList(list, left) {
  return lanservice.sendInvoices(list).then(function (result) {
    return {
      sent: result.added || 0,
      skipped: 0,
      batch: result.batch || '',
      left: left
    }
  })
}

function sendChecked(invoices, left) {
  return lanservice.checkInvoices(invoices).then(function (result) {
    const matches = result.matches || {}
    if (!Object.keys(matches).length) return postList(invoices, left)

    return askDuplicates(matches).then(function (chosen) {
      const picked = {}
      chosen.forEach(function (number) { picked[number] = true })

      // 重复的只在用户勾了才发；没重复的照常发，不受影响
      const list = invoices.filter(function (invoice) {
        return !matches[invoice.number] || picked[invoice.number]
      })
      if (!list.length) {
        return { sent: 0, skipped: invoices.length, batch: '', left: left }
      }
      return postList(list, left).then(function (summary) {
        summary.skipped = invoices.length - list.length
        return summary
      })
    })
  }).catch(function (error) {
    return { sent: 0, skipped: 0, left: left, error: error.message || '发送失败' }
  })
}

/** 草稿数组 → 电脑端。返回 { sent, skipped, batch, left, error } */
function send(drafts) {
  const invoices = (drafts || []).map(draft.toInvoice).filter(function (invoice) {
    return !!invoice.number
  })
  if (!invoices.length) return Promise.resolve({ sent: 0, skipped: 0, batch: '', left: 0 })
  if (invoices.length <= MAX_SEND) return sendChecked(invoices, 0)

  return confirmLimit(invoices.length).then(function (go) {
    if (!go) return { sent: 0, skipped: 0, batch: '', left: 0, cancelled: true }
    return sendChecked(invoices.slice(0, MAX_SEND), invoices.length - MAX_SEND)
  })
}

module.exports = {
  MAX_SEND: MAX_SEND,
  send: send,
  setDuplicateChooser: setDuplicateChooser
}
