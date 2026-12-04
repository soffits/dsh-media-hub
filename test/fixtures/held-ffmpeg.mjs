#!/usr/bin/env node
import { appendFileSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'

const args = process.argv.slice(2)
const input = basename(args[args.indexOf('-i') + 1])
const log = line => appendFileSync(process.env.HELD_FFMPEG_LOG, `${line} ${input}\n`)
log('start')
const segments = [0, 1, 2].map(n => `#EXTINF:4.0,\n${String(n).padStart(5, '0')}.m4s\n`).join('')
writeFileSync(args.at(-1), `#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:4\n#EXT-X-PLAYLIST-TYPE:EVENT\n${segments}`)
process.on('SIGTERM', () => {
  log('stop')
  process.exit(143)
})
setInterval(() => {}, 1000)
