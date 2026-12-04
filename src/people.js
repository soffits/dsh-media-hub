import { createHash } from 'node:crypto'

export const OWNER = 'owner'

export function personOf(identityService) {
  const identity = typeof identityService?.current === 'function' ? identityService.current() : null
  if (identity === null || typeof identity?.id !== 'string' || identity.id === '') return { key: OWNER, id: '', name: '', verified: false }
  const key = createHash('sha256').update(`${identity.issuer ?? ''}\n${identity.id}`).digest('hex').slice(0, 20)
  return { key, id: identity.id, name: typeof identity.name === 'string' ? identity.name.slice(0, 80) : '', verified: true }
}
