import { afterEach, describe, expect, test } from 'bun:test'
import type { WorkspaceEntry } from '@/lib/workspace/types'
import { cleanup, fakeWorkspace, render, waitFor } from '../../../../test/workspace'
import { ParquetCard, ParquetPanel } from './parquet-handler'

afterEach(cleanup)

const entry = (path: string, size: number): WorkspaceEntry => ({
  id: `vf_${path}`,
  path,
  kind: 'file',
  size,
  mtimeMs: 1,
})

describe('ParquetCard and ParquetPanel', () => {
  test('ParquetCard renders lightweight file metadata without decoding WASM', async () => {
    const ws = fakeWorkspace({})
    const { container } = await render(
      <ParquetCard
        client={ws.client}
        path="data/metrics.parquet"
        entry={entry('data/metrics.parquet', 2048)}
        zoom={1}
        selected={false}
      />,
    )
    expect(container.textContent).toContain('Parquet')
    expect(container.textContent).toContain('metrics.parquet')
    expect(container.textContent).toContain('2.0 KiB')
    expect(container.querySelector('.sift-root')).toBeNull()
  })

  test('ParquetPanel shows an explicit message on an empty file', async () => {
    const ws = fakeWorkspace({ 'data/empty.parquet': '' })
    const { container } = await render(
      <ParquetPanel
        client={ws.client}
        path="data/empty.parquet"
        entry={entry('data/empty.parquet', 0)}
      />,
    )
    await waitFor(() => container.textContent.includes('empty'))
    expect(container.textContent).toContain('This Parquet file is empty.')
  })

  test('ParquetPanel renders bounded explorer header for non-empty Parquet bytes', async () => {
    const ws = fakeWorkspace({ 'data/bad.parquet': 'not-parquet' })
    const { container } = await render(
      <ParquetPanel
        client={ws.client}
        path="data/bad.parquet"
        entry={entry('data/bad.parquet', 11)}
      />,
    )
    await waitFor(() =>
      container.querySelector(
        '[data-slot="sift-explorer"], [data-slot="sift-explorer-error"]',
      ),
    )
    expect(container.textContent).toContain('Parquet · 11 B')
    expect(container.textContent).toContain('100,000 rows')
  })
})
