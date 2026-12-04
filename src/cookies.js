import { randomBytes } from 'node:crypto'
import { copyFile, chmod, mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { codedError } from './errors.js'
import { createHostRules } from './hosts.js'

export const accountView = account => (account === null ? null : { name: account.name || account.person || '' })

export function createCookies(rules = [], io = {}) {
  const hostRules = createHostRules(rules, io)

  return {
    async account(url, person = '') {
      const rule = await hostRules.match(url)
      const accounts = (rule?.accounts ?? []).map(entry => ({ person: '', name: '', userAgent: '', share: false, ...entry }))
      return (person !== '' ? accounts.find(entry => entry.person === person) : undefined)
        ?? accounts.find(entry => entry.person === '')
        ?? accounts.find(entry => entry.share)
        ?? null
    },

    async use(account, dir) {
      if (account === null) return { args: [], done: async () => {} }
      await mkdir(dir, { recursive: true })
      const copy = join(dir, `.cookies-${randomBytes(6).toString('hex')}.txt`)
      try {
        await copyFile(account.file, copy)
        await chmod(copy, 0o600)
      } catch (error) {
        await rm(copy, { force: true })
        throw codedError('cookies_unavailable', `cannot read the cookies of the account ${accountView(account).name}: ${error.code ?? error.message}`)
      }
      const args = ['--cookies', copy, ...(account.userAgent ? ['--user-agent', account.userAgent] : [])]
      return { args, done: () => rm(copy, { force: true }) }
    },
  }
}
