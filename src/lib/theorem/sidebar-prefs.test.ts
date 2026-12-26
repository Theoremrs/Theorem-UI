// SOURCING: bun:test over the pure pin and session-type logic in ./sidebar-prefs
import { describe, expect, test } from 'bun:test'
import {
  BUILT_IN_TYPES,
  isPinned,
  livePins,
  movePin,
  togglePin,
  typeId,
  typeOf,
} from './sidebar-prefs'
import type { Pin, SessionType } from './sidebar-prefs'

describe('pins', () => {
  const a: Pin = { kind: 'thread', id: 'a' }
  const p: Pin = { kind: 'project', id: 'a' }

  test('a complete read says which pins point at nothing any more', () => {
    const exists = livePins({
      complete: true,
      threads: [{ threadId: 'a' }],
      projects: [],
    })
    expect(
      [a, p, { kind: 'thread', id: 'gone' } as Pin].filter(exists!),
    ).toEqual([a])
  })

  test('a partial read keeps every pin: what it missed may be past its page', () => {
    expect(
      livePins({ complete: false, threads: [], projects: [] }),
    ).toBeUndefined()
  })

  test('toggling adds at the end and removes only the same kind and id', () => {
    const pins = togglePin(togglePin([], a), p)
    expect(pins).toEqual([a, p])
    expect(togglePin(pins, a)).toEqual([p])
    expect(isPinned(pins, { kind: 'thread', id: 'a' })).toBe(true)
  })

  test('moving keeps every pin and ignores out-of-range places', () => {
    const b: Pin = { kind: 'thread', id: 'b' }
    expect(movePin([a, p, b], 2, 0)).toEqual([b, a, p])
    expect(movePin([a, p], 0, 5)).toEqual([a, p])
  })
})

describe('session types', () => {
  const mine: SessionType = {
    id: 'research',
    label: 'Research',
    mark: 'research',
    builtIn: false,
  }

  test('an unset or removed type reads as Conversation', () => {
    expect(typeOf('t', {}, []).id).toBe('conversation')
    expect(typeOf('t', { t: 'gone' }, []).id).toBe('conversation')
    expect(typeOf('t', { t: 'coding' }, []).label).toBe('Coding')
    expect(typeOf('t', { t: 'research' }, [mine]).mark).toBe('research')
  })

  // The owner's review on 2026-11-14 gave coding the code file and added an
  // image or design type; every built-in is still a file.
  test('the built-in defaults are files: document, code, checklist, image', () => {
    expect(BUILT_IN_TYPES.map((type) => type.mark)).toEqual([
      'document',
      'code-file',
      'checklist-file',
      'image-file',
    ])
  })

  test('a new type id is a unique slug', () => {
    expect(typeId('Code Review!', BUILT_IN_TYPES)).toBe('code-review')
    expect(typeId('Coding', BUILT_IN_TYPES)).toBe('coding-2')
    expect(typeId('***', [])).toBe('type')
  })
})

