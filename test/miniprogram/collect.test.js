/**
 * collect.js 回归测试：模拟 wx API，不依赖微信环境。
 *
 * 重点是扫码流：连续扫、不弹窗、当场反馈、两层判重。
 * 判重来源是内存里的电脑台账镜像，用假 lanservice 喂数据，不碰真实存储。
 *
 *   node test/miniprogram/collect.test.js
 */

let failCount = 0
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) failCount++
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name +
    (ok ? '' : '\n      期望 ' + JSON.stringify(expected) + '\n      实际 ' + JSON.stringify(actual)))
}

/* ---------- 模拟微信环境（必须在 require 之前） ---------- */

const XML = `<?xml version="1.0" encoding="utf-8"?>
<EInvoice>
  <Header>
    <EIid>26932000001295659876</EIid>
    <InherentLabel><GeneralOrSpecialVAT><LabelCode>02</LabelCode><LabelName>普通发票</LabelName></GeneralOrSpecialVAT></InherentLabel>
  </Header>
  <EInvoiceData>
    <SellerInformation><SellerName>宁波顺渝餐饮管理有限公司</SellerName><SellerIdNum>91330205MACB4PTU91</SellerIdNum></SellerInformation>
    <BuyerInformation><BuyerName>姚未正（个人）</BuyerName></BuyerInformation>
    <BasicInformation><TotalAmWithoutTax>138.68</TotalAmWithoutTax><TotalTaxAm>8.32</TotalTaxAm><TotalTax-includedAmount>147.00</TotalTax-includedAmount></BasicInformation>
    <IssuItemInformation><ItemName>*生产生活服务*餐饮</ItemName><TaxRate>0.06</TaxRate><Amount>138.68</Amount><ComTaxAm>8.32</ComTaxAm><TotaltaxIncludedAmount>147.00</TotaltaxIncludedAmount></IssuItemInformation>
  </EInvoiceData>
  <TaxSupervisionInfo><InvoiceNumber>26932000001295659876</InvoiceNumber><IssueTime>2026-08-02</IssueTime></TaxSupervisionInfo>
  <TaxBureauSignature><SignatureValue>MIIB</SignatureValue></TaxBureauSignature>
</EInvoice>`

const files = { '/tmp/src.xml': XML }

function fakeFs() {
  return {
    readFileSync(p) {
      if (files[p] === undefined) throw new Error('ENOENT ' + p)
      return files[p]
    }
  }
}

const RAW_A = '01,31,,26932000001877489821,10500.00,20261110,,277D'
const RAW_B = '01,31,,26932000001295659876,147.00,20260802,,277D'
const NO_A = '26932000001877489821'

// 扫码队列：耗尽即视为用户点了左上角 ×
let scanQueue = []
let chooseResult = { tempFiles: [] }
let modalCount = 0
const toasts = []

global.wx = {
  env: { USER_DATA_PATH: '/usr' },
  getFileSystemManager: fakeFs,
  scanCode(o) {
    const next = scanQueue.length ? scanQueue.shift() : { cancel: true }
    if (next.cancel) return o.fail && o.fail({ errMsg: 'scanCode:fail cancel' })
    if (next.err) return o.fail && o.fail({ errMsg: next.err })
    o.success && o.success(next)
  },
  chooseMessageFile(o) { o.success && o.success(chooseResult) },
  showModal(o) { modalCount++; o.success && o.success({ confirm: false }) },
  showToast(o) { toasts.push(o.title) },
  vibrateShort() {},
  getStorageSync() { return undefined },
  setStorageSync() {}
}

const collect = require('../../miniprogram/utils/collect')
const ledger = require('../../miniprogram/utils/ledger')

let remoteItems = []
ledger.setEnv({
  lanservice: {
    fetchInvoices() {
      return Promise.resolve({
        items: remoteItems,
        duplicates: [],
        total: remoteItems.length,
        duplicate_groups: 0,
        need_fill: 0
      })
    }
  }
})

function scan(items) {
  scanQueue = items.slice()
  toasts.length = 0
  return collect.scanDrafts()
}

