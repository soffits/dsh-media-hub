#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs'

const args = process.argv.slice(2)
const inputs = args.flatMap((arg, n) => (arg === '-i' ? [args[n + 1]] : []))
writeFileSync(args.at(-1), Buffer.concat(inputs.map(input => readFileSync(input))))
