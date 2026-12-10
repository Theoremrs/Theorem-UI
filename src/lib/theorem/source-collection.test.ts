import { describe, expect, test } from 'bun:test'
import {
  COLLECTION_GAP_PX,
  EXPANDED_PAGE_SIZE,
  approvedPreviewMediaSrc,
  computeSourceColumns,
  effectiveMinCardWidthPx,
  selectAcquisitionKeys,
  selectVisibleSources,
} from './source-collection'

const items = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ key: `src:${index}` }))

describe('computeSourceColumns (S-03 pane-aware formula, calibrated 3-across reading track)', () => {
  const m = effectiveMinCardWidthPx(16, 1) // 172px (10.75rem)
  const g = COLLECTION_GAP_PX // 10px

  test('computes 0, 1, 2, and 3 columns accurately across pane boundaries', () => {
    expect(computeSourceColumns(900, 0, m, g)).toBe(0)
    expect(computeSourceColumns(320, 8, m, g)).toBe(1)
    // Boundary for 2 columns: 2*172 + 10 = 354px
    expect(computeSourceColumns(353, 8, m, g)).toBe(1)
    expect(computeSourceColumns(354, 8, m, g)).toBe(2)
    // Boundary for 3 columns: 3*172 + 2*10 = 536px (fits 3 compact cards in 608px reading track)
    expect(computeSourceColumns(535, 8, m, g)).toBe(2)
    expect(computeSourceColumns(536, 8, m, g)).toBe(3)
    expect(computeSourceColumns(608, 8, m, g)).toBe(3)
    // Never exceeds 3 columns or source count
    expect(computeSourceColumns(1800, 8, m, g)).toBe(3)
    expect(computeSourceColumns(1800, 2, m, g)).toBe(2)
    expect(computeSourceColumns(1800, 1, m, g)).toBe(1)
  })

  test('reduces columns when content scale enlarges instead of shrinking text (T-02)', () => {
    const enlargedMin = effectiveMinCardWidthPx(16, 1.5) // 258px
    expect(computeSourceColumns(608, 8, m, g)).toBe(3)
    expect(computeSourceColumns(608, 8, enlargedMin, g)).toBe(2)
    const doubleMin = effectiveMinCardWidthPx(16, 2) // 344px
    expect(computeSourceColumns(608, 8, doubleMin, g)).toBe(1)
  })
})

