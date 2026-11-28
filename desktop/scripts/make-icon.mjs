// Draws the app icon (maroon tile with a white plate) as build/icon.png, with no image tools needed.
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32, deflateSync } from 'node:zlib'

const size = 512
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'build', 'icon.png')
const maroon = [122, 31, 43]
const cream = [250, 246, 244]

/** How much of the pixel centred at (x, y) is inside a shape, from its signed distance to the edge. */
const cover = distance => Math.min(1, Math.max(0, 0.5 - distance))
function roundedSquare(x, y) {
  const half = size / 2
  const radius = size * 0.22
  const dx = Math.abs(x - half) - (half - radius)
  const dy = Math.abs(y - half) - (half - radius)
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - radius
}
const circle = (x, y, r) => Math.hypot(x - size / 2, y - size / 2) - r

const raw = Buffer.alloc((size * 4 + 1) * size)
for (let y = 0; y < size; y++) {
  const row = y * (size * 4 + 1)
  raw[row] = 0
  for (let x = 0; x < size; x++) {
    const px = x + 0.5
    const py = y + 0.5
    const alpha = cover(roundedSquare(px, py))
    // Plate: a cream disc, a maroon ring inside it, and a cream centre.
    const plate = cover(circle(px, py, size * 0.34))
    const ring = cover(circle(px, py, size * 0.25)) - cover(circle(px, py, size * 0.225))
    const light = Math.max(0, plate - ring)
    const at = row + 1 + x * 4
    for (let c = 0; c < 3; c++) raw[at + c] = Math.round(maroon[c] + (cream[c] - maroon[c]) * light)
    raw[at + 3] = Math.round(alpha * 255)
  }
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const sum = Buffer.alloc(4)
  sum.writeUInt32BE(crc32(body) >>> 0)
  return Buffer.concat([length, body, sum])
}
const header = Buffer.alloc(13)
header.writeUInt32BE(size, 0)
header.writeUInt32BE(size, 4)
header.set([8, 6, 0, 0, 0], 8)

mkdirSync(dirname(out), { recursive: true })
writeFileSync(
  out,
  Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
)
console.log('Icon written: ' + out)
