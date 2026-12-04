export const TABS = Object.freeze(['watching', 'library', 'discover'])
export const DEFAULT_TAB = 'watching'
export const PARAM_PREFIX = 'vs-'
export const PARAMS = Object.freeze({ tab: `${PARAM_PREFIX}tab`, source: `${PARAM_PREFIX}source`, kind: `${PARAM_PREFIX}kind`, work: `${PARAM_PREFIX}work` })

const MEMORY_KEY = 'dsh-media-hub:discover'

export const hasNavParams = search => [...new URLSearchParams(search).keys()].some(key => key.startsWith(PARAM_PREFIX))

export function readNav(search) {
  const params = new URLSearchParams(search)
  const tab = params.get(PARAMS.tab)
  return {
    tab: TABS.includes(tab) ? tab : DEFAULT_TAB,
    source: params.get(PARAMS.source) || null,
    kind: params.get(PARAMS.kind) || null,
    work: params.get(PARAMS.work) || null,
  }
}

export function writeNav(search, nav) {
  const params = new URLSearchParams(search)
  for (const name of Object.values(PARAMS)) params.delete(name)
  if (nav.tab !== DEFAULT_TAB) params.set(PARAMS.tab, nav.tab)
  if (nav.tab === 'discover') {
    if (nav.source) params.set(PARAMS.source, nav.source)
    if (nav.kind) params.set(PARAMS.kind, nav.kind)
    if (nav.work && nav.source) params.set(PARAMS.work, nav.work)
  }
  const text = params.toString()
  return text === '' ? '' : `?${text}`
}

export const clearNav = search => writeNav(search, { tab: DEFAULT_TAB })

export const ALL_SOURCE = 'all'

export function isWebAddress(text) {
  try {
    return ['http:', 'https:'].includes(new URL(String(text).trim()).protocol)
  } catch {
    return false
  }
}

export const takesUrl = source => source?.input === 'url'

export function withAll(sources, allLabel) {
  const searchable = sources.filter(source => !takesUrl(source))
  if (searchable.length < 2) return sources
  const kinds = []
  for (const source of searchable) {
    for (const kind of source.kinds) if (!kinds.some(known => known.id === kind.id)) kinds.push(kind)
  }
  return [{ id: ALL_SOURCE, label: allLabel, kinds }, ...sources]
}

export function pickSource(sources, wanted, remembered) {
  return (sources.find(s => s.id === wanted) ?? sources.find(s => s.id === remembered) ?? sources[0]) ?? null
}

export function pickKind(source, wanted, remembered) {
  if (source === null || source.kinds.length === 0 || takesUrl(source)) return null
  return (source.kinds.find(k => k.id === wanted) ?? source.kinds.find(k => k.id === remembered) ?? source.kinds[0]).id
}

export function browserStorage() {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

export function readMemory(storage) {
  try {
    const memory = JSON.parse(storage?.getItem(MEMORY_KEY) ?? 'null')
    return { source: typeof memory?.source === 'string' ? memory.source : null, kinds: memory?.kinds && typeof memory.kinds === 'object' ? memory.kinds : {} }
  } catch {
    return { source: null, kinds: {} }
  }
}

export function remember(storage, { source, kind }) {
  try {
    const memory = readMemory(storage)
    if (source) memory.source = source
    if (source && kind) memory.kinds[source] = kind
    storage?.setItem(MEMORY_KEY, JSON.stringify(memory))
  } catch {
  }
}
