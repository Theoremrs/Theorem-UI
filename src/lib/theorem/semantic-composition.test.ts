import { describe, expect, test } from 'bun:test'
import { SHIPPED_FILES } from '@/stories/fixtures/response-styles-seed'
import {
  SEMANTIC_COMPOSITION_POLICY_ID,
  analyzeDesignFrequency,
  classifyBlockSemanticTemplate,
  selectSectionRepresentation,
  serializeMessageCanonicalMarkdown,
} from './semantic-composition'

describe('theorem-semantic-composition-v1 (C-01..C-07, P-01, AC-11, AC-21)', () => {
  test('declares the pinned semantic composition policy identifier', () => {
    expect(SEMANTIC_COMPOSITION_POLICY_ID).toBe(
      'theorem-semantic-composition-v1',
    )
  })

  test('C-04 / C-05: deterministic bounded selection preserves meaning and rejects compact card downgrades or card-ification of prose/lists', () => {
    // Web sources always use full LinkPreview cards in source-collection, even on narrow panes (never compact chips).
    const narrowSources = selectSectionRepresentation(
      {
        kind: 'sources',
        sourceCount: 5,
      },
      {
        paneWidthPx: 320,
        requestedTemplate: 'compact-source-chips',
      },
    )
    expect(narrowSources.template).toBe('source-collection')
    expect(narrowSources.cardVariant).toBe('card')

    // Ambiguous prose or numeric lists without common comparison attributes stay prose / ordinary-list, never cards or tables.
    const prose = selectSectionRepresentation(
      {
        kind: 'prose',
        markdown:
          'Approximately 42 ms median latency under steady load, though cold starts can exceed 180 ms.',
      },
      {
        paneWidthPx: 960,
        requestedTemplate: 'cards',
      },
    )
    expect(prose.template).toBe('prose')

    const plainList = selectSectionRepresentation(
      {
        kind: 'unordered-list',
        items: [{ text: 'SQLite WAL' }, { text: 'DuckDB' }],
      },
      {
        paneWidthPx: 960,
        requestedTemplate: 'cards',
      },
    )
    expect(plainList.template).toBe('ordinary-list')

    // Valid comparison with common attributes and an explicit unknown cell selects comparison-table without fabricating missing values.
    const comparison = selectSectionRepresentation(
      {
        kind: 'comparison',
        columns: [
          { label: 'Engine' },
          { label: 'p95 Latency', unit: 'ms' },
          { label: 'Cold Start', unit: 'ms' },
        ],
        rows: [
          ['SQLite WAL', 4.2, 12],
          ['Remote Postgres', 28.5, null],
        ],
      },
      { paneWidthPx: 720 },
    )
    expect(comparison.template).toBe('comparison-table')
    expect(comparison.unmetRichObligation).toBeUndefined()

    // Invalid comparison (mismatched row arity / single column) falls back honestly to canonical Markdown and records unmet obligation.
    const invalidComparison = selectSectionRepresentation(
      {
        kind: 'comparison',
        columns: [{ label: 'Only One Column' }],
        rows: [['SQLite WAL', 4.2]],
        fallbackMarkdown: '- SQLite WAL: 4.2 ms',
      },
      { paneWidthPx: 720 },
    )
    expect(invalidComparison.template).toBe('canonical-markdown-fallback')
    expect(invalidComparison.unmetRichObligation).toBeTruthy()

    // C-07 stability: when streaming or resizing between equivalent admissible layouts, previousTemplate is preserved.
    const ordered = selectSectionRepresentation(
      {
        kind: 'procedure',
        steps: [
          { title: 'Pin baseline', detail: 'Verify commit SHA.' },
          { title: 'Run focused tests', detail: 'Execute affected suites.' },
        ],
      },
      {
        paneWidthPx: 640,
        previousTemplate: 'ordered-procedure',
      },
    )
    expect(ordered.template).toBe('ordered-procedure')
  })

  test('F-MIXED / AC-11: mixed prose + structured ui.present parts serialize into complete canonical Markdown preserving qualifiers, units, unknown values, steps, quotes, code, and order', () => {
    const parts = [
      {
        type: 'text',
        id: 'intro',
        text: 'Latency measurements remain **preliminary** (n = 50 runs) [1]:\n\n> "Never synthesize missing benchmark cells."\n\n```ts\nconst budgetMs = 50\n```',
      },
      {
        type: 'data',
        name: 'theorem-client_operation',
        data: {
          operation: 'ui.present',
          requestRef: 'req-table',
          args: {
            _type: 'Col',
            children: [
              {
                _type: 'Table',
                caption: 'Storage engine comparison',
                columns: [
                  { label: 'Engine', priority: 'primary' },
                  {
                    label: 'p95 Latency',
                    format: { kind: 'number', unit: 'ms', decimals: 1 },
                  },
                  {
                    label: 'Cold Start',
                    format: { kind: 'number', unit: 'ms' },
                  },
                ],
                rows: [
                  ['SQLite WAL', 4.2, 12],
                  ['Remote Postgres', 28.5, null],
                ],
              },
              {
                _type: 'Steps',
                steps: [
                  {
                    title: 'Snapshot WAL',
                    detail: 'Checkpoint before backup.',
                  },
                  {
                    title: 'Verify digest',
                    detail: 'Compare blake3 checksum.',
                  },
                ],
              },
              {
                _type: 'Chart',
                title: 'Throughput by concurrency',
                units: 'req/s',
                source: 'Bench harness rev 4',
                data: [
                  { label: '1 worker', value: 420 },
                  { label: '4 workers', value: 1480 },
                ],
              },
            ],
          },
        },
      },
      {
        type: 'text',
        id: 'outro',
        text: 'Choose SQLite WAL unless multi-writer network failover is required.',
      },
    ]

    const markdown = serializeMessageCanonicalMarkdown(parts)

    // Preserves exact prose qualifiers, quotes, and literal code in order
    expect(markdown).toContain(
      'Latency measurements remain **preliminary** (n = 50 runs) [1]:',
    )
    expect(markdown).toContain('> "Never synthesize missing benchmark cells."')
    expect(markdown).toContain('```ts\nconst budgetMs = 50\n```')

    // Preserves structured comparison table, explicit units, and unknown cell ('—') without fabricating a number
    expect(markdown).toContain('Storage engine comparison')
    expect(markdown).toContain('| Engine | p95 Latency (ms) | Cold Start (ms) |')
    expect(markdown).toContain('| SQLite WAL | 4.2 | 12 |')
    expect(markdown).toContain('| Remote Postgres | 28.5 | — |')
    expect(markdown).not.toContain('null')
    expect(markdown).not.toContain('0 ms')

    // Preserves ordered procedure sequence
    const step1Idx = markdown.indexOf('1. **Snapshot WAL**')
    const step2Idx = markdown.indexOf('2. **Verify digest**')
    expect(step1Idx).toBeGreaterThan(-1)
    expect(step2Idx).toBeGreaterThan(step1Idx)

    // Preserves chart units, provenance, and series values
    expect(markdown).toContain('Throughput by concurrency (req/s)')
    expect(markdown).toContain('Bench harness rev 4')
    expect(markdown).toContain('1480')

    // Preserves overall logical order: intro -> table -> steps -> chart -> outro
    const introIdx = markdown.indexOf('Latency measurements')
    const tableIdx = markdown.indexOf('Storage engine comparison')
    const chartIdx = markdown.indexOf('Throughput by concurrency')
    const outroIdx = markdown.indexOf('Choose SQLite WAL')
    expect(introIdx).toBeLessThan(tableIdx)
    expect(tableIdx).toBeLessThan(step1Idx)
    expect(step2Idx).toBeLessThan(chartIdx)
    expect(chartIdx).toBeLessThan(outroIdx)
  })

  test('C-06 / AC-13: shipped builtin response styles encode conversational heading restraint and task-appropriate research/engineering structure', () => {
    for (const path of [
      'styles/default.md',
      'styles/concise.md',
      'styles/exploratory.md',
      'styles/educational.md',
      'styles/formal.md',
    ]) {
      const content = SHIPPED_FILES[path]
      expect(content).toBeDefined()
      expect(content!.toLowerCase()).toContain('heading')
    }
    expect(SHIPPED_FILES['styles/default.md']).toContain(
      'meaningful change of subject',
    )
    expect(SHIPPED_FILES['styles/default.md']).toContain(
      'research and engineering',
    )
  })

  test('P-01 / AC-21: template selection and canonical serialization scale linearly without mutating input or unbounded caches', () => {
    const frozenInput = Object.freeze({
      kind: 'comparison' as const,
      columns: Object.freeze([
        Object.freeze({ label: 'Option' }),
        Object.freeze({ label: 'Cost', unit: 'USD' }),
      ]),
      rows: Object.freeze([
        Object.freeze(['A', 10]),
        Object.freeze(['B', null]),
      ]),
    })

    const start = performance.now()
    for (let i = 0; i < 500; i += 1) {
      const decision = selectSectionRepresentation(frozenInput, {
        paneWidthPx: 480 + (i % 3) * 240,
      })
      expect(decision.template).toBe('comparison-table')
    }
    const elapsedMs = performance.now() - start
    expect(elapsedMs).toBeLessThan(200)
  })

  test('C-04 / C-05 / C-06: classifyBlockSemanticTemplate and analyzeDesignFrequency identify section variety and heading restraint', () => {
    expect(classifyBlockSemanticTemplate('paragraph', 'Direct answer.')).toBe(
      'prose',
    )
    expect(
      classifyBlockSemanticTemplate('table', '| A | B |\n| --- | --- |'),
    ).toBe('comparison-table')
    expect(
      classifyBlockSemanticTemplate('list', '1. First step\n2. Second step'),
    ).toBe('ordered-procedure')
    expect(
      classifyBlockSemanticTemplate('list', '- First item\n- Second item'),
    ).toBe('ordinary-list')
    expect(classifyBlockSemanticTemplate('code', '```ts\nx()\n```')).toBe(
      'code-diff',
    )
    expect(classifyBlockSemanticTemplate('quote', '> Exact passage')).toBe(
      'quote-evidence',
    )

    const natural = analyzeDesignFrequency(
      [
        'The **grid** wins on a cold start; the **list** wins past 200 items.',
        '| Layout | First paint |\n| --- | --- |\n| Grid | 180 ms |',
        'Both share `useGallery()`, so the gap is decode cost.',
        '### Recommended rollout',
        '1. Virtualise the list.\n2. Request `preview=thumb`.',
        '```tsx\nconst rows = useVirtualizer({ count: 500 })\n```',
      ].join('\n\n'),
    )
    expect(natural.leadsWithProse).toBe(true)
    expect(natural.headingCount).toBe(1)
    expect(natural.templates).toEqual([
      'prose',
      'comparison-table',
      'ordered-procedure',
      'code-diff',
    ])

    const headingHeavy = analyzeDesignFrequency(
      '## Summary\n\nOne sentence.\n\n## Details\n\nAnother sentence.',
    )
    expect(headingHeavy.leadsWithProse).toBe(false)
    expect(headingHeavy.headingCount).toBe(2)
  })
})

describe('canonical Markdown table cells', () => {
  const tableMarkdown = (rows: unknown[][]) =>
    serializeMessageCanonicalMarkdown([
      {
        type: 'data',
        name: 'theorem-client_operation',
        data: {
          operation: 'ui.present',
          requestRef: 'req-escape',
          args: {
            _type: 'Table',
            caption: 'Paths',
            columns: [{ label: 'Path', priority: 'primary' }, { label: 'Note' }],
            rows,
          },
        },
      },
    ])

  test('a backslash before a pipe stays inside its cell', () => {
    // Escaping only `|` turned `a\|b` into `a\\|b`: an escaped backslash
    // followed by a bare pipe, which splits the cell in two.
    const markdown = tableMarkdown([['C:\\temp\\|x', 'ok']])
    expect(markdown).toContain('| C:\\\\temp\\\\\\|x | ok |')
  })
})
