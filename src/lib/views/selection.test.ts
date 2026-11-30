// SOURCING: bun:test over the selection and extent sentences (./selection).
import { describe, expect, test } from 'bun:test'
import { describeExtent, describeSelection } from './selection'

describe('what a bulk action acts on (DATA-03)', () => {
  test('selected ids say they are not every match', () => {
    expect(
      describeSelection(
        { kind: 'ids', ids: ['a', 'b'] },
        { loaded: 50, total: 120, more: true },
      ),
    ).toBe('Applies to the 2 items selected, not to all 120 that match.')
    expect(describeSelection({ kind: 'ids', ids: ['a'] })).toBe(
      'Applies to the 1 item selected.',
    )
  })

  test('a saved query says it is every match the server finds, not the loaded rows', () => {
    const text = describeSelection({
      kind: 'query',
      viewId: 'v',
      revision: 3,
      query: {},
      total: 120,
    })
    expect(text).toContain('120 items now')
    expect(text).toContain('including any not loaded here')
  })

  test('a loaded page says it is a page', () => {
    expect(describeExtent({ loaded: 50, total: 120, more: true })).toContain(
      'Showing 50 of 120',
    )
    expect(describeExtent({ loaded: 50, more: true })).toBe(
      'Showing the first 50; more load as you scroll.',
    )
    expect(describeExtent({ loaded: 3, total: 3, more: false })).toBeUndefined()
  })
})
