/**
 * 表格拖拽勾选回归。
 *
 * 交互照 Excel 的拖选：按住左键从一行划到另一行，区间内一起勾上；
 * 起始行本来就勾着的话整片取消。这里用一棵最小 DOM 树跑真实的事件流，
 * 不碰浏览器。
 *
 *   node test/desktop/drag-select.test.js
 */

const fs = require('fs')
const path = require('path')
const vm = require('vm')

const WEB = path.join(__dirname, '../../desktop/web')

let failCount = 0
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) failCount++
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name +
    (ok ? '' : '\n      期望 ' + JSON.stringify(expected) + '\n      实际 ' + JSON.stringify(actual)))
}

/* ---------- 最小 DOM ---------- */

function matches(el, selector) {
  return selector.split(',').some((part) => {
    const s = part.trim()
    if (s.startsWith('#')) return el.id === s.slice(1)
    if (s.startsWith('.')) return el.classList.contains(s.slice(1))
    if (s === '[contenteditable="true"]') return el.dataset.contenteditable === 'true'
    return el.tagName === s.toUpperCase()
  })
}

function make(tag, attrs) {
  const a = attrs || {}
  const el = {
    tagName: tag.toUpperCase(),
    parentNode: null,
    childNodes: [],
    id: a.id || '',
    dataset: a.dataset || {},
    checked: !!a.checked,
    _classes: String(a.className || '').split(' ').filter(Boolean),
    append(child) {
      child.parentNode = el
      el.childNodes.push(child)
      return child
    }
  }
  el.classList = {
    add(c) { if (!el._classes.includes(c)) el._classes.push(c) },
    remove(c) { el._classes = el._classes.filter((x) => x !== c) },
    toggle(c, on) {
      const want = on === undefined ? !el._classes.includes(c) : !!on
      if (want) el.classList.add(c)
      else el.classList.remove(c)
    },
    contains(c) { return el._classes.includes(c) }
  }
  Object.defineProperty(el, 'className', { get() { return el._classes.join(' ') } })
  el.matches = (sel) => matches(el, sel)
  el.closest = (sel) => {
    let node = el
    while (node) {
      if (node.matches && node.matches(sel)) return node
      node = node.parentNode
    }
    return null
  }
  el.querySelectorAll = (sel) => {
    const out = []
    ;(function walk(node) {
      node.childNodes.forEach((child) => {
        if (child.matches && child.matches(sel)) out.push(child)
        if (child.childNodes) walk(child)
      })
    })(el)
    return out
  }
  el.querySelector = (sel) => el.querySelectorAll(sel)[0] || null
  return el
}

const elements = {}
const handlers = {}
const body = make('body')

global.$ = (id) => elements[id] || null
global.document = {
  getElementById: global.$,
  addEventListener(type, fn) { (handlers[type] || (handlers[type] = [])).push(fn) },
  querySelectorAll() { return [] },
  body
}
const windowHandlers = {}
global.window = {
  addEventListener(type, fn) { (windowHandlers[type] || (windowHandlers[type] = [])).push(fn) }
}

vm.runInThisContext(fs.readFileSync(path.join(WEB, 'drag-select.js'), 'utf8'), { filename: 'drag-select.js' })

let paints = 0
bindDragSelect({ onPaint() { paints++ } })

/* ---------- 造一张 5 行的表 ---------- */

const tbody = make('tbody', { id: 'invoiceBody' })
elements.invoiceBody = tbody
const boxes = []
for (let i = 1; i <= 5; i++) {
  const tr = make('tr')
  const td = make('td')
  const box = make('input', { className: 'invoice-check', dataset: { id: String(i) } })
  td.append(box)
  tr.append(td)
  tbody.append(tr)
  boxes.push(box)
}

const cells = tbody.childNodes.map((tr) => tr.childNodes[0])

function fire(type, target) {
  ;(handlers[type] || []).forEach((fn) => fn({
    button: 0,
    target,
    preventDefault() {}
  }))
}

function drag(fromIndex, toIndex) {
  fire('mousedown', cells[fromIndex])
  fire('mousemove', cells[toIndex])
  fire('mouseup', cells[toIndex])
}

function state() {
  return boxes.map((box) => box.checked)
}

function reset() {
  boxes.forEach((box) => { box.checked = false })
  paints = 0
}

console.log('--- 往下拖：区间一起勾上 ---')
reset()
drag(0, 2)
check('前三行勾上', state(), [true, true, true, false, false])
check('每次划动都通知页面重算', paints > 0, true)

console.log('\n--- 往上拖：方向不影响结果 ---')
reset()
drag(4, 2)
check('后三行勾上', state(), [false, false, true, true, true])

console.log('\n--- 起始行已勾：整片取消 ---')
reset()
drag(0, 2)
check('先勾上前三行', state(), [true, true, true, false, false])
drag(1, 3)
check('从第 2 行拖到第 4 行全取消', state(), [true, false, false, false, false])

console.log('\n--- 拖出去再拖回来：区间外恢复原状 ---')
reset()
// 起始就勾着 1、3、5，从第 1 行拖到底（目标是取消），再缩回第 2 行
boxes[0].checked = true
boxes[2].checked = true
boxes[4].checked = true
fire('mousedown', cells[0])
fire('mousemove', cells[4])
check('拖到底时全取消', state(), [false, false, false, false, false])
fire('mousemove', cells[1])
check('缩回第 2 行：1、2 取消，3、5 退回原样', state(), [false, false, true, false, true])
fire('mouseup', cells[1])

console.log('\n--- 拖拽时的视觉标记 ---')
reset()
fire('mousedown', cells[0])
fire('mousemove', cells[2])
check('划过三行带 drag-hit', tbody.childNodes.slice(0, 3).map((tr) => tr.classList.contains('drag-hit')), [true, true, true])
check('拖拽期间禁掉文字选择', body.classList.contains('drag-selecting'), true)
fire('mouseup', cells[2])
check('松手后标记清干净', tbody.childNodes.some((tr) => tr.classList.contains('drag-hit')), false)
check('松手后恢复文字选择', body.classList.contains('drag-selecting'), false)

console.log('\n--- 点勾选框本身不触发拖拽 ---')
reset()
fire('mousedown', boxes[0])
fire('mousemove', cells[3])
check('一个都没被拖上', state(), [false, false, false, false, false])
fire('mouseup', boxes[0])

console.log('\n--- 拖到表格外：保持上一次区间 ---')
reset()
fire('mousedown', cells[0])
fire('mousemove', cells[1])
fire('mousemove', body)   // 鼠标离开表格
check('区间停在第二行', state(), [true, true, false, false, false])
fire('mouseup', body)

console.log('\n--- 窗口失焦要收尾，别卡在拖拽态 ---')
reset()
fire('mousedown', cells[0])
check('已进入拖拽态', body.classList.contains('drag-selecting'), true)
;(windowHandlers.blur || []).forEach((fn) => fn())
check('失焦后清掉拖拽态', body.classList.contains('drag-selecting'), false)

console.log('\n' + (failCount === 0 ? '全部通过' : failCount + ' 项失败'))
process.exit(failCount === 0 ? 0 : 1)
