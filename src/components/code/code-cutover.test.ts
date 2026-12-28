// SOURCING: bun:test ATDD & property tests for SPEC-THEOREM-CODE-1.0 AC-01 & AC-02
// (route cutover, query/hash preservation, idempotent layout & shell migration,
// legacy Modes/ide.page.json fallback, and conflict-safe reset).
import { describe, expect, test } from 'bun:test'
import { legacyIdeRedirectLocation } from '@/routes/_chat/ide'
import { migrateShellState } from '@/components/shell/shell-state'
import { orderModes } from '@/components/shell/rail'
import { normalizeShellMode } from '@/components/shell/shell-mode'
import {
  migrateLayoutAliases,
  prepareLayout,
} from '@/lib/modules/layout'
import type { LayoutData } from '@/lib/modules/contract'
import { moduleById } from '@/lib/modules/registry'
import {
  CODE_TEMPLATE,
  legacyModePagePaths,
  modePagePath,
  resolvePageMode,
} from '@/lib/modules/templates'
import '@/components/pages/builtins'

describe('AC-01: /code route cutover and /ide compatibility redirect', () => {
  test('redirects legacy /ide deep links to canonical /code preserving query and fragment without loops', () => {
    const cases = [
      { search: { thread: 't-1', file: 'src/a%20b.ts' }, hash: '#L42' },
      { search: { project: 'org:repo', view: 'diff' }, hash: 'hunk-2' },
      { search: {}, hash: '' },
      { search: undefined, hash: undefined },
    ]
    for (const loc of cases) {
      const target = legacyIdeRedirectLocation(loc)
      expect(target.to).toBe('/code')
      expect(target.replace).toBe(true)
      if (loc.search && Object.keys(loc.search).length > 0) {
        expect(target.search).toEqual(loc.search)
      } else {
        expect(target.search).toBeUndefined()
      }
      if (loc.hash) {
        expect(target.hash).toBe(loc.hash.replace(/^#/, ''))
      } else {
        expect(target.hash).toBeUndefined()
      }
    }
  })

  test('normalizes legacy ide mode slugs across shell mode, page mode, and rail order', () => {
    expect(normalizeShellMode('ide')).toBe('code')
    expect(normalizeShellMode('code')).toBe('code')
    expect(resolvePageMode('ide')).toBe('code')
    expect(resolvePageMode('code')).toBe('code')
    expect(modePagePath('code')).toBe('Modes/code.page.json')
    expect(legacyModePagePaths('code')).toEqual(['Modes/ide.page.json'])
    // Legacy rail orders with both 'ide' and 'code' never duplicate 'code'.
    const ordered = orderModes(['ide', 'chat', 'code'])
    expect(ordered.filter((m) => m.mode === 'code')).toHaveLength(1)
    expect(ordered[0]?.mode).toBe('code')
  })

  test('moduleById resolves legacy theorem.ide alias to canonical theorem.code built-in', () => {
    const canonical = moduleById('theorem.code')
    const aliased = moduleById('theorem.ide')
    expect(canonical).toBeDefined()
    expect(aliased).toBe(canonical)
    expect(canonical?.id).toBe('theorem.code')
  })
})

describe('AC-02: idempotent layout & shell state migration', () => {
  test('property: double migration of arbitrary legacy layouts is strictly idempotent and preserves opaque props', () => {
    const sampleOpaqueProps = [
      { customFlag: true, nested: { a: [1, 2, 3] }, note: 'keep me' },
      { chat: 'terminal', unknownSetting: 'v1-opaque', ratio: 63 },
      { chat: 'own', extra: null, tags: ['alpha', 'beta'] },
    ]
    for (const [index, opaque] of sampleOpaqueProps.entries()) {
      const legacyLayout: LayoutData = {
        root: { props: { fill: true, frames: 'flush', opaqueRoot: index } },
        content: [
          {
            type: 'theorem.split',
            props: {
              id: `split-${index}`,
              direction: 'row',
              ratio: 42,
              first: [
                {
                  type: 'theorem.conversation',
                  props: { id: 'conversation', title: 'Conversation', v: 1 },
                },
              ],
              second: [
                {
                  type: 'theorem.ide',
                  props: {
                    id: `ide-${index}`,
                    title: 'IDE',
                    v: 1,
                    ...opaque,
                    on: {
                      added: [
                        { to: { instance: 'conversation', action: 'attach' } },
                      ],
                    },
                  },
                },
              ],
            },
          },
        ],
      }

      const once = migrateLayoutAliases(legacyLayout)
      const twice = migrateLayoutAliases(once)
      expect(twice).toEqual(once)

      // No duplicate instances; opaque props retained intact.
      const split = once.content[0]!
      const secondSlot = split.props.second as Array<{
        type: string
        props: Record<string, unknown>
      }>
      expect(secondSlot).toHaveLength(1)
      expect(secondSlot[0]?.type).toBe('theorem.code')
      expect(secondSlot[0]?.props.id).toBe(`ide-${index}`)
      for (const [k, v] of Object.entries(opaque)) {
        expect(secondSlot[0]?.props[k]).toEqual(v)
      }

      // prepareLayout resolves migrated legacy module without turning it into theorem.missing.
      const prepared = prepareLayout(
        legacyLayout,
        (id) => moduleById(id),
        (type) => type === 'theorem.split',
      )
      expect(JSON.stringify(prepared)).not.toContain('theorem.missing')
      expect(JSON.stringify(prepared)).toContain('theorem.code')
    }
  })

  test('shell persistence migration is idempotent across versions and retains saved layouts and opaque keys', () => {
    const legacyV10 = {
      projectId: 'proj:1',
      panelWidth: 280,
      panelCollapsed: { ide: true, chat: false },
      railOrder: ['ide', 'chat', 'canvas', 'ide'],
      layouts: {
        'proj:1': { threadId: 't-1', dock: { grid: {} } },
      },
      opaqueFutureKey: 'preserve-me',
    }
    const migrated1 = migrateShellState(legacyV10, 10)
    const migrated2 = migrateShellState(migrated1, 11)
    expect(migrated2).toEqual(migrated1)
    expect(migrated1.panelCollapsed).toEqual({ code: true, chat: false })
    // Spaces absorbed Canvas (CW-31), so the retired 'canvas' slot is dropped
    // rather than kept as a destination that no longer exists.
    expect(migrated1.railOrder).toEqual(['code', 'chat'])
    expect(migrated1.layouts).toEqual(legacyV10.layouts)
    expect(migrated1.opaqueFutureKey).toBe('preserve-me')
    // Already-migrated code key takes precedence over stale ide key.
    const conflictCase = migrateShellState(
      { panelCollapsed: { ide: true, code: false } },
      10,
    )
    expect(conflictCase.panelCollapsed).toEqual({ code: false })
  })

  test('canonical CODE_TEMPLATE contains no retired Theia/ide identifiers', () => {
    const serialized = JSON.stringify(CODE_TEMPLATE)
    expect(serialized).not.toContain('theorem.ide')
    expect(serialized).not.toContain('Theia')
    expect(serialized).toContain('theorem.code')
  })
})
