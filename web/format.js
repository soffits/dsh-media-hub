export const POPULARITY_LABELS = Object.freeze(['plays', 'readers', 'listeners', 'viewers', 'followers', 'heat'])
export const META_KEYS = Object.freeze(['heat', 'followers', 'cast', 'duration', 'updated', 'publisher', 'narrator', 'words', 'studio'])
export const STATUSES = Object.freeze(['finished', 'ongoing', 'stopped'])
export const RELATIONS = Object.freeze(['season', 'same-title', 'related'])

export function formatCount(count, locale) {
  if (!Number.isFinite(count) || count < 0) return ''
  return new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(count)
}

export function popularityText(t, popularity) {
  if (popularity === null || popularity === undefined) return null
  const number = formatCount(popularity.count, t.language)
  if (POPULARITY_LABELS.includes(popularity.label)) return t(`pop.${popularity.label}`).replace('{n}', number)
  return popularity.text || `${number} ${popularity.label}`
}

export const metaLabel = (t, row) => (META_KEYS.includes(row.key) ? t(`meta.${row.key}`) : row.label)

export const fill = (template, values) => template.replace(/\{(\w+)\}/g, (_, key) => String(values[key] ?? ''))

export const hasEpisodes = (count, n = 1) => (Number.isInteger(count) && count > 1) || n > 1

export function resumeLabel(t, { count, n, position = null, at = '', names = '' }) {
  const many = hasEpisodes(count, n)
  if (names) return fill(t(many ? 'continue.join' : 'continue.joinOne'), { names, n })
  if (many) return fill(t('continue.continue'), { n })
  return position > 5 ? fill(t('continue.continueAt'), { time: at }) : t('continue.play')
}

export function watchLabel(t, { count, resume = null, at = '' }) {
  if (!resume) return t('library.watch')
  const label = resumeLabel(t, { count, n: resume.index + 1, position: resume.position, at })
  return hasEpisodes(count, resume.index + 1) && resume.position > 5 ? `${label} · ${at}` : label
}

export function stoppedText(t, { count, n, position = null, at = '' }) {
  if (hasEpisodes(count, n)) return fill(t(position > 5 ? 'library.continueFromAt' : 'library.continueFrom'), { n, time: at })
  return position > 5 ? fill(t('library.continueAt'), { time: at }) : null
}
