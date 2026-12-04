export const AUTO = 'auto'
export const AUDIO = 'audio'
const HEIGHT = /^\d{3,4}$/
const MIN_HEIGHT = 144

export const isHeight = value => HEIGHT.test(String(value)) && Number(value) >= MIN_HEIGHT
export const isQuality = value => value === AUTO || value === AUDIO || isHeight(value)

export function heightChoices(raw) {
  const heights = [...new Set((Array.isArray(raw) ? raw : []).map(String).filter(isHeight))].sort((a, b) => Number(b) - Number(a))
  return heights.length > 1 ? [AUTO, ...heights] : []
}
