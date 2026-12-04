export const DAY_MS = 86_400_000
export const OPEN_RECHECK_MS = 3_600_000
const JITTER = 0.1

export const nextCheckAt = (checkedAt, random) => checkedAt + Math.round(DAY_MS * (1 - JITTER + 2 * JITTER * random))

export function dueFollows(follows, now) {
  return follows.filter(({ follow }) => (follow.nextAt ?? 0) <= now).sort((a, b) => (a.follow.nextAt ?? 0) - (b.follow.nextAt ?? 0))
}

export const seenAtStart = (id, work) => [...new Set([id, ...(work?.related ?? []).map(other => other.id)])]

export const newSeasons = (info, seen) => (info.related ?? []).filter(other => other.relation === 'season' && other.id !== info.id && !seen.includes(other.id))

export function createFollows({ library, source, refreshed, addSeason, record, notify, logger, now = Date.now, random = Math.random, pauseMs = 30_000, tickMs = 600_000 }) {
  let timer = null
  let busy = false
  const sleep = ms => new Promise(done => setTimeout(done, ms))

  async function check(path) {
    const entry = library.follows().find(item => item.path === path)
    const found = entry && source(entry.source.source)
    if (!found) return
    const checkedAt = now()
    try {
      const info = await found.info(entry.source.id)
      refreshed({ path, sourceId: entry.source.source, info })
      const seen = [...entry.follow.seen]
      const added = []
      for (const season of newSeasons(info, entry.follow.seen)) {
        seen.push(season.id)
        const seasonPath = await addSeason(entry.source.source, season, { path, group: entry.group ?? `${entry.source.source}:${entry.source.id}` })
        added.push([season, seasonPath])
        record('library.newSeason', { show: seasonPath, title: season.title, from: entry.source.title ?? '' })
        notify({ type: 'season', title: season.title, from: entry.source.title ?? '', show: seasonPath })
      }
      if (info.episodes > entry.source.episodes) {
        const more = info.episodes - entry.source.episodes
        library.setEpisodes(path, info.episodes)
        library.mark(path, { newEpisodes: { n: more, at: checkedAt } })
        record('library.newEpisodes', { show: path, title: entry.source.title ?? '', episodes: more })
        notify({ type: 'episodes', title: entry.source.title ?? '', episodes: more, show: path })
      }
      library.setFollow(path, { ...entry.follow, seen, checkedAt, nextAt: nextCheckAt(checkedAt, random()) })
      return added
    } catch (error) {
      logger.warn('could not check %s: %s', path, error.message)
      library.setFollow(path, { ...entry.follow, checkedAt, nextAt: nextCheckAt(checkedAt, random()) })
    }
  }

  async function sweep() {
    if (busy) return
    busy = true
    try {
      for (const { path } of dueFollows(library.follows(), now())) {
        await check(path)
        await sleep(pauseMs)
      }
    } finally {
      busy = false
    }
  }

  return {
    check,
    sweep,
    opened(path) {
      const entry = library.follows().find(item => item.path === path)
      if (entry && now() - (entry.follow.checkedAt ?? 0) > OPEN_RECHECK_MS) check(path).catch(() => {})
    },
    start() {
      timer = setInterval(() => { sweep().catch(() => {}) }, tickMs)
      timer.unref?.()
    },
    stop() { clearInterval(timer) },
  }
}
