// UPSTREAM-TESTS: t3code@f07f6bc789a311ef2c6eb441f0f966399f146c82 packages/shared/src/git.test.ts
//   (sanitizeFeatureBranchName, resolveAutoFeatureBranchName), carried over unchanged in meaning.
// Supports (unit level): MT3-X03 default branch naming.
import { describe, expect, test } from 'bun:test'
import { foldLatinDiacritics, resolveAutoFeatureBranchName, sanitizeFeatureBranchName } from './branch-names'

describe('sanitizeFeatureBranchName', () => {
  test('sanitizes an explicit namespace before preserving it', () => {
    expect(sanitizeFeatureBranchName(' "FIX//Calendar recruitment filter" ')).toBe('fix/calendar-recruitment-filter')
  })
  test('keeps the fallback namespace for unprefixed input (upstream regression #15615)', () => {
    expect(sanitizeFeatureBranchName('refine toolbar')).toBe('feature/refine-toolbar')
  })
  test('never returns an empty ref', () => {
    expect(sanitizeFeatureBranchName('   ...   ')).toBe('feature/update')
  })
  test('folds Latin diacritics and leaves other scripts out of the ref', () => {
    expect(foldLatinDiacritics('tìm Straße Łódź')).toBe('tim Strasse Lodz')
    expect(sanitizeFeatureBranchName('café 日本語')).toBe('feature/cafe')
  })
})

describe('resolveAutoFeatureBranchName', () => {
  test('resolves case-insensitive collisions within the generated namespace', () => {
    expect(resolveAutoFeatureBranchName(['FIX/refine-toolbar', 'fix/refine-toolbar-2'], 'fix/refine-toolbar')).toBe(
      'fix/refine-toolbar-3',
    )
  })
  test('does not nest a ref under an existing ref of the same name (upstream regression #15615)', () => {
    expect(resolveAutoFeatureBranchName(['fix'], 'fix/name')).toBe('fix-2/name')
  })
  test('considers a collision that only appears on a later branch page', () => {
    // Callers must pass every page; the 250th ref still blocks the name.
    const refs = Array.from({ length: 249 }, (_, i) => `topic/${i}`).concat(['feature/update'])
    expect(resolveAutoFeatureBranchName(refs)).toBe('feature/update-2')
  })
})
