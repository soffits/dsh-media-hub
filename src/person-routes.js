import { SECURITY_HEADERS, errorBody, pick, statusOf } from './http.js'
import { personOf } from './people.js'

export const PERSON_PATH = '/api/media-hub'

export const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { ...SECURITY_HEADERS, 'content-type': 'application/json; charset=utf-8' } })
export const failure = error => json(statusOf(error), errorBody(error))

export async function body(request) {
  try {
    const value = await request.json()
    return value !== null && typeof value === 'object' ? value : {}
  } catch {
    throw Object.assign(new Error('request body is not JSON'), { status: 400 })
  }
}

const text = value => (typeof value === 'string' ? value : '')

export function createPersonRoutes({ hub, identity }) {
  const handle = fn => async (request) => {
    const current = hub()
    if (current === undefined) return json(503, { error: { code: 'unavailable', message: 'The media hub is starting.' } })
    try {
      return json(200, await fn(request, current, personOf(identity())))
    } catch (error) {
      return failure(error)
    }
  }
  const param = (request, name) => new URL(request.url).searchParams.get(name) ?? ''

  return [
    {
      path: `${PERSON_PATH}/info`,
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: handle((request, current, person) => current.info(param(request, 'source'), param(request, 'id'), { person: person.id, language: param(request, 'language') })),
    },
    {
      path: `${PERSON_PATH}/fetch`,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: handle(async (request, current, person) => {
        const input = await body(request)
        return current.fetch({ ...pick(input, ['source', 'id', 'watch', 'together', 'all', 'quality', 'by']), language: text(input.language), person: person.id })
      }),
    },
    {
      path: `${PERSON_PATH}/rooms`,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: handle(async (request, current, person) => {
        const input = await body(request)
        return current.createRoom({ ...pick(input, ['path', 'title', 'by', 'start']), fromPanel: true, person: person.id })
      }),
    },
    {
      path: `${PERSON_PATH}/ratings`,
      methods: ['GET', 'POST'],
      requestBody: 'buffered',
      fetch: handle(async (request, current, person) => (request.method === 'GET'
        ? { pending: await current.pendingRatings(person) }
        : current.rate(await body(request), person))),
    },
    {
      path: `${PERSON_PATH}/picks`,
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: handle((request, current, person) => current.picks(person, { language: param(request, 'language') })),
    },
    {
      path: `${PERSON_PATH}/steps`,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: handle(async (request, current, person) => {
        const input = await body(request)
        return current.startStep(text(input.path), text(input.id), person)
      }),
    },
  ]
}
