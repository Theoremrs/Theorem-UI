// SOURCING: bun:test. Regression ideas ported from pingdotgg/t3code @ f07f6bc7 GitBranchesSheet
// .occupancy.test.tsx and .pagination.test.tsx (MIT). Supports (unit level): MT3-T15 branch occupancy, MT3-X03 branch pagination.
import { describe, expect, test } from 'bun:test'
import { BRANCH_PAGE, branchRows } from './branch-list'

const branch = (name: string, extra: Partial<{ remote: boolean; current: boolean; worktree: string | null }> = {}) => ({
  name,
  remote: false,
  current: false,
  upstream: null,
  ...extra,
})

describe('branch rows', () => {
  test('recognizes this checkout and blocks a branch held by another worktree', () => {
    const { rows } = branchRows(
      [branch('main', { current: true, worktree: '/repo' }), branch('feature/a', { worktree: '/repo-wt' }), branch('feature/b', { worktree: '/repo' })],
      { currentWorktree: '/repo' },
    )
    expect(rows.map((row) => [row.name, row.current, row.blocked ?? null])).toEqual([
      ['main', true, null],
      ['feature/a', false, 'Checked out in another worktree (/repo-wt)'],
      ['feature/b', false, null],
    ])
  })

  test('reaches local branches past the first page', () => {
    const many = Array.from({ length: BRANCH_PAGE + 5 }, (_, index) => branch(`b-${String(index).padStart(3, '0')}`))
    const first = branchRows(many)
    expect(first.rows).toHaveLength(BRANCH_PAGE)
    expect(first.more).toBe(true)
    const next = branchRows(many, { limit: BRANCH_PAGE * 2 })
    expect(next.rows.at(-1)?.name).toBe(`b-${String(BRANCH_PAGE + 4).padStart(3, '0')}`)
    expect(next.more).toBe(false)
  })

  test('a remote branch checks out as its local name and hides when that local branch exists', () => {
    const { rows } = branchRows([branch('main', { current: true }), branch('origin/main', { remote: true }), branch('origin/fix', { remote: true })])
    expect(rows.map((row) => [row.name, row.checkoutName])).toEqual([
      ['main', 'main'],
      ['origin/fix', 'fix'],
    ])
  })

  test('search narrows the list', () => {
    expect(branchRows([branch('main'), branch('feature/login')], { query: 'LOG' }).rows.map((row) => row.name)).toEqual(['feature/login'])
  })
})
