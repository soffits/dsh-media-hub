import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

const isObject = value => typeof value === 'object' && value !== null && !Array.isArray(value)

export async function readJson(file, { logger, valid = isObject, now = Date.now }) {
  let problem
  try {
    const value = JSON.parse(await readFile(file, 'utf8'))
    if (valid(value)) return { value, damaged: false }
    problem = 'not the expected shape'
  } catch (error) {
    if (error.code === 'ENOENT') return { value: undefined, damaged: false }
    problem = error.message
  }
  const aside = `${file}.bad-${now()}`
  await rename(file, aside).then(
    () => logger.warn('could not read %s (%s); moved it to %s and started empty', file, problem, aside),
    error => logger.warn('could not read %s (%s) nor move it aside: %s', file, problem, error.message))
  return { value: undefined, damaged: true }
}

const serialize = value => JSON.stringify(value, null, 1)

async function writeWhole(file, body) {
  await mkdir(dirname(file), { recursive: true })
  await writeFile(`${file}.part`, body)
  await rename(`${file}.part`, file)
}

export const writeJson = (file, value) => writeWhole(file, serialize(value))

export function createJsonSaver(file, logger) {
  let saving = Promise.resolve()
  return {
    save(value) {
      const body = serialize(value)
      saving = saving.then(() => writeWhole(file, body)).catch(error => logger.warn('could not save %s: %s', file, error.message))
      return saving
    },
    settled: () => saving,
  }
}
