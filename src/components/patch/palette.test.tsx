import { afterEach, describe, expect, test } from 'bun:test'
import { cleanup, click, render } from '../../../test/blocks/render'
import type { OperatorSpec } from '@/lib/patch/types'
import {
  Palette,
  familyLabel,
  paletteCategory,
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

const RICH_CATALOG: Array<OperatorSpec> = [
  spec('input', {
    title: 'Input',
    summary: 'Holds text, images, files, or data.',
    family: 'basics',
    params: {
      type: 'object',
      properties: { items: { type: 'array', format: 'items' } },
    },
  }),
  spec('edit.image', {
    title: 'Edit image',
    summary: 'Edit an image with a prompt and references.',
    family: 'media',
    effect: 'generates',
    inputs: [
      { name: 'image', kinds: ['image/*'], required: true, many: false, role: 'source' },
      { name: 'references', kinds: ['image/*'], required: false, many: true, role: 'reference' },
    ],
  }),
  spec('generate.image', {
    title: 'Generate image',
    summary: 'Generate a new image from a prompt and optional references.',
    family: 'media',
    effect: 'generates',
    inputs: [
      { name: 'prompt', kinds: ['text/*'], required: false, many: false },
      { name: 'references', kinds: ['image/*'], required: false, many: true, role: 'reference' },
    ],
  }),
  spec('generate.text', {
    title: 'Describe / Write',
    summary: 'Analyze images or write text with a language model.',
    family: 'language',
    effect: 'generates',
    inputs: [
      { name: 'prompt', kinds: ['text/*'], required: false, many: false },
      { name: 'images', kinds: ['image/*'], required: false, many: true },
    ],
  }),
  spec('compare', {
    title: 'Compare',
    summary: 'Compare two or more results visually.',
    family: 'media',
    effect: 'pure',
    inputs: [
      { name: 'a', kinds: ['*/*'], required: false, many: false, role: 'first' },
      { name: 'b', kinds: ['*/*'], required: false, many: true, role: 'second' },
    ],
  }),
  spec('tool:inspect_media_asset', {
    title: 'Inspect media asset',
    summary: 'Read dimensions and metadata of an image.',
    family: 'media',
    source: 'tools',
    effect: 'reads',
    inputs: [{ name: 'asset', kinds: ['image/*'], required: true, many: false }],
  }),
  spec('tool:remove_background', {
    title: 'Remove background',
    summary: 'Isolate foreground subject from an image.',
    family: 'media',
    source: 'tools',
    effect: 'pure',
    inputs: [{ name: 'image', kinds: ['image/*'], required: true, many: false }],
  }),
  spec('tool:observe_spatial_subject', {
    title: 'Reconstruct in 3D',
    summary: 'Estimate depth and 3D spatial structure from images.',
    family: 'spatial',
    source: 'tools',
    effect: 'reads',
    inputs: [{ name: 'images', kinds: ['image/*'], required: true, many: true }],
  }),
  spec('tool:web_search', {
    title: 'Web search',
    summary: 'Search the web for facts.',
    family: 'search',
    source: 'tools',
    effect: 'reads',
    inputs: [{ name: 'query', kinds: ['text/*'], required: true, many: false }],
  }),
  spec('patch:abc', {
    title: 'My saved flow',
    family: 'patches',
    inputs: [{ name: 'in', kinds: [], required: false, many: true }],
  }),
]

describe('MG-P1-04: capability-driven Coss Command creation palette', () => {
  test('categorizes built-ins and capability tools into scannable domain categories without nested shelves', () => {
    expect(paletteCategory(RICH_CATALOG[1]!)).toBe('Media & images')
    expect(paletteCategory(RICH_CATALOG[7]!)).toBe('3D & spatial')
    expect(paletteCategory(RICH_CATALOG[3]!)).toBe('Language & analysis')
    expect(paletteCategory(RICH_CATALOG[8]!)).toBe('Search & web')
    expect(paletteCategory(RICH_CATALOG[9]!)).toBe('Your canvases')
    expect(familyLabel('patches')).toBe('Your canvases')

    const groups = paletteGroups(RICH_CATALOG, '')
    const { loose, shelves } = paletteShelves(groups)
    expect(shelves).toEqual([])
    expect(loose.map((g) => g.label)).toContain('Media & images')
    expect(loose.map((g) => g.label)).toContain('3D & spatial')
    expect(loose.map((g) => g.label)).toContain('Search & web')
  })

  test('paletteSuggested includes non-generates creative & analytical actions when pulling an image wire', () => {
    const suggested = paletteSuggested(RICH_CATALOG, ['image/png']).map(
      (s) => s.id,
    )
    expect(suggested).toContain('edit.image')
    expect(suggested).toContain('compare')
    expect(suggested).toContain('generate.text')
    expect(suggested).toContain('tool:remove_background')
    expect(suggested).toContain('tool:observe_spatial_subject')
    expect(suggested).not.toContain('input')
    expect(suggested).not.toContain('tool:web_search')
  })

  test('paletteSuggested from empty canvas offers input (Add media or text) and key blocks', () => {
    const suggested = paletteSuggested(RICH_CATALOG).map((s) => s.id)
    expect(suggested[0]).toBe('input')
    expect(suggested).toContain('edit.image')
    expect(suggested).toContain('compare')
  })

  test('searching ranks title matches first across all capability tools', () => {
    const matches = paletteMatches(RICH_CATALOG, 'background')
    expect(matches[0]?.id).toBe('tool:remove_background')
    expect(paletteMatches(RICH_CATALOG, '3d')[0]?.id).toBe(
      'tool:observe_spatial_subject',
    )
    expect(paletteMatches(RICH_CATALOG, 'nothing matches this')).toEqual([])
  })

  test('renders Coss Command palette with Add media or text and picks an operator on click', async () => {
    const picked: Array<string> = []
    const { container } = await render(
      <Palette
        operators={RICH_CATALOG}
        at={{ x: 20, y: 20 }}
        onPick={(chosen) => picked.push(chosen.id)}
        onClose={() => {}}
      />,
    )
    expect(container.textContent).toContain('Add media or text')
    expect(container.textContent).toContain('Edit image')
    expect(container.textContent).toContain('Compare')

    const editItem = [...container.querySelectorAll('[role="option"]')].find(
      (el) => el.textContent.includes('Edit image'),
    )
    expect(editItem).toBeDefined()
    await click(editItem!)
    expect(picked).toEqual(['edit.image'])
  })
})
