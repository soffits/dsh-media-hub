import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { statfs, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createCache } from './cache.js'
import { createBooks } from './books.js'
import { createCovers } from './covers.js'
import { codedError } from './errors.js'
import { applyFilters, interleave } from './filters.js'
import { createDownloads } from './downloads.js'
import { createRoomService } from './hub.js'
import { createJournal } from './journal.js'
import { cleanName, createLibrary } from './shows.js'
import { ALL_SOURCES, EPISODE_BYTES, describeSources } from './sources/index.js'
import { AUTO, isQuality } from './quality.js'
import { createRemarks } from './remarks.js'
import { LOG_NAME, createWatchLog } from './watchlog.js'
import { createFollows, dueFollows, nextCheckAt, seenAtStart } from './follow.js'
import { parseAnnotation, pendingRatings, ratingLine } from './presence.js'
import { createExtras } from './points.js'
import { LOCALE_DIR, readWords } from './locales.js'
import { snapshotOf } from './work.js'
import { createNotices } from '@soffits/dsh-plugin-sdk/host'
import { createCopies } from './copies.js'
import { createDiscover } from './discover.js'
import { createWorkRefresh } from './work-refresh.js'

const HOUR_MS = 3_600_000
const MIN_FREE_BYTES = 1e9

const NO_CONVERTER = Object.freeze({ command: '', available: async () => false })

