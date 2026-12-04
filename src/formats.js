export const CONVERT_TARGETS = Object.freeze(['epub', 'azw3', 'mobi', 'pdf', 'txt', 'docx', 'fb2'])
export const CONVERT_INPUTS = Object.freeze(['epub', 'azw3', 'mobi', 'fb2', 'docx', 'txt', 'pdf'])

export function offeredFormats(formats, canConvert) {
  const own = (formats ?? []).map(entry => ({ format: entry.format, bytes: entry.bytes ?? null, converted: false }))
  if (!canConvert || !own.some(entry => CONVERT_INPUTS.includes(entry.format))) return own
  const have = new Set(own.map(entry => entry.format))
  return [...own, ...CONVERT_TARGETS.filter(format => !have.has(format)).map(format => ({ format, bytes: null, converted: true }))]
}

export function convertBase(formats) {
  const have = new Set((formats ?? []).map(entry => entry.format))
  return CONVERT_INPUTS.find(format => have.has(format)) ?? null
}
