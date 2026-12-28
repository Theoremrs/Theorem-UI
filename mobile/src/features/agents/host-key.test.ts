// SOURCING: bun:test
import { describe, expect, test } from 'bun:test'
import { formatHostKeyPrompt, hostKeySettleKey, isActiveHostKeyResult, runTrustHostKey } from './host-key'

describe('SSH host-key prompt formatting', () => {
  test('spells out hidden and direction-changing characters in host, keyType, and fingerprint', () => {
    const challenge = {
      kind: 'changed' as const,
      host: 'prod\u202E.example.invalid',
      keyType: 'ssh-ed25519\u200B',
      fingerprint: 'SHA256:abc\u00A0def\u202E123',
    }
    const addText = formatHostKeyPrompt(challenge, 'add')
    const connectText = formatHostKeyPrompt(challenge, 'connect')
    expect(addText).toContain('prod⟨U+202E⟩.example.invalid')
    expect(addText).toContain('ssh-ed25519⟨U+200B⟩')
    expect(addText).toContain('SHA256:abc⟨U+00A0⟩def⟨U+202E⟩123')
    expect(connectText).toBe(addText)

    const unknownChallenge = {
      kind: 'unknown' as const,
      host: 'box\u200B.local',
      keyType: 'ssh-ed25519',
      fingerprint: 'SHA256:xyz\u202E',
    }
    expect(formatHostKeyPrompt(unknownChallenge, 'add')).toContain('box⟨U+200B⟩.local is new to this device')
    expect(formatHostKeyPrompt(unknownChallenge, 'connect')).toContain(
      'box⟨U+200B⟩.local is not trusted on this device yet',
    )
    expect(formatHostKeyPrompt(unknownChallenge, 'add')).toContain('SHA256:xyz⟨U+202E⟩')
  })

  test('keeps ordinary host-key prompts unchanged and changes settle key when any field changes', () => {
    const base = {
      kind: 'unknown' as const,
      host: 'studio.local',
      keyType: 'ssh-ed25519',
      fingerprint: 'SHA256:AbCdEf123456',
    }
    const prompt = formatHostKeyPrompt(base, 'add')
    expect(prompt).toBe(
      "studio.local is new to this device. Its key is ssh-ed25519 SHA256:AbCdEf123456. Trust it if this matches the computer's key.",
    )
    expect(prompt).not.toContain('⟨U+')

    expect(hostKeySettleKey(base)).not.toBe(hostKeySettleKey({ ...base, fingerprint: 'SHA256:Other' }))
    expect(hostKeySettleKey(base)).not.toBe(hostKeySettleKey({ ...base, host: 'other.local' }))
    expect(hostKeySettleKey(base)).not.toBe(hostKeySettleKey({ ...base, kind: 'changed' }))
    expect(hostKeySettleKey(base, 'comp-a')).not.toBe(hostKeySettleKey(base, 'comp-b'))
    expect(isActiveHostKeyResult('k1', 'k1')).toBe(true)
    expect(isActiveHostKeyResult('k1', 'k2')).toBe(false)
    expect(isActiveHostKeyResult('k1', null)).toBe(false)
  })

  test('runTrustHostKey captures failures instead of rejecting and succeeds on retry', async () => {
    let attempts = 0
    let retried = 0
    const trust = () => {
      attempts += 1
      if (attempts === 1) return Promise.reject(new Error('keychain locked'))
      return Promise.resolve()
    }

    const first = await runTrustHostKey(trust, () => {
      retried += 1
    })
    expect(first.ok).toBe(false)
    if (!first.ok) expect((first.error as Error).message).toBe('keychain locked')
    expect(retried).toBe(0)

    const second = await runTrustHostKey(trust, () => {
      retried += 1
    })
    expect(second).toEqual({ ok: true })
    expect(retried).toBe(1)

    const unavailable = await runTrustHostKey(
      () => undefined,
      () => {
        retried += 1
      },
    )
    expect(unavailable.ok).toBe(false)
    expect(retried).toBe(1)
  })
})
