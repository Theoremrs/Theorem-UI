// SOURCING: the effective block registration (`theorem-surface-contracts::
// blocks::DocumentBlocks` over `theorem-block-registry::BlockRegistration`) and
// theorem-doc-session's `marks::text_style_map` (marks.rs:87-120), which builds a
// document's one Peritext configuration from every declared inline tool.
//
// The cases are about DERIVATION: the marks a document configures are the marks
// the registration declares, so a roster that gains a mark gains it here with no
// code change, and a configuration can never be a partial map of the roster.
import { describe, expect, test } from 'bun:test'
import { LoroDoc } from 'loro-crdt'
import {
  CHECKED_ATTR,
  DOCUMENT_SCHEMA,
  attributeKeys,
  blockKinds,
  capturedRegistration,
  descriptorFor,
  fieldsFor,
  markConfiguration,
  markDefinitions,
  markKeys,
  shortcutTargets,
  textStyle,
  toolboxRows,
} from '../src/index.ts'
import type {
  BlockDescriptor,
  BlockField,
  BlockInlineTool,
  BlockRegistration,
} from '../src/index.ts'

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

describe('the document’s marks', () => {
  test('are the union of the registration’s inline tools, in roster order', () => {
    const declared: string[] = []
    for (const block of registration.blocks)
      for (const inline of block.inlineTools)
        if (!declared.includes(inline.markKey)) declared.push(inline.markKey)
    expect(markKeys(registration)).toEqual(declared)
    expect(Object.keys(textStyle(registration))).toEqual(declared)
  })

  test('a mark the registration declares is never left out of the configuration', () => {
    // The failure this rules out is the one Loro makes expensive: `mark` on an
    // unconfigured key throws, and `configTextStyle` with a partial map replaces
    // the whole configuration, so one forgotten key disables the marks it forgot.
    const styles = textStyle(registration)
    for (const block of registration.blocks)
      for (const inline of block.inlineTools)
        expect(styles[inline.markKey]?.expand).toBe(inline.expand)
  })

  test('a mark added to the roster reaches the configuration with no code change', () => {
    // TR-B09 readiness at the projection seam: a new declaration flows through.
    const extended = registrationOf([
      descriptor('paragraph', {
        inlineTools: [tool('bold', 'after'), tool('spoiler', 'both')],
      }),
    ])
    expect(markKeys(extended)).toEqual(['bold', 'spoiler'])
    expect(markConfiguration(extended).styles).toEqual({
      bold: { expand: 'after' },
      spoiler: { expand: 'both' },
    })
    // And Loro accepts it, which is the property the configuration exists for.
    const doc = new LoroDoc()
    doc.configTextStyle(textStyle(extended))
    const text = doc.getText('t')
    text.insert(0, 'abc')
    expect(() => text.mark({ start: 0, end: 2 }, 'spoiler', true)).not.toThrow()
  })

  test('a partial configuration is what the derivation exists to prevent', () => {
    // The same document, configured by hand with only the first mark: the second
    // mark throws. This is the hazard, not a capability.
    const doc = new LoroDoc()
    doc.configTextStyle({ bold: { expand: 'after' } })
    const text = doc.getText('t')
    text.insert(0, 'abc')
    expect(() => text.mark({ start: 0, end: 2 }, 'italic', true)).toThrow()
  })

  test('declares no reference key: decision D has not declared a reference mark', () => {
    // The canonical registry declares link, mention and citation -- three valued
    // STRING marks -- and no object-valued `reference` mark, so there is nothing
    // for a reference payload to be written under. Omitted, not invented.
    expect('referenceKey' in markConfiguration(registration)).toBe(false)
    expect(markKeys(registration)).not.toContain('reference')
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

describe('the rest of the projection', () => {
  test('kinds are the roster’s, in declaration order', () => {
    expect(blockKinds(registration)).toEqual(
      registration.blocks.map((block) => block.kind),
    )
  })

  test('a kind’s descriptor and fields are the roster’s own', () => {
    expect(descriptorFor(registration, 'heading')?.textBearing).toBe(true)
    expect(
      fieldsFor(registration, 'heading').map((field) => field.name),
    ).toEqual(['text', 'level'])
    expect(descriptorFor(registration, 'no-such-kind')).toBeUndefined()
    expect(fieldsFor(registration, 'no-such-kind')).toEqual([])
  })

  test('the attribute vocabulary is every declared field plus the checklist flags', () => {
    const keys = attributeKeys(registration)
    expect(keys).toContain(CHECKED_ATTR)
    for (const block of registration.blocks)
      for (const field of block.dataSchema.fields)
        expect(keys).toContain(field.name)
  })

  test('the toolbox and shortcut aggregates are served unchanged', () => {
    expect(toolboxRows(registration)).toEqual(registration.toolbox)
    expect(shortcutTargets(registration)).toEqual(registration.shortcuts)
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
