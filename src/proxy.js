import { createWriteStream } from 'node:fs'
import { connect } from 'node:net'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { pipeline } from 'node:stream/promises'
import { HttpsProxyAgent } from 'https-proxy-agent'
import { SocksProxyAgent } from 'socks-proxy-agent'
import { codedError } from './errors.js'
import { createHostRules, hostOf } from './hosts.js'

export const PROXY_URL = /^(socks4a?|socks5h?|https?):\/\/[^\s/]+\/?$/
const MAX_REDIRECTS = 5
const USER_AGENT = 'dsh-media-hub'
const PROBE_TIMEOUT_MS = 3000

export function proxyAnswers(proxy, timeoutMs = PROBE_TIMEOUT_MS) {
  const { hostname, port, protocol } = new URL(proxy)
  const defaultPort = protocol.startsWith('socks') ? 1080 : protocol === 'https:' ? 443 : 80
  return new Promise((resolve) => {
    const socket = connect({ host: hostname.replace(/^\[|\]$/g, ''), port: Number(port) || defaultPort })
    const done = (up) => { socket.destroy(); resolve(up) }
    socket.setTimeout(timeoutMs, () => done(false))
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
  })
}

export function createProxies(rules = [], io = {}) {
  const hostRules = createHostRules(rules, io)
  const agents = new Map()

  async function route(url, page = '') {
    try {
      return (await hostRules.match(url, page))?.url ?? ''
    } catch (error) {
      throw codedError('proxy_unavailable', error.message)
    }
  }

  function agentFor(proxy) {
    if (proxy === '') return undefined
    if (!agents.has(proxy)) agents.set(proxy, proxy.startsWith('socks') ? new SocksProxyAgent(proxy) : new HttpsProxyAgent(proxy))
    return agents.get(proxy)
  }

  async function get(url, page, timeoutMs) {
    const protocol = new URL(url).protocol
    if (protocol !== 'https:' && protocol !== 'http:') throw codedError('invalid', `not a web address: ${url}`)
    const agent = agentFor(await route(url, page))
    return new Promise((resolve, reject) => {
      const send = protocol === 'https:' ? httpsRequest : httpRequest
      const req = send(url, { agent, headers: { 'user-agent': USER_AGENT, accept: 'image/*,*/*;q=0.5' }, timeout: timeoutMs }, resolve)
      req.on('timeout', () => req.destroy(codedError('timeout', `no answer from ${hostOf(url)} in ${timeoutMs / 1000} s`)))
      req.on('error', reject)
      req.end()
    })
  }

  return {
    route,

    async download(url, file, { page = '', maxBytes, timeoutMs }) {
      let target = url
      for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        const response = await get(target, page, timeoutMs)
        const { statusCode = 0, headers } = response
        if (statusCode >= 300 && statusCode < 400 && headers.location) {
          response.resume()
          target = new URL(headers.location, target).href
          continue
        }
        if (statusCode !== 200) {
          response.resume()
          throw codedError('fetch_failed', `${hostOf(target)} answered ${statusCode}`)
        }
        if (Number(headers['content-length']) > maxBytes) {
          response.destroy()
          throw codedError('too_large', `the file is over ${maxBytes} bytes`)
        }
        let received = 0
        response.on('data', (chunk) => {
          received += chunk.length
          if (received > maxBytes) response.destroy(codedError('too_large', `the file is over ${maxBytes} bytes`))
        })
        await pipeline(response, createWriteStream(file))
        return
      }
      throw codedError('fetch_failed', `more than ${MAX_REDIRECTS} redirects from ${hostOf(url)}`)
    },
  }
}
