/**
 * 生成托盘/安装包用的 tray.ico（多尺寸）+ 一张预览 PNG。
 * 纯 Node 实现，不依赖图形库，跟 make-icon.js 一个路子。
 *
 *   node scripts/make-tray-icon.js
 *
 * 造型沿用小程序头像：深青圆角方 + 白色小票，底部锯齿。
 * 托盘上一共 16px，靠的是"白块 + 锯齿下边"这个剪影，所以不做细节，
 * 只保证 16px 下还能认出来是一张票。
 */

const fs = require('fs')
const path = require('path')
const zlib = require('zlib')

const TEAL = [15, 110, 86]     // #0F6E56，与小程序主色一致
const WHITE = [255, 255, 255]

const SIZES = [16, 20, 24, 32, 40, 48, 64, 128]
const PREVIEW_SIZE = 128
const SUPERSAMPLE = 4

/* ---------- 形状 ---------- */

const RADIUS = 0.22
const RX0 = 0.245
const RX1 = 0.755
const RY0 = 0.145
const TEETH = 3
const LINES = [0.265, 0.375, 0.485]
const LINE_TOP = 0.35
const LINE_BOTTOM = 0.65
const LINE_H = 0.062

function inRoundRect(u, v) {
  const r = RADIUS
  let dx = 0
  let dy = 0
  if (u < r) dx = r - u
  else if (u > 1 - r) dx = u - (1 - r)
  if (v < r) dy = r - v
  else if (v > 1 - r) dy = v - (1 - r)
  if (dx === 0 || dy === 0) return true
  return dx * dx + dy * dy <= r * r
}

// 小票下沿是三角波，做出锯齿撕口。
function receiptBottom(u) {
  const width = (RX1 - RX0) / TEETH
  const t = (u - RX0) / width
  const frac = t - Math.floor(t)
  const tri = 1 - Math.abs(2 * frac - 1)
  return 0.72 + 0.075 * tri
}

function inLine(u, v) {
  if (u < LINE_TOP || u > LINE_BOTTOM) return false
  return LINES.some((top) => v > top && v < top + LINE_H)
}

function sample(u, v) {
  if (!inRoundRect(u, v)) return null
  if (u < RX0 || u > RX1) return TEAL
  if (v < RY0 || v > receiptBottom(u)) return TEAL
  return inLine(u, v) ? TEAL : WHITE
}

/* ---------- 光栅化 ---------- */

// 4×4 超采样后取平均，等于给一个免费的抗锯齿；
// 直接按像素中心采样的话 16px 下锯齿边会糊成一团。
function render(size) {
  const pixels = Buffer.alloc(size * size * 4)
  const total = SUPERSAMPLE * SUPERSAMPLE

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let hits = 0
      let r = 0
      let g = 0
      let b = 0

      for (let sy = 0; sy < SUPERSAMPLE; sy++) {
        for (let sx = 0; sx < SUPERSAMPLE; sx++) {
          const u = (x + (sx + 0.5) / SUPERSAMPLE) / size
          const v = (y + (sy + 0.5) / SUPERSAMPLE) / size
          const color = sample(u, v)
          if (!color) continue
          hits++
          r += color[0]
          g += color[1]
          b += color[2]
        }
      }

      const offset = (y * size + x) * 4
      if (hits === 0) continue
      pixels[offset] = Math.round(r / hits)
      pixels[offset + 1] = Math.round(g / hits)
      pixels[offset + 2] = Math.round(b / hits)
      pixels[offset + 3] = Math.round((255 * hits) / total)
    }
  }

  return pixels
}

/* ---------- ICO 编码（32bpp BMP 条目） ---------- */

function encodeBmpEntry(size) {
  const pixels = render(size)
  const rowBytes = size * 4
  const xor = Buffer.alloc(rowBytes * size)
  const maskRowBytes = Math.ceil(size / 32) * 4
  const mask = Buffer.alloc(maskRowBytes * size)

  for (let y = 0; y < size; y++) {
    const sourceY = size - 1 - y // BMP 行序自下而上
    for (let x = 0; x < size; x++) {
      const source = (sourceY * size + x) * 4
      const target = y * rowBytes + x * 4
      xor[target] = pixels[source + 2] // B
      xor[target + 1] = pixels[source + 1] // G
      xor[target + 2] = pixels[source] // R
      xor[target + 3] = pixels[source + 3] // A
      if (pixels[source + 3] === 0) {
        mask[y * maskRowBytes + (x >> 3)] |= 0x80 >> (x & 7)
      }
    }
  }

  const header = Buffer.alloc(40)
  header.writeUInt32LE(40, 0)
  header.writeInt32LE(size, 4)
  header.writeInt32LE(size * 2, 8) // XOR + AND 两张位图
  header.writeUInt16LE(1, 12)
  header.writeUInt16LE(32, 14)
  header.writeUInt32LE(0, 16)
  header.writeUInt32LE(0, 20)

  return { size, data: Buffer.concat([header, xor, mask]) }
}

function encodeIco(sizes) {
  const entries = sizes.map(encodeBmpEntry)
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(entries.length, 4)

  let offset = 6 + 16 * entries.length
  const directory = []

  for (const entry of entries) {
    const item = Buffer.alloc(16)
    item[0] = entry.size >= 256 ? 0 : entry.size
    item[1] = entry.size >= 256 ? 0 : entry.size
    item[2] = 0
    item[3] = 0
    item.writeUInt16LE(1, 4)
    item.writeUInt16LE(32, 6)
    item.writeUInt32LE(entry.data.length, 8)
    item.writeUInt32LE(offset, 12)
    directory.push(item)
    offset += entry.data.length
  }

  return Buffer.concat([header, ...directory, ...entries.map((e) => e.data)])
}

/* ---------- PNG 编码（只用于人眼检查效果） ---------- */

let crcTable = null
function crc32(buf) {
  if (!crcTable) {
    crcTable = new Int32Array(256)
    for (let i = 0; i < 256; i++) {
      let c = i
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      crcTable[i] = c
    }
  }
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body), 0)
  return Buffer.concat([length, body, crc])
}

function encodePng(size, pixels) {
  const stride = size * 4
  const raw = Buffer.alloc((stride + 1) * size)
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0
    pixels.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  }

  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/* ---------- 输出 ---------- */

const root = path.resolve(__dirname, '..')
const icoPath = path.join(root, 'desktop', 'assets', 'tray.ico')
const previewPath = path.join(root, 'desktop', 'assets', 'tray-preview.png')

fs.mkdirSync(path.dirname(icoPath), { recursive: true })
fs.writeFileSync(icoPath, encodeIco(SIZES))
fs.writeFileSync(previewPath, encodePng(PREVIEW_SIZE, render(PREVIEW_SIZE)))

console.log(`wrote ${icoPath} (${SIZES.join(', ')} px)`)
console.log(`wrote ${previewPath} (${PREVIEW_SIZE} px preview)`)
