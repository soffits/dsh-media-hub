import { resultOf } from './sources/command.js'
import { codedError } from './errors.js'
import { run } from './sources/process.js'

export const RATINGS = Object.freeze(['loved', 'fine', 'not-for-me', 'unfinished'])

export const RATE_WITHIN_DAYS = 14
export const MAX_PENDING = 3

export const MAX_RECAP_CHARS = 1200
export const MAX_STEPS = 3
const STEP_ID = /^[a-z0-9][a-z0-9_-]{0,31}$/
const MAX_LABEL_CHARS = 120
const MAX_PROMPT_CHARS = 2000

export const PICKS_LIMIT = 8
const PICKS_TIMEOUT_MS = 60_000
const MAX_WHY_CHARS = 280

export function pendingRatings({ shows, events, person, now, days = RATE_WITHIN_DAYS, limit = MAX_PENDING }) {
  const since = now - days * 86_400_000
  const rated = new Set(events.filter(event => event.type === 'rating' && event.person === person).map(event => event.show))
  const asks = new Map()
  const offer = (show, title, why, at) => {
    if (typeof show !== 'string' || rated.has(show) || !(at >= since) || !(at <= now)) return
    const known = asks.get(show)
    if (known === undefined || known.at < at) asks.set(show, { show, title, why, at })
  }
  for (const show of shows) if (show.watchedAt) offer(show.path, show.work?.title ?? show.name, 'finished', show.watchedAt)
  for (const event of events) if (event.type === 'library.deleted') offer(event.show, event.title, 'removed', Date.parse(event.at))
  const present = new Set(shows.map(show => show.path))
  return [...asks.values()]
    .filter(ask => ask.why === 'finished' || !present.has(ask.show))
    .sort((a, b) => b.at - a.at)
    .slice(0, limit)
}

export function ratingLine({ show, title, rating }, person) {
  if (!RATINGS.includes(rating)) throw codedError('invalid_arguments', `rating must be one of ${RATINGS.join(', ')}`)
  if (typeof show !== 'string' || show === '') throw codedError('invalid_arguments', 'rating needs the show')
  return { show, title: typeof title === 'string' ? title.slice(0, 200) : '', rating, person: person.key, by: person.name }
}

const textOrPerLanguage = (value, max) => {
  if (typeof value === 'string' && value.trim() !== '') return value.trim().slice(0, max)
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const entries = Object.entries(value).filter(([tag, text]) => /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(tag) && typeof text === 'string' && text.trim() !== '')
    if (entries.length > 0) return Object.fromEntries(entries.map(([tag, text]) => [tag, text.trim().slice(0, max)]))
  }
  return null
}

export function parseAnnotation({ recap, steps } = {}) {
  const out = {}
  if (recap === null) out.recap = null
  else if (recap !== undefined) {
    if (typeof recap?.text !== 'string' || recap.text.trim() === '') throw codedError('invalid_arguments', 'recap needs text')
    if (!Number.isInteger(recap.upTo) || recap.upTo < 1) throw codedError('invalid_arguments', 'recap needs upTo, the last episode it covers (1 or more)')
    out.recap = { text: recap.text.trim().slice(0, MAX_RECAP_CHARS), upTo: recap.upTo }
  }
  if (steps === null) out.steps = null
  else if (steps !== undefined) {
    if (!Array.isArray(steps) || steps.length > MAX_STEPS) throw codedError('invalid_arguments', `steps is a list of at most ${MAX_STEPS}`)
    out.steps = steps.map((step, n) => {
      const id = step?.id ?? `step-${n + 1}`
      if (typeof id !== 'string' || !STEP_ID.test(id)) throw codedError('invalid_arguments', 'a step id is lowercase letters, digits, - and _')
      const label = textOrPerLanguage(step?.label, MAX_LABEL_CHARS)
      if (label === null) throw codedError('invalid_arguments', 'a step needs a label that says the step')
      const prompt = textOrPerLanguage(step?.prompt, MAX_PROMPT_CHARS)
      return { kind: 'step', id, label, ...(prompt === null ? {} : { payload: { prompt } }) }
    })
    if (new Set(out.steps.map(step => step.id)).size !== out.steps.length) throw codedError('invalid_arguments', 'step ids repeat')
    if (out.steps.length === 0) out.steps = null
  }
  return out
}

export const safeRecap = (recap, through) => (recap && recap.upTo <= through ? recap : null)

export function parsePicks(document, hasSource, limit = PICKS_LIMIT) {
  if (!Array.isArray(document?.picks)) throw new Error('the recommender answered without a picks list')
  const out = []
  const seen = new Set()
  for (const pick of document.picks) {
    const raw = pick?.work
    const why = typeof pick?.why === 'string' ? pick.why.trim().slice(0, MAX_WHY_CHARS) : ''
    if (typeof raw?.source !== 'string' || !hasSource(raw.source) || why === '') continue
    const work = resultOf(raw, null)
    if (work === null || work.title === '') continue
    const key = `${raw.source}\0${work.id}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ work: { ...work, source: raw.source, scoreLabel: typeof raw.scoreLabel === 'string' ? raw.scoreLabel.slice(0, 40) : '' }, why })
    if (out.length >= limit) break
  }
  return out
}

export async function recommend({ command, env = {}, cwd, hasSource }, { person, language, limit = PICKS_LIMIT, candidates = [] }) {
  const argv = [...command, 'recommend', '--json', '--limit', String(limit), ...(person.id ? ['--person', person.id] : []), ...(language ? ['--language', language] : [])]
  const result = await run(argv, { timeoutMs: PICKS_TIMEOUT_MS, cwd, env, input: JSON.stringify({ candidates }) })
  if (result.code !== 0) throw new Error(`exit ${result.code}: ${result.stderr.trim().split('\n').pop() ?? ''}`)
  return parsePicks(JSON.parse(result.stdout), hasSource, limit)
}
