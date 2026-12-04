import { readFile, stat } from 'node:fs/promises'
import { codedError } from './errors.js'

export function hostOf(url) {
  try {
    return new URL(url).hostname.toLowerCase().replace(/\.$/, '')
  } catch {
    return ''
  }
}

export const parseHosts = text => text.split('\n').map(line => line.split('#')[0].trim().toLowerCase()).filter(Boolean)

export function hostMatches(host, pattern) {
  if (host === '') return false
  if (pattern === '*') return true
  if (pattern.startsWith('.')) return host.endsWith(pattern)
  return host === pattern || host.endsWith(`.${pattern}`)
}

export function createHostRules(rules = [], io = {}) {
  const read = io.read ?? (path => readFile(path, 'utf8'))
  const version = io.version ?? (async path => (await stat(path)).mtimeMs)
  const files = new Map()

  async function patternsOf(rule) {
    const listed = (rule.hosts ?? []).map(pattern => pattern.trim().toLowerCase()).filter(Boolean)
    if (!rule.hostsFile) return listed
    try {
      const current = await version(rule.hostsFile)
      if (files.get(rule.hostsFile)?.version !== current) files.set(rule.hostsFile, { version: current, patterns: parseHosts(await read(rule.hostsFile)) })
    } catch (error) {
      files.delete(rule.hostsFile)
      throw codedError('hosts_unreadable', `cannot read the hosts file ${rule.hostsFile}: ${error.message}`)
    }
    return [...listed, ...files.get(rule.hostsFile).patterns]
  }

  return {
    async match(...urls) {
      const hosts = urls.map(hostOf).filter(Boolean)
      for (const rule of rules) {
        const patterns = await patternsOf(rule)
        if (hosts.some(host => patterns.some(pattern => hostMatches(host, pattern)))) return rule
      }
      return null
    },
  }
}
