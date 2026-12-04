const RELATED_FIELDS = ['id', 'title', 'kind', 'relation', 'author', 'score', 'cover', 'popularity', 'episodes', 'status', 'tags']

export function snapshotOf(info, at) {
  const related = (info.related ?? []).map(work => Object.fromEntries(RELATED_FIELDS.map(field => [field, work[field] ?? null])))
  return {
    title: info.title,
    kind: info.kind,
    author: info.author,
    score: info.score ?? null,
    blurb: info.blurb ?? '',
    cover: info.cover ?? null,
    popularity: info.popularity ?? null,
    episodes: info.episodes ?? null,
    status: info.status ?? '',
    tags: info.tags ?? [],
    latest: info.latest ?? '',
    meta: info.meta ?? [],
    related: related.map(work => ({ ...work, tags: work.tags ?? [] })),
    episodeTitles: info.episodeTitles ?? [],
    qualities: info.qualities ?? [],
    at,
  }
}

export const episodeTitle = (work, n) => work?.episodeTitles?.[n - 1] || null
