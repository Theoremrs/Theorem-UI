import { describe, expect, test } from 'bun:test'
import { NativeToolError } from '@/lib/theorem/native'
import { refusedAnswer } from './api'

describe('refusals from the server', () => {
  test('a refusal thrown by the native client becomes an ordinary answer', () => {
    const body = {
      result: 'refused',
      code: 'stale_revision',
      message: 'This canvas changed since you loaded it.',
      error: 'stale_revision',
    }
    for (const answer of [
      body,
      { ok: false, refusal: body },
      { ok: false, result: body },
      { isError: true, structuredContent: body },
    ]) {
      expect(
        refusedAnswer(new NativeToolError('patch', 'x', undefined, answer)),
      ).toEqual({
        result: 'refused',
        code: 'stale_revision',
        message: 'This canvas changed since you loaded it.',
      })
    }
  })

  test('a refusal with no readable body keeps the code and words it has', () => {
    expect(
      refusedAnswer(new NativeToolError('patch', 'Not now', 'mcp_read_only')),
    ).toEqual({ result: 'refused', code: 'mcp_read_only', message: 'Not now' })
  })

  test('anything else is not a refusal', () => {
    expect(refusedAnswer(new Error('network down'))).toBeUndefined()
  })
})
