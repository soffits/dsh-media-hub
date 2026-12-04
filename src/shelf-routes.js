import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { attachment } from './books.js'
import { SECURITY_HEADERS, rangePlan } from './http.js'
import { personOf } from './people.js'
import { body, failure, json } from './person-routes.js'

export const SHELF_PATH = '/api/media-hub/shelf'

export async function fileResponse(request, { path, name, type }) {
  const info = await stat(path).catch(() => null)
  if (info === null || !info.isFile()) return json(404, { error: { code: 'not_found', message: 'the file is gone' } })
  const plan = rangePlan(request.headers.get('range'), info.size)
  const headers = { ...SECURITY_HEADERS, 'content-type': type, 'content-disposition': attachment(name), 'accept-ranges': 'bytes', ...plan.headers }
  const stream = plan.status === 416 || request.method === 'HEAD' || info.size === 0 ? null : Readable.toWeb(createReadStream(path, { start: plan.start, end: plan.end }))
  return new Response(stream, { status: plan.status, headers })
}

export function createShelfRoutes({ books, identity }) {
  const handle = fn => async (request) => {
    const shelves = books()
    if (shelves === undefined) return json(503, { error: { code: 'unavailable', message: 'The shelf is starting.' } })
    try {
      const person = personOf(identity())
      await shelves.seen(person)
      return await fn(request, shelves, person)
    } catch (error) {
      return failure(error)
    }
  }
  const param = (request, name) => new URL(request.url).searchParams.get(name) ?? ''

  return [
    { path: SHELF_PATH, methods: ['GET'], requestBody: 'buffered', fetch: handle(async (request, shelves, person) => json(200, { ...await shelves.list(person.key), person: { name: person.name, verified: person.verified } })) },
    {
      path: `${SHELF_PATH}/add`,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: handle(async (request, shelves, person) => {
        const input = await body(request)
        return json(200, { entry: await shelves.add(person.key, { source: input.source, id: input.id, format: input.format, title: input.title, author: input.author, by: person.name }) })
      }),
    },
    { path: `${SHELF_PATH}/retry`, methods: ['POST'], requestBody: 'buffered', fetch: handle(async (request, shelves, person) => json(200, { entry: await shelves.retry(person.key, (await body(request)).entry) })) },
    { path: `${SHELF_PATH}/remove`, methods: ['POST'], requestBody: 'buffered', fetch: handle(async (request, shelves, person) => json(200, await shelves.remove(person.key, (await body(request)).entry))) },
    {
      path: `${SHELF_PATH}/file`,
      methods: ['GET', 'HEAD'],
      requestBody: 'buffered',
      fetch: handle(async (request, shelves, person) => {
        const file = await shelves.file(person.key, param(request, 'entry'))
        return file === null ? json(404, { error: { code: 'not_found', message: 'not on your shelf, or not downloaded yet' } }) : fileResponse(request, file)
      }),
    },
  ]
}
