import { describe, expect, test } from 'bun:test'
import {
  buildEffectiveCatalog,
  createLinkedDocumentBlockReference,
  preserveUnknownBlock,
} from './effective-catalog'

describe('effective block contribution catalog (B-04, B-05, B-07, B-09)', () => {
  test('ordinary document blocks stay content-only with no execution binding', () => {
    const catalog = buildEffectiveCatalog({
      uiContributions: [
        { id: 'theorem.text', kind: 'paragraph', label: 'Paragraph', version: 1 },
        { id: 'theorem.heading', kind: 'heading', label: 'Heading', version: 1 },
      ],
      serverRoster: [
        { kind: 'paragraph', stable_id: 'blk.paragraph.v1', class: 'authored', surface: 'both', title: 'Paragraph', text_bearing: true },
        { kind: 'heading', stable_id: 'blk.heading.v1', class: 'authored', surface: 'both', title: 'Heading', text_bearing: true },
        { kind: 'table', stable_id: 'blk.table.v1', class: 'authored', surface: 'doc', title: 'Table' },
      ],
    })

    const paragraph = catalog.find((c) => c.canonicalKind === 'paragraph')!
    expect(paragraph.id).toBe('theorem.text')
    expect(paragraph.isDocumentContent).toBe(true)
    expect(paragraph.executionBinding).toBeUndefined()
    expect(paragraph.availability).toEqual({ state: 'content_only' })
    expect(paragraph.hosts).toContain('document')
    expect(paragraph.hosts).toContain('canvas')

    const table = catalog.find((c) => c.canonicalKind === 'table')!
    expect(table.id).toBe('roster.blk.table.v1')
    expect(table.availability).toEqual({ state: 'content_only' })
  })

  test('executable contributions report runnable vs unavailable honestly without falling back', () => {
    const capabilities = new Map([
      [
        'cap.word-count',
        { capabilityId: 'cap.word-count', revision: 'rev-3', runnable: true, environment: 'local' },
      ],
    ])
    const catalog = buildEffectiveCatalog({
      uiContributions: [
        {
          id: 'theorem.word-count',
          label: 'Word count',
          version: 1,
          executionBinding: {
            capabilityId: 'cap.word-count',
            revision: 'rev-3',
            operationKind: 'query',
            hasSideEffects: false,
          },
        },
        {
          id: 'theorem.missing-runner',
          label: 'Missing runner',
          version: 1,
          executionBinding: {
            capabilityId: 'cap.uninstalled',
            revision: 'rev-1',
            operationKind: 'action',
            hasSideEffects: true,
          },
        },
      ],
      serverRoster: [],
      capabilities,
    })

    expect(catalog[0]?.availability).toEqual({
      state: 'runnable',
      capabilityId: 'cap.word-count',
      revision: 'rev-3',
      environment: 'local',
    })
    expect(catalog[1]?.availability.state).toBe('unavailable')
  })

  test('unknown block types preserve raw payloads inertly and linked paragraphs never become domain objects', () => {
    const raw = { customKey: 'keep-me', nested: [1, 2, 3] }
    const preserved = preserveUnknownBlock({
      blockId: '12@1',
      kind: 'vendor.future_block',
      rawPayload: raw,
    })
    expect(preserved.contribution.unknown).toBe(true)
    expect(preserved.contribution.availability.state).toBe('unavailable')
    expect(preserved.preservedSource.rawPayload).toEqual(raw)

    const link = createLinkedDocumentBlockReference({
      documentId: 'doc-42',
      blockId: '12@1',
    })
    expect(link.mode).toBe('link-here')
    expect(link.promotesToDomainObject).toBe(false)
    expect(link.createsExecutableDescriptor).toBe(false)
    expect(link.removingPlacementDeletesSource).toBe(false)
  })
})
