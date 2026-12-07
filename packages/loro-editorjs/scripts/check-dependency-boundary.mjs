/**
 * Dependency-boundary check for @theorem/loro-editorjs (TR-B01).
 *
 * The binding is publishable on its own: it must not import Theorem app
 * internals, auth, RustyRed or the canonical schema, and its runtime dependency
 * set is exactly `loro-crdt` + `@editorjs/editorjs` (as peers, so the WASM CRDT
 * stays a single module instance).
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const scanRoots = ['src', 'test', 'examples']
const allowedPackages = new Set(['loro-crdt', '@editorjs/editorjs'])
const toolingAllowlist = new Set([
  '@happy-dom/global-registrator',
  '@types/bun',
  'bun:test',
  'happy-dom',
  'node:child_process',
  'node:fs',
  'node:path',
  'node:url',
  'typescript',
])
const forbidden = [
  { pattern: /^@\//, reason: 'Theorem app alias (@/…)' },
  { pattern: /^#\//, reason: 'Theorem app alias (#/…)' },
  { pattern: /^~\//, reason: 'root alias (~/…)' },
  { pattern: /^src\//, reason: 'Theorem src path import' },
  {
    pattern: /^@theorem\/(?!loro-editorjs$)/,
    reason: 'another Theorem package',
  },
  { pattern: /rustyred/i, reason: 'RustyRed' },
  { pattern: /theorem-ui/i, reason: 'Theorem UI app' },
  { pattern: /\.\.\/\.\.\/src\//, reason: 'path into the Theorem app sources' },
]

const problems = []

function walk(dir) {
  const out = []
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === '.pack') continue
    const full = join(dir, entry)
    const stats = statSync(full)
    if (stats.isDirectory()) out.push(...walk(full))
    else if (/\.(ts|mjs|js|json)$/.test(entry)) out.push(full)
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
    if (rel.endsWith('package.json')) continue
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
      if (
        allowedPackages.has(bare) ||
        toolingAllowlist.has(bare) ||
        bare === '@theorem/loro-editorjs'
      ) {
        continue
      }
      if (rel.startsWith('src/')) {
        problems.push(
          `${rel}: imports "${specifier}" which is not part of the published dependency contract`,
        )
      }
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
  if (!allowedPackages.has(name)) {
    problems.push(
      `package.json: runtime dependency "${name}" is outside the contract`,
    )
  }
}
for (const name of allowedPackages) {
  if (!(name in (manifest.peerDependencies ?? {}))) {
    problems.push(
      `package.json: "${name}" must be a peer dependency (single instance for a WASM CRDT)`,
    )
  }
}

if (problems.length > 0) {
  console.error('dependency boundary check failed:')
  for (const problem of problems) console.error(`  - ${problem}`)
  process.exit(1)
}

console.log(
  `dependency boundary ok: ${scanRoots.join(', ')} import only ${[...allowedPackages].join(' + ')} and local modules`,
)
