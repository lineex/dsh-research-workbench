const fs = require('node:fs')
const ASAR = 'D:\\software\\DeepSeek Harness\\resources\\app.asar'
const fd = fs.openSync(ASAR, 'r')
const head = Buffer.alloc(16)
fs.readSync(fd, head, 0, 16, 0)
const jsonSize = head.readUInt32LE(12)
const jb = Buffer.alloc(jsonSize)
fs.readSync(fd, jb, 0, jsonSize, 16)
const header = JSON.parse(jb.toString('utf8'))
const dataStart = 8 + head.readUInt32LE(4)
const rel = process.argv[2]
let node = header
for (const p of rel.split('/').filter(Boolean)) {
  if (!node.files || !node.files[p]) { console.log('MISSING', p); process.exit(1) }
  node = node.files[p]
}
const buf = Buffer.alloc(node.size)
fs.readSync(fd, buf, 0, node.size, dataStart + Number(node.offset))
const text = buf.toString('utf8')
const needle = process.argv[3]
const radius = Number(process.argv[4] || 600)
let i = text.indexOf(needle)
console.log('bytes', text.length, 'hit', i)
if (i >= 0) console.log(text.slice(Math.max(0, i - radius), Math.min(text.length, i + radius)))
fs.closeSync(fd)
