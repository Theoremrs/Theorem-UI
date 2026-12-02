/**
 * Dependency-boundary check for @theorem/document-engine.
 *
 * This package is Theorem's adapter, so it names Theorem's own contracts -- but it
 * is still a package, not a corner of the app: it must not reach into app sources,
 * aliases, React, the state store or the UI layer, and its runtime dependency set
 * is exactly the generic binding, the CRDT and (types only) the SDK's wire
 * contracts. `bun run check:boundary` in this directory.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const scanRoots = ['src', 'test', 'scripts']
const allowedPackages = new Set([
  'loro-crdt',
  '@theorem/loro-editorjs',
  '@theoremharness/sdk',
])
const toolingAllowlist = new Set([
  '@types/bun',
  'bun:test',
  'node:child_process',
  'node:fs',
  'node:fs/promises',
  'node:os',
  'node:path',
  'node:url',
  'prettier',
  'typescript',
])
const forbidden = [
  { pattern: /^@\//, reason: 'Theorem app alias (@/…)' },
  { pattern: /^#\//, reason: 'Theorem app alias (#/…)' },
  { pattern: /^~\//, reason: 'root alias (~/…)' },
  { pattern: /^src\//, reason: 'Theorem src path import' },
  { pattern: /\.\.\/\.\.\/src\//, reason: 'path into the Theorem app sources' },
  { pattern: /^react(-dom)?$/, reason: 'React (this package is headless)' },
  { pattern: /^zustand$/, reason: 'the app state store' },
  { pattern: /rustyred/i, reason: 'RustyRed' },
  { pattern: /theorem-ui/i, reason: 'Theorem UI app' },
  {
    pattern: /^@theorem\/(?!loro-editorjs$|document-engine$)/,
    reason: 'another Theorem package',
  },
]

const problems = []

function walk(dir) {
  const out = []
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules') continue
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) out.push(...walk(full))
    else if (/\.(ts|mjs|js)$/.test(entry)) out.push(full)
  }
  return out
}

const importPattern = /(?:from\s+|import\s*\(\s*|require\(\s*)["']([^"']+)["']/g

for (const root of scanRoots) {
  const dir = join(packageDir, root)
  let files
  try {
    files = walk(dir)
  } catch {
    continue
  }
  for (const file of files) {
    const rel = relative(packageDir, file)
    const source = readFileSync(file, 'utf8')
    for (const match of source.matchAll(importPattern)) {
      const specifier = match[1]
      if (specifier.startsWith('.') || specifier.startsWith('/')) continue
      const bare = specifier.startsWith('@')
        ? specifier.split('/').slice(0, 2).join('/')
        : specifier.split('/')[0]
      const rule = forbidden.find((candidate) =>
        candidate.pattern.test(specifier),
      )
      if (rule !== undefined) {
        problems.push(`${rel}: imports "${specifier}" (${rule.reason})`)
        continue
      }
      if (allowedPackages.has(bare) || toolingAllowlist.has(bare)) continue
      problems.push(
        `${rel}: imports "${specifier}" which is not part of the dependency contract`,
      )
    }
  }
}

const manifest = JSON.parse(
  readFileSync(join(packageDir, 'package.json'), 'utf8'),
)
const runtimeDeps = {
  ...(manifest.dependencies ?? {}),
  ...(manifest.peerDependencies ?? {}),
}
for (const name of Object.keys(runtimeDeps)) {
  if (!allowedPackages.has(name))
    problems.push(
      `package.json: runtime dependency "${name}" is outside the contract`,
    )
}

if (problems.length > 0) {
  console.error('dependency boundary check failed:')
  for (const problem of problems) console.error(`  - ${problem}`)
  process.exit(1)
}

console.log(
  `dependency boundary ok: ${scanRoots.join(', ')} import only ${[...allowedPackages].join(' + ')} and local modules`,
)
