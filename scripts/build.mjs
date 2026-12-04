import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { VENDORED } from '../src/vendored.js'
import { webBuild } from '../src/web-files.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

await build({
  entryPoints: [resolve(root, 'index.js'), resolve(root, 'tools.js')],
  outdir: resolve(root, 'dist'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: ['bufferutil', 'utf-8-validate'],
  banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
  legalComments: 'none',
  logLevel: 'warning',
})

mkdirSync(resolve(root, 'dist'), { recursive: true })
const require = createRequire(import.meta.url)
for (const [name, { pkg, file }] of Object.entries(VENDORED)) {
  copyFileSync(resolve(dirname(require.resolve(`${pkg}/package.json`)), file), resolve(root, 'dist', name))
}

const BUILD_MARK = "'%WEB_BUILD%'"
const client = readFileSync(resolve(root, 'client.js'), 'utf8')
if (client.split(BUILD_MARK).length !== 2) throw new Error(`client.js must hold ${BUILD_MARK} once`)
writeFileSync(resolve(root, 'dist/client.js'), client.replace(BUILD_MARK, JSON.stringify(webBuild())))