async function main() {
  console.log('--- 纯函数 ---')
  check('扩展名', collect.extOf('a.b.XML'), 'xml')
  check('无扩展名', collect.extOf('README'), '')

  console.log('\n--- 扫码草稿（S1 真实样本）---')
  scanQueue = [{ result: RAW_A }]
  let r = await collect.scanDraft()
  check('扫码成功', r.ok, true)
  check('草稿发票号码', r.draft.number, NO_A)
  check('草稿金额（分）', r.draft.total_cent, 1050000)
  check('草稿开票日期带横线', r.draft.issue_date, '2026-11-10')
  check('草稿来源', r.draft.source, 'qr')
  check('草稿提示报销人待补', r.draft.note.indexOf('报销人待补录') > 0, true)

  scanQueue = [{ result: 'https://example.com/invoice?v=1' }]
  r = await collect.scanDraft()
  check('链接型二维码不自动解析', r.ok, false)

  scanQueue = [{ result: '随便一段文字' }]
  r = await collect.scanDraft()
  check('无法识别的二维码', r.ok, false)
  check('给出可读原因', r.message.indexOf('无法识别') >= 0, true)

  console.log('\n--- 文件导入：XML ---')
  chooseResult = { tempFiles: [{ name: 'dzfp.xml', path: '/tmp/src.xml', size: 4304 }] }
  r = await collect.fileDraft()
  check('XML 导入成功', r.ok, true)
  check('报销人默认为空待补录', r.draft.reimburser, '')
  check('自动填金额（分）', r.draft.total_cent, 14700)
  check('来源为 xml', r.draft.source, 'xml')
  check('票种取标签', r.draft.kind, '普通发票')
  check('XML 有独立提示', r.draft.hint.indexOf('自动填全') > 0, true)
  check('不遗留原件字段', r.draft.files, undefined)
  check('真实样本无勾稽异常', r.draft.anomaly, [])

  console.log('\n--- 文件导入：OFD / 不支持的格式 ---')
  chooseResult = { tempFiles: [{ name: '票.ofd', path: '/tmp/src.xml', size: 76327 }] }
  r = await collect.fileDraft()
  check('OFD 成功', r.ok, true)
  check('OFD 来源', r.draft.source, 'ofd')
  check('OFD 无号码待补', r.draft.number, '')
  check('OFD 提示去电脑端补字段', r.draft.note.indexOf('待补录') > 0, true)

  chooseResult = { tempFiles: [{ name: 'photo.jpg', path: '/tmp/src.xml', size: 100 }] }
  r = await collect.fileDraft()
  check('不支持的格式被拒', r.ok, false)
  check('给出扩展名提示', r.message.indexOf('jpg') > 0, true)

  console.log('\n--- 批量导入 ---')
  chooseResult = { tempFiles: [
    { name: 'a.xml', path: '/tmp/src.xml', size: 4304 },
    { name: 'b.ofd', path: '/tmp/src.xml', size: 100 },
    { name: 'c.jpg', path: '/tmp/src.xml', size: 50 }
  ] }
  r = await collect.fileDrafts()
  check('批量返回三条结果', r.results.length, 3)
  check('XML 成功', r.results[0].ok, true)
  check('OFD 成功', r.results[1].ok, true)
  check('单文件失败不影响其他', r.results[2].ok, false)

  console.log('\n--- 连续扫码：一张也不弹窗 ---')
  modalCount = 0
  r = await scan([{ result: RAW_A }, { result: RAW_B }])
  check('连扫两张', r.drafts.length, 2)
  check('第一张号码', r.drafts[0].number, NO_A)
  check('第二张金额（分）', r.drafts[1].total_cent, 14700)
  check('点 × 结束', r.cancelled, true)
  check('全程没弹过模态框', modalCount, 0)
  check('第一张顺带说清怎么结束', toasts[0], '已收 1 张，点 × 结束')
  check('之后只报进度', toasts[1], '已收 2 张')

  console.log('\n--- 本批次重复：只收一次，不打断 ---')
  let started = Date.now()
  r = await scan([{ result: RAW_A }, { result: RAW_A }, { result: RAW_B }])
  const elapsed = Date.now() - started
  check('同一张只收一次', r.drafts.length, 2)
  check('重复张数计数', r.skipped, 1)
  check('重复当场提示', toasts.indexOf('这张收过了，已跳过') >= 0, true)
  check('重复也不弹窗', modalCount, 0)
  // 只调 duration 没用：下一次扫码会立刻盖掉 toast，必须真的停一下
  check('重复提示停够了再继续扫，不是一闪而过', elapsed >= 1400, true)

  console.log('\n--- 电脑台账已有：照收，只提示 ---')
  remoteItems = [{ id: 1, number: NO_A, code: '', total: '105.00' }]
  await ledger.sync({})
  r = await scan([{ result: RAW_A }])
  check('台账重复照样收下，发不发留给清单', r.drafts.length, 1)
  check('台账重复张数计数', r.known, 1)
  check('提示里点明台账已有', toasts[0], '已收 1 张 · 台账已有')
  remoteItems = []
  await ledger.sync({})

  console.log('\n--- 点左上角 × 不是失败 ---')
  scanQueue = [{ cancel: true }]
  r = await collect.scanDraft()
  check('取消被单独标出来', r.cancelled, true)
  check('取消不套"扫码失败"', r.message, '已取消扫码')
  check('取消时 ok 为 false', r.ok, false)

  console.log('\n--- 一张没扫就退出 ---')
  modalCount = 0
  r = await scan([])
  check('没有草稿', r.drafts.length, 0)
  check('返回取消标记', r.cancelled, true)
  check('也不追问', modalCount, 0)

  console.log('\n--- 跳过无效二维码 ---')
  r = await scan([{ result: 'not-an-invoice' }, { result: RAW_A }])
  check('无效码被跳过，后面的照收', r.drafts.length, 1)
  check('提示不可识别', toasts.indexOf('无法识别的二维码内容') >= 0, true)
  check('仍以取消结束', r.cancelled, true)

  console.log('\n--- 相机失败中止 ---')
  r = await scan([{ err: 'scanCode:fail camera error' }])
  check('没有草稿', r.drafts.length, 0)
  check('不是用户取消', r.cancelled, false)
  check('提示真实错误', toasts[toasts.length - 1], '扫码失败：scanCode:fail camera error')

  console.log('\n' + (failCount === 0 ? '全部通过' : failCount + ' 项失败'))
  process.exit(failCount === 0 ? 0 : 1)
}

main().catch(function (e) {
  console.error('测试异常：', e)
  process.exit(1)
})
