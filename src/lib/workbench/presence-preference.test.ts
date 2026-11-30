// SOURCING: none — bun:test over ./presence-preference and the persist middleware's own rehydrate
import { beforeEach, describe, expect, test } from 'bun:test'
import {
  DEFAULT_PRESENCE,
  presenceModeOf,
  usePresencePreference,
} from './presence-preference'

beforeEach(() => {
  localStorage.clear()
  usePresencePreference.setState({ modes: {} })
})

describe('how each representation moves', () => {
  test('an agent nobody configured moves freely', () => {
    expect(presenceModeOf({}, 'theo')).toBe(DEFAULT_PRESENCE)
    expect(DEFAULT_PRESENCE).toBe('free')
  })

  test('each agent is configured on its own, and reset returns one to the default', () => {
    const { setMode, reset } = usePresencePreference.getState()
    setMode('theo', 'still')
    setMode('reviewer', 'hidden')
    let { modes } = usePresencePreference.getState()
    expect(presenceModeOf(modes, 'theo')).toBe('still')
    expect(presenceModeOf(modes, 'reviewer')).toBe('hidden')
    reset('theo')
    ;({ modes } = usePresencePreference.getState())
    expect(presenceModeOf(modes, 'theo')).toBe('free')
    expect(presenceModeOf(modes, 'reviewer')).toBe('hidden')
  })

  test('it survives a reload, and a mode this build does not know reads as the default', async () => {
    localStorage.setItem(
      'theorem.workspace-presence',
      JSON.stringify({
        state: { modes: { theo: 'still', old: 'orbit' } },
        version: 1,
      }),
    )
    await usePresencePreference.persist.rehydrate()
    const { modes } = usePresencePreference.getState()
    expect(modes).toEqual({ theo: 'still' })
  })
})
