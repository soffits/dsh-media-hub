import { howOf } from './downloads.js'
import { pickEvictions, planCache, windowOf } from './window.js'

export function createCache({ library, downloads, rooms, window: size, logger }) {
  let chain = Promise.resolve()
  const serial = step => {
    const result = chain.then(step)
    chain = result.catch(error => logger.warn('rolling cache: %s', error.message))
    return result
  }

  async function protectedEpisodes() {
    const out = new Map()
    for (const path of await library.sourcedShows()) {
      const info = await library.cacheInfo(path)
      if (info === null) continue
      const set = new Set()
      for (const focus of rooms.focusesOf(path)) {
        const { first, last } = windowOf(focus, info.total, size)
        for (let n = first; n <= last; n++) set.add(n)
      }
      out.set(path, set)
    }
    return out
  }

  async function refreshShow(path, { retry = false } = {}) {
    const info = await library.cacheInfo(path)
    if (info === null) return
    const focuses = rooms.focusesOf(path)
    const hasRoom = focuses.length > 0
    const places = hasRoom ? focuses : (info.focus === null ? [] : [info.focus])
    const skip = new Set([...info.skip].filter(n => !places.includes(n)))
    if (skip.size !== info.skip.size) await library.unskip(path, places)
    const plan = planCache({ total: info.total, focuses: places, cached: info.cached, finished: info.finished, skip, pinned: info.pinned, ...size })
    if (plan.trim.length > 0) {
      await library.dropEpisodes(path, plan.trim, { reason: 'watched' })
      await rooms.syncShow(path)
    }
    await downloads.want({ source: info.source.source, item: { id: info.source.id, title: info.source.title ?? '', kind: info.source.kind, episodes: info.total, how: howOf(info.source) }, dir: path }, plan.want, { priority: hasRoom, retry })
  }

  async function enforceCap() {
    if (!(size.capBytes > 0)) return
    const protectedBy = await protectedEpisodes()
    const entries = (await library.cacheEntries()).map(entry => ({ ...entry, protected: protectedBy.get(entry.show)?.has(entry.n) === true }))
    const doomed = new Set(pickEvictions(entries, size.capBytes))
    if (doomed.size === 0) return
    const byShow = new Map()
    for (const entry of entries) if (doomed.has(entry.key)) byShow.set(entry.show, [...(byShow.get(entry.show) ?? []), entry.n])
    for (const [path, numbers] of byShow) {
      await library.dropEpisodes(path, numbers, { reason: 'cache full' })
      await rooms.syncShow(path)
    }
  }

  return {
    refresh: (path, options) => serial(async () => {
      await refreshShow(path, options)
      await enforceCap()
    }),

    refreshActive: () => serial(async () => {
      for (const path of await library.sourcedShows()) {
        const info = await library.cacheInfo(path)
        if (info === null) continue
        if (info.pinned || rooms.focusesOf(path).length > 0) await refreshShow(path)
      }
      await enforceCap()
    }),

    enforce: () => serial(enforceCap),

    requality: (path, quality) => serial(async () => {
      library.setQuality(path, quality)
      const info = await library.cacheInfo(path)
      downloads.switchHow(path, info.source)
      const places = rooms.focusesOf(path)
      const from = Math.max(...(places.length > 0 ? places : [info.focus ?? 0]))
      const ahead = [...info.cached].filter(n => n > from)
      if (ahead.length > 0) {
        await library.dropEpisodes(path, ahead, { reason: 'quality' })
        await rooms.syncShow(path)
      }
      await refreshShow(path, { retry: true })
      await enforceCap()
    }),
  }
}
