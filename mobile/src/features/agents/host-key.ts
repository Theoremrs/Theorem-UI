// SOURCING: shared visible-text helper from the web client (zero node_modules imports).
import { visibleText } from '../../../../src/lib/theorem/visible-text'
import type { HostKeyChallenge } from '../../../modules/theorem-session'

/**
 * Formats an SSH host-key verification prompt with hidden and direction-changing
 * characters spelled out in host, key type, and fingerprint.
 */
export function formatHostKeyPrompt(challenge: HostKeyChallenge, context: 'add' | 'connect'): string {
  const host = visibleText(challenge.host)
  const keyType = visibleText(challenge.keyType)
  const fingerprint = visibleText(challenge.fingerprint)
  if (challenge.kind === 'changed') {
    return `${host} now presents a different host key (${keyType} ${fingerprint}). Someone may be intercepting the connection. Trust it only if you changed the computer's key.`
  }
  return context === 'add'
    ? `${host} is new to this device. Its key is ${keyType} ${fingerprint}. Trust it if this matches the computer's key.`
    : `${host} is not trusted on this device yet. Its key is ${keyType} ${fingerprint}. Trust it if this matches the computer's key.`
}

/** Stable settle key for a host-key challenge: restarts the wait if computer or any field changes. */
export function hostKeySettleKey(challenge: HostKeyChallenge, computerId?: string): string {
  return JSON.stringify([
    computerId ?? null,
    challenge.kind,
    challenge.host,
    challenge.keyType,
    challenge.fingerprint,
  ])
}

/** Returns whether an async host-key trust completion still matches the active challenge key. */
export function isActiveHostKeyResult(startedKey: string, activeKey: string | null): boolean {
  return activeKey === startedKey
}

/**
 * Runs a host-key trust call without letting a failure escape as an unhandled
 * rejection, returning the error so the caller can display it and allow retry.
 */
export async function runTrustHostKey(
  trust: () => Promise<void> | undefined,
  onTrusted: () => void,
): Promise<{ ok: true } | { ok: false; error: unknown }> {
  try {
    const pending = trust()
    if (!pending) {
      return {
        ok: false,
        error: new Error('Host key trust is not available on this device.'),
      }
    }
    await pending
    onTrusted()
    return { ok: true }
  } catch (error) {
    return { ok: false, error }
  }
}
