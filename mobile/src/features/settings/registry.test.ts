// SOURCING: bun:test. The filterSettingsSections cases are ported from pingdotgg/t3code @ f07f6bc7
// apps/mobile/src/features/settings/settings-search.test.ts (MIT), with Theorem's row names.
// Supports (unit level, not acceptance evidence): MT3-T09 settings scope and effective state, MT3-X07 override reset.
import { describe, expect, test } from 'bun:test'
import { SETTINGS, effectiveGeneration, filterSettingsSections, nextGeneration, settingValueLabel } from './registry'

const TERMS = new Map<string, readonly string[]>([
  ['SettingsAppearance', ['theme', 'dark mode', 'light mode']],
])
const SECTIONS = [
  { rows: [{ id: 'usage', label: 'Usage' }] },
  { title: 'Connections', rows: [{ id: 'account', label: 'Theorem account' }, { id: 'SettingsEnvironments', label: 'Environments' }] },
  { title: 'Interface', rows: [{ id: 'SettingsAppearance', label: 'Appearance' }, { id: 'SettingsKeyboard', label: 'Keyboard' }] },
  { title: 'Server settings', rows: [{ id: 'SettingsProviderAccounts', label: 'Provider accounts' }, { id: 'SettingsSourceControl', label: 'Source control & issues' }] },
]
const visible = (query: string) =>
  filterSettingsSections(SECTIONS, query, TERMS).map((section) => [section.title ?? null, section.rows.map((row) => row.label)])

describe('filterSettingsSections (upstream cases)', () => {
  test.each<{ query: string; expected: (string | null | string[])[][] }>([
    { query: '', expected: SECTIONS.map((section) => [section.title ?? null, section.rows.map((row) => row.label)]) },
    { query: 'appear', expected: [['Interface', ['Appearance']]] },
    { query: 'dark mode', expected: [['Interface', ['Appearance']]] },
    { query: 'server settings', expected: [['Server settings', ['Provider accounts', 'Source control & issues']]] },
  ])('$query', ({ query, expected }) => {
    expect(visible(query)).toEqual(expected)
  })

  test('folds case and accents', () => {
    expect(visible('APPÉAR')).toEqual([['Interface', ['Appearance']]])
  })
})

describe('setting registry', () => {
  test('every exposed setting names an owner, read, write, effective rule, reset and conflict behaviour', () => {
    for (const entry of SETTINGS) {
      for (const field of ['owner', 'read', 'write', 'schema', 'effective', 'reset', 'conflict'] as const)
        expect({ id: entry.id, [field]: entry[field].length > 0 }).toEqual({ id: entry.id, [field]: true })
      expect(entry.scopes.length).toBeGreaterThan(0)
    }
    expect(new Set(SETTINGS.map((entry) => entry.id)).size).toBe(SETTINGS.length)
  })

  test('only response style offers a project scope, as only its owner has one', () => {
    expect(SETTINGS.filter((entry) => entry.scopes.includes('project')).map((entry) => entry.id)).toEqual(['responses.style'])
  })
})

describe('generation inheritance', () => {
  test('conversation, then account, then the model', () => {
    expect(effectiveGeneration('effort', { effort: 'high' }, { effort: 'low' })).toEqual({ value: 'high', source: 'conversation' })
    expect(effectiveGeneration('effort', {}, { effort: 'low' })).toEqual({ value: 'low', source: 'account' })
    expect(effectiveGeneration('effort', { effort: null }, { effort: 'low' })).toEqual({ value: 'low', source: 'account' })
    expect(effectiveGeneration('effort', undefined, undefined)).toEqual({ value: null, source: 'model' })
  })

  test('clearing a conversation field reveals the account value and keeps the other fields', () => {
    const conversation = { effort: 'high', responseDetail: 'thorough' }
    const account = { effort: 'medium' }
    const cleared = nextGeneration(conversation, 'effort', null)
    expect(cleared).toEqual({ responseDetail: 'thorough' })
    expect(effectiveGeneration('effort', cleared, account)).toEqual({ value: 'medium', source: 'account' })
    // The parent object is not touched.
    expect(account).toEqual({ effort: 'medium' })
    expect(conversation).toEqual({ effort: 'high', responseDetail: 'thorough' })
  })

  test('an unsaved edit reads differently from the confirmed value', () => {
    const format = (value: string) => value
    expect(settingValueLabel({ kind: 'confirmed', value: 'high' }, format)).toBe('high')
    expect(settingValueLabel({ kind: 'unsaved', confirmed: 'low', pending: 'high', reason: 'offline' }, format)).toBe(
      'high (not saved: offline) · saved value low',
    )
  })
})
