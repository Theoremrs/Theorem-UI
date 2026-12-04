// SOURCING: none — reads docs/plans/evidence/ide-retirement-matrix.md (IDE-034, Gate 2) and verifies replacement evidence and Theia removal.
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

describe('IDE-034 retirement matrix (Gate 2 cutover)', () => {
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

  test('no row remains still supported elsewhere after Gate 2 replacement', () => {
    const unreplaced = all.filter((r) => r.status === 'still supported elsewhere')
    expect(unreplaced).toEqual([])
  })

  test('retired Theia entry points are removed and TerminalIdeSurface is present', () => {
    for (const retired of [
      'src/routes/theia/$.ts',
      'src/components/ide/ide-frame.tsx',
      'ide',
    ]) {
      expect(existsSync(resolve(root, retired)), retired).toBe(false)
    }
    expect(
      existsSync(resolve(root, 'src/components/ide/terminal-ide-surface.tsx')),
    ).toBe(true)
    expect(existsSync(resolve(root, 'src/routes/_chat/ide.tsx'))).toBe(true)
  })

  test('every cited evidence file is cited by path, not by test name only', () => {
    for (const r of all) {
      for (const p of r.evidence) expect(p, r.workflow).toContain('/')
    }
  })
})
