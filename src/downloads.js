import { join } from 'node:path'
import { codedError } from './errors.js'
import { createJsonSaver, readJson } from './json-file.js'
import { nextRun } from './window.js'

const ACTIVE = new Set(['queued', 'running'])

export const howOf = (source = {}) => ({ quality: source.quality ?? '', person: source.person ?? '', language: source.language ?? '' })

function nextOfRun(job, onDisk) {
  const [from, to] = job.current ?? [0, -1]
  for (let n = job.at ?? from; n <= to; n++) if (!onDisk.has(n)) return n
  return null
}

export function createDownloads({ stateDir, sources, have, hasSpace = async () => true, onFiles, onProgress = () => {}, onPartial = () => {}, logger, stopWaitMs = 10_000, now = Date.now }) {
  const file = join(stateDir, 'downloads.json')
  const jobs = new Map()
  let running = null
  let disposed = false
  const saver = createJsonSaver(file, logger)
  let notifying = Promise.resolve()

  async function letGo(busy) {
    const end = Date.now() + stopWaitMs
    while (busy()) {
      if (Date.now() > end) return logger.warn('a download did not stop when asked; going on without waiting for it')
      await new Promise(done => setTimeout(done, 50))
    }
  }

  function save() {
    return saver.save({ jobs: [...jobs.values()].map(({ controller, current, at, ...job }) => job) })
  }

  function notify(job) {
    notifying = notifying.then(() => onFiles(job)).catch(error => logger.warn('after a download step: %s', error.message))
    return notifying
  }

  function next() {
    const queued = [...jobs.values()].filter(job => job.status === 'queued')
    queued.sort((a, b) => Number(b.priority) - Number(a.priority) || a.createdAt - b.createdAt)
    return queued[0]
  }

  function pump() {
    if (disposed) return
    const candidate = next()
    if (candidate === undefined) return
    if (running !== null) {
      if (candidate.priority && !running.priority) running.controller.abort('yield')
      return
    }
    run(candidate)
  }

  async function run(job) {
    const source = sources.get(job.source)
    running = job
    job.status = 'running'
    job.error = null
    job.reason = null
    job.failed = []
    job.controller = new AbortController()
    const { signal } = job.controller
    save()
    try {
      if (source === undefined) throw codedError('unavailable', `source ${job.source} is not available`)
      for (;;) {
        const range = nextRun(job.want, await have(job.dir))
        if (range === null || signal.aborted) break
        if (!(await hasSpace())) throw codedError('no_space', 'the library disk is almost full; delete something first')
        job.current = range
        job.at = range[0]
        const result = await source.download({ ...howOf(job.how), id: job.id, dir: job.dir, from: range[0], to: range[1], signal, onStart: (n) => { job.at = n }, onEpisode: () => notify(job), onProgress: (n, progress) => onProgress(job, n, progress), onPartial: (n, partial) => onPartial(job, n, partial) })
        await notify(job)
        if (signal.aborted) break
        if (result.failed.length > 0) {
          job.failed = result.failed
          throw codedError('source_failed', `${result.failed.length} episodes could not be downloaded`)
        }
      }
      if (signal.aborted) {
        if (signal.reason === 'yield') job.status = 'queued'
      } else {
        job.status = 'done'
      }
    } catch (error) {
      logger.warn('download of %s failed: %s', job.title, error.message)
      job.status = 'failed'
      job.error = error.message
      job.reason = error.reason ?? null
    } finally {
      delete job.controller
      delete job.current
      delete job.at
      running = null
      if (job.status === 'done') jobs.delete(job.dir)
      save()
      if (job.status === 'failed') await notify(job)
      pump()
    }
  }

  return {
    async load() {
      const data = (await readJson(file, { logger })).value ?? {}
      for (const job of data.jobs ?? []) if (Array.isArray(job.want)) jobs.set(job.dir, { ...job, status: job.status === 'running' ? 'queued' : job.status })
      pump()
    },

    async want({ source, item, dir }, want, { priority = false, retry = false } = {}) {
      let job = jobs.get(dir)
      if (job === undefined) {
        if (want.length === 0) return null
        job = { dir, source, id: item.id, title: item.title, kind: item.kind, episodes: item.episodes ?? null, status: 'queued', error: null, reason: null, failed: [], priority, want, createdAt: now() }
        jobs.set(dir, job)
      }
      job.how = howOf(item.how)
      job.want = want
      job.priority = priority
      const onDisk = await have(dir)
      const first = want.find(n => !onDisk.has(n))
      if (first === undefined) {
        if (running === job) job.controller.abort('yield')
        else if (!ACTIVE.has(job.status) || job.status === 'failed') jobs.delete(dir)
        save()
        return null
      }
      if (job.status === 'failed' && retry) {
        job.status = 'queued'
        job.error = null
        job.reason = null
      }
      if (running === job && nextOfRun(job, onDisk) !== first) job.controller.abort('yield')
      save()
      pump()
      return job
    },

    state(dir) {
      const job = jobs.get(dir)
      if (job === undefined) return null
      return { status: job.status, active: ACTIVE.has(job.status), total: job.episodes, error: job.error, reason: job.reason ?? null, failed: job.failed.length, source: job.source, wanted: job.want.length }
    },

    job: dir => jobs.get(dir),

    retry(dir) {
      const job = jobs.get(dir)
      if (job === undefined) return null
      if (job.status === 'failed') {
        job.status = 'queued'
        job.error = null
        job.reason = null
      }
      save()
      pump()
      return job
    },

    switchHow(dir, how) {
      const job = jobs.get(dir)
      if (job === undefined) return
      job.how = howOf(how)
      if (running === job) job.controller.abort('yield')
      save()
    },

    async cancel(dir) {
      const job = jobs.get(dir)
      if (job === undefined) return
      jobs.delete(dir)
      job.controller?.abort('cancel')
      save()
      await letGo(() => running === job)
    },

    async dispose() {
      disposed = true
      running?.controller?.abort('stop')
      await letGo(() => running !== null)
      await saver.settled()
    },
  }
}
