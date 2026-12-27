import { describe, expect, test } from 'bun:test'
import { hasRunGoing } from './run-control'

const state = (over: Partial<Parameters<typeof hasRunGoing>[0]> = {}) => ({
  running: { cmp: 'run-1' },
  pendingPrograms: {},
  starting: {},
  ...over,
})

describe('X8c: a free, automatic evaluation is not a run to cancel', () => {
  test('a pure block that is evaluating has no run going; one that makes things does', () => {
    expect(hasRunGoing(state(), 'cmp')).toBe(true)
    expect(hasRunGoing(state(), 'cmp', 'pure')).toBe(false)
    expect(hasRunGoing(state(), 'cmp', 'generates')).toBe(true)
  })
})
