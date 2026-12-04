import { basename, extname } from 'node:path'
import { episodeTitle } from './work.js'

export const titleOf = name => basename(name, extname(name))

export function episodeNumber(name) {
  const match = /^\s*0*(\d+)(?!\d)/.exec(basename(name))
  return match === null ? null : Number(match[1])
}

export const isSourced = entry => entry?.source?.episodes > 0

export const numbersOf = names => new Set(names.map(episodeNumber).filter(n => n !== null))

export function slotsOf(entry, files) {
  if (!isSourced(entry)) return files.map((file, index) => ({ key: file.name, n: index + 1, title: titleOf(file.name), file }))
  const byNumber = new Map()
  for (const file of files) {
    const n = episodeNumber(file.name)
    if (n !== null && !byNumber.has(n)) byNumber.set(n, file)
  }
  const numbers = new Set(byNumber.keys())
  for (let n = 1; n <= entry.source.episodes; n++) numbers.add(n)
  return [...numbers].sort((a, b) => a - b).map(n => ({ key: n, n, title: episodeTitle(entry.work, n) ?? (byNumber.has(n) ? titleOf(byNumber.get(n).name) : null), file: byNumber.get(n) ?? null }))
}

export const keyOf = (entry, name) => (isSourced(entry) ? episodeNumber(name) : name)

export function noteFor(entry, notes, name) {
  if (notes === undefined) return undefined
  if (!isSourced(entry)) return notes[name]
  const n = episodeNumber(name)
  const found = Object.entries(notes).find(([saved]) => episodeNumber(saved) === n)
  return found?.[1]
}
