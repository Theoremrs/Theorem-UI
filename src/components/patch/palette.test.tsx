import { afterEach, describe, expect, test } from 'bun:test'
import { cleanup, click, render } from '../../../test/blocks/render'
import type { OperatorSpec } from '@/lib/patch/types'
import {
  Palette,
  familyLabel,
  paletteGroups,
  paletteMatches,
  paletteShelves,
  paletteSuggested,
} from './palette'

afterEach(cleanup)

const spec = (id: string, extra: Partial<OperatorSpec> = {}): OperatorSpec => ({
  id,
  title: id,
  version: '1',
  inputs: [],
  outputs: [],
  effect: 'pure',
  params: { type: 'object', properties: {} },
  ...extra,
})

// Ids this interface has never heard of: the palette must still list them, from data alone.
const CATALOG: Array<OperatorSpec> = [
  spec('zz.quantum-loom-7', {
    title: 'Quantum loom',
    summary: 'Weaves sound into cloth',
    family: 'textiles',
    inputs: [
      { name: 'thread', kinds: ['audio/*'], required: true, many: false },
    ],
  }),
  spec('tool:lantern_maker', {
    title: 'Lantern maker',
    family: 'light',
    inputs: [
      { name: 'source', kinds: ['image/*'], required: false, many: true },
    ],
  }),
  spec('patch:abc', {
    title: 'My saved flow',
    family: 'patches',
    inputs: [{ name: 'in', kinds: [], required: false, many: true }],
  }),
  spec('src.only', { title: 'Seed', family: 'light' }),
]

describe('palette', () => {
  test('groups come from the catalog families, in plain words', () => {
    const groups = paletteGroups(CATALOG, '')
    expect(groups.map((group) => group.label)).toEqual([
      'Light',
      'Textiles',
      'Your canvases',
    ])
    expect(
      groups.find((group) => group.family === 'textiles')!.operators[0]!.id,
    ).toBe('zz.quantum-loom-7')
    expect(familyLabel(undefined)).toBe('Other')
  })

  test('a wire dropped on empty canvas narrows to nodes that could take it', () => {
    const forImages = paletteGroups(CATALOG, '', ['image/png'])
    const ids = forImages.flatMap((group) => group.operators.map((op) => op.id))
    expect(ids).toEqual(['tool:lantern_maker', 'patch:abc'])
    expect(
      paletteGroups(CATALOG, 'weaves').flatMap((group) =>
        group.operators.map((op) => op.id),
      ),
    ).toEqual(['zz.quantum-loom-7'])
  })

  test('with nothing typed it is a short list: one line per group, opened on request', async () => {
    const picked: Array<string> = []
    const { container } = await render(
      <Palette
        operators={CATALOG}
        at={{ x: 0, y: 0 }}
        onPick={(chosen) => picked.push(chosen.id)}
        onClose={() => {}}
      />,
    )
    const options = () => [...container.querySelectorAll('[role="option"]')]
    const named = (text: string) =>
      options().find((element) => element.textContent.includes(text))
    // An operator the code has never seen is not listed until its group is opened.
    expect(named('Quantum loom')).toBeUndefined()
    expect(container.textContent).toContain('Your canvases')
    expect(container.textContent).not.toMatch(/\bpatch(es)?\b/i)
    const group = named('Textiles')!
    expect(group.getAttribute('aria-expanded')).toBe('false')
    await click(group)
    const option = named('Quantum loom')
    expect(option).toBeTruthy()
    expect(container.textContent).toContain('Weaves sound into cloth')
    await click(option!)
    expect(picked).toEqual(['zz.quantum-loom-7'])
  })

  test('a source that brings many groups is one line that opens to them', async () => {
    // Five groups from one source, two from another, and the same family name in both.
    const big = ['ash', 'birch', 'cedar', 'elm', 'shared'].map((family) =>
      spec(`big.${family}`, { title: `Big ${family}`, family, source: 'workshop' }),
    )
    const small = [
      spec('small.one', { title: 'Small one', family: 'shared', source: 'studio' }),
      spec('small.two', { title: 'Small two', family: 'paint', source: 'studio' }),
    ]
    const catalog = [...big, ...small]
    const { loose, shelves } = paletteShelves(paletteGroups(catalog, ''))
    expect(loose.map((group) => group.label)).toEqual(['Paint', 'Shared'])
    // The family both sources use stays two groups, not one.
    expect(loose.find((group) => group.family === 'shared')!.operators).toHaveLength(1)
    expect(shelves.map((shelf) => [shelf.label, shelf.count])).toEqual([
      ['Workshop', 5],
    ])

    const { container } = await render(
      <Palette
        operators={catalog}
        at={{ x: 0, y: 0 }}
        onPick={() => {}}
        onClose={() => {}}
      />,
    )
    const options = () => [...container.querySelectorAll('[role="option"]')]
    const named = (text: string) =>
      options().find((element) => element.textContent.includes(text))
    // Closed: the small source's groups and one line for the big one.
    expect(named('Paint')).toBeTruthy()
    expect(named('Cedar')).toBeUndefined()
    const shelf = named('Workshop')!
    expect(shelf.getAttribute('aria-expanded')).toBe('false')
    await click(shelf)
    const cedar = named('Cedar')!
    expect(cedar.getAttribute('aria-expanded')).toBe('false')
    expect(named('Big cedar')).toBeUndefined()
    await click(cedar)
    expect(named('Big cedar')).toBeTruthy()
    // Closing the line puts everything under it away again.
    await click(named('Workshop')!)
    expect(named('Big cedar')).toBeUndefined()
    expect(named('Paint')).toBeTruthy()
  })

  test('what makes something new is offered first, read from each spec', () => {
    const catalog = [
      ...CATALOG,
      spec('holder', {
        title: 'Holder',
        params: {
          type: 'object',
          properties: { things: { type: 'array', format: 'items' } },
        },
      }),
      spec('zz.dream', {
        title: 'Dream up',
        effect: 'generates',
        inputs: [{ name: 'in', kinds: ['text/*'], required: false, many: true }],
      }),
    ]
    expect(paletteSuggested(catalog).map((entry) => entry.id)).toEqual([
      'holder',
      'zz.dream',
    ])
    // From a wire, only what could take it, and never another input.
    expect(
      paletteSuggested(catalog, ['text/plain']).map((entry) => entry.id),
    ).toEqual(['zz.dream'])
    expect(paletteSuggested(catalog, ['audio/wav'])).toEqual([])
  })

  test('searching looks through everything and puts a matching name first', () => {
    const catalog = [
      spec('a', { title: 'Describe', summary: 'Says what is in an image' }),
      spec('b', { title: 'Make an image' }),
      spec('c', { title: 'Reimage' }),
      spec('d', { title: 'Image to text' }),
    ]
    // A name that starts with the word, then a word in the name, then inside a word,
    // then only in what it says it does.
    expect(paletteMatches(catalog, 'image').map((entry) => entry.id)).toEqual([
      'd',
      'b',
      'c',
      'a',
    ])
    expect(paletteMatches(catalog, 'make image').map((entry) => entry.id)).toEqual(
      ['b'],
    )
    expect(paletteMatches(catalog, 'nothing here')).toEqual([])
  })
})
