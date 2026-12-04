export const EXTRAS = Object.freeze({
  newSeries: Object.freeze({ key: 'media:new_series', cost: 30, words: 'points.newSeries' }),
  bingeNight: Object.freeze({ key: 'media:binge_night', cost: 40, uses: 0, words: 'points.bingeNight' }),
})

const CLOCK = /^([01]?\d|2[0-3]):([0-5]\d)$/
const minutes = text => { const [, h, m] = CLOCK.exec(text); return Number(h) * 60 + Number(m) }

export function inNight(night, date) {
  const now = date.getHours() * 60 + date.getMinutes()
  const from = minutes(night.from)
  const to = minutes(night.to)
  return from <= to ? now >= from && now < to : now >= from || now < to
}

export function nightOf(night, date) {
  const evening = new Date(date)
  if (minutes(night.from) > minutes(night.to) && date.getHours() * 60 + date.getMinutes() < minutes(night.to)) evening.setDate(evening.getDate() - 1)
  const pad = n => String(n).padStart(2, '0')
  return `${evening.getFullYear()}-${pad(evening.getMonth() + 1)}-${pad(evening.getDate())}`
}

const wordsOf = (locales, key) => Object.fromEntries(Object.entries(locales).filter(([, ui]) => typeof ui[key] === 'string').map(([tag, ui]) => [tag, ui[key]]))

export function createExtras({ points, night, locales, now = Date.now }) {
  async function itemOf(extra) {
    const words = await locales()
    return {
      key: extra.key,
      cost: extra.cost,
      name: wordsOf(words, extra.words),
      about: wordsOf(words, `${extra.words}About`),
      ...(extra.uses === undefined ? {} : { uses: extra.uses }),
      ...(extra === EXTRAS.bingeNight ? { until: night.to } : {}),
    }
  }

  return {
    get enabled() { return points()?.enabled === true },
    wants({ isNew = false, starts = false }) {
      if (!this.enabled) return []
      return [...(isNew ? [EXTRAS.newSeries] : []), ...(starts && inNight(night, new Date(now())) ? [EXTRAS.bingeNight] : [])]
    },
    sourceOf(extra, subject) {
      return extra === EXTRAS.bingeNight ? `media:binge:${nightOf(night, new Date(now()))}` : `media:series:${subject}`
    },
    async pay(person, wants, { subject = '' } = {}) {
      const service = points()
      if (service === undefined || wants.length === 0) return []
      const tickets = []
      for (const extra of wants) {
        const ticket = await service.ticketFor(person, await itemOf(extra), { source: this.sourceOf(extra, subject) })
        if (ticket !== null) tickets.push({ extra, ticket })
      }
      return tickets
    },
    async use(person, tickets, { room, subject = '' }) {
      const service = points()
      if (service === undefined) return
      for (const { extra, ticket } of tickets) {
        await service.use(person, ticket, extra === EXTRAS.bingeNight ? `media:start:${room ?? subject}` : `media:series:${subject}`)
      }
    },
  }
}
