import { BASE, bestTag } from './i18n.js'

export const MARKS = Object.freeze(['auto', 'original'])

const known = new Intl.DisplayNames([BASE], { type: 'language', fallback: 'none' })

export function captionLanguage(tag) {
  try {
    const { language } = new Intl.Locale(tag)
    return language === 'und' || known.of(language) === undefined ? null : language
  } catch {
    return null
  }
}

export const captionLabel = ({ tag, auto = false, original = false }) => [tag, ...(auto ? ['auto'] : []), ...(original ? ['original'] : [])].join('.')

export function parseCaption(label) {
  const parts = String(label ?? '').split('.')
  const marks = new Set()
  while (parts.length > 1 && MARKS.includes(parts.at(-1))) marks.add(parts.pop())
  const tag = parts.join('.')
  return { tag, language: captionLanguage(tag), auto: marks.has('auto'), original: marks.has('original') }
}

export function defaultCaption(labels, viewer) {
  const tracks = labels.map(parseCaption)
  const wanted = captionLanguage(viewer)
  const pickFrom = (list) => {
    if (list.length === 0) return -1
    const tag = bestTag(list.map(track => track.tag), viewer) ?? list[0].tag
    return tracks.indexOf(list.find(track => track.tag === tag))
  }
  if (wanted !== null) {
    const mine = tracks.filter(track => track.language === wanted)
    const at = pickFrom(mine.filter(track => !track.auto))
    if (at >= 0) return at
    const machine = pickFrom(mine)
    if (machine >= 0) return machine
  }
  const own = tracks.filter(track => track.original && track.language !== null)
  return tracks.indexOf(own.find(track => !track.auto) ?? own[0])
}

export function captionName(label) {
  const track = parseCaption(label)
  if (track.language === null) return track.tag
  try {
    return new Intl.DisplayNames([track.tag], { type: 'language', fallback: 'none' }).of(track.tag)
      ?? new Intl.DisplayNames([track.language], { type: 'language', fallback: 'none' }).of(track.language) ?? track.tag
  } catch {
    return track.tag
  }
}
