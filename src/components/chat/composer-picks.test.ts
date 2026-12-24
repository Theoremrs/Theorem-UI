import { beforeEach, expect, test } from 'bun:test'
import { holdPick, newPick, pickIdOf, usePicks } from '@/lib/studio/picks'
import type { Pick } from '@/lib/studio/picks'
import { pickWords, picksIn, withPicks } from './composer-picks'
import { referenceKey, useComposerReferences } from './composer-references'
import type { ComposerReference } from './composer-references'

const owner = { program: { record: 'program-draft:a', content: 'program:sha256:a' } }
const pick = (label: string, control: string, over: Partial<Pick> = {}) => {
  const made = { ...newPick({ label, owner, place: { kind: 'control', control }, view: 'view-1' }), ...over }
  holdPick(made)
  return made
}
/** The references of a message that reads `text`. */
const sent = (text: string, held: readonly ComposerReference[] = []) =>
  withPicks(held, picksIn(text, usePicks.getState().byId))
const read = (reference: ComposerReference) => JSON.parse(reference.excerpt!)

beforeEach(() => {
  localStorage.clear()
  usePicks.setState({ byId: {}, named: [], lit: undefined })
  useComposerReferences.setState({ references: [] })
})

test('S18: picks are sent in the message’s order, each with its own target', () => {
  const slider = pick('Increment', 'increment')
  const node = pick('Quick', 'q', { place: { kind: 'node', node: 'quick' }, note: 'keep this' })
  const area = pick('Area', 'a', {
    place: { kind: 'area', box: { x: 0, y: 0, width: 0.5, height: 0.5 }, view: { width: 360, height: 300 }, layers: ['increment-layer'] },
  })
  const first = sent(`Give ${pickWords(slider)} room, leave ${pickWords(node)}, crop ${pickWords(area)}`)
  expect(first.map(({ label }) => label)).toEqual(['1 Increment', '2 Quick', '3 Area'])
  // Two picks on one graph share its address and stay two references.
  expect(new Set(first.map(referenceKey)).size).toBe(3)
  const second = sent(`${pickWords(node)} then ${pickWords(slider)}`, first)
  expect(second.map(({ label }) => label)).toEqual(['1 Quick', '2 Increment'])
  expect(read(second[0]!)).toMatchObject({ pick: node.id, number: 1, note: 'keep this', place: { node: 'quick' } })
  expect(second[1]!.location).toMatchObject({ revision: 'program:sha256:a' })
})

test('S18: a deleted chip takes its pick with it, and undoing brings the same one back', () => {
  const slider = pick('Increment', 'increment', { note: 'smaller on phones' })
  const words = pickWords(slider)
  const other = { label: 'Notes', location: { resource: { kind: 'message', threadId: 't', messageId: 'm' } } } as ComposerReference
  const with_ = sent(`Make ${words} smaller`, [other])
  expect(with_).toHaveLength(2)
  const without = sent('Make  smaller', with_)
  expect(without).toEqual([other])
  const again = sent(`Make ${words} smaller`, without)
  expect(again.map(pickIdOf)).toEqual([undefined, slider.id])
  expect(read(again[1]!).note).toBe('smaller on phones')
  // Pasted twice, it is still one thing; an unchanged message changes nothing.
  const twice = sent(`${words} and ${words}`, [other])
  expect(twice).toHaveLength(2)
  expect(sent(`${words} and ${words}`, twice)).toBe(twice)
})

test('S18: a message with picks of its own does not carry the ones sent before it', () => {
  const before = pick('Increment', 'increment')
  const after = pick('Value', 'value')
  const held = sent(pickWords(before))
  const gone = new Set([before.id])
  expect(withPicks(held, [], gone)).toBe(held)
  expect(withPicks(held, [after], gone).map(({ label }) => label)).toEqual(['1 Value'])
  expect(withPicks(held, [])).toEqual([])
})

test('S18: words that look like a marker point at nothing', () => {
  pick('Increment', 'increment')
  expect(sent('[1] and [1 Increment] and :pick[Increment] and :pick[Increment]{name=pick-000000000000}')).toEqual([])
  // A reference whose text only claims to be a pick is not taken for one.
  expect(pickIdOf({ excerpt: '{"selection":{"pick":"pick-000000000000"}}' })).toBeUndefined()
})

test('a label with the chip’s own syntax in it is still one chip after the editor escapes it', () => {
  const odd = pick('Rows [a_b] "x"', 'rows')
  const escaped = pickWords(odd).replaceAll('_', '\\_')
  expect(sent(`Look at ${escaped}.`).map(pickIdOf)).toEqual([odd.id])
})

test('what a draft points at is there after a reload', () => {
  const slider = pick('Increment', 'increment')
  const kept = JSON.parse(localStorage.getItem('theorem.studio.picks')!)
  expect(kept).toEqual([slider])
})
