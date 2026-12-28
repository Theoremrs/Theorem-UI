import { afterEach, expect, test } from 'bun:test'
import { act, createElement } from 'react'
import { holdPick, newPick, pickReference, usePicks } from '@/lib/studio/picks'
import { cleanup, click, render } from '../../../test/blocks/render'
import {
  ComposerReferences,
  referenceKey,
  referenceLabel,
  useComposerReferences,
} from './composer-references'

afterEach(() => {
  cleanup()
  useComposerReferences.setState({ references: [] })
  usePicks.setState({ byId: {}, named: [], lit: undefined })
})

test('selecting a newer revision of the same App replaces stale composer context', () => {
  useComposerReferences.setState({ references: [] })
  const location = {
    resource: {
      kind: 'graph-object' as const,
      objectId: 'app-one',
      objectType: 'theorem.app',
    },
  }
  useComposerReferences
    .getState()
    .add({ location: { ...location, revision: 1 }, excerpt: 'old row' })
  useComposerReferences
    .getState()
    .add({ location: { ...location, revision: 2 }, excerpt: 'selected row' })
  const references = useComposerReferences.getState().take()
  expect(references).toHaveLength(1)
  expect(references[0]).toMatchObject({
    location: { revision: 2 },
    excerpt: 'selected row',
  })
  expect(useComposerReferences.getState().references).toHaveLength(0)
})

test('different cited sources from one message coexist and repeated additions update one source', async () => {
  const { citationContextReference, collectCitationSources } =
    await import('@/lib/theorem/citations')
  const part = (sourceId: string, excerpt: string) => ({
    type: 'data',
    name: 'theorem-citation',
    data: {
      sourceId,
      label: sourceId,
      provenance: { url: 'https://example.com/shared', excerpt },
    },
  })
  useComposerReferences.setState({ references: [] })
  const initial = collectCitationSources([
    part('source|one', 'First evidence.'),
    part('source|two', 'Other evidence.'),
  ])
  for (const source of initial) {
    useComposerReferences
      .getState()
      .add(citationContextReference(source, 'thread', 'message'))
  }
  const [updated] = collectCitationSources([
    part('source|one', 'First evidence.'),
    part('source|one', 'Later evidence.'),
  ])
  const update = citationContextReference(updated!, 'thread', 'message')
  useComposerReferences.getState().add(update)
  useComposerReferences.getState().add(update)
  const references = useComposerReferences.getState().take()
  expect(references).toHaveLength(2)
  const citations = references.map(
    (reference) => JSON.parse(reference.excerpt!).citation,
  )
  expect(citations.map((citation) => citation.sourceId)).toEqual([
    'source|one',
    'source|two',
  ])
  expect(
    citations
      .find((citation) => citation.sourceId === 'source|one')
      .passages.map((passage: { excerpt: string }) => passage.excerpt),
  ).toEqual(['First evidence.', 'Later evidence.'])
  expect(useComposerReferences.getState().references).toHaveLength(0)
})

test('ComposerReferences tool buttons and PickNote input meet 44px coarse-pointer targets and guard IME composition', async () => {
  const owner = { program: { record: 'program-draft:a', content: 'program:sha256:a' } }
  const pick = newPick({
    label: 'Increment',
    owner,
    place: { kind: 'control', control: 'increment' },
    view: 'view-1',
  })
  holdPick(pick)
  useComposerReferences.setState({ references: [pickReference(pick, 1)] })

  const { container } = await render(createElement(ComposerReferences))
  const noteButton = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Add a note on 1 Increment"]',
  )
  const removeButton = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Remove 1 Increment"]',
  )
  expect(noteButton).not.toBeNull()
  expect(removeButton).not.toBeNull()
  expect(noteButton!.className).toContain('pointer-coarse:size-11')
  expect(removeButton!.className).toContain('pointer-coarse:size-11')

  await click(noteButton!)
  const input = container.querySelector<HTMLInputElement>(
    'input[aria-label="Note on 1 Increment"]',
  )
  expect(input).not.toBeNull()
  expect(input!.className).toContain('pointer-coarse:min-h-11')

  // IME keyCode 229 Enter must not close or commit the note editor.
  await act(async () => {
    input!.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        keyCode: 229,
        bubbles: true,
        cancelable: true,
      }),
    )
  })
  expect(
    container.querySelector('input[aria-label="Note on 1 Increment"]'),
  ).not.toBeNull()
})

test('conversation references produce a stable key and Conversation fallback label', () => {
  const ref = {
    location: {
      resource: {
        kind: 'conversation' as const,
        threadId: 'thread-abc',
      },
    },
  }
  expect(referenceKey(ref)).toBe('conversation:thread-abc')
  expect(referenceLabel(ref)).toBe('Conversation')
  expect(referenceLabel({ ...ref, label: 'Prior chat' })).toBe('Prior chat')
})
