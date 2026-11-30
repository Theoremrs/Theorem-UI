// SOURCING: none — bun:test over ./run with a hand-made environment source; SDK-004 (reusing an invocation key with changed arguments)
import { describe, expect, test } from 'bun:test'
import { KEY_LEDGER_SIZE, createRun } from './run'

function source() {
  return {
    workspaceId: 'w1',
    settled: () => Promise.resolve({ status: 'available' as const }),
    availabilityFor: () => ({ status: 'available' as const }),
    headers: (key: string) => ({
      workspaceId: 'w1',
      'X-CSRF-Token': 't',
      'Idempotency-Key': key,
    }),
  }
}

describe('a key reused with changed arguments (SDK-004)', () => {
  test('is refused locally, nothing is sent, and the original is unchanged', async () => {
    const run = createRun(source())
    const sent: string[] = []
    const call = (what: string) => (headers: { 'Idempotency-Key': string }) => {
      sent.push(`${headers['Idempotency-Key']}:${what}`)
      return what
    }
    const first = await run('r1', 'documents.edit', true, call('a'), {
      idempotencyKey: 'op-1',
      fingerprint: 'insert a',
    })
    expect(first).toMatchObject({ outcome: 'accepted', value: 'a' })
    const changed = await run('r2', 'documents.edit', true, call('b'), {
      idempotencyKey: 'op-1',
      fingerprint: 'insert b',
    })
    expect(changed).toMatchObject({
      outcome: 'refused',
      code: 'idempotency_key_reused',
      requestId: 'r2',
    })
    expect(sent).toEqual(['op-1:a'])
    // The refused call did not replace the original binding: the exact repeat is still the same request.
    const repeat = await run('r3', 'documents.edit', true, call('a'), {
      idempotencyKey: 'op-1',
      fingerprint: 'insert a',
    })
    expect(repeat).toMatchObject({ outcome: 'accepted' })
    // And the changed arguments are still refused afterwards.
    expect(
      await run('r4', 'documents.edit', true, call('b'), {
        idempotencyKey: 'op-1',
        fingerprint: 'insert b',
      }),
    ).toMatchObject({ outcome: 'refused', code: 'idempotency_key_reused' })
    expect(sent).toEqual(['op-1:a', 'op-1:a'])
  })

  test('the same key for another operation is also a different request', async () => {
    const run = createRun(source())
    const call = () => 'ok'
    await run('r1', 'documents.edit', true, call, {
      idempotencyKey: 'k',
      fingerprint: 'x',
    })
    expect(
      await run('r2', 'documents.save', true, call, {
        idempotencyKey: 'k',
        fingerprint: 'x',
      }),
    ).toMatchObject({ outcome: 'refused', code: 'idempotency_key_reused' })
  })

  test('a call with no fingerprint is not guarded, and the ledger stays bounded', async () => {
    const run = createRun(source())
    const call = () => 'ok'
    for (let at = 0; at < 3; at++)
      expect(
        await run(`r${at}`, 'files.stat', false, call, {
          idempotencyKey: 'k',
        }),
      ).toMatchObject({ outcome: 'accepted' })
    for (let at = 0; at < KEY_LEDGER_SIZE + 10; at++)
      await run(`b${at}`, 'documents.edit', true, call, {
        idempotencyKey: `key-${at}`,
        fingerprint: String(at),
      })
    // The oldest key has aged out of the ledger: the size bound is the limit of this guard.
    expect(
      await run('late', 'documents.edit', true, call, {
        idempotencyKey: 'key-0',
        fingerprint: 'other',
      }),
    ).toMatchObject({ outcome: 'accepted' })
  })
})
