export function startedShows(shows) {
  const started = shows.filter(show => !show.watchedAt && (show.episodes > 0 || show.sourced) && (show.resume || show.finished > 0))
  return started.sort((a, b) => (b.lastWatchedAt ?? 0) - (a.lastWatchedAt ?? 0))
}

export const continueWatching = shows => startedShows(shows).filter(show => !show.inUse)

export function continueSubject(rooms, shows) {
  const busy = (rooms ?? []).find(room => room.members.length > 0)
  if (busy) return { room: busy, show: shows.find(show => show.path === busy.show) ?? null }
  const [show] = startedShows(shows)
  if (show === undefined) return null
  return { room: (rooms ?? []).find(room => room.show === show.path) ?? null, show }
}

export function currentEpisode({ room, show }) {
  if (room) return room.index + 1
  if (show?.resume) return show.resume.index + 1
  const total = show?.total ?? show?.episodes ?? 1
  return Math.min(Math.max(1, total), (show?.finished ?? 0) + 1)
}

export const STRIP_MAX = 18
const STRIP_BEFORE = 6

export function episodeStrip(episodes, current, max = STRIP_MAX) {
  const start = Math.max(0, Math.min(current - 1 - STRIP_BEFORE, episodes.length - max))
  return episodes.slice(start, start + max).map(episode => ({
    n: episode.n,
    state: episode.n === current ? 'current' : episode.watch?.finished ? 'done' : episode.cached ? 'ready' : 'todo',
  }))
}

export function stripCounts(episodes, current) {
  return {
    watched: episodes.filter(episode => episode.watch?.finished).length,
    ahead: episodes.filter(episode => episode.n > current && episode.cached).length,
  }
}
