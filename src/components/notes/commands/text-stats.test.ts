// SOURCING: bun:test
import { expect, test } from 'bun:test'
import { countText } from './text-stats'

test('counts what is read, not the markup', () => {
  const markdown =
    '---\ntitle: x\n---\n# Plan\n\nSee [the **doc**](https://a.b) and [[Other|alias]] ^id\n- [ ] done'
  expect(countText(markdown)).toEqual({ words: 7, characters: 29 })
})

test('an empty note has nothing', () => {
  expect(countText('')).toEqual({ words: 0, characters: 0 })
})
