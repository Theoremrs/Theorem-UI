import { expect, test } from 'bun:test'
import { changedRange, parseUnifiedDiff } from './unified-diff-parser'

const rangeOf = (header: string, ...lines: string[]) => {
  const [file] = parseUnifiedDiff(
    [
      'diff --git a/f.ts b/f.ts',
      '--- a/f.ts',
      '+++ b/f.ts',
      header,
      ...lines,
      '',
    ].join('\n'),
  )
  return changedRange(file!.hunks[0]!)
}

test('spans the added lines as the new file reads, without the removed ones', () => {
  expect(
    rangeOf('@@ -10,4 +20,5 @@', ' a', '-b', '+B', ' c', '+D', ' e'),
  ).toEqual({
    side: 'additions',
    startLine: 21,
    endLine: 23,
    excerpt: 'B\nc\nD',
  })
})

test('a hunk that only removes names the old lines', () => {
  expect(rangeOf('@@ -5,4 +5,2 @@', ' a', '-b', '-c', ' d')).toEqual({
    side: 'deletions',
    startLine: 6,
    endLine: 7,
    excerpt: 'b\nc',
  })
})

test('a hunk with nothing changed has nothing to quote', () => {
  expect(rangeOf('@@ -1,1 +1,1 @@', ' a')).toBeNull()
})
