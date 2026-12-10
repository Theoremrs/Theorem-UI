import { describe, expect, test } from 'bun:test'
import { csvToArrowIpc } from '@nteract/sift-csv'
import type { TableEngineState } from '@nteract/sift'
import {
  SIFT_EXPLORE_MIN_ROWS,
  SIFT_LIMITS,
  delimiterForFile,
  structuredTableToCsv,
} from './limits'
import { summarizeSiftState } from './state'

describe('SIFT_LIMITS and structuredTableToCsv', () => {
  test('enforces bounded dataset defaults matching Sift guardrails', () => {
    expect(SIFT_LIMITS.maxBytes).toBe(16 * 1024 * 1024)
    expect(SIFT_LIMITS.maxRows).toBe(100_000)
    expect(SIFT_LIMITS.maxColumns).toBe(256)
    expect(SIFT_LIMITS.maxDecodedBytes).toBe(128 * 1024 * 1024)
    expect(SIFT_LIMITS.maxOutputBytes).toBe(128 * 1024 * 1024)
    expect(SIFT_EXPLORE_MIN_ROWS).toBeGreaterThanOrEqual(8)
  })

  test('serializes structured rows preserving raw numeric, boolean, null, and escaped text values', async () => {
    const encoded = structuredTableToCsv(
      [
        { label: 'Model' },
        { label: 'Loss' },
        { label: 'Active' },
        { label: 'Tags' },
      ],
      [
        ['alpha, "v1"', 0.125, true, ['fast', 'small']],
        ['beta\nline2', null, false, []],
      ],
    )
    expect(encoded.ok).toBe(true)
    if (!encoded.ok) return
    expect(encoded.csv).toBe(
      'Model,Loss,Active,Tags\n"alpha, ""v1""",0.125,true,"fast, small"\n"beta\nline2",,false,\n',
    )

    // Real upstream @nteract/sift-csv WASM converts the CSV to Arrow IPC cleanly.
    const ipc = await csvToArrowIpc(encoded.csv, {
      delimiter: ',',
      maxBytes: SIFT_LIMITS.maxBytes,
      maxRows: SIFT_LIMITS.maxRows,
      maxColumns: SIFT_LIMITS.maxColumns,
      maxOutputBytes: SIFT_LIMITS.maxOutputBytes,
    })
    expect(ipc.byteLength).toBeGreaterThan(0)
  })

  test('deduplicates empty and duplicate headers and pads ragged rows cleanly', () => {
    const encoded = structuredTableToCsv(
      [{ label: 'Score' }, { label: 'Score' }, { label: '  ' }],
      [[10, 20], [30]],
    )
    expect(encoded.ok).toBe(true)
    if (!encoded.ok) return
    expect(encoded.csv).toBe('Score,Score (2),Column 3\n10,20,\n30,,\n')
  })

  test('refuses datasets exceeding row, column, or byte bounds before touching WASM', () => {
    const tooManyRows = structuredTableToCsv(
      [{ label: 'x' }],
      [[1], [2], [3]],
      { ...SIFT_LIMITS, maxRows: 2 },
    )
    expect(tooManyRows.ok).toBe(false)
    if (!tooManyRows.ok) expect(tooManyRows.reason).toContain('2')

    const tooManyCols = structuredTableToCsv(
      [{ label: 'a' }, { label: 'b' }, { label: 'c' }],
      [[1, 2, 3]],
      { ...SIFT_LIMITS, maxColumns: 2 },
    )
    expect(tooManyCols.ok).toBe(false)
    if (!tooManyCols.ok) expect(tooManyCols.reason).toContain('2')

    const tooBig = structuredTableToCsv(
      [{ label: 'payload' }],
      [['x'.repeat(200)]],
      { ...SIFT_LIMITS, maxBytes: 100 },
    )
    expect(tooBig.ok).toBe(false)
    if (!tooBig.ok) expect(tooBig.reason).toContain('bytes')
  })

  test('upstream @nteract/sift-csv rejects malformed ragged CSV without silent truncation', async () => {
    await expect(
      csvToArrowIpc('a,b\n1,2\n3,4,5\n', {
        delimiter: ',',
        maxBytes: SIFT_LIMITS.maxBytes,
        maxRows: SIFT_LIMITS.maxRows,
        maxColumns: SIFT_LIMITS.maxColumns,
        maxOutputBytes: SIFT_LIMITS.maxOutputBytes,
      }),
    ).rejects.toThrow()
  })

  test('selects explicit delimiter from file path extension', () => {
    expect(delimiterForFile('data/runs.tsv')).toBe('\t')
    expect(delimiterForFile('data/RUNS.TSV')).toBe('\t')
    expect(delimiterForFile('data/runs.csv')).toBe(',')
  })

  test('summarizes Sift filter and sort semantics via upstream predicateToEnglish', () => {
    const engineState: TableEngineState = {
      filters: [
        { column: 'loss', filter: { kind: 'range', min: 0.1, max: 0.5 } },
        { column: 'region', filter: { kind: 'set', values: new Set(['us-east']) } },
      ],
      sort: { column: 'loss', direction: 'asc' },
      totalCount: 50,
      filteredCount: 12,
    }
    const summary = summarizeSiftState(engineState)

    expect(summary.activeFilterCount).toBe(2)
    expect(summary.filteredCount).toBe(12)
    expect(summary.totalCount).toBe(50)
    expect(summary.filterSummary).toBe(
      'loss is between 0.1 and 0.5 · region is one of us-east',
    )
    expect(summary.sortSummary).toBe('loss ↑')
  })
})
