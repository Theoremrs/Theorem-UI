// SOURCING: none — reads docs/plans/evidence/ide-retirement-matrix.md (IDE-034) and checks the files it cites exist.
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dir, '../../..')
const matrix = readFileSync(
  resolve(root, 'docs/plans/evidence/ide-retirement-matrix.md'),
  'utf8',
)

const STATUSES = ['replaced', 'partial', 'still supported elsewhere']

type Row = {
  workflow: string
  replacement: string
  evidence: string[]
  status: string
}

/** Rows of the matrix table: workflow | replacement | evidence | status. */
function rows(): Row[] {
  const section = matrix.split('## Matrix')[1]?.split('\n## ')[0] ?? ''
  return section
    .split('\n')
    .filter(
      (l) =>
        l.startsWith('|') &&
        !l.startsWith('| ---') &&
        !l.startsWith('| Old workflow'),
    )
    .map((l) => {
      const cells = l
        .split('|')
        .slice(1, -1)
        .map((c) => c.trim())
      return {
        workflow: cells[0] ?? '',
        replacement: cells[1] ?? '',
        evidence: [...(cells[2] ?? '').matchAll(/`([^`]+)`/g)].map(
          (m) => m[1] ?? '',
        ),
        status: cells[3] ?? '',
      }
    })
}

describe('IDE-034 retirement matrix', () => {
  const all = rows()

  test('has rows', () => {
    expect(all.length).toBeGreaterThanOrEqual(15)
  })

  test('every row has a replacement, evidence and a known status', () => {
    for (const r of all) {
      expect(r.workflow, 'workflow').not.toBe('')
      expect(r.replacement, r.workflow).not.toBe('')
      expect(r.evidence.length, `${r.workflow} cites evidence`).toBeGreaterThan(
        0,
      )
      expect(STATUSES, `${r.workflow} status "${r.status}"`).toContain(r.status)
    }
  })

  test('every cited evidence file exists', () => {
    const missing = all.flatMap((r) =>
      r.evidence
        .filter((p) => !existsSync(resolve(root, p)))
        .map((p) => `${r.workflow}: ${p}`),
    )
    expect(missing).toEqual([])
  })

  test('provider, debug, extension, call hierarchy and grammar rows stay supported elsewhere', () => {
    for (const needle of [
      'Providers',
      'Debugging',
      'VS Code extensions',
      'Call hierarchy',
      'Grammars',
    ]) {
      const row = all.find((r) => r.workflow.startsWith(needle))
      expect(row, `row for ${needle}`).toBeDefined()
      expect(row?.status).toBe('still supported elsewhere')
    }
  })

  test('the old entry points the matrix says remain do remain', () => {
    for (const p of [
      'src/routes/theia/$.ts',
      'src/components/ide/ide-frame.tsx',
      'src/routes/_chat/ide.tsx',
    ]) {
      expect(existsSync(resolve(root, p)), p).toBe(true)
    }
  })

  test('every cited evidence file is cited by path, not by test name only', () => {
    for (const r of all) {
      for (const p of r.evidence) expect(p, r.workflow).toContain('/')
    }
  })
})
