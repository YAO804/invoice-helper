/**
 * 重复票清单面板：收票页与拍照核对页共用。
 *
 * 把「发不发」交回给用户：默认一张不勾，勾了的号码通过 confirm 事件交出去，
 * 全部跳过通过 skip 事件通知父页面。组件只管勾选，不碰发送逻辑。
 * 没勾就点发送要给下一步提示，灰按钮点了没反应会让人以为卡住。
 */

Component({
  properties: {
    visible: { type: Boolean, value: false, observer: 'reset' },
    items: { type: Array, value: [], observer: 'reset' }
  },

  data: {
    list: [],
    count: 0
  },

  methods: {
    reset() {
      const list = (this.data.items || []).map(function (item) {
        return { number: item.number, total: item.total || '', date: item.date || '', checked: false }
      })
      this.setData({ list: list, count: 0 })
    },

    applyList(list) {
      this.setData({
        list: list,
        count: list.filter(function (item) { return item.checked }).length
      })
    },

    onToggle(e) {
      const index = e.currentTarget.dataset.index
      const list = this.data.list.slice()
      list[index] = Object.assign({}, list[index], { checked: !list[index].checked })
      this.applyList(list)
    },

    onSelectAll() {
      const all = this.data.list.length > 0 && this.data.list.every(function (item) { return item.checked })
      this.applyList(this.data.list.map(function (item) {
        return Object.assign({}, item, { checked: !all })
      }))
    },

    onConfirm() {
      if (!this.data.count) {
        return wx.showToast({ title: '还没勾选，全部不发请点「全部跳过」', icon: 'none', duration: 2200 })
      }
      const numbers = this.data.list
        .filter(function (item) { return item.checked })
        .map(function (item) { return item.number })
      this.triggerEvent('confirm', { numbers: numbers })
    },

    onSkip() {
      this.triggerEvent('skip')
    },

    noop() {}
  }
})
