import { afterEach, describe, expect, test } from 'bun:test'
import { cleanup, click, render } from '../../../test/blocks/render'
import type { OperatorSpec } from '@/lib/patch/types'
import { Palette, familyLabel, paletteGroups } from './palette'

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

  test('renders an operator the code has never seen and hands its spec back', async () => {
    const picked: Array<string> = []
    const { container } = await render(
      <Palette
        operators={CATALOG}
        at={{ x: 0, y: 0 }}
        onPick={(chosen) => picked.push(chosen.id)}
        onClose={() => {}}
      />,
    )
    const option = [...container.querySelectorAll('[role="option"]')].find(
      (element) => element.textContent.includes('Quantum loom'),
    )
    expect(option).toBeTruthy()
    expect(container.textContent).toContain('Weaves sound into cloth')
    expect(container.textContent).toContain('Your canvases')
    expect(container.textContent).not.toMatch(/\bpatch(es)?\b/i)
    await click(option!)
    expect(picked).toEqual(['zz.quantum-loom-7'])
  })
})
