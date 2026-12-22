/**
 * 发票台账列显示偏好。
 *
 * 列清单顺序即台账从左到右的顺序；「选择框」和「操作」两列固定显示，不参与开关。
 * 偏好保存在浏览器 localStorage：勾选立即生效并写入，下次打开（含刷新/重开网页）沿用。
 * localStorage 被禁用（隐私模式）时静默退回默认全显，不影响台账主流程。
 */

const INVOICE_COLUMNS = [
  { key: 'number', label: '发票号码', width: 160 },
  { key: 'code', label: '发票代码', width: 110 },
  { key: 'kind', label: '票种', width: 115 },
  { key: 'issue_date', label: '开票日期', width: 96 },
  { key: 'total', label: '价税合计', width: 86 },
  { key: 'buyer_name', label: '购买方名称', width: 170 },
  { key: 'buyer_tax_no', label: '购买方税号', width: 155 },
  { key: 'seller_name', label: '销售方名称', width: 170 },
  { key: 'seller_tax_no', label: '销售方税号', width: 155 },
  { key: 'reimburser', label: '报销人', width: 88 },
  { key: 'created_at', label: '录入时间', width: 92 }
]

const INVOICE_COLUMNS_KEY = 'ih_invoice_columns'
// 固定列宽度：勾选框 34px + 操作 106px，与 style.css 中的列宽保持一致
const INVOICE_FIXED_COLUMNS_WIDTH = 34 + 106

let visibleInvoiceColumnKeys = null

function invoiceColumnStorage() {
  try {
    return window.localStorage || null
  } catch (error) {
    return null // 隐私模式下访问 localStorage 会抛错，退回默认列
  }
}

function defaultInvoiceColumnKeys() {
  return new Set(INVOICE_COLUMNS.map((column) => column.key))
}

function loadInvoiceColumnKeys() {
  const all = defaultInvoiceColumnKeys()
  const store = invoiceColumnStorage()
  if (!store) return all
  try {
    const raw = store.getItem(INVOICE_COLUMNS_KEY)
    if (!raw) return all
    const saved = JSON.parse(raw)
    if (!Array.isArray(saved)) return all
    const known = new Set(INVOICE_COLUMNS.map((column) => column.key))
    const picked = saved.filter((key) => known.has(key))
    // 空数组视为无效（至少保留一列），避免界面变成只剩勾选框和操作
    return picked.length ? new Set(picked) : all
  } catch (error) {
    return all
  }
}

function currentInvoiceColumnKeys() {
  if (!visibleInvoiceColumnKeys) visibleInvoiceColumnKeys = loadInvoiceColumnKeys()
  return visibleInvoiceColumnKeys
}

function invoiceColumnVisible(key) {
  return currentInvoiceColumnKeys().has(key)
}

function saveInvoiceColumnKeys() {
  const store = invoiceColumnStorage()
  if (!store) return
  const visible = currentInvoiceColumnKeys()
  const ordered = INVOICE_COLUMNS.map((column) => column.key)
    .filter((key) => visible.has(key))
  try {
    store.setItem(INVOICE_COLUMNS_KEY, JSON.stringify(ordered))
  } catch (error) {
    // 存不进去只影响下次打开，当前这次仍按选择显示
  }
}

/** 根据当前可见列渲染勾选面板（只建一次 DOM，之后 apply 只改 checked/显隐） */
function renderInvoiceColumnToggles() {
  const box = $('invoiceColumnToggles')
  if (!box) return
  const visible = currentInvoiceColumnKeys()
  box.innerHTML = INVOICE_COLUMNS.map((column) =>
    `<label><input type="checkbox" class="invoice-column-toggle" data-column-key="${column.key}"${visible.has(column.key) ? ' checked' : ''}> ${esc(column.label)}</label>`
  ).join('')
}

/** 把可见列应用到表头、表体与表格最小宽度上；同时同步面板勾选状态 */
function applyInvoiceColumnVisibility() {
  const visible = currentInvoiceColumnKeys()
  const hidden = INVOICE_COLUMNS.filter((column) => !visible.has(column.key))

  if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
    document.querySelectorAll('.invoice-table [data-col]').forEach((node) => {
      node.classList.toggle('is-hidden', !visible.has(node.dataset.col))
    })
    document.querySelectorAll('.invoice-column-toggle').forEach((box) => {
      box.checked = visible.has(box.dataset.columnKey)
    })
  }

  const width = INVOICE_FIXED_COLUMNS_WIDTH +
    INVOICE_COLUMNS.reduce((sum, column) => sum + (visible.has(column.key) ? column.width : 0), 0)
  const table = typeof document !== 'undefined' && typeof document.querySelector === 'function'
    ? document.querySelector('.invoice-table')
    : null
  if (table && table.style) table.style.minWidth = width + 'px'

  const count = $('invoiceHiddenColumnCount')
  if (count) {
    count.textContent = String(hidden.length)
    count.hidden = hidden.length === 0
  }
  const button = $('invoiceColumnsBtn')
  if (button) {
    button.title = hidden.length
      ? '已隐藏 ' + hidden.length + ' 列，点击选择要显示的列'
      : '选择台账里显示哪些列'
  }
}

/** 勾选/取消一列；返回是否生效。至少保留一列数据列，避免整张表只剩勾选框与操作 */
function setInvoiceColumnVisible(key, on) {
  const keyKnown = INVOICE_COLUMNS.some((column) => column.key === key)
  if (!keyKnown) return false
  const visible = currentInvoiceColumnKeys()
  if (!on && visible.size <= 1 && visible.has(key)) {
    if (typeof showToast === 'function') showToast('至少保留一列')
    applyInvoiceColumnVisibility()
    return false
  }
  if (on) visible.add(key)
  else visible.delete(key)
  saveInvoiceColumnKeys()
  applyInvoiceColumnVisibility()
  return true
}

function resetInvoiceColumnVisibility() {
  visibleInvoiceColumnKeys = defaultInvoiceColumnKeys()
  saveInvoiceColumnKeys()
  applyInvoiceColumnVisibility()
}

function toggleInvoiceColumnsPanel() {
  const panel = $('invoiceColumnsPanel')
  if (!panel) return
  const open = panel.hidden
  panel.hidden = !open
  const button = $('invoiceColumnsBtn')
  if (button) button.setAttribute('aria-expanded', String(open))
}

function initInvoiceColumnControls() {
  renderInvoiceColumnToggles()
  applyInvoiceColumnVisibility()
}
