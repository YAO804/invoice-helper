/**
 * 拍照识别页 · 拍摄侧：页内相机、权限引导、快门防抖、相册选择、重拍与模式切换。
 *
 * 以对象形式导出，由页面壳 Object.assign 混入 Page；方法里的 this 仍是页面实例。
 */

const photo = require('../../utils/photo')

function toast(title) {
  wx.showToast({ title: title, icon: 'none', duration: 2500 })
}

module.exports = {
  camera() {
    if (!this.cameraCtx) this.cameraCtx = wx.createCameraContext()
    return this.cameraCtx
  },

  onCameraReady() {
    // 重新挂载过的相机要换新上下文
    this.cameraCtx = null
    if (this.data.cameraError) this.setData({ cameraError: false })
  },

  onCameraError() {
    this.setData({ cameraError: true })
  },

  onOpenSetting() {
    const that = this
    if (typeof wx.openSetting !== 'function') return
    wx.openSetting({
      success: function (res) {
        if (res && res.authSetting && res.authSetting['scope.camera']) that.retryCamera()
      }
    })
  },

  retryCamera() {
    this.cameraCtx = null
    this.setData({ cameraError: false })
  },

  onShoot() {
    if (this.data.mode !== 'shoot' || this.busyShoot) return
    if (!this.requireReady()) return
    if (!this.data.retakeId && this.queue.items().length >= photo.MAX_BATCH) {
      return toast('单批最多 ' + photo.MAX_BATCH + ' 张，先点「完成」核对发送')
    }
    this.busyShoot = true
    this.setData({ shutterLock: true })
    const that = this
    const started = Date.now()
    const release = function () { that.releaseShutter(started) }
    this.camera().takePhoto({
      quality: 'high',
      success: function (res) {
        that.acceptPhoto((res && res.tempImagePath) || '')
        release()
      },
      fail: function () {
        toast('拍照失败，请再试一次')
        release()
      }
    })
  },

  releaseShutter(started) {
    const that = this
    const wait = Math.max(0, photo.SHUTTER_MS - (Date.now() - started))
    clearTimeout(this.shutterTimer)
    this.shutterTimer = setTimeout(function () {
      that.busyShoot = false
      that.setData({ shutterLock: false })
    }, wait)
  },

  acceptPhoto(path) {
    if (!path) return toast('拍照失败，请再试一次')
    const retakeId = this.data.retakeId
    if (retakeId) {
      this.queue.replace(retakeId, path)
      this.leaveCamera()
      this.setData({ mode: 'review', retakeId: '', retakeIndex: 0 })
    } else {
      const added = this.queue.add(path)
      if (!added.ok) return toast(added.error)
    }
    if (typeof wx.vibrateShort === 'function') wx.vibrateShort({ type: 'light' })
  },

  onAlbum() {
    if (this.data.mode !== 'shoot') return
    if (!this.requireReady()) return
    const retakeId = this.data.retakeId
    const remaining = photo.MAX_BATCH - this.queue.items().length
    if (!retakeId && remaining <= 0) return toast('单批最多 ' + photo.MAX_BATCH + ' 张，先点「完成」核对发送')
    const that = this
    wx.chooseMedia({
      count: retakeId ? 1 : Math.min(9, remaining),
      mediaType: ['image'],
      sourceType: ['album'],
      success: function (res) {
        const paths = (res.tempFiles || []).map(function (file) { return file.tempFilePath }).filter(Boolean)
        that.acceptPhotos(paths)
      }
    })
  },

  acceptPhotos(paths) {
    if (!paths || !paths.length) return
    const retakeId = this.data.retakeId
    if (retakeId) {
      this.queue.replace(retakeId, paths[0])
      this.leaveCamera()
      this.setData({ mode: 'review', retakeId: '', retakeIndex: 0 })
      return
    }
    const that = this
    let rejected = ''
    paths.forEach(function (path) {
      const added = that.queue.add(path)
      if (!added.ok) rejected = added.error
    })
    if (rejected) toast(rejected)
  },

  leaveCamera() {
    this.cameraCtx = null
  },

  onFinish() {
    if (!this.queue || !this.queue.items().length) return toast('还没拍照片，先拍一张')
    this.leaveCamera()
    this.setData({ mode: 'review', retakeId: '', retakeIndex: 0 })
  },

  onOpenReview() {
    this.onFinish()
  },

  onBackToShoot() {
    this.leaveCamera()
    this.setData({ mode: 'shoot', retakeId: '', retakeIndex: 0 })
  },

  onShootBack() {
    if (this.data.retakeId) {
      this.leaveCamera()
      return this.setData({ mode: 'review', retakeId: '', retakeIndex: 0 })
    }
    wx.navigateBack({ delta: 1 })
  },

  onRetake(e) {
    const id = e.currentTarget.dataset.id
    const items = this.queue.items()
    let index = -1
    for (let i = 0; i < items.length; i++) {
      if (items[i].localId === id) index = i
    }
    if (index < 0) return
    this.leaveCamera()
    this.setData({ mode: 'shoot', retakeId: id, retakeIndex: index + 1 })
  }
}
