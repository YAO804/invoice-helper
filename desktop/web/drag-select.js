/**
 * 列表行拖拽勾选。
 *
 * 按住左键从某行往下（或往上）拖，划过的行一起勾上；起始行本来就勾着的话，
 * 整片变成取消——跟 Excel 拖选、相册批量选图的习惯一致。
 *
 * 只改 checkbox 的 checked，不碰选中集合：集合由页面从 DOM 重建（onPaint），
 * 免得"DOM 一个状态、Set 一个状态"两处各存一份，早晚对不上。
 *
 * 拖出区间再拖回来时，区间外的行要退回拖拽开始前的样子，而不是一律取消，
 * 所以 mousedown 时先拍一张全量快照。
 */

/** 这些元素上的按下属于它们自己的交互，不能被拖拽吃掉 */
const DRAG_SKIP = 'input, button, a, select, textarea, [contenteditable="true"]'

function bindDragSelect(options) {
  const opts = options || {}
  const bodyId = opts.bodyId || 'invoiceBody'
  const boxClass = opts.boxClass || 'invoice-check'
  const onPaint = typeof opts.onPaint === 'function' ? opts.onPaint : function () {}

  let drag = null

  function body() {
    return $(bodyId)
  }

  function rows() {
    const node = body()
    return node ? Array.from(node.querySelectorAll('tr')) : []
  }

  function boxOf(row) {
    return row ? row.querySelector('.' + boxClass) : null
  }

  /** 鼠标落在哪一行；落在表格外返回 -1，此时保持上一次的区间 */
  function indexOf(target) {
    if (!target || typeof target.closest !== 'function') return -1
    const row = target.closest('tr')
    if (!row) return -1
    const list = rows()
    return list.indexOf(row)
  }

  function paint(to) {
    const list = rows()
    if (!list.length) return
    const index = Math.max(0, Math.min(to, list.length - 1))
    const lo = Math.min(drag.from, index)
    const hi = Math.max(drag.from, index)

    list.forEach(function (row, i) {
      const box = boxOf(row)
      if (!box) return
      const inside = i >= lo && i <= hi
      const want = inside ? drag.target : drag.snapshot[i]
      if (box.checked !== want) box.checked = want
      row.classList.toggle('drag-hit', inside)
    })
    onPaint()
  }

  function stop() {
    if (!drag) return
    drag = null
    rows().forEach(function (row) { row.classList.remove('drag-hit') })
    document.body.classList.remove('drag-selecting')
  }

  document.addEventListener('mousedown', function (event) {
    if (event.button !== 0) return
    if (!event.target || typeof event.target.closest !== 'function') return
    if (!event.target.closest('#' + bodyId)) return
    if (event.target.closest(DRAG_SKIP)) return

    const from = indexOf(event.target)
    if (from < 0) return
    const list = rows()
    const startBox = boxOf(list[from])
    if (!startBox) return

    drag = {
      from: from,
      // 起点没勾就整片勾上，起点已勾就整片取消
      target: !startBox.checked,
      snapshot: list.map(function (row) {
        const box = boxOf(row)
        return box ? box.checked : false
      })
    }
    document.body.classList.add('drag-selecting')
    // 不拦的话浏览器会顺手把整片文字选上，松开时一片蓝
    event.preventDefault()
    paint(from)
  })

  document.addEventListener('mousemove', function (event) {
    if (!drag) return
    const to = indexOf(event.target)
    if (to >= 0) paint(to)
  })

  document.addEventListener('mouseup', function () {
    if (!drag) return
    stop()
  })

  // 窗口失焦（比如拖到浏览器外松手）收不到 mouseup，兜一下免得卡在拖拽态
  window.addEventListener('blur', stop)
}
