// SOURCING: the effective block registration (`theorem-surface-contracts::
// blocks::DocumentBlocks` over `theorem-block-registry::BlockRegistration`).
//
// The cases are about DERIVATION: the marks a page offers are the marks the
// registration declares, so a roster that gains a mark gains it here with no
// code change.
import { describe, expect, test } from 'bun:test'
import { capturedRegistration } from './captured.ts'
import {
  CHECKED_ATTR,
  DOCUMENT_SCHEMA,
  descriptorFor,
  markDefinitions,
} from './registry.ts'
import type {
  BlockDescriptor,
  BlockField,
  BlockInlineTool,
  BlockRegistration,
} from './registry.ts'
import { checkedFlags, textLines } from './values.ts'

const registration = capturedRegistration()

/** One descriptor, with everything a case does not care about filled in. */
function descriptor(
  kind: string,
  options: {
    readonly inlineTools?: readonly BlockInlineTool[]
    readonly fields?: readonly BlockField[]
    readonly textBearing?: boolean
    readonly inToolbox?: boolean
  } = {},
): BlockDescriptor {
  return {
    kind,
    stableId: `blk.${kind}.v1`,
    class: { class: 'authored' },
    surface: 'doc',
    body: 'native',
    textBearing: options.textBearing ?? true,
    inToolbox: options.inToolbox ?? true,
    toolbox: { title: kind, icon: kind },
    shortcut: null,
    rendererBinding: `theorem.block.${kind}`,
    inlineTools: [...(options.inlineTools ?? [])],
    tunes: [],
    conversion: [],
    dataSchema: { kind, fields: [...(options.fields ?? [])] },
    sanitize: {},
    paste: {},
  }
}

function registrationOf(blocks: readonly BlockDescriptor[]): BlockRegistration {
  return {
    schema: DOCUMENT_SCHEMA,
    origin: 'source',
    version: 'test-registration-v1',
    blocks: [...blocks],
    toolbox: blocks
      .filter((block) => block.inToolbox)
      .map((block) => ({
        kind: block.kind,
        title: block.toolbox.title,
        icon: block.toolbox.icon,
      })),
    shortcuts: [],
  }
}

const tool = (
  markKey: string,
  expand: BlockInlineTool['expand'],
  isValued = false,
): BlockInlineTool => ({
  markKey,
  title: markKey,
  shortcut: null,
  isValued,
  expand,
})

describe('the page’s marks', () => {
  test('are the union of the registration’s inline tools, in roster order', () => {
    const declared: string[] = []
    for (const block of registration.blocks)
      for (const inline of block.inlineTools)
        if (!declared.includes(inline.markKey)) declared.push(inline.markKey)
    expect(markDefinitions(registration).map((mark) => mark.key)).toEqual(
      declared,
    )
  })

  test('a mark added to the roster is declared with no code change', () => {
    const extended = registrationOf([
      descriptor('paragraph', {
        inlineTools: [tool('bold', 'after'), tool('spoiler', 'both')],
      }),
    ])
    expect(
      markDefinitions(extended).map((mark) => [mark.key, mark.expand]),
    ).toEqual([
      ['bold', 'after'],
      ['spoiler', 'both'],
    ])
  })

  test('the first declaration of a key wins', () => {
    const twice = registrationOf([
      descriptor('paragraph', { inlineTools: [tool('bold', 'after')] }),
      descriptor('heading', { inlineTools: [tool('bold', 'none')] }),
    ])
    expect(markDefinitions(twice)).toHaveLength(1)
    expect(markDefinitions(twice)[0]?.expand).toBe('after')
  })

  test('carries the registry’s titles, shortcuts and valued-ness for the tools', () => {
    const definitions = markDefinitions(registration)
    const declared = registration.blocks
      .flatMap((block) => block.inlineTools)
      .find((inline) => inline.markKey === definitions[0]?.key)
    expect(definitions[0]?.title).toBe(declared?.title)
    expect(definitions[0]?.isValued).toBe(declared?.isValued)
    expect(definitions[0]?.shortcut).toBe(declared?.shortcut)
  })
})

describe('a kind', () => {
  test('descriptor is the roster’s own, or undefined when not declared', () => {
    expect(descriptorFor(registration, 'heading')?.textBearing).toBe(true)
    expect(descriptorFor(registration, 'no-such-kind')).toBeUndefined()
  })
})

describe('stored values', () => {
  test('a checklist’s flags are a JSON array of booleans, anything else is none', () => {
    expect(CHECKED_ATTR).toBe('checked')
    expect(checkedFlags('[true,false,true]')).toEqual([true, false, true])
    expect(checkedFlags('not json')).toEqual([])
    expect(checkedFlags(undefined)).toEqual([])
    expect(checkedFlags('{"a":1}')).toEqual([])
  })

  test('the lines of a block’s text split on newlines, and an empty text has none', () => {
    expect(textLines('')).toEqual([])
    expect(textLines('a\nb')).toEqual(['a', 'b'])
  })
})

describe('the capture', () => {
  test('is the registration the route serves, not a hand-kept roster', () => {
    expect(registration.schema).toBe(DOCUMENT_SCHEMA)
    expect(registration.origin).toBe('source')
    expect(registration.version).toBe('theorem-block-registration-v1')
    expect(registration.blocks.length).toBeGreaterThan(0)
    // Every kind carries the three things the adapter derives from it.
    for (const block of registration.blocks) {
      expect(Array.isArray(block.inlineTools)).toBe(true)
      expect(Array.isArray(block.dataSchema.fields)).toBe(true)
      expect(typeof block.textBearing).toBe('boolean')
    }
  })
})