describe('composable sidebar rowLayout persistence', () => {
  test('a layout stored before the marks had a column of their own is still read', async () => {
    const { readStoredRowLayout } = await import('./sidebar-prefs')
    const { DEFAULT_SIDEBAR_ROW_LAYOUT } = await import('./thread-row-layout')
    const first = {
      top: [
        'projectName',
        { id: 'environment', form: 'wide' },
        'spacer',
        'outputs',
      ],
      middle: [{ id: 'title', form: 'truncate' }],
      bottom: [
        'provider',
        { id: 'branch', form: 'wide' },
        'subagents',
        'spacer',
        'time',
      ],
      hidden: ['projectIcon'],
      keepLines: [],
    }
    // Never changed: it follows the new default.
    expect(readStoredRowLayout(first)).toBe(DEFAULT_SIDEBAR_ROW_LAYOUT)
    // Arranged by hand: it stays as it was, with the status its time stood for.
    const arranged = readStoredRowLayout({ ...first, bottom: ['time'] })
    const ids = (tokens: ReadonlyArray<{ id: string }>) => tokens.map((t) => t.id)
    expect(ids(arranged.start)).toEqual(['status'])
    expect(ids(arranged.top)).toEqual([
      'projectName',
      'environment',
      'spacer',
      'outputs',
    ])
    expect(ids(arranged.bottom)).toEqual(['time'])
    expect(ids(arranged.hidden)).toContain('provider')
  })

  test('useSidebarPrefs updates and resets rowLayout cleanly', async () => {
    const { useSidebarPrefs } = await import('./sidebar-prefs')
    const { moveSidebarRowToken, DEFAULT_SIDEBAR_ROW_LAYOUT } = await import(
      './thread-row-layout'
    )
    useSidebarPrefs.getState().resetRowLayout()
    expect(useSidebarPrefs.getState().rowLayout).toEqual(
      DEFAULT_SIDEBAR_ROW_LAYOUT,
    )

    useSidebarPrefs
      .getState()
      .setRowLayout((cur) => moveSidebarRowToken(cur, 'provider', 'top', 0))
    expect(useSidebarPrefs.getState().rowLayout.top[0]?.id).toBe('provider')

    useSidebarPrefs.getState().resetRowLayout()
    expect(useSidebarPrefs.getState().rowLayout).toEqual(
      DEFAULT_SIDEBAR_ROW_LAYOUT,
    )
  })

  test('isFirstRowLayout is insensitive to JSON key order and structural default checks survive reload', async () => {
    const { readStoredRowLayout } = await import('./sidebar-prefs')
    const {
      DEFAULT_SIDEBAR_ROW_LAYOUT,
      isDefaultSidebarRowLayout,
      resolveSidebarRowLayout,
      serializeSidebarRowLayout,
    } = await import('./thread-row-layout')

    // Reordered keys in the legacy first layout still match as untouched default.
    const reorderedFirst = {
      keepLines: [],
      hidden: ['projectIcon'],
      bottom: [
        'provider',
        { form: 'wide', id: 'branch' },
        'subagents',
        'spacer',
        'time',
      ],
      middle: [{ form: 'truncate', id: 'title' }],
      top: [
        'projectName',
        { form: 'wide', id: 'environment' },
        'spacer',
        'outputs',
      ],
    }
    expect(readStoredRowLayout(reorderedFirst)).toBe(DEFAULT_SIDEBAR_ROW_LAYOUT)

    // Freshly resolved clone of default layout is recognized structurally.
    const cloned = resolveSidebarRowLayout(
      serializeSidebarRowLayout(DEFAULT_SIDEBAR_ROW_LAYOUT),
    )
    expect(isDefaultSidebarRowLayout(cloned)).toBe(true)
  })

  test('synced sidebar preferences round-trip cleanly across sessions and sanitize corrupt entries', async () => {
    const {
      buildSyncedSidebarPrefs,
      readSyncedSidebarPrefs,
      sanitizeSections,
      useSidebarPrefs,
    } = await import('./sidebar-prefs')
    const { moveSidebarRowToken, setSidebarRowItemShown } = await import(
      './thread-row-layout'
    )

    // Customize everything: sections, remembered row layout, end lane, appearance, expansion state, shell slice.
    let customLayout = moveSidebarRowToken(
      useSidebarPrefs.getState().rowLayout,
      'machine',
      'end',
      0,
    )
    customLayout = setSidebarRowItemShown(customLayout, 'machine', false)

    useSidebarPrefs.setState({
      pins: [{ kind: 'thread', id: 't-1' }],
      sessionTypes: { 't-1': 'coding' },
      customTypes: [
        { id: 'ops', label: 'Ops', mark: 'cog-file', builtIn: false },
      ],
      rowLayout: customLayout,
      sections: [
        {
          id: 'threads',
          module: 'theorem.organize.threads',
          config: { group: 'machine', sort: 'recent', limit: '8' },
        },
        { id: 'pinned', module: 'theorem.organize.pinned', hidden: true },
      ],
      knownSectionModules: [
        'theorem.organize.open',
        'theorem.organize.pinned',
        'theorem.organize.threads',
        'theorem.organize.settled',
      ],
      density: 'comfortable',
      titleWeight: 'medium',
      letterSpacing: 'normal',
      contextThresholds: { warn: 60, critical: 85 },
      machineLabels: { local: 'Mac Studio', hosted: 'Cloud Runner' },
      expandedThreads: { 't-parent': false },
      expandedLists: { 'rows:project-a': true },
      codeTab: 'review',
    })

    const payload = buildSyncedSidebarPrefs(useSidebarPrefs.getState(), {
      organizeOpen: { 'project:a': true, 'group:machine:local:named:Mac': false },
      projectOrder: ['project-b', 'project-a'],
      panelWidth: 296,
      panelCollapsed: { chat: false, code: true },
    })

    const restored = readSyncedSidebarPrefs(JSON.parse(JSON.stringify(payload)))
    expect(restored).toBeDefined()
    expect(restored!.prefs.density).toBe('comfortable')
    expect(restored!.prefs.titleWeight).toBe('medium')
    expect(restored!.prefs.letterSpacing).toBe('normal')
    expect(restored!.prefs.contextThresholds).toEqual({ warn: 60, critical: 85 })
    expect(restored!.prefs.machineLabels).toEqual({
      local: 'Mac Studio',
      hosted: 'Cloud Runner',
    })
    expect(restored!.prefs.expandedThreads).toEqual({ 't-parent': false })
    expect(restored!.prefs.expandedLists).toEqual({ 'rows:project-a': true })
    expect(restored!.prefs.codeTab).toBe('review')
    expect(restored!.prefs.rowLayout?.remembered?.machine?.line).toBe('end')
    expect(restored!.shell).toEqual({
      organizeOpen: { 'project:a': true, 'group:machine:local:named:Mac': false },
      projectOrder: ['project-b', 'project-a'],
      panelWidth: 296,
      panelCollapsed: { chat: false, code: true },
    })

    // Corrupt entries in stored sections are dropped safely.
    expect(
      sanitizeSections([
        null,
        { id: '', module: 'x' },
        { id: 'ok', module: 'm.1', hidden: true },
        { id: 'ok', module: 'm.dup' },
      ]),
    ).toEqual([{ id: 'ok', module: 'm.1', hidden: true }])

    // A remembered-only rowLayout counts as custom sidebar state for server sync.
    const { hasCustomSidebarState } = await import('./sidebar-prefs')
    useSidebarPrefs.getState().resetAllCustomization()
    useSidebarPrefs.setState({
      pins: [],
      sessionTypes: {},
      customTypes: [],
      expandedThreads: {},
      expandedLists: {},
      codeTab: 'sessions',
      rowLayout: customLayout,
    })
    expect(
      hasCustomSidebarState(useSidebarPrefs.getState(), {
        organizeOpen: {},
        projectOrder: [],
        panelCollapsed: {},
      }),
    ).toBe(true)

    useSidebarPrefs.getState().resetAllCustomization()
    useSidebarPrefs.setState({
      pins: [],
      sessionTypes: {},
      customTypes: [],
      expandedThreads: {},
      expandedLists: {},
      codeTab: 'sessions',
    })
  })
})
