// Compiler-checks every executable HTML/TSX SDK example exposed to models across
// frontend capability records (`records.ts`) and backend authoring contracts
// (`conversation_app.md`, `conversation_app/explorable.md`, `conversation_app.rs`)
// against the currently shipped Theorem + pinned scenerystack declarations.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { tsc } from '@tsrs/wasm'
import { checkLibraryFromDisk } from '../../../test/blocks/check-library'
import { typescriptApp } from '../../../test/blocks/typescript-app'
import { INTERFACE_RECORDS } from '../artifacts/capabilities/records'
import { checkAppSources } from './app-check'
import type { CheckLibrary } from './app-check'
import { appSourcesOf } from './app-source'

const MODULES = resolve(import.meta.dir, '../../../node_modules')

function addPackageDts(files: CheckLibrary, dir: string, served: string): void {
  if (!existsSync(dir)) return
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'dev') continue
      addPackageDts(files, full, `${served}/${entry.name}`)
    } else if (entry.name.endsWith('.d.ts') || entry.name === 'package.json') {
      files[`${served}/${entry.name}`] = readFileSync(full, 'utf8')
    }
  }
}

const library: CheckLibrary = { ...checkLibraryFromDisk() }
addPackageDts(library, join(MODULES, 'scenerystack'), '/node_modules/scenerystack')

const BACKEND_ROOT =
  process.env.THEOREM_BACKEND_ROOT ??
  [
    resolve(
      import.meta.dir,
      '../../../../../../../Tech Dev Local/Creative/Theorem/.claude/worktrees/pap-1.0-main-integration',
    ),
    resolve(
      import.meta.dir,
      '../../../../../../../Tech Dev Local/Creative/Theorem',
    ),
  ].find((candidate) => existsSync(candidate)) ??
  ''

interface ExtractedExample {
  readonly label: string
  readonly html: string
}

function extractExecutableExamples(
  source: string,
  prefix: string,
): Array<ExtractedExample> {
  const out: Array<ExtractedExample> = []
  const pattern = /```(html|tsx)\n([\s\S]*?)```/g
  let match: RegExpExecArray | null
  let index = 0
  while ((match = pattern.exec(source)) !== null) {
    const lang = match[1]!
    const body = match[2]!.trim()
    index += 1
    if (lang === 'html' && body.includes('text/theorem-source')) {
      out.push({ label: `${prefix}#${index}(html)`, html: body })
    } else if (lang === 'tsx' && body.includes('createRoot')) {
      out.push({
        label: `${prefix}#${index}(tsx)`,
        html: typescriptApp({ 'main.tsx': body }),
      })
    }
  }
  return out
}

function extractRustConcatExamples(
  rustSource: string,
  prefix: string,
): Array<ExtractedExample> {
  const out: Array<ExtractedExample> = []
  const marker = '```tsx\\n'
  let searchFrom = 0
  let idx = 0
  while (true) {
    const start = rustSource.indexOf(marker, searchFrom)
    if (start < 0) break
    const end = rustSource.indexOf('```"', start + marker.length)
    if (end < 0) break
    idx += 1
    const slice = rustSource.slice(start - 1, end + 4)
    const literals: Array<string> = []
    const litRegex = /"((?:[^"\\]|\\.)*)"/g
    let m: RegExpExecArray | null
    while ((m = litRegex.exec(slice)) !== null) {
      literals.push(JSON.parse(`"${m[1]!}"`) as string)
    }
    const joined = literals.join('')
    const code = joined.replace(/^```tsx\n/, '').replace(/```$/, '').trim()
    if (code.includes('createRoot')) {
      out.push({
        label: `${prefix}#${idx}(tsx)`,
        html: typescriptApp({ 'main.tsx': code }),
      })
    }
    searchFrom = end + 4
  }
  return out
}

describe('executable SDK examples exposed to models', () => {
  test('every frontend capability record executable HTML/TSX example compiles with zero type errors', async () => {
    const examples: Array<ExtractedExample> = []
    for (const record of INTERFACE_RECORDS) {
      for (const section of record.sections ?? []) {
        examples.push(
          ...extractExecutableExamples(section.body, `${record.id}:${section.id}`),
        )
      }
      for (const ex of record.examples ?? []) {
        if (typeof ex === 'string') {
          examples.push(...extractExecutableExamples(ex, `${record.id}:example`))
        }
      }
    }
    expect(examples.length).toBeGreaterThan(0)
    for (const example of examples) {
      const sources = appSourcesOf(example.html)
      expect(sources, `${example.label} must parse as theorem-source App`).not.toBeNull()
      const result = await checkAppSources(sources!, tsc, library)
      expect(
        result.problems,
        `${example.label} failed strict TS check:\n${JSON.stringify(result.problems, null, 2)}`,
      ).toEqual([])
    }
  }, 120_000)

  test('every backend authoring contract and capability record executable example compiles with zero type errors', async () => {
    const opsDir = resolve(
      BACKEND_ROOT,
      'rustyredcore_THG/crates/agent/src/operations',
    )
    if (!existsSync(opsDir)) {
      throw new Error(
        `Backend operations directory not found at ${opsDir}; set THEOREM_BACKEND_ROOT`,
      )
    }
    const examples: Array<ExtractedExample> = [
      ...extractExecutableExamples(
        readFileSync(resolve(opsDir, 'conversation_app.md'), 'utf8'),
        'conversation_app.md',
      ),
      ...extractExecutableExamples(
        readFileSync(resolve(opsDir, 'conversation_app/explorable.md'), 'utf8'),
        'conversation_app/explorable.md',
      ),
      ...extractRustConcatExamples(
        readFileSync(resolve(opsDir, 'conversation_app.rs'), 'utf8'),
        'conversation_app.rs',
      ),
    ]
    expect(examples.length).toBeGreaterThanOrEqual(3)
    for (const example of examples) {
      const sources = appSourcesOf(example.html)
      expect(sources, `${example.label} must parse as theorem-source App`).not.toBeNull()
      const result = await checkAppSources(sources!, tsc, library)
      expect(
        result.problems,
        `${example.label} failed strict TS check:\n${JSON.stringify(result.problems, null, 2)}`,
      ).toEqual([])
    }
  }, 120_000)
})
