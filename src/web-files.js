import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { VENDORED } from './vendored.js'

const here = fileURLToPath(new URL('.', import.meta.url))
const ROOT = resolve(here, '..')
const WEB_NAME = /^[a-z0-9-]+\.(js|css)$/
const SHARED = Object.freeze({ 'sync.js': 'src/sync.js', 'formats.js': 'src/formats.js', 'i18n.js': 'src/i18n.js', 'captions.js': 'src/captions.js' })
export const MODULES = Object.freeze(Object.fromEntries(Object.entries(SHARED).map(([name, path]) => [name, resolve(ROOT, path)])))

function vendoredFile(name, root) {
  const built = resolve(root, 'dist', name)
  if (existsSync(built)) return built
  const { pkg, file } = VENDORED[name]
  return resolve(dirname(createRequire(import.meta.url).resolve(`${pkg}/package.json`)), file)
}

export function webFile(name, root = ROOT) {
  if (Object.hasOwn(VENDORED, name)) return vendoredFile(name, root)
  if (Object.hasOwn(SHARED, name)) return resolve(root, SHARED[name])
  return WEB_NAME.test(name) ? resolve(root, 'web', name) : undefined
}

export function webFiles(root = ROOT) {
  const names = [...readdirSync(resolve(root, 'web')).filter(name => WEB_NAME.test(name)), ...Object.keys(SHARED), ...Object.keys(VENDORED)]
  return names.sort().map(name => [name, webFile(name, root)])
}

export function webBuild(files = webFiles()) {
  const hash = createHash('sha256')
  for (const [name, file] of files) hash.update(`${name}\0`).update(readFileSync(file)).update('\0')
  return hash.digest('hex').slice(0, 12)
}

export function createBuildWatch(list = webFiles) {
  let stamp = ''
  let build = ''
  const seen = new Set()
  const current = () => {
    const listed = list()
    const files = listed.map(([name, file]) => [name, statSync(file, { throwIfNoEntry: false })])
    const now = files.map(([name, info]) => `${name}:${info ? `${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}` : '-'}`).join('|')
    if (now !== stamp) {
      stamp = now
      build = files.every(([, info]) => info !== undefined) ? webBuild(listed) : ''
      if (build) seen.add(build)
    }
    return build
  }
  return { current, seen: name => seen.has(name) }
}
