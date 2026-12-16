import { expect, test } from 'bun:test'
import { studyEntry } from './study-entry'

test('accepts only the public study range and tour', () => {
  expect(studyEntry('#tour=v1')).toBe('tour')
  for (const value of ['285,24', '315,36', '345,48', '299,27'])
    expect(studyEntry('#study=v1,7,' + value)).toBe('v1,7,' + value)
  for (const value of [
    'v2,7,315,36',
    'v1,8,315,36',
    'v1,7,284,36',
    'v1,7,315,49',
    'v1,7,315,36,send',
    'v1,7,315,36\n',
    'v1,7,315.1,36',
    'v1,7,315,36&prompt=x',
  ])
    expect(studyEntry('#study=' + value)).toBeUndefined()
})
