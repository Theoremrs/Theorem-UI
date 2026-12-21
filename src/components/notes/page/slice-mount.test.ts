import { describe, expect, test } from 'bun:test'
import { sliceIdentity, staysMounted } from './slice-mount'
import type { MountedSection } from './slice-mount'

describe('sliceIdentity', () => {
  test('names the part of the note asked for, and nothing else about the slice', () => {
    expect(sliceIdentity(undefined)).toBe('whole')
    expect(sliceIdentity({ block: '^k3' })).toBe('block:k3')
    expect(sliceIdentity({ block: 'k3' })).toBe('block:k3')
    expect(sliceIdentity({ slideBlock: 'a' })).toBe('slideBlock:a')
    expect(sliceIdentity({ slide: 2 })).toBe('slide:2')
    expect(sliceIdentity({ heading: 'Setup' })).toBe('name:Setup')
    expect(sliceIdentity({ heading: 'Setup', headingBlockId: 'h1' })).toBe('section:h1')
    // Renaming a section that is held by its block is not another section.
    expect(sliceIdentity({ heading: 'New name', headingBlockId: 'h1' })).toBe('section:h1')
    expect(sliceIdentity({ heading: 'Setup', lockSectionRootHeading: true })).toBe('name:Setup:locked')
  })
})

describe('staysMounted', () => {
  const mounted: MountedSection = { rootId: 'h1', name: 'Setup', locked: false }

  test('a section asked for by name and then bound to its heading block is the same editor', () => {
    expect(staysMounted(mounted, { heading: 'Setup' })).toBe(true)
    expect(staysMounted(mounted, { heading: 'Setup', headingBlockId: 'h1' })).toBe(true)
    expect(staysMounted(mounted, { heading: 'Renamed', headingBlockId: 'h1' })).toBe(true)
  })

  test('another heading, another kind of slice, or a section held by name instead is another editor', () => {
    expect(staysMounted(mounted, { heading: 'Setup', headingBlockId: 'h2' })).toBe(false)
    expect(staysMounted(mounted, { heading: 'Other' })).toBe(false)
    expect(staysMounted(mounted, { block: 'k3' })).toBe(false)
    expect(staysMounted(mounted, { slideBlock: 'a' })).toBe(false)
    expect(staysMounted(mounted, { heading: 'Setup', lockSectionRootHeading: true })).toBe(false)
    expect(staysMounted(mounted, undefined)).toBe(false)
    expect(staysMounted(null, { heading: 'Setup' })).toBe(false)
  })
})
