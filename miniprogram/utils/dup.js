/**
 * 重复票清单的数据映射：电脑端查重返回的 { 号码: 信息 } → 面板 items。
 * 收票页与拍照核对页共用，保证两处摆出来的清单长得一样。
 */

function toPanelItems(matches) {
  return Object.keys(matches || {}).map(function (number) {
    const item = matches[number] || {}
    return {
      number: number,
      total: item.total || '',
      date: item.issue_date || '',
      checked: false
    }
  })
}

module.exports = { toPanelItems: toPanelItems }
