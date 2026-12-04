import { json } from './person-routes.js'

export const EVENTS_PATH = '/api/media-hub/events'

export function createEventsRoute({ hub, streams }) {
  return {
    path: EVENTS_PATH,
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: async (request) => {
      const current = hub()
      if (current === undefined) return json(503, { error: { code: 'unavailable', message: 'The media hub is starting.' } })
      return streams.respond(request, ({ send }) => current.listenChanges(what => send({ type: 'change', what })))
    },
  }
}
