import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeJson } from './json-file.js'

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
export const REMARKS_DIR = '.source'

export function createRemarks({ source, logger, now = Date.now, danmakuMaxAgeMs = DAY_MS, commentsMaxAgeMs = HOUR_MS }) {
  const flying = new Map()

  async function read(file) {
    try {
      const copy = JSON.parse(await readFile(file, 'utf8'))
      return Number.isFinite(copy?.at) ? copy : null
    } catch {
      return null
    }
  }

  async function keep(file, value) {
    await writeJson(file, value)
  }

  function fetchInto(file, ask) {
    if (!flying.has(file)) {
      const run = (async () => {
        const copy = { ...await ask(), at: now() }
        await keep(file, copy)
        return copy
      })().finally(() => flying.delete(file))
      flying.set(file, run)
    }
    return flying.get(file)
  }

  async function copyOf(file, maxAgeMs, ask) {
    const copy = await read(file)
    if (copy === null) return fetchInto(file, ask)
    if (now() - copy.at > maxAgeMs) fetchInto(file, ask).catch(error => logger.warn('media hub: could not refresh %s: %s', file, error.message))
    return copy
  }

  function offering(work, verb) {
    const found = work?.source ? source(work.source) : undefined
    return found !== undefined && typeof found.offers === 'function' && found.offers(work.kind, verb) ? found : null
  }

  return {
    offered: work => ({ danmaku: offering(work, 'danmaku') !== null, comments: offering(work, 'comments') !== null }),

    async danmaku(show, work, number) {
      const found = offering(work, 'danmaku')
      if (found === null) return { items: [], at: null }
      return copyOf(join(show, REMARKS_DIR, 'danmaku', `${number}.json`), danmakuMaxAgeMs, async () => ({ items: await found.danmaku(work.id, number, work.kind) }))
    },

    async comments(show, work, cursor = '') {
      const found = offering(work, 'comments')
      if (found === null) return { total: 0, items: [], next: null, at: null }
      if (cursor !== '') return { ...await found.comments(work.id, work.kind, { cursor }), at: now() }
      return copyOf(join(show, REMARKS_DIR, 'comments.json'), commentsMaxAgeMs, () => found.comments(work.id, work.kind))
    },
  }
}
