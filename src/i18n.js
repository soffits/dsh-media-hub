export const BASE = 'en'

export const TAG = /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i

export function chain(tag) {
  const parts = String(tag ?? '').toLowerCase().split('-').filter(Boolean)
  const tags = parts.map((_, i) => parts.slice(0, parts.length - i).join('-'))
  return tags.includes(BASE) ? tags : [...tags, BASE]
}

export function pick(value, tag) {
  if (typeof value === 'string') return value
  if (value === null || typeof value !== 'object') return ''
  const byTag = new Map(Object.entries(value).map(([key, text]) => [key.toLowerCase(), text]))
  for (const candidate of chain(tag)) {
    const text = byTag.get(candidate)
    if (typeof text === 'string' && text !== '') return text
  }
  return Object.values(value).find(text => typeof text === 'string' && text !== '') ?? ''
}

export function languageChoices(viewer, results, picked = '') {
  const codes = [viewer, picked, ...results.map(result => result.language)]
    .filter(code => typeof code === 'string' && code !== '')
    .map(code => chain(code).at(-2) ?? BASE)
  return [...new Set(codes)]
}

export function localeOf(tag) {
  try {
    return new Intl.Locale(tag).maximize()
  } catch {
    return null
  }
}

export function bestTag(tags, wanted) {
  if (!wanted) return null
  const target = localeOf(wanted)
  let best = null
  let score = 0
  for (const tag of tags) {
    const locale = localeOf(tag)
    const value = tag.toLowerCase() === wanted.toLowerCase() ? 3
      : locale && target && locale.language === target.language && locale.script === target.script ? 2
        : locale && target && locale.language === target.language ? 1 : 0
    if (value > score) [best, score] = [tag, value]
  }
  return best
}
