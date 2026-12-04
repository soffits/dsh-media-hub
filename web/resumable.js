export const ATTEMPTS = 5

class Refused extends Error {}

export async function fetchResumable(link, { bytes = 0, onProgress = () => {}, refusal = status => `HTTP ${status}`, fetch = globalThis.fetch, pause = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  const parts = []
  let received = 0
  let total = bytes
  let type = ''
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await fetch(link, { credentials: 'same-origin', cache: 'no-store', headers: received > 0 ? { range: `bytes=${received}-` } : {} })
      if (!response.ok) throw new Refused(refusal(response.status))
      if (received > 0 && response.status !== 206) {
        parts.length = 0
        received = 0
      }
      type ||= response.headers.get('content-type')?.split(';')[0].trim() ?? ''
      total = Number(response.headers.get('content-range')?.split('/')[1]) || (response.status === 200 && Number(response.headers.get('content-length'))) || total
      const reader = response.body.getReader()
      for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
        parts.push(chunk.value)
        received += chunk.value.length
        onProgress(total > 0 ? Math.min(1, received / total) : null)
      }
      if (total > 0 && received < total) throw new Error('the connection closed before the file ended')
      return new Blob(parts, { type: type || 'application/octet-stream' })
    } catch (error) {
      if (error instanceof Refused || attempt === ATTEMPTS) throw error
      await pause(attempt * 600)
    }
  }
}
