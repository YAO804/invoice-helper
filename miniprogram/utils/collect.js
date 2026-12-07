/**
 * 收票入口：扫码 / 从会话选文件。
 *
 * 两个函数都返回 Promise<{ ok, draft, message }>，不抛异常，
 * 页面只负责展示 message 和跳转，不写业务逻辑。
 *
 * 这里不保存任何东西：解析出来的草稿交给页面放进内存，发送成功后即丢。
 */

const einvoice = require('./einvoice')
const draft = require('./draft')
const ledger = require('./ledger')

const FS = wx.getFileSystemManager()

/** 这些失败是"这张码不对"，提示一句继续扫下一张就行；相机权限之类才该停下来 */
const SKIPPABLE = /无法识别|链接型|字段不足/

/**
 * 重复提示后停多久再继续扫。
 * 太短等于没提示（下一次扫码会盖掉 toast），太长会拖慢扫码节奏；
 * 1.5 秒大约够读完「这张收过了，已跳过」，也差不多是抬手对准下一张的时间。
 */
const HOLD_MS = 1500

function extOf(name) {
  const s = String(name || '')
  const i = s.lastIndexOf('.')
  return i < 0 ? '' : s.slice(i + 1).toLowerCase()
}

function fail(message) {
  return { ok: false, message: message }
}

function success(item, message) {
  return { ok: true, draft: item, message: message }
}

/** 用户在原生扫码界面按左上角 × / 手机返回键，errMsg 是 "scanCode:fail cancel" */
function isCancel(message) {
  return /cancel/i.test(message || '')
}

/** S2/S3：扫二维码 → 明文串草稿 */
function scanDraft() {
  return new Promise(function (resolve) {
    wx.scanCode({
      onlyFromCamera: false,
      scanType: ['qrCode', 'barCode'],
      success: function (res) {
        const raw = res.result || ''
        const kind = einvoice.classifyQr(raw)
        if (kind === 'legacy-csv') {
          const qr = einvoice.parseLegacyQr(raw)
          const made = draft.fromQr(qr, { raw: raw })
          resolve(made ? success(made, '扫码草稿已生成') : fail('二维码字段不足，请改用文件导入'))
          return
        }
        if (kind === 'url') {
          resolve(fail('链接型二维码暂不自动解析，请用文件导入'))
          return
        }
        resolve(fail('无法识别的二维码内容'))
      },
      fail: function (err) {
        const msg = err.errMsg || ''
        // 取消不是失败，是"我扫完了"。包成 error 会让界面问一句
        // "扫码失败：scanCode:fail cancel，要继续吗"，用户根本不知道自己成功没有。
        if (isCancel(msg)) {
          resolve({ ok: false, cancelled: true, message: '已取消扫码' })
          return
        }
        resolve(fail('扫码失败：' + msg))
      }
    })
  })
}

function readText(path) {
  try {
    return FS.readFileSync(path, 'utf8')
  } catch (e) {
    return null
  }
}

function xmlDraft(file) {
  const text = readText(file.path)
  if (!text) return fail('读取 XML 失败')
  const parsed = einvoice.extractInvoice(text)
  if (!parsed.ok) return fail('XML 结构不符合数电票格式')
  const made = draft.fromParsed(parsed, { source: 'xml' })
  if (!made) return fail('转换草稿失败')
  made.hint = '已按 XML 自动填全字段，发送后到电脑端补报销人。'
  return success(made, '已解析 XML，字段已自动填入')
}

/** 单个文件 → XML 解析或版式文件留空。chooseMessageFile 的字段名两种都有 */
function oneFile(f) {
  const ext = extOf(f.name)
  if (['xml', 'ofd', 'pdf'].indexOf(ext) < 0) {
    return Promise.resolve(fail('暂支持 .xml / .ofd / .pdf，收到的是 .' + ext))
  }
  if (ext === 'xml') return Promise.resolve(xmlDraft({ path: f.path || f.tempFilePath }))
  return Promise.resolve(success(draft.fromLayout(ext), '版式文件，字段需在电脑端补录'))
}

function chooseFiles(count) {
  return new Promise(function (resolve) {
    wx.chooseMessageFile({
      count: count,
      type: 'all',
      success: function (res) { resolve(res.tempFiles || []) },
      fail: function (err) {
        resolve({ error: '选择失败：' + (err.errMsg || '') + '（文件需先发到文件传输助手）' })
      }
    })
  })
}

