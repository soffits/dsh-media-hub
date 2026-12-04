import { mkdir, readFile, readdir, rename, rm, stat, statfs, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { episodeNumber, isSourced, keyOf, noteFor, numbersOf, slotsOf, titleOf } from './episodes.js'
import { codedError } from './errors.js'
import { createJsonSaver, readJson } from './json-file.js'
import { isAudio, isMedia, matchSubtitles, naturalSort } from './library.js'
import { dropPrepared, preparedBytes } from './prepare.js'
import { safeRecap } from './presence.js'
import { isNearEnd } from './watchlog.js'

const DAY_MS = 86_400_000
const STOP_DIFF_S = 30
const REFINISH_MS = 3_600_000
const MAX_NAME = 120
const SUMS = 'SHA256SUMS.txt'

export function cleanName(value) {
  const name = String(value ?? '').replace(/[\u0000-\u001f\u007f/\\]/g, '').trim().slice(0, MAX_NAME)
  if (name === '' || name.startsWith('.')) throw codedError('invalid', 'give a name')
  return name
}

export function groupSeasons(shows) {
  const members = new Map()
  for (const show of shows) if (show.group) members.set(show.group, [...(members.get(show.group) ?? []), show])
  const placed = new Set()
  const ordered = []
  for (const show of shows) {
    if (!show.group) { ordered.push(show); continue }
    if (placed.has(show.group)) continue
    placed.add(show.group)
    const season = members.get(show.group).sort((a, b) => a.addedAt - b.addedAt)
    season.forEach((member, n) => { member.season = n + 1; member.seasons = season.length })
    ordered.push(...season)
  }
  shows.splice(0, shows.length, ...ordered)
}

export function createLibrary(options) {
  const { roots, stateDir, covers, inUse, download, forget, logger, now = Date.now } = options
  const metaFile = join(stateDir, 'shows.json')
  const cacheDir = join(stateDir, 'cache')
  let meta = {}
  const saver = createJsonSaver(metaFile, logger)
  const listeners = new Set()
  const changed = show => { for (const listener of listeners) listener(show) }

  async function load() {
    meta = (await readJson(metaFile, { logger })).value?.shows ?? {}
  }

  function save() {
    options.changed?.()
    return saver.save({ shows: meta })
  }

  const record = path => meta[path] ?? {}
  function update(path, patch) {
    meta[path] = { ...record(path), ...patch }
    save()
  }

  function showPath(path) {
    if (typeof path !== 'string') return null
    const target = resolve(path)
    return roots.includes(dirname(target)) && !basename(target).startsWith('.') ? target : null
  }

  const sourcedPaths = () => Object.keys(meta).filter(path => isSourced(meta[path]) && showPath(path) === path)

  function requireShow(path) {
    const target = showPath(path)
    if (target === null) throw codedError('not_found', 'not a show in the library')
    return target
  }

  function showOf(episodePath) {
    if (typeof episodePath !== 'string') return null
    return showPath(episodePath) ?? showPath(dirname(episodePath))
  }

  async function episodeFiles(path) {
    const info = await stat(path).catch(() => null)
    if (info === null) return null
    if (info.isFile()) return isMedia(basename(path)) ? [{ name: basename(path), size: info.size, mtimeMs: info.mtimeMs }] : null
    const files = []
    for (const name of naturalSort(await readdir(path).catch(() => []))) {
      if (!isMedia(name)) continue
      const file = await stat(join(path, name)).catch(() => null)
      if (file?.isFile()) files.push({ name, size: file.size, mtimeMs: file.mtimeMs })
    }
    return files
  }

  async function deleteEpisode(target, name) {
    await dropPrepared(cacheDir, join(target, name))
    await rm(join(target, name), { force: true })
    for (const sub of matchSubtitles(name, await readdir(target).catch(() => []))) await rm(join(target, sub.name), { force: true })
    await forgetSum(target, name)
    options.changed?.()
  }

  async function folderBytes(path) {
    const info = await stat(path).catch(() => null)
    if (info === null) return 0
    if (info.isFile()) return info.size
    let total = 0
    for (const name of await readdir(path).catch(() => [])) total += (await stat(join(path, name)).catch(() => null))?.size ?? 0
    return total
  }

  async function forgetSum(show, file) {
    const sums = join(show, SUMS)
    const text = await readFile(sums, 'utf8').catch(() => null)
    if (text !== null) await writeFile(sums, text.split('\n').filter(line => !line.endsWith(`  ${file}`) && !line.endsWith(` *${file}`)).join('\n'))
  }

  const note = (type, path, fields = {}) => options.record?.(type, { show: path, title: basename(path), ...fields })

  const autoDeletes = path => options.autoDeleteDays > 0 && dirname(path) === roots[0]

  function deletesAt(path) {
    const { countdownFrom, keep } = record(path)
    if (!countdownFrom || keep || !autoDeletes(path)) return null
    return countdownFrom + options.autoDeleteDays * DAY_MS
  }

  function watchOf(episodePath) {
    const show = showOf(episodePath)
    if (show === null) return null
    const entry = record(show)
    const file = basename(episodePath)
    const key = keyOf(entry, file)
    const finished = (entry.finished ?? []).some(name => keyOf(entry, name) === key)
    const at = noteFor(entry, entry.progress, file)
    if (!finished && !(at?.position > 0)) return null
    return { finished, position: at?.position ?? null, duration: at?.duration ?? null }
  }

  function watchOfItem(show, { slot, sourcePath }) {
    if (slot === undefined) return typeof sourcePath === 'string' ? watchOf(sourcePath) : null
    const entry = record(show)
    const finished = (entry.finished ?? []).some(name => episodeNumber(name) === slot)
    const at = Object.entries(entry.progress ?? {}).find(([name]) => episodeNumber(name) === slot)?.[1]
    if (!finished && !(at?.position > 0)) return null
    return { finished, position: at?.position ?? null, duration: at?.duration ?? null }
  }

  function otherStops(path, slots) {
    const entry = record(path)
    const shared = entry.resume
    const indexOf = file => slots.findIndex(slot => slot.key === keyOf(entry, file))
    return Object.entries(entry.stops ?? {})
      .filter(([, stop]) => indexOf(stop.file) >= 0 && (shared === undefined || stop.file !== shared.file || Math.abs(stop.position - shared.position) > STOP_DIFF_S))
      .map(([viewer, stop]) => ({ viewer, index: indexOf(stop.file), title: titleOf(stop.file), position: stop.position }))
  }

  function resumeFrom(path, slots) {
    const entry = record(path)
    const resume = entry.resume
    if (!resume) return null
    const index = slots.findIndex(slot => slot.key === keyOf(entry, resume.file))
    if (index < 0) return null
    if (isNearEnd(resume.position, resume.duration)) {
      return index + 1 < slots.length ? { index: index + 1, position: 0, title: slots[index + 1].title ?? '' } : null
    }
    return resume.position > 5 || index > 0 ? { index, position: resume.position, title: slots[index].title ?? titleOf(resume.file) } : null
  }

  function focusOf(path, slots) {
    const entry = record(path)
    const resume = entry.resume
    if (!resume) return 1
    const index = slots.findIndex(slot => slot.key === keyOf(entry, resume.file))
    if (index < 0) return 1
    if (isNearEnd(resume.position, resume.duration)) return index + 1 < slots.length ? slots[index + 1].n : null
    return slots[index].n
  }

  async function describe(path) {
    const info = await stat(path).catch(() => null)
    if (info === null) return null
    const files = await episodeFiles(path)
    const state = download(path)
    if ((files === null || files.length === 0) && state === null && !isSourced(record(path))) return null
    const names = (files ?? []).map(file => file.name)
    const entry = record(path)
    const slots = slotsOf(entry, files ?? [])
    if (names.length === 0 && state === null && !isSourced(entry)) return null
    const resume = resumeFrom(path, slots)
    const finished = slots.filter(slot => (entry.finished ?? []).some(name => keyOf(entry, name) === slot.key)).length
    return {
      path,
      name: basename(path),
      kind: info.isDirectory() ? 'folder' : 'file',
      media: names.length > 0 && names.every(isAudio) ? 'audio' : (entry.source?.kind === 'audio' ? 'audio' : 'video'),
      episodes: names.length,
      sourced: isSourced(entry),
      pinned: entry.pinned === true,
      total: entry.source?.episodes ?? null,
      size: await folderBytes(path),
      frame: files === null || files.length === 0 ? null : await covers.ofFrame(info.isFile() ? path : join(path, files[0].name)),
      source: entry.source ?? null,
      keep: entry.keep === true,
      watchedAt: entry.watchedAt ?? null,
      lastWatchedAt: entry.resume?.at ?? null,
      work: entry.work ?? null,
      follow: entry.follow ?? null,
      newSeason: entry.newSeason ?? null,
      newEpisodes: entry.newEpisodes ?? null,
      group: entry.group ?? null,
      autoDeletes: autoDeletes(path),
      deletesAt: deletesAt(path),
      resume,
      finished,
      recap: safeRecap(entry.recap ?? null, resume ? resume.index : finished),
      steps: entry.steps ?? null,
      stepsStarted: entry.stepsStarted ?? {},
      stops: otherStops(path, slots),
      inUse: inUse(path),
      download: state,
      addedAt: entry.addedAt ?? (info.birthtimeMs || info.mtimeMs),
    }
  }

  return {
    load,
    flush: () => saver.settled(),
    showPath,
    showOf,
    resumeFrom: async path => resumeFrom(path, slotsOf(record(path), (await episodeFiles(path)) ?? [])),
    watchOf,
    watchOfItem,
    onChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    async list() {
      const paths = []
      for (const root of roots) {
        for (const name of await readdir(root).catch(() => [])) if (!name.startsWith('.')) paths.push(join(root, name))
      }
      const shows = (await Promise.all(paths.map(path => describe(path)))).filter(show => show !== null)
      shows.sort((a, b) => b.addedAt - a.addedAt)
      groupSeasons(shows)
      const disk = await statfs(roots[0]).catch(() => null)
      return {
        shows,
        total: shows.reduce((sum, show) => sum + show.size, 0),
        free: disk === null ? null : disk.bavail * disk.bsize,
        autoDeleteDays: options.autoDeleteDays,
      }
    },

    async episodes(path) {
      const target = requireShow(path)
      const slots = slotsOf(record(target), (await episodeFiles(target)) ?? [])
      return slots.map(slot => ({
        n: slot.n,
        name: slot.file?.name ?? null,
        title: slot.title,
        size: slot.file?.size ?? 0,
        cached: slot.file !== null,
        watch: watchOfItem(target, { slot: isSourced(record(target)) ? slot.n : undefined, sourcePath: slot.file ? join(target, slot.file.name) : null }),
      }))
    },

    async directory(path) {
      const target = showPath(path)
      if (target === null || !isSourced(record(target))) return null
      const names = await readdir(target).catch(() => [])
      return slotsOf(record(target), (await episodeFiles(target)) ?? []).map(slot => ({
        n: slot.n,
        title: slot.title,
        path: slot.file ? join(target, slot.file.name) : null,
        subtitles: slot.file ? matchSubtitles(slot.file.name, names).map(sub => ({ path: join(target, sub.name), label: sub.label })) : [],
      }))
    },

    async sourcedShows() {
      return sourcedPaths()
    },

    async unskip(path, numbers) {
      update(path, { skip: (record(path).skip ?? []).filter(n => !numbers.includes(n)) })
    },

    async cachedNumbers(path) {
      return numbersOf(((await episodeFiles(path)) ?? []).map(file => file.name))
    },

    async cacheInfo(path) {
      const target = showPath(path)
      if (target === null || !isSourced(record(target))) return null
      const entry = record(target)
      const files = (await episodeFiles(target)) ?? []
      const slots = slotsOf(entry, files)
      return {
        source: entry.source,
        total: entry.source.episodes,
        cached: numbersOf(files.map(file => file.name)),
        finished: numbersOf(entry.finished ?? []),
        skip: new Set(entry.skip ?? []),
        pinned: entry.pinned === true,
        focus: focusOf(target, slots),
      }
    },

    async cacheEntries() {
      const out = []
      for (const path of sourcedPaths()) {
        const entry = meta[path]
        if (entry.pinned === true) continue
        for (const file of (await episodeFiles(path)) ?? []) {
          const n = episodeNumber(file.name)
          if (n === null) continue
          const watchedAt = noteFor(entry, entry.progress, file.name)?.at ?? 0
          out.push({ key: `${path}\0${n}`, show: path, n, bytes: file.size + await preparedBytes(cacheDir, join(path, file.name)), lastAt: Math.max(watchedAt, file.mtimeMs) })
        }
      }
      return out
    },

    async dropEpisodes(path, numbers, { reason }) {
      const target = requireShow(path)
      const gone = []
      for (const file of (await episodeFiles(target)) ?? []) {
        const n = episodeNumber(file.name)
        if (n === null || !numbers.includes(n)) continue
        await deleteEpisode(target, file.name)
        gone.push(n)
      }
      if (gone.length > 0) note('library.cacheDropped', target, { episodes: gone, reason })
      return gone
    },

    async pin(path, pinned, { by = null } = {}) {
      const target = requireShow(path)
      if (!isSourced(record(target))) throw codedError('invalid', 'only a show from a source can be kept offline')
      update(target, { pinned })
      note(pinned ? 'library.pinned' : 'library.unpinned', target, { by })
      return { path: target, pinned }
    },

    follows: () => Object.entries(meta).filter(([, entry]) => entry.follow && isSourced(entry)).map(([path, entry]) => ({ path, follow: entry.follow, source: entry.source, group: entry.group ?? null })),
    setFollow(path, follow) {
      update(path, { follow })
      changed(path)
    },
    mark: (path, patch) => update(path, patch),
    annotate(path, annotation) {
      const target = requireShow(path)
      update(target, { ...annotation, ...(annotation.steps !== undefined ? { stepsStarted: {} } : {}) })
      return target
    },
    stepStarted(path, id) {
      const target = requireShow(path)
      const entry = record(target)
      if (!(entry.steps ?? []).some(step => step.id === id)) return false
      update(target, { stepsStarted: { ...entry.stepsStarted, [id]: now() } })
      return true
    },
    dismiss: path => update(requireShow(path), { newSeason: null, newEpisodes: null }),
    setEpisodes(path, episodes) {
      const entry = record(path)
      update(path, { source: { ...entry.source, episodes } })
      changed(path)
    },

    setQuality(path, quality) {
      const target = requireShow(path)
      const entry = record(target)
      if (!isSourced(entry)) throw codedError('invalid', 'this show has no source to fetch from')
      update(target, { source: { ...entry.source, quality } })
    },

    workOf: path => record(path).work ?? null,
    workSource: path => (path === null || path === undefined ? null : record(path).source ?? null),
    keepWork(path, work) {
      if (meta[path]) update(path, { work })
    },
    setWork(path, work) {
      update(path, { work })
    },

    async adopt(path, source, { pinned = false } = {}) {
      await mkdir(path, { recursive: true })
      update(path, { source, addedAt: record(path).addedAt ?? now(), ...(pinned ? { pinned: true } : {}) })
    },

    async remove(path, { by = null, reason = 'by hand' } = {}) {
      const target = requireShow(path)
      if (inUse(target)) throw codedError('in_use', 'a room is playing this show; close the room first')
      await forget(target)
      await rm(target, { recursive: true, force: true })
      delete meta[target]
      await save()
      note('library.deleted', target, { by, reason })
      return { removed: target }
    },

    async removeEpisode(path, name, { by = null } = {}) {
      const target = requireShow(path)
      if ((await stat(target)).isFile()) return this.remove(target, { by })
      if (inUse(target)) throw codedError('in_use', 'a room is playing this show; close the room first')
      const file = cleanName(name)
      if (!isMedia(file)) throw codedError('invalid', 'not an episode')
      await deleteEpisode(target, file)
      note('library.episodeDeleted', target, { episode: titleOf(file), by })
      const entry = record(target)
      if (isSourced(entry) && episodeNumber(file) !== null) update(target, { skip: [...new Set([...(entry.skip ?? []), episodeNumber(file)])] })
      const left = await episodeFiles(target)
      if (!isSourced(entry) && left !== null && left.length === 0 && download(target) === null) return this.remove(target, { by })
      return { removed: join(target, file) }
    },

    async rename(path, name, { by = null } = {}) {
      const target = requireShow(path)
      if (inUse(target)) throw codedError('in_use', 'a room is playing this show; close the room first')
      if (download(target)?.active) throw codedError('in_use', 'this show is still downloading')
      const isFile = (await stat(target)).isFile()
      const clean = cleanName(name)
      const next = join(dirname(target), isFile && extname(clean) === '' ? `${clean}${extname(target)}` : clean)
      if (next === target) return { path: target }
      if (await stat(next).then(() => true, () => false)) throw codedError('exists', 'a show with that name is already in the library')
      await rename(target, next)
      if (meta[target] !== undefined) {
        meta[next] = meta[target]
        delete meta[target]
        await save()
      }
      note('library.renamed', next, { from: basename(target), by })
      return { path: next }
    },

    async keep(path, { by = null } = {}) {
      const target = requireShow(path)
      update(target, { keep: true })
      note('library.kept', target, { by })
      return { path: target, keep: true, deletesAt: null }
    },

    async countdown(path, { by = null } = {}) {
      const target = requireShow(path)
      if (!(options.autoDeleteDays > 0)) throw codedError('invalid', 'automatic deleting is off')
      if (!autoDeletes(target)) throw codedError('invalid', 'shows outside the hub\'s own library are never deleted on their own')
      const restart = deletesAt(target) !== null
      update(target, { keep: false, countdownFrom: now() })
      note(restart ? 'library.countdownRestarted' : 'library.countdownStarted', target, { by, deletesAt: new Date(deletesAt(target)).toISOString() })
      return { path: target, keep: false, deletesAt: deletesAt(target) }
    },

    async noteProgress(episodePath, position, duration, viewers = []) {
      const show = showOf(episodePath)
      if (show === null || !(position >= 0)) return
      const file = basename(episodePath)
      const entry = record(show)
      const stops = { ...entry.stops }
      for (const viewer of viewers) stops[viewer] = { file, position, at: now() }
      update(show, {
        resume: { file, position, duration: duration ?? null, at: now() },
        progress: { ...entry.progress, [file]: { position, duration: duration ?? entry.progress?.[file]?.duration ?? null, at: now() } },
        stops,
      })
      if (isNearEnd(position, duration)) await this.noteFinished(episodePath)
      else changed(show)
    },

    async noteFinished(episodePath) {
      const show = showOf(episodePath)
      if (show === null) return
      const entry = record(show)
      const finished = new Set(entry.finished ?? [])
      finished.add(basename(episodePath))
      const files = (await episodeFiles(show)) ?? []
      const names = files.map(file => file.name)
      const keys = slotsOf(entry, files).map(slot => slot.key)
      const done = new Set([...finished].map(name => keyOf(entry, name)))
      const complete = isSourced(entry) || names.length >= (entry.source?.episodes ?? names.length)
      const lastDone = complete && keys.length > 0 && done.has(keys[keys.length - 1])
      const allDone = complete && keys.every(key => done.has(key))
      const newFinish = (lastDone || allDone) && (!entry.watchedAt || now() - entry.watchedAt > REFINISH_MS)
      update(show, { finished: [...finished], ...(newFinish ? { watchedAt: now(), countdownFrom: now() } : {}) })
      if (newFinish && !entry.keep && autoDeletes(show)) note('library.countdownStarted', show, { by: null, reason: 'watched to the end', deletesAt: new Date(deletesAt(show)).toISOString() })
      changed(show)
    },

    async sweep() {
      for (const path of Object.keys(meta)) {
        const due = deletesAt(path)
        if (due === null || due > now() || inUse(path) || download(path)?.active) continue
        if (!(await stat(path).then(() => true, () => false))) {
          delete meta[path]
          save()
          continue
        }
        logger.info('deleting %s: its %d-day countdown ended', path, options.autoDeleteDays)
        await this.remove(path, { reason: 'countdown ended' }).catch(error => logger.warn('could not delete %s: %s', path, error.message))
      }
    },
  }
}

