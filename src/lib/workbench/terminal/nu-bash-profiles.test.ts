// SOURCING: none — bun:test over ./terminal-profile (IDE-039, local half; the live browser terminal is not exercised)
import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_PROFILE_ID,
  openBody,
  partitionProfiles,
  profileAvailability,
  profileById,
  TERMINAL_PROFILES,
} from './terminal-profile'

const ready = { backends: { herdr: { ready: true, version: '0.1.17' } } }

describe('Nu and Bash side by side', () => {
  test('Bash is the native PTY and Nu the Herdr one, each through terminal.open, with no WASM backend', () => {
    const bash = profileById('Shell')
    const nu = profileById('Nushell')
    expect(bash?.backend).toBe('native')
    expect(nu?.backend).toBe('herdr')
    expect(openBody(bash, 80, 24)).toEqual({ cols: 80, rows: 24 })
    expect(openBody(nu, 80, 24)).toMatchObject({
      backend: 'herdr',
      argv: ['nu'],
    })
    expect(new Set(TERMINAL_PROFILES.map((p) => p.backend))).toEqual(
      new Set(['native', 'herdr']),
    )
  })

  test('offering Nushell changes no preference: Shell stays the default and keeps its body', () => {
    expect(DEFAULT_PROFILE_ID).toBe('Shell')
    expect(profileById(DEFAULT_PROFILE_ID)?.argv).toBeUndefined()
    expect(partitionProfiles(TERMINAL_PROFILES)[0].map((p) => p.id)).toContain(
      'Shell',
    )
  })

  test('a host that cannot start Herdr leaves Nushell unavailable and labelled, Bash available', () => {
    const nu = profileById('Nushell')!
    const shell = profileById('Shell')!
    for (const caps of [
      undefined,
      { operations: [] },
      { backends: { herdr: { ready: false } } },
    ]) {
      const got = profileAvailability(nu, caps)
      expect(got.available).toBe(false)
      expect('label' in got && got.label).toContain('Nushell')
      expect(profileAvailability(shell, caps)).toEqual({ available: true })
    }
    expect(profileAvailability(nu, ready)).toEqual({ available: true })
  })
})
