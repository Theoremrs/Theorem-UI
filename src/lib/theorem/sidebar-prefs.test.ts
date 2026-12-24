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
})
