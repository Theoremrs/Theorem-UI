import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_SIDEBAR_ROW_LAYOUT,
  deriveProjectIdentity,
  formatRelativeThreadAge,
  insertSidebarRowSpacer,
  moveSidebarRowToken,
  projectMonogram,
  resolveSidebarRowLayout,
  resolveSidebarRowLines,
  setSidebarRowLineKept,
  setSidebarRowTokenForm,
} from './thread-row-layout'

describe('T3-adapted composable 3-band sidebar row layout & project monograms (N-03, N-04)', () => {
  test('normalizes partial or malformed stored layouts and prevents hiding the thread title', () => {
    const resolved = resolveSidebarRowLayout({
      top: ['projectName', 'spacer', 'outputs'],
      middle: [],
      bottom: ['provider', 'time'],
      hidden: ['title', 'projectIcon'],
      keepLines: ['bottom', 'invalid'],
    })

    // Title is rescued from hidden into middle; unknown keepLines are dropped
    expect(resolved.middle.some((token) => token.id === 'title')).toBe(true)
    expect(resolved.hidden.some((token) => token.id === 'title')).toBe(false)
    expect(resolved.keepLines).toEqual(['bottom'])

    // Attempting to move title to hidden is a no-op
    const unchanged = moveSidebarRowToken(resolved, 'title', 'hidden', 0)
    expect(unchanged.middle.some((token) => token.id === 'title')).toBe(true)
    expect(unchanged.hidden.some((token) => token.id === 'title')).toBe(false)
  })

  test('moves tokens across Top / Middle / Bottom / Hidden, inserts spacers, and removes spacers dropped in Hidden', () => {
    const withSpacer = insertSidebarRowSpacer(DEFAULT_SIDEBAR_ROW_LAYOUT)
    const addedSpacer = withSpacer.top[0]!
    expect(addedSpacer.id).toBe('spacer')

    // Move provider from bottom to top
    const moved = moveSidebarRowToken(withSpacer, 'provider', 'top', 1)
    expect(moved.top[1]?.id).toBe('provider')
    expect(moved.bottom.some((t) => t.id === 'provider')).toBe(false)

    // Move added spacer to hidden -> deletes that spacer cleanly
    const droppedSpacer = moveSidebarRowToken(moved, addedSpacer.key, 'hidden', 0)
    expect(droppedSpacer.hidden.some((t) => t.id === 'spacer')).toBe(false)
    expect(
      droppedSpacer.top.filter((t) => t.id === 'spacer').length,
    ).toBeLessThan(moved.top.filter((t) => t.id === 'spacer').length)
  })

  test('updates token display forms (One line vs Wrap to two lines; Icon and name vs Icon only)', () => {
    const wrapped = setSidebarRowTokenForm(
      DEFAULT_SIDEBAR_ROW_LAYOUT,
      'title',
      'wrap',
    )
    expect(wrapped.middle.find((t) => t.id === 'title')?.form).toBe('wrap')

    const compactEnv = setSidebarRowTokenForm(wrapped, 'environment', 'compact')
    expect(compactEnv.top.find((t) => t.id === 'environment')?.form).toBe(
      'compact',
    )
  })

  test('Fit each thread folds empty bands and dangling spacers; Same height preserves empty bands; hidden time keeps status at end of top band', () => {
    // Ordinary chat thread with ONLY a title (no project metadata, no provider, no time)
    const ordinaryLines = resolveSidebarRowLines(DEFAULT_SIDEBAR_ROW_LAYOUT, {
      render: (token) => (token.id === 'title' ? 'TitleNode' : null),
    })
    expect(ordinaryLines).toEqual([
      {
        line: 'middle',
        items: [{ key: 'title', node: 'TitleNode' }],
      },
    ])

    // Same height keeps middle and bottom bands even when empty
    const sameHeightLayout = setSidebarRowLineKept(
      setSidebarRowLineKept(DEFAULT_SIDEBAR_ROW_LAYOUT, 'middle', true),
      'bottom',
      true,
    )
    const fixedLines = resolveSidebarRowLines(sameHeightLayout, {
      render: (token) => (token.id === 'title' ? 'TitleNode' : null),
    })
    expect(fixedLines.map((l) => l.line)).toEqual(['middle', 'bottom'])
    expect(fixedLines[1]?.items).toEqual([])

    // When time is hidden, active status (e.g. Working / Done) stays at the end of the top line
    const hiddenTime = moveSidebarRowToken(
      DEFAULT_SIDEBAR_ROW_LAYOUT,
      'time',
      'hidden',
      0,
    )
    const withTopStatus = resolveSidebarRowLines(hiddenTime, {
      topStatus: 'WorkingNode',
      render: (token) => {
        if (token.id === 'projectName') return 'TheoremNode'
        if (token.id === 'title') return 'TitleNode'
        return null
      },
    })
    expect(withTopStatus[0]?.line).toBe('top')
    expect(withTopStatus[0]?.items.map((item) => item.key)).toEqual([
      'projectName',
      'spacer-1',
      'top-status',
    ])

    // And if top had no spacer, spacer:top-status is injected automatically
    const noTopSpacer = moveSidebarRowToken(
      hiddenTime,
      'spacer-1',
      'hidden',
      0,
    )
    const withInjectedSpacer = resolveSidebarRowLines(noTopSpacer, {
      topStatus: 'DoneNode',
      render: (token) => (token.id === 'projectName' ? 'TheoremNode' : null),
    })
    expect(withInjectedSpacer[0]?.items.map((item) => item.key)).toEqual([
      'projectName',
      'spacer:top-status',
      'top-status',
    ])
  })

  test('derives T3-compatible 2-letter project monograms and deterministic palette colors', () => {
    expect(projectMonogram('Theorem')).toBe('TM')
    expect(projectMonogram('Platinum')).toBe('PM')
    expect(projectMonogram('Theorem-UI')).toBe('TU')
    expect(projectMonogram('Our Civic Atlas')).toBe('OA')
    expect(projectMonogram('研究ノート')).toBe('研')

    const idA = deriveProjectIdentity('Theorem')
    const idB = deriveProjectIdentity('Theorem')
    expect(idA).toEqual(idB)
    expect(idA.monogram).toBe('TM')
  })

  test('formats compact relative thread timestamps accurately', () => {
    const now = 1_800_000_000_000
    expect(formatRelativeThreadAge(now - 15_000, now)).toBe('now')
    expect(formatRelativeThreadAge(now - 8 * 60_000, now)).toBe('8m')
    expect(formatRelativeThreadAge(now - 3 * 3_600_000, now)).toBe('3h')
    expect(formatRelativeThreadAge(now - 2 * 86_400_000, now)).toBe('2d')
  })
})
