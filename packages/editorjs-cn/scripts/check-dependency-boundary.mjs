/**
 * Dependency boundary for editorjs-cn (spec EC-TR-02, AC-02).
 *
 * The port is a generic library: no Theorem application imports, no document
 * substrate (Automerge, Loro), and no TipTap or ProseMirror anywhere in its
 * source or runtime dependency contract. React, React DOM, Base UI and
 * Editor.js stay peers. The icon set is a runtime dependency.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const allowedPeers = new Set([
  '@base-ui/react',
  '@editorjs/editorjs',
  'react',
  'react-dom',
])
const allowedDependencies = new Set(['lucide-react'])
const allowedRuntime = new Set([...allowedPeers, ...allowedDependencies])
const devOnly = new Set([
  '@editorjs/header',
  '@happy-dom/global-registrator',
  '@types/bun',
  'bun:test',
  'happy-dom',
  'node:child_process',
  'node:fs',
  'node:module',
  'node:path',
  'node:url',
  'typescript',
])
const forbidden = [
  { pattern: /tiptap/i, reason: 'TipTap' },
  { pattern: /prosemirror/i, reason: 'ProseMirror' },
  { pattern: /automerge/i, reason: 'a document substrate (Automerge)' },
  { pattern: /loro/i, reason: 'a document substrate (Loro)' },
  { pattern: /^@theorem\//, reason: 'a Theorem package' },
  { pattern: /^[#@~]\//, reason: 'an application path alias' },
  { pattern: /theorem-ui|rustyred/i, reason: 'Theorem application code' },
  {
    pattern: /\.\.\/\.\.\/(src|packages)\//,
    reason: 'a path out of the package',
  },
]

const problems = []
const importPattern = /(?:from\s+|import\s*\(\s*|require\(\s*)["']([^"']+)["']/g

function walk(dir) {
  const out = []
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry.startsWith('.')) continue
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) out.push(...walk(full))
    else if (/\.(tsx?|mjs|js)$/.test(entry)) out.push(full)
  }
  return out
}

for (const root of ['src', 'test', 'gallery', 'examples']) {
  let files = []
  try {
    files = walk(join(packageDir, root))
  } catch {
    continue
  }
  for (const file of files) {
    const rel = relative(packageDir, file)
    const source = readFileSync(file, 'utf8')
    for (const match of source.matchAll(importPattern)) {
      const specifier = match[1]
      const rule = forbidden.find((candidate) =>
        candidate.pattern.test(specifier),
      )
      if (rule !== undefined) {
        problems.push(`${rel}: imports "${specifier}" (${rule.reason})`)
        continue
      }
      if (specifier.startsWith('.') || specifier.startsWith('/')) continue
      const bare = specifier.startsWith('@')
        ? specifier.split('/').slice(0, 2).join('/')
        : specifier.split('/')[0]
      if (rel.startsWith('src/') && !allowedRuntime.has(bare)) {
        problems.push(
          `${rel}: imports "${specifier}", outside the runtime contract`,
        )
      } else if (
        !allowedRuntime.has(bare) &&
        !devOnly.has(bare) &&
        bare !== 'editorjs-cn'
      ) {
        problems.push(`${rel}: imports "${specifier}", which is not declared`)
      }
    }
  }
}

const manifest = JSON.parse(
  readFileSync(join(packageDir, 'package.json'), 'utf8'),
)
for (const name of Object.keys(manifest.dependencies ?? {})) {
  if (!allowedDependencies.has(name))
    problems.push(`package.json: dependency "${name}" is outside the contract`)
}
for (const name of Object.keys(manifest.peerDependencies ?? {})) {
  if (!allowedPeers.has(name))
    problems.push(`package.json: peer "${name}" is outside the contract`)
}
for (const name of Object.keys({
  ...manifest.dependencies,
  ...manifest.devDependencies,
  ...manifest.peerDependencies,
})) {
  const rule = forbidden.find((candidate) => candidate.pattern.test(name))
  if (rule !== undefined)
    problems.push(`package.json: depends on "${name}" (${rule.reason})`)
}

if (problems.length > 0) {
  console.error('dependency boundary check failed:')
  for (const problem of problems) console.error(`  - ${problem}`)
  process.exit(1)
}
console.log(
  `dependency boundary ok: runtime imports limited to ${[...allowedRuntime].join(', ')}; no TipTap, ProseMirror, substrate or Theorem imports`,
)
