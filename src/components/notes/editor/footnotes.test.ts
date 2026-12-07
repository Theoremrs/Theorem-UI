// SOURCING: bun:test over lib listFootnotes.
import { expect, test } from 'bun:test'
import { listFootnotes } from './footnotes'

test('a note with two footnotes lists both, in order, with their words', () => {
  const md = [
    'A claim[^1] and another[^note], and the first again[^1].',
    '',
    '[^1]: The first source.',
    '',
    '[^note]: The second **source**.',
    '[^unused]: Nothing cites this.',
    '',
  ].join('\n')
  expect(listFootnotes(md)).toEqual([
    { label: '1', text: 'The first source.', references: 2 },
    { label: 'note', text: 'The second source.', references: 1 },
    { label: 'unused', text: 'Nothing cites this.', references: 0 },
  ])
})

test('a note without footnotes lists none', () => {
  expect(listFootnotes('Plain [text](x).\n')).toEqual([])
})
