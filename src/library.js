import { open, readdir, stat } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { codedError } from './errors.js'

const run = promisify(execFile)

export const VIDEO_EXTENSIONS = Object.freeze(['.mp4', '.m4v', '.mov', '.webm', '.mkv', '.ts', '.avi', '.flv', '.m3u8'])
export const AUDIO_EXTENSIONS = Object.freeze(['.m4a', '.mp3', '.aac'])
export const SUBTITLE_EXTENSIONS = Object.freeze(['.vtt', '.srt', '.ass', '.ssa'])

const BROWSER_VIDEO = new Set(['h264', 'vp8', 'vp9', 'av1'])
const BROWSER_AUDIO = new Set(['aac', 'mp3', 'opus', 'vorbis'])
const DIRECT_CONTAINERS = new Set(['.mp4', '.m4v', '.mov', '.webm'])

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

const extOf = name => extname(name).toLowerCase()
export const isVideo = name => VIDEO_EXTENSIONS.includes(extOf(name))
export const isAudio = name => AUDIO_EXTENSIONS.includes(extOf(name))
export const isMedia = name => !name.startsWith('.') && (isVideo(name) || isAudio(name))
export const isSubtitle = name => SUBTITLE_EXTENSIONS.includes(extOf(name))

export function naturalSort(names) {
  return [...names].sort(collator.compare)
}

export function matchSubtitles(video, names) {
  const stem = basename(video, extname(video))
  const found = []
  for (const name of naturalSort(names)) {
    if (!isSubtitle(name)) continue
    const subStem = basename(name, extname(name))
    if (subStem === stem) found.push({ name, label: '' })
    else if (subStem.startsWith(`${stem}.`)) found.push({ name, label: subStem.slice(stem.length + 1) })
  }
  return found
}

export const titleOf = file => basename(file, extname(file))

export async function scanSource(path) {
  const info = await stat(path)
  const folder = info.isDirectory() ? path : dirname(path)
  const names = await readdir(folder)
  const videos = info.isDirectory() ? naturalSort(names.filter(isMedia)) : [basename(path)]
  if (videos.length === 0) throw codedError('empty', `no video or audio files in ${path}`)
  return videos.map(name => ({
    title: titleOf(name),
    path: join(folder, name),
    subtitles: matchSubtitles(name, names).map(sub => ({ path: join(folder, sub.name), label: sub.label })),
  }))
}

export async function probe(path, { ffprobe = 'ffprobe' } = {}) {
  const { stdout } = await run(ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', path], { maxBuffer: 8 * 1024 * 1024 })
  const data = JSON.parse(stdout)
  const streams = data.streams ?? []
  const video = streams.find(s => s.codec_type === 'video' && s.disposition?.attached_pic !== 1)
  const audio = streams.find(s => s.codec_type === 'audio')
  const duration = Number.parseFloat(data.format?.duration)
  return {
    duration: Number.isFinite(duration) ? duration : null,
    video: video?.codec_name ?? null,
    audio: audio?.codec_name ?? null,
    height: video?.height ?? null,
    subtitles: streams
      .filter(s => s.codec_type === 'subtitle')
      .map((s, n) => ({ index: n, codec: s.codec_name, language: s.tags?.language ?? '', title: s.tags?.title ?? '' })),
  }
}

const TEXT_SUBTITLES = new Set(['subrip', 'ass', 'ssa', 'webvtt', 'mov_text', 'text'])
export const isTextSubtitle = codec => TEXT_SUBTITLES.has(codec)

export async function isFastStart(path) {
  const handle = await open(path, 'r')
  try {
    const header = Buffer.alloc(16)
    let offset = 0
    const { size } = await handle.stat()
    while (offset + 8 <= size) {
      const { bytesRead } = await handle.read(header, 0, 16, offset)
      if (bytesRead < 8) return false
      let length = header.readUInt32BE(0)
      const type = header.toString('latin1', 4, 8)
      if (type === 'moov') return true
      if (type === 'mdat') return false
      if (length === 1) length = Number(header.readBigUInt64BE(8))
      else if (length === 0) return false
      if (length < 8) return false
      offset += length
    }
    return false
  } finally {
    await handle.close()
  }
}

export function planVideo(path, info, { fastStart, maxHeight }) {
  const ext = extOf(path)
  if (ext === '.m3u8') return 'direct'
  if (info.video === null && info.audio !== null) {
    if (!BROWSER_AUDIO.has(info.audio)) return 'transcode'
    if (ext === '.mp3' || ext === '.aac') return 'direct'
    return fastStart ? 'direct' : 'remux'
  }
  const videoOk = info.video !== null && BROWSER_VIDEO.has(info.video)
  const audioOk = info.audio === null || BROWSER_AUDIO.has(info.audio)
  if (!videoOk || !audioOk || (info.height ?? 0) > maxHeight) return 'transcode'
  if (ext === '.webm') return 'direct'
  if (!DIRECT_CONTAINERS.has(ext)) return info.video === 'h264' ? 'remux' : 'transcode'
  if (info.video !== 'h264' && info.video !== 'av1' && info.video !== 'vp9') return 'transcode'
  return fastStart ? 'direct' : 'remux'
}