/** 批量导入：一次最多 20 个文件，逐个解析，单文件失败不影响其他 */
function fileDrafts() {
  return chooseFiles(20).then(function (chosen) {
    if (chosen.error) return fail(chosen.error)
    if (!chosen.length) return fail('没有选到文件')
    return Promise.all(chosen.map(oneFile)).then(function (results) {
      return { ok: true, results: results }
    })
  })
}

function fileDraft() {
  return chooseFiles(1).then(function (chosen) {
    if (chosen.error) return fail(chosen.error)
    if (!chosen.length) return fail('没有选到文件')
    return oneFile(chosen[0])
  })
}

/**
 * 连续扫码：扫到用户点左上角 × 为止，全程不弹模态框。
 *
 * 扫码是节奏活。原来每扫一张都弹「继续扫还是结束发送」，点完"继续"
 * 还得重新进一次原生扫码页（每次 0.8~1.2 秒 + 闪一下），扫五张就是五轮折腾。
 * 现在反馈只用 toast + 震动：扫上了没有必须当场知道，但要不要结束不替用户问。
 *
 * 判重分两层，处理方式不同：
 *   - 本批次扫到两次同一张：不收第二张。往台账里塞两份一样的票永远是错的，
 *     没有"要不要"的空间，提示一句就够。
 *   - 电脑台账里已有：照收，只提示。发不发由结束时的清单让用户逐张勾，
 *     跟发送前服务端查重走同一个面板，口径只有一套。
 *
 * 返回 { ok, drafts, cancelled, skipped, known }：
 *   skipped 是本批次内被去重掉的张数，known 是台账里已有的张数，都只为文案服务。
 */
function scanDrafts() {
  const drafts = []
  const seen = {}
  let skipped = 0
  let known = 0

  function collected(cancelled) {
    return { ok: true, drafts: drafts, cancelled: !!cancelled, skipped: skipped, known: known }
  }

  function next() {
    return scanDraft().then(function (r) {
      if (r.ok) {
        const item = r.draft
        const key = draft.dedupeKey(item)
        // 号码为空的票（版式文件）不参与判重，键会退化成 "|"，两张空票会互相误杀
        if (item.number && seen[key]) {
          skipped++
          return note(drafts.length, '这张收过了，已跳过', true).then(next)
        }
        if (item.number) seen[key] = true
        // 台账镜像可能没同步过，查不到不代表不重复——发送前还有一次服务端查重兜底
        const inLedger = item.number ? ledger.findDuplicate(item) : null
        if (inLedger) known++
        drafts.push(item)
        return note(drafts.length, inLedger ? '已收 ' + drafts.length + ' 张 · 台账已有' : '', !!inLedger)
          .then(next)
      }
      if (r.cancelled) return collected(true)
      if (SKIPPABLE.test(r.message || '')) {
        wx.showToast({ title: r.message, icon: 'none' })
        return next()
      }
      // 相机打不开这类真失败必须停下来，否则会疯狂重试弹提示
      wx.showToast({ title: r.message, icon: 'none', duration: 2500 })
      return collected(false)
    })
  }

  return next()
}

/**
 * 扫码过程中的轻反馈：不打断，只回答"这张收上了没"。
 * 第一张顺带说清怎么结束——原生扫码界面只有左上角 ×，不说用户找不到出口。
 *
 * urgent 是给"需要看清"的提示用的（重复票）。这类提示不能只把 duration 调长：
 * 下一次 scanCode 会立刻打开原生扫码页，把 toast 整个盖掉，用户看到的永远是
 * 闪一下。所以必须停一会儿再继续扫，让这句话真正留在屏幕上。
 */
function note(count, message, urgent) {
  let title = message
  // toast 的 title 太长会被截断，第一张这句控制在 12 字以内
  if (!title) title = count === 1 ? '已收 1 张，点 × 结束' : '已收 ' + count + ' 张'
  wx.showToast({
    title: title,
    icon: 'none',
    duration: urgent ? 2500 : (count === 1 ? 2000 : 1500)
  })
  // 看不清文字时至少手感能分出对错：正常轻震，被跳过重震
  if (wx.vibrateShort) wx.vibrateShort({ type: urgent ? 'heavy' : 'light', fail: function () {} })
  return urgent ? hold(HOLD_MS) : Promise.resolve()
}

/** 等一会儿再继续扫。只给重复提示用，正常票不能停——扫码的节奏不能被拖慢 */
function hold(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms) })
}

module.exports = {
  scanDraft: scanDraft,
  scanDrafts: scanDrafts,
  fileDraft: fileDraft,
  fileDrafts: fileDrafts,
  extOf: extOf
}
