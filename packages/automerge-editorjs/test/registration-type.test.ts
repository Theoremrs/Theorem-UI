// The SDK's registration type must be accepted as it is: a cast here would hide a drift between
// `RegistrationLike` and `client.documents.blocks()` (the lane's TS2345 on reference fields).
import { expect, test } from 'bun:test'
import type { Theorem } from '@theoremharness/sdk'
import { pageCapabilities } from '../src/capabilities.ts'

export function fromSdk(registration: Theorem.DocumentBlocks) {
  return pageCapabilities(registration)
}

test('the SDK registration type is a RegistrationLike', () => {
  expect(typeof fromSdk).toBe('function')
})
