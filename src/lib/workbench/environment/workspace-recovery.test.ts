// SOURCING: none — bun:test over the transport's recovery from a restarted host
import { describe, expect, mock, test } from 'bun:test'
import {
  isolateResyncListeners,
  reason,
  recoveringSend,
} from './workspace-recovery'
import type { Send } from './workspace-recovery'

const refusal = (status: number, body: unknown) =>
  Response.json(body, { status })
const notOpen = () => refusal(404, { code: 'workspace_not_open' })
const behind = (current = 1) =>
  refusal(409, {
    code: 'stale_revision',
    detail: {
      base_revision: 5,
      current_revision: current,
      resource_id: 'a.ts',
    },
  })

const answering = (...answers: Response[]): Send & { calls: number } => {
  const send = (async () => {
    send.calls += 1
    return answers.shift() ?? Response.json({ ok: true })
  }) as unknown as Send & { calls: number }
  send.calls = 0
  return send
}

const recovery = () => ({
  reopen: mock(async () => undefined),
  openings: () => 0,
  seat: mock(async (_resource: string) => undefined),
})

describe('recoveringSend', () => {
  test('passes an ordinary answer through untouched', async () => {
    const send = answering(refusal(404, { code: 'not_found' }))
    const steps = recovery()
    expect((await recoveringSend(send, steps)('/x')).status).toBe(404)
    expect(send.calls).toBe(1)
    expect(steps.reopen).not.toHaveBeenCalled()
  })

  test('reopens a workspace a restarted host has closed, and repeats the request', async () => {
    const send = answering(notOpen())
    const steps = recovery()
    expect((await recoveringSend(send, steps)('/x')).status).toBe(200)
    expect(send.calls).toBe(2)
    expect(steps.reopen).toHaveBeenCalledTimes(1)
  })

  test('an answer that was on its way while the workspace was opened again opens nothing more', async () => {
    let openings = 1
    const send = answering(notOpen(), notOpen())
    const steps = { ...recovery(), openings: () => openings }
    const slow = recoveringSend(async (input, init) => {
      const answer = await send(input, init)
      openings = 2
      return answer
    }, steps)
    // Repeated once and no more: the second refusal is the answer.
    expect((await slow('/x')).status).toBe(404)
    expect(send.calls).toBe(2)
    expect(steps.reopen).not.toHaveBeenCalled()
  })

  test('seats a document whose authority is behind, and repeats the edit', async () => {
    const send = answering(behind())
    const steps = recovery()
    expect((await recoveringSend(send, steps)('/x')).status).toBe(200)
    expect(steps.seat.mock.calls[0]?.[0]).toBe('a.ts')
  })

  test('an authority still behind is refused under a code the SDK will not resend', async () => {
    const send = answering(behind(), behind())
    const answer = await recoveringSend(send, recovery())('/x')
    expect(answer.status).toBe(409)
    expect(((await answer.json()) as { code: string }).code).toBe(
      'authority_behind',
    )
    expect(send.calls).toBe(2)
  })

  test('a stale edit the session can catch up from is left to the SDK', async () => {
    const send = answering(
      refusal(409, {
        code: 'stale_revision',
        detail: { base_revision: 1, current_revision: 5, resource_id: 'a.ts' },
      }),
    )
    const steps = recovery()
    expect(
      (
        (await (await recoveringSend(send, steps)('/x')).json()) as {
          code: string
        }
      ).code,
    ).toBe('stale_revision')
    expect(steps.seat).not.toHaveBeenCalled()
  })
})

describe('isolateResyncListeners', () => {
  test('a listener that throws is reported, and the stream reader does not see it', async () => {
    const listeners: ((resync: number) => void | Promise<void>)[] = []
    const live = {
      onResync(listener: (resync: number) => void | Promise<void>) {
        listeners.push(listener)
        return () => undefined
      },
    }
    const failed = mock((_error: unknown) => undefined)
    isolateResyncListeners(live, failed)
    live.onResync(() => {
      throw new Error('shell died')
    })
    await expect(Promise.resolve(listeners[0]?.(1))).resolves.toBeUndefined()
    expect(failed).toHaveBeenCalledTimes(1)
  })
})

describe('reason', () => {
  test("reads a problem body's detail, then its title, instead of the SDK's dump", () => {
    const failure = (body: unknown) =>
      Object.assign(
        new Error('ServiceUnavailableError Status code: 503 Body: {...}'),
        { body },
      )
    expect(
      reason(
        failure({
          title: 'The Theorem environment is unavailable',
          detail: 'The host is restarting',
        }),
      ),
    ).toBe('The host is restarting')
    expect(
      reason(failure({ title: 'The Theorem environment is unavailable' })),
    ).toBe('The Theorem environment is unavailable')
    expect(reason(failure('<html>bad gateway</html>'))).toBe(
      'ServiceUnavailableError Status code: 503 Body: {...}',
    )
    expect(reason(new TypeError('Failed to fetch'))).toBe('Failed to fetch')
    expect(
      reason(
        Object.assign(new Error('NotFoundError\nStatus code: 404\nBody: {}'), {
          statusCode: 404,
          body: { code: 'not_found' },
        }),
      ),
    ).toBe('The host answered 404 (not_found)')
  })
})