describe('selectVisibleSources & selectAcquisitionKeys (S-04 / P-02 / AC-03)', () => {
  test('bounds initial display to min(n, 2c) across F-SOURCE counts 0, 1, 2, 4, 8, 30, 200', () => {
    for (const [count, columns, expectedInitial] of [
      [0, 3, 0],
      [1, 3, 1],
      [2, 3, 2],
      [4, 2, 4],
      [8, 1, 2],
      [8, 2, 4],
      [8, 3, 6],
      [30, 3, 6],
      [200, 3, 6],
    ] as const) {
      const list = items(count)
      const selection = selectVisibleSources(list, {
        columns,
        expanded: false,
        expandedLimit: EXPANDED_PAGE_SIZE,
      })
      expect(selection.visible).toHaveLength(expectedInitial)
      expect(selection.loadedCount).toBe(count)
      expect(selection.totalCount).toBe(count)
      expect(selection.isPartialLoad).toBe(false)
      expect(selection.hiddenCount).toBe(count - expectedInitial)
      expect(selection.hasHidden).toBe(count > expectedInitial)
      expect(selection.visible.map((s) => s.key)).toEqual(
        list.slice(0, expectedInitial).map((s) => s.key),
      )
    }
  })

  test('distinguishes loaded subset from authoritative backend total when partial (S-04)', () => {
    const list = items(8)
    const selection = selectVisibleSources(list, {
      columns: 3,
      expanded: false,
      expandedLimit: EXPANDED_PAGE_SIZE,
      backendTotalCount: 24,
    })
    expect(selection.visible).toHaveLength(6)
    expect(selection.loadedCount).toBe(8)
    expect(selection.totalCount).toBe(24)
    expect(selection.isPartialLoad).toBe(true)
  })

  test('retains a focused/inspected source beyond the initial cap on resize in owner order (AC-07)', () => {
    const list = items(8)
    const selection = selectVisibleSources(list, {
      columns: 1, // cap drops to 2
      expanded: false,
      expandedLimit: EXPANDED_PAGE_SIZE,
      pinnedKeys: new Set(['src:5']),
    })
    expect(selection.visible.map((s) => s.key)).toEqual([
      'src:0',
      'src:1',
      'src:5',
    ])
    expect(selection.hiddenCount).toBe(5)
  })

  test('pages large collections on Show all and restricts acquisition to visible + 1 lookahead row', () => {
    const list = items(200)
    const collapsed = selectVisibleSources(list, {
      columns: 3,
      expanded: false,
      expandedLimit: EXPANDED_PAGE_SIZE,
    })
    const initialWindow = selectAcquisitionKeys(list, collapsed.visible, 3)
    // 6 visible + 3 lookahead = 9 total; never 200!
    expect(initialWindow.size).toBe(9)
    expect(initialWindow.has('src:8')).toBe(true)
    expect(initialWindow.has('src:9')).toBe(false)
    expect(initialWindow.has('src:199')).toBe(false)

    const firstExpandedPage = selectVisibleSources(list, {
      columns: 3,
      expanded: true,
      expandedLimit: EXPANDED_PAGE_SIZE,
    })
    expect(firstExpandedPage.visible).toHaveLength(EXPANDED_PAGE_SIZE)
    expect(firstExpandedPage.hasMoreInExpanded).toBe(true)
    const expandedWindow = selectAcquisitionKeys(
      list,
      firstExpandedPage.visible,
      3,
    )
    expect(expandedWindow.size).toBe(EXPANDED_PAGE_SIZE + 3)
    expect(expandedWindow.has('src:199')).toBe(false)
  })
})

describe('approvedPreviewMediaSrc (M-01 trusted origin allowlist)', () => {
  test('admits owner-validated same-origin tokenized media route and explicit owned HTTPS origins', () => {
    expect(
      approvedPreviewMediaSrc(
        '/api/link-preview/v1/media?token=abcDEF_12345678',
      ),
    ).toBe('/api/link-preview/v1/media?token=abcDEF_12345678')
    expect(
      approvedPreviewMediaSrc(
        'https://theorem.rs/api/link-preview/v1/media?token=abcDEF_12345678',
        { currentOrigin: 'https://theorem.rs' },
      ),
    ).toBe('https://theorem.rs/api/link-preview/v1/media?token=abcDEF_12345678')
    expect(
      approvedPreviewMediaSrc('https://media.theorem.rs/thumb/1.webp', {
        imageOrigins: ['https://media.theorem.rs'],
        currentOrigin: 'https://theorem.rs',
      }),
    ).toBe('https://media.theorem.rs/thumb/1.webp')
  })

  test('refuses arbitrary publisher URLs, wildcard origins, arbitrary same-origin paths, data/blob/javascript URLs, and ?url= passthrough', () => {
    for (const bad of [
      'https://publisher.example.com/tracker.png',
      'http://icons.example.com/tracker.ico',
      '//images.example.com/tracker.png',
      '/tracker.png',
      './tracker.ico',
      '/api/chat/v1/threads/secret',
      '/api/link-preview/v1/media?url=https://publisher.example.com/x.png',
      '/api/link-preview/v1/media?token=short',
      '/api/link-preview/v1/media?token=../../etc/passwd',
      'data:image/png;base64,iVBORw0KGgo=',
      'javascript:alert(1)',
      'blob:https://theorem.rs/1234',
      '',
    ]) {
      expect(
        approvedPreviewMediaSrc(bad, {
          // Even if a caller attempts wildcard `*`, M-01 refuses it!
          imageOrigins: ['*', 'https://media.theorem.rs'],
          currentOrigin: 'https://theorem.rs',
        }),
      ).toBeUndefined()
    }
  })
})