export function createMediaHub(options) {
  const { stateDir, libraryRoots, logger, now = Date.now } = options
  const sources = new Map(options.sources.map(source => [source.id, source]))
  const covers = createCovers({ dir: join(stateDir, 'covers'), capBytes: options.coverCacheBytes, ffmpeg: options.tools.ffmpeg, logger }, id => sources.get(id))
  const log = createWatchLog({ file: join(stateDir, LOG_NAME), now, logger })
  const changes = createNotices({ spacingMs: options.changeIntervalMs ?? 300 })
  const points = createExtras({ points: options.points ?? (() => undefined), night: options.bingeNight ?? { from: '01:00', to: '06:00' }, locales: () => readWords(LOCALE_DIR, logger), now })
  const books = createBooks({ changed: () => changes.notify('shelf'), dir: join(stateDir, 'books'), sources, capBytes: options.books?.capBytes ?? 0, converter: options.books?.converter ?? NO_CONVERTER, covers, logger, now })
  let rooms
  let cache
  const downloads = createDownloads({
    stateDir,
    sources,
    have: dir => library.cachedNumbers(dir),
    hasSpace: async () => {
      const disk = await statfs(libraryRoots[0]).catch(() => null)
      return disk === null || disk.bavail * disk.bsize >= MIN_FREE_BYTES
    },
    onFiles,
    onProgress: (job, number, progress) => { rooms.downloadProgress(job.dir, number, progress); changes.notify('library') },
    onPartial: (job, number, partial) => rooms.streamEpisode(job.dir, number, partial),
    logger,
    now,
  })
  const remarks = createRemarks({ source: id => sources.get(id), logger, now })
  const refreshWork = createWorkRefresh({ source: id => sources.get(id), keep: (path, work) => library.keepWork(path, work), maxAgeMs: options.workMaxAgeMs, logger, now })
  const library = createLibrary({
    changed: () => changes.notify('library'),
    roots: libraryRoots,
    stateDir,
    autoDeleteDays: options.autoDeleteDays,
    covers,
    inUse: path => rooms.usesPath(path),
    download: path => downloads.state(path),
    forget: path => downloads.cancel(path),
    record: (type, fields) => log.append(type, fields),
    logger,
    now,
  })
  const journal = createJournal({ log, library, now })
  rooms = createRoomService({
    ...options,
    watchOf: (item, show) => library.watchOfItem(show, item),
    directory: path => library.directory(path),
    focus: (show, change) => { cache.refresh(show, change).catch(() => {}) },
    observe: (type, detail) => {
      journal(type, detail)
      if (type !== 'progress') changes.notify('rooms')
    },
  })
  cache = createCache({ library, downloads, rooms, window: options.cache, logger })
  library.onChange((show) => {
    rooms.refreshShow(show)
    cache.refresh(show).catch(() => {})
  })
  const copies = createCopies({ file: join(stateDir, 'discover.json'), changed: () => changes.notify('discover'), maxAgeMs: options.discoverMaxAgeMs, logger, now })
  const discover = createDiscover({
    copies,
    sources,
    covers,
    recommender: { command: options.recommender?.command ?? [], env: options.recommender?.env ?? {}, cwd: stateDir, hasSource: id => sources.has(id) },
  })
  const sweepTimer = setInterval(() => {
    library.sweep().catch(error => logger.warn('library sweep: %s', error.message))
    cache.enforce().catch(() => {})
  }, HOUR_MS)

  function roomShow(id) {
    const room = rooms.listRooms().find(entry => entry.id === id)
    if (room === undefined) throw codedError('not_found', 'no such room')
    return room.show
  }

  async function onFiles(job) {
    changes.notify('library')
    await rooms.syncShow(job.dir)
    if (job.status === 'failed') rooms.failWaiting(job.dir, job.error ?? 'the download failed', job.reason ?? null)
    await cache.enforce()
  }

  function notify(event) {
    const [command, ...args] = options.notifyCommand ?? []
    if (command === undefined) return
    try {
      const child = spawn(command, args, { stdio: ['pipe', 'ignore', 'ignore'] })
      child.on('error', error => logger.warn('notify command failed: %s', error.message))
      child.stdin.on('error', () => {})
      child.stdin.end(`${JSON.stringify({ ...event, at: now() })}\n`)
    } catch (error) {
      logger.warn('notify command failed: %s', error.message)
    }
  }

  const followStart = (info, at = now()) => ({ since: at, seen: seenAtStart(info.id, info), checkedAt: at, nextAt: nextCheckAt(at, (options.follow?.random ?? Math.random)()) })

  async function adoptEmpty(sourceId, item) {
    if (!(item.episodes > 0)) throw codedError('empty', `${item.title || item.id} has no episodes yet`)
    const dir = await folderFor(sourceId, item)
    await library.adopt(dir, { source: sourceId, id: item.id, kind: item.kind, episodes: item.episodes, title: item.title })
    library.setWork(dir, snapshotOf(item, now()))
    return dir
  }

  const follows = createFollows({
    library,
    source: id => sources.get(id),
    refreshed: ({ path, info }) => library.setWork(path, snapshotOf(info, now())),
    async addSeason(sourceId, season, { path, group }) {
      const info = await source(sourceId).info(season.id)
      const dir = await adoptEmpty(sourceId, info)
      library.mark(path, { group })
      library.mark(dir, { group, newSeason: { at: now(), from: library.workSource(path)?.title ?? '' } })
      library.setFollow(dir, followStart(info))
      return dir
    },
    record: (type, fields) => log.append(type, fields),
    notify,
    logger,
    now,
    ...options.follow,
  })

  const shownEntry = (show) => {
    const entry = { source: library.workSource(show), work: library.workOf(show) }
    refreshWork(show, entry)
    return entry
  }

  const withCovers = show => (show.work && show.source?.source ? { ...show, work: covers.decorate(show.source.source, show.work) } : show)

  function source(id) {
    const found = sources.get(id)
    if (found === undefined) throw codedError('not_found', `no source ${String(id)}`)
    return found
  }

  async function isNewSeries(sourceId, item) {
    if (!(item.episodes > 1)) return false
    const works = [item, ...(item.related ?? []).filter(other => other.relation === 'season' && other.id)]
    const inLibrary = new Set((await library.list()).shows.filter(show => show.source).map(show => `${show.source.source}\n${show.source.id}`))
    const logged = new Set((await log.read()).map(event => event.show).filter(Boolean))
    return !works.some(work => inLibrary.has(`${sourceId}\n${work.id}`) || foldersFor(sourceId, work).some(path => logged.has(path)))
  }

  function foldersFor(sourceId, work) {
    const name = cleanName(work.title ?? '')
    const mark = createHash('sha256').update(`${sourceId}\n${work.id}`).digest('hex').slice(0, 8)
    return [name, `${name} (${mark})`].map(candidate => join(libraryRoots[0], candidate))
  }

  async function folderFor(sourceId, item) {
    for (const path of foldersFor(sourceId, item)) {
      const exists = await stat(path).then(() => true, () => false)
      const shows = (await library.list()).shows
      const owner = shows.find(show => show.path === path)
      if (!exists || (owner?.source?.source === sourceId && owner.source.id === item.id)) return path
    }
    throw codedError('exists', `${cleanName(item.title)} is already in the library`)
  }

  return {
    async load() {
      await library.load()
      await books.load()
      await rooms.load()
      await downloads.load()
      await library.sweep().catch(error => logger.warn('library sweep: %s', error.message))
      await cache.refreshActive().catch(() => {})
      follows.start()
    },

    async createRoom(input) {
      const person = typeof input.person === 'string' ? input.person : ''
      const tickets = await points.pay(person, points.wants({ starts: true }))
      let start = input.start ?? null
      if (start === null && typeof input.path === 'string') {
        const show = library.showPath(input.path)
        if (show !== null) start = await library.resumeFrom(show)
      }
      if (typeof input.path === 'string') follows.opened(library.showPath(input.path))
      const show = typeof input.path === 'string' ? library.showPath(input.path) : null
      const from = show === null ? null : library.workSource(show)
      if (from && typeof input.person === 'string' && from.person !== input.person) library.mark(show, { source: { ...from, person: input.person } })
      const opened = await rooms.createRoom({ ...input, start })
      await points.use(person, tickets, { room: opened.room?.id })
      return opened
    },
    watchTogether: id => rooms.watchTogether(id),
    waitReady: (...args) => rooms.waitReady(...args),
    room: id => rooms.room(id),
    async listRooms() {
      return Promise.all(rooms.listRooms().map(async ({ file, ...room }) => {
        const show = room.show === null ? null : withCovers({ source: library.workSource(room.show), work: library.workOf(room.show) })
        return { ...room, cover: show?.work?.cover ?? null, frame: file === null ? null : await covers.ofFrame(file, room.duration > 30 ? Math.round(room.duration / 10) : 3) }
      }))
    },
    closeRoom: id => rooms.closeRoom(id),
    attach: (ws, id) => rooms.attach(ws, id),
    mediaFile: (...args) => rooms.mediaFile(...args),
    subtitleFile: (...args) => rooms.subtitleFile(...args),
    linkFor: id => rooms.linkFor(id),
    sweep: () => rooms.sweep(),
    pruneCache: days => rooms.pruneCache(days),

    async pendingRatings(person) {
      const [list, events] = await Promise.all([library.list(), log.read()])
      return pendingRatings({ shows: list.shows, events, person: person.key, now: now() })
    },
    async rate(input, person) {
      await log.append('rating', ratingLine(input, person))
      changes.notify('library')
      return { ok: true }
    },
    trending: (sourceId, kind) => discover.trending(sourceId, kind),
    picks: (person, narrow) => discover.picks(person, narrow),
    annotate(path, input) {
      const show = library.annotate(path, parseAnnotation(input))
      return { ok: true, show }
    },
    async startStep(path, id, person) {
      const show = library.showPath(path)
      if (show === null || !library.stepStarted(show, id)) throw codedError('not_found', 'no such step')
      await log.append('step.started', { show, title: library.workOf(show)?.title ?? '', step: id, person: person.key, by: person.name })
      return { ok: true }
    },

    async library() {
      const list = await library.list()
      for (const show of list.shows) if (show.source?.source) refreshWork(show.path, { source: show.source, work: show.work })
      return { ...list, shows: list.shows.map(withCovers) }
    },
    roomWork(id) {
      const show = roomShow(id)
      const from = library.workSource(show)
      return {
        work: show === null ? null : withCovers(shownEntry(show)).work ?? null,
        source: from?.source ?? null,
        id: from?.id ?? null,
        quality: from?.quality || AUTO,
        ...remarks.offered(from),
      }
    },
    async roomDanmaku(id, index) {
      const show = roomShow(id)
      const from = library.workSource(show)
      const number = rooms.slotOf(id, index)
      if (from === null || number === undefined) return { items: [], at: null }
      const answer = await remarks.danmaku(show, from, number)
      if (number < (from.episodes ?? 0)) remarks.danmaku(show, from, number + 1).catch(error => logger.warn('media hub: danmaku of %s episode %d: %s', show, number + 1, error.message))
      return answer
    },
    roomComments(id, cursor = '') {
      const show = roomShow(id)
      const from = library.workSource(show)
      return from === null ? { total: 0, items: [], next: null, at: null } : remarks.comments(show, from, cursor)
    },
    async roomQuality(id, quality) {
      const show = roomShow(id)
      const offered = show === null ? [] : library.workOf(show)?.qualities ?? []
      if (!isQuality(quality) || !offered.includes(quality)) throw codedError('invalid', 'the show is not offered in this quality')
      await cache.requality(show, quality)
      return { quality }
    },
    episodes: path => library.episodes(path),
    removeShow: (path, by) => library.remove(path, { by }),
    removeEpisode: (path, name, by) => library.removeEpisode(path, name, { by }),
    renameShow: (path, name, by) => library.rename(path, name, { by }),
    keepShow: (path, by) => library.keep(path, { by }),
    countdownShow: (path, by) => library.countdown(path, { by }),
    sweepLibrary: () => library.sweep(),

    books,

    sources: () => describeSources([...sources.values()]),
    async search(sourceId, query, kind, offset = 0, filters = {}) {
      const ask = async (one) => {
        const { results, next } = await one.search(query, { kind, offset, filters })
        return { results: applyFilters(results, filters).map(work => ({ ...covers.decorate(one.id, work), source: one.id })), next }
      }
      if (sourceId !== ALL_SOURCES) return ask(source(sourceId))
      const candidates = []
      for (const one of sources.values()) {
        if (typeof one.search === 'function' && one.kinds.some(entry => entry.id === kind) && await one.available()) candidates.push(one)
      }
      const answers = await Promise.allSettled(candidates.map(one => ask(one)))
      const failed = answers.flatMap((answer, index) => (answer.status === 'rejected' ? [{ source: candidates[index].id, message: answer.reason?.message ?? String(answer.reason) }] : []))
      if (candidates.length > 0 && failed.length === candidates.length) throw codedError('source_failed', failed.map(entry => entry.message).join('; '))
      return { results: interleave(answers.map(answer => (answer.status === 'fulfilled' ? answer.value.results : []))), next: null, failed }
    },
    info: async (sourceId, id, asking = {}) => ({ ...covers.decorate(sourceId, await source(sourceId).info(id, asking)), source: sourceId }),
    coverFile: key => covers.file(key),

    async fetch({ source: sourceId, id, watch = false, together = false, all = false, quality = '', by = '', person = '', language = '' }) {
      const item = await source(sourceId).info(id, { person, language })
      if (!(item.episodes > 0)) throw codedError('empty', `${item.title || id} has no episodes`)
      const dir = await folderFor(sourceId, item)
      const subject = `${sourceId}:${item.id}`
      const isNew = points.enabled && await isNewSeries(sourceId, item)
      const disk = await statfs(libraryRoots[0]).catch(() => null)
      if (disk !== null && disk.bavail * disk.bsize < MIN_FREE_BYTES) throw codedError('no_space', 'the library disk is almost full; delete something first')
      const tickets = await points.pay(person, points.wants({ isNew, starts: watch }), { subject })
      const how = { ...(isQuality(quality) ? { quality } : {}), person, language }
      await library.adopt(dir, { source: sourceId, id: item.id, kind: item.kind, episodes: item.episodes, title: item.title, ...how }, { pinned: all })
      library.setWork(dir, snapshotOf(item, now()))
      let room = null
      if (watch) room = (await rooms.createRoom({ source: 'local', path: dir, title: item.title, by, person, together, start: await library.resumeFrom(dir) })).room
      else await cache.refresh(dir, { retry: true })
      await points.use(person, tickets, { room: room?.id, subject })
      const count = all ? item.episodes : Math.min(item.episodes, options.cache.ahead + 1)
      return { path: dir, title: item.title, episodes: item.episodes, estimate: count * (EPISODE_BYTES[item.kind] ?? EPISODE_BYTES.drama), room, download: downloads.state(dir) }
    },

    async followWork({ source: sourceId, id, follow = true }) {
      const found = (await library.list()).shows.find(show => show.source?.source === sourceId && show.source.id === id)
      if (!follow) {
        if (found) library.setFollow(found.path, null)
        return { path: found?.path ?? null, follow: false }
      }
      if (found) {
        if (!found.follow) library.setFollow(found.path, followStart({ ...(found.work ?? {}), id }, now()))
        return { path: found.path, follow: true }
      }
      const info = await source(sourceId).info(id)
      const dir = await adoptEmpty(sourceId, info)
      library.setFollow(dir, followStart(info))
      return { path: dir, follow: true }
    },
    checkFollow: path => follows.check(path),
    sweepFollows: () => follows.sweep(),
    followsDue: at => dueFollows(library.follows(), at),
    dismissNews: path => library.dismiss(path),

    async pinShow(path, pinned, by) {
      const answer = await library.pin(path, pinned, { by })
      await cache.refresh(answer.path, { retry: true })
      return answer
    },

    async retryDownload(path) {
      const show = library.showPath(path)
      if (show === null || downloads.job(show) === undefined) throw codedError('not_found', 'no download for this show')
      downloads.retry(show)
      await cache.refresh(show, { retry: true })
      return { download: downloads.state(show) }
    },

    async cancelDownload(path) {
      const show = library.showPath(path)
      if (show !== null) await downloads.cancel(show)
      return { cancelled: resolve(path) }
    },

    download: path => {
      const show = library.showPath(path)
      return show === null ? null : downloads.state(show)
    },

    history: opts => log.history(opts),
    logFile: log.file,

    listenChanges: listener => changes.listen(listener),

    async dispose() {
      changes.close()
      clearInterval(sweepTimer)
      follows.stop()
      await books.dispose()
      await downloads.dispose()
      await rooms.dispose()
      await covers.settle()
      await library.flush()
      await log.flush()
    },
  }
}
