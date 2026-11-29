// SOURCING: bun:test over ./dependency.
import { expect, test } from 'bun:test'
import { describeDependencies, overallStatus } from './dependency'
import type { Dependency } from './dependency'

const dep = (id: string, status: Dependency['status']): Dependency => ({
  id,
  label: id,
  status,
})

test('the whole is the worst part, and unknown never reads as available (AUTO-03)', () => {
  expect(overallStatus([])).toBe('available')
  expect(overallStatus([dep('a', 'available'), dep('b', 'unknown')])).toBe(
    'unknown',
  )
  expect(overallStatus([dep('a', 'unknown'), dep('b', 'partial')])).toBe(
    'partial',
  )
  expect(overallStatus([dep('a', 'partial'), dep('b', 'unavailable')])).toBe(
    'unavailable',
  )
})

test('the sentence names what is not there', () => {
  expect(describeDependencies([dep('Module', 'unavailable')])).toBe(
    'Unavailable: Module.',
  )
  expect(describeDependencies([dep('Module', 'unknown')])).toBe(
    'Not yet known whether Module is available.',
  )
  expect(describeDependencies([dep('Module', 'available')])).toBe(
    'Everything it depends on is available.',
  )
})
