// SOURCING: bun:test over the pure writing-view state machine (./writing-view). CDF 1.3 C13-10 and V11: grow to a budget, then the writing view; explicit expand and return; no switch mid-IME; a long draft returned to chat stays an excerpt until the person continues.
import { expect, test } from 'bun:test'
import {
  INITIAL_WRITING_VIEW,
  compactLineBudget,
  isWritingViewChord,
  writingViewReducer,
} from './writing-view'
import type { WritingViewEvent, WritingViewState } from './writing-view'

const run = (events: WritingViewEvent[], from = INITIAL_WRITING_VIEW) =>
  events.reduce<WritingViewState>(writingViewReducer, from)
const measured = (overBudget: boolean, composing = false, empty = false) =>
  ({ type: 'measured', overBudget, empty, composing }) as const

test('a draft grows in chat until it passes its budget, then opens the writing view', () => {
  expect(run([measured(false)]).view).toBe('compact')
  expect(run([measured(false), measured(true)]).view).toBe('full')
})

test('passing the budget mid-IME waits for the composition to end', () => {
  const during = run([measured(true, true)])
  expect(during.view).toBe('compact')
  expect(during.pendingExpand).toBe(true)
  expect(run([measured(true, true), { type: 'compositionEnd' }]).view).toBe('full')
  // Neither expand nor return acts mid-composition.
  expect(run([{ type: 'expand', composing: true }]).view).toBe('compact')
  const full = run([measured(true)])
  expect(writingViewReducer(full, { type: 'return', overBudget: true, composing: true }).view).toBe('full')
})

test('returning a long draft shows an excerpt and does not expand again by itself', () => {
  const back = run([measured(true), { type: 'return', overBudget: true, composing: false }])
  expect(back.view).toBe('excerpt')
  expect(run([measured(true)], back).view).toBe('excerpt')
  expect(run([{ type: 'expand', composing: false }], back).view).toBe('full')
})

test('returning a draft that fits goes back to the compact composer, and expand is always available', () => {
  const full = run([{ type: 'expand', composing: false }])
  expect(full.view).toBe('full')
  expect(run([{ type: 'return', overBudget: false, composing: false }], full).view).toBe('compact')
})

test('sending or clearing the draft returns to the compact composer', () => {
  const full = run([measured(true)])
  expect(run([{ type: 'sent' }], full)).toEqual(INITIAL_WRITING_VIEW)
  const back = run([{ type: 'return', overBudget: true, composing: false }], full)
  expect(run([measured(false, false, true)], back)).toEqual(INITIAL_WRITING_VIEW)
})

test('the budget is the setting, fewer lines in a short conversation, never under two', () => {
  expect(compactLineBudget(6, 900, 24)).toBe(6)
  expect(compactLineBudget(6, 240, 24)).toBe(4)
  expect(compactLineBudget(6, 80, 24)).toBe(2)
})

test('the chord is Mod+Shift+E without Alt', () => {
  const base = { key: 'E', metaKey: true, ctrlKey: false, shiftKey: true, altKey: false }
  expect(isWritingViewChord(base)).toBe(true)
  expect(isWritingViewChord({ ...base, metaKey: false, ctrlKey: true, key: 'e' })).toBe(true)
  expect(isWritingViewChord({ ...base, altKey: true })).toBe(false)
  expect(isWritingViewChord({ ...base, shiftKey: false })).toBe(false)
})
