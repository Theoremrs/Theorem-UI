import { afterEach, describe, expect, test } from 'bun:test'
import { renderGenerativeUI } from '@assistant-ui/generative-ui/react'
import { styledGenerativeUILibrary } from './generative-ui'
import { SIFT_EXPLORE_MIN_ROWS } from '@/lib/sift/limits'
import { cleanup, click, render, waitFor } from '../../../../test/blocks/render'

afterEach(cleanup)

const makeTableTree = (rowCount: number) => ({
  _type: 'Table',
  caption: 'Benchmark runs',
  columns: [
    { label: 'Model', priority: 'primary' },
    { label: 'Cost', format: { kind: 'currency', currency: 'USD', decimals: 2 } },
    { label: 'Pass rate', format: { kind: 'percent', decimals: 0 } },
    { label: 'Active', format: { kind: 'boolean' } },
  ],
  rows: Array.from({ length: rowCount }, (_, i) => [
    `model-${i + 1}`,
    1.25 * (i + 1),
    0.5 + (i % 5) * 0.1,
    i % 2 === 0,
  ]),
})

describe('GenerativeTable Sift integration', () => {
  test('small tables stay on lightweight DataTable with no Explore toolbar', async () => {
    const { container } = await render(
      <>{renderGenerativeUI(makeTableTree(3), styledGenerativeUILibrary, { status: 'done' })}</>,
    )
    expect(container.querySelector('[data-slot="data-table"]')).toBeTruthy()
    expect(container.textContent).toContain('model-1')
    expect(container.textContent).toContain('$1.25')
    expect(container.querySelector('[data-slot="generative-table-mode"]')).toBeNull()
  })

  test('larger tables default to lightweight DataTable, expose Explore mode, and preserve original structured data on roundtrip', async () => {
    const { container } = await render(
      <>
        {renderGenerativeUI(
          makeTableTree(SIFT_EXPLORE_MIN_ROWS + 2),
          styledGenerativeUILibrary,
          { status: 'done' },
        )}
      </>,
    )

    // Default render uses lightweight formatted DataTable with zero Sift mount.
    expect(container.querySelector('[data-slot="data-table"]')).toBeTruthy()
    expect(container.textContent).toContain('$1.25')
    expect(container.querySelector('[data-slot="sift-explorer"]')).toBeNull()

    const modeControl = container.querySelector('[data-slot="generative-table-mode"]')
    expect(modeControl).toBeTruthy()

    const exploreBtn = [...(modeControl?.querySelectorAll('button') ?? [])].find(
      (btn) => btn.textContent?.trim() === 'Explore',
    )
    expect(exploreBtn).toBeTruthy()

    await click(exploreBtn!)
    await waitFor(() =>
      container.querySelector('[data-slot="sift-explorer"], [data-slot="sift-explorer-loading"], [data-slot="sift-explorer-error"]'),
    )
    expect(container.querySelector('[data-slot="data-table"]')).toBeNull()

    // Switching back to Table preserves the original structured DataTable verbatim.
    const tableBtn = [...(modeControl?.querySelectorAll('button') ?? [])].find(
      (btn) => btn.textContent?.trim() === 'Table',
    )
    expect(tableBtn).toBeTruthy()
    await click(tableBtn!)
    await waitFor(() => container.querySelector('[data-slot="data-table"]'))
    expect(container.textContent).toContain('model-1')
    expect(container.textContent).toContain(`model-${SIFT_EXPLORE_MIN_ROWS + 2}`)
    expect(container.textContent).toContain('$1.25')
  })
})
