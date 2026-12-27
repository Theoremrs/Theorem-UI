import { afterEach, expect, test } from 'bun:test'
import { messageOrigin, originLabel, readOrigin } from './message-origin'
import { createPressGate } from './person-press'

const saved = Object.getOwnPropertyDescriptor(navigator, 'userActivation')
const activation = (isActive: boolean) =>
  Object.defineProperty(navigator, 'userActivation', {
    configurable: true,
    value: { isActive },
  })
afterEach(() => {
  if (saved) Object.defineProperty(navigator, 'userActivation', saved)
  else delete (navigator as { userActivation?: unknown }).userActivation
})

test('an origin keeps a plain name within the server limit, never an empty one', () => {
  expect(messageOrigin('app', '  Trip\n planner ')).toEqual({ kind: 'app', name: 'Trip planner' })
  expect(messageOrigin('app', ' ')).toEqual({ kind: 'app', name: 'App' })
  expect(messageOrigin('card', undefined)).toEqual({ kind: 'card', name: 'card' })
  expect([...messageOrigin('app', '🙂'.repeat(300)).name]).toHaveLength(200)
})

test('the label says whether an App or a card sent the message', () => {
  expect(originLabel({ kind: 'app', name: 'Trip planner' })).toBe('From the App Trip planner')
  expect(originLabel({ kind: 'card', name: 'ops' })).toBe('From the card ops')
  expect(originLabel({ kind: 'card', name: 'card' })).toBe('From a card')
  expect(readOrigin({ kind: 'person', name: 'x' })).toBeUndefined()
  expect(readOrigin({ kind: 'app' })).toBeUndefined()
})

test('only the browser’s own click or key, just now, counts as a press', () => {
  let now = 10_000
  const gate = createPressGate(() => now)
  activation(true)
  expect(gate.pressed()).toBe(false)
  gate.note({ isTrusted: false })
  gate.note({})
  expect(gate.pressed()).toBe(false)
  gate.note({ nativeEvent: { isTrusted: true } })
  expect(gate.pressed()).toBe(true)
  now += 1_000
  expect(gate.pressed()).toBe(false)
  gate.note({ isTrusted: true })
  activation(false)
  expect(gate.pressed()).toBe(false)
})
