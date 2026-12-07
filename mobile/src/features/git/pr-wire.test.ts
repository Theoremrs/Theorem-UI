// SOURCING: bun:test; the real @theoremharness/sdk TheoremClient (generated `work.pullRequests`) over
// a fetch that records each request and answers as Theorem's theorem_work_pulls.rs does. The paths,
// headers, bodies and error classes are the SDK's own, not a mock of them.
// Supports (unit level): MT3-T16 a merge binds the reviewed head and a refusal names conflicts or a
// moved head, MT3-X05 / MT3-T18 a resend rebuilds the identical request under the same key and an
// unknown outcome is never read as refused, MT3-X17 (phone side) provider refusals are typed.
import { describe, expect, test } from 'bun:test'
import { TheoremClient } from '@theoremharness/sdk'
import { sendPr } from './pr-client'
import { checkPrWrite, parseRepository, sendPrWrite } from './pr-wire'

const HEAD = 'c'.repeat(40)
const id = '6f1e0b2a-4c3d-4e5f-8a9b-0c1d2e3f4a5b'

type Recorded = { method: string; url: string; headers: Record<string, string>; body: unknown }

/** A TheoremClient whose fetch records the request and answers with `reply`. */
function recordingClient(reply: (request: Recorded) => Response | Promise<Response> = () => json(201, created())) {
  const sent: Recorded[] = []
  const client = new TheoremClient({
    baseUrl: 'https://theorem.test',
    token: async () => 'bearer-not-stored',
    // Bun's `typeof fetch` also carries `preconnect`, which the client never calls.
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const headers: Record<string, string> = {}
      new Headers(init?.headers).forEach((value, key) => {
        headers[key] = value
      })
      const request: Recorded = {
        method: init?.method ?? 'GET',
        url: String(input instanceof Request ? input.url : input),
        headers,
        body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
      }
      sent.push(request)
      return reply(request)
    }) as typeof fetch,
  })
  return { api: client.work.pullRequests, sent }
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const created = () => ({
  number: 12,
  title: 'Parser fix',
  state: 'open',
  draft: false,
  merged: false,
  head: { branch: 'fix/parser', sha: HEAD },
  base: { branch: 'main', sha: 'd'.repeat(40) },
  createdAt: '2026-12-06T10:00:00Z',
  updatedAt: '2026-12-06T10:00:00Z',
})

const open = { owner: 'acme', repo: 'widgets.js', head: 'fix/parser', base: 'main', title: 'Parser fix', bodyMarkdown: null, draft: false }
const merge = { owner: 'acme', repo: 'widgets.js', number: 12, expectedHeadSha: HEAD, mergeMethod: 'squash' }
const comment = { owner: 'acme', repo: 'widgets.js', number: 12, commitId: HEAD, path: 'src/a.ts', line: 7, side: 'right', bodyMarkdown: 'Why?' }

describe('a journaled pull-request write through the SDK', () => {
  test('opening names the repository in the path and keys the write by the operation id', async () => {
    const { api, sent } = recordingClient()
    await sendPrWrite(api, 'pr.create', id, open, 'csrf-1')
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ method: 'POST', url: 'https://theorem.test/api/work/v1/repos/acme/widgets.js/pulls' })
    expect(sent[0]?.headers['idempotency-key']).toBe(id)
    expect(sent[0]?.headers['x-csrf-token']).toBe('csrf-1')
    // No description is sent as none, not as an empty string.
    expect(sent[0]?.body).toEqual({ title: 'Parser fix', head: 'fix/parser', base: 'main', draft: false })
  })

  test('a merge names the reviewed head and one method, and nothing that forces', async () => {
    const { api, sent } = recordingClient(() => json(200, { number: 12, merged: true, mergeCommitSha: 'e'.repeat(40), mergeMethod: 'squash', headSha: HEAD }))
    await sendPrWrite(api, 'pr.merge', id, merge, 'csrf-1')
    expect(sent[0]).toMatchObject({ method: 'POST', url: 'https://theorem.test/api/work/v1/repos/acme/widgets.js/pulls/12/merge' })
    expect(sent[0]?.body).toEqual({ expectedHeadSha: HEAD, mergeMethod: 'squash' })
  })

  test('a line comment names the commit it was written on, the file, the line and the side', async () => {
    const { api, sent } = recordingClient(() =>
      json(201, { id: 'c1', number: 12, bodyMarkdown: 'Why?', commitId: HEAD, path: 'src/a.ts', line: 7, side: 'right', createdAt: '2026-12-06T10:00:00Z' }),
    )
    await sendPrWrite(api, 'pr.comment', id, comment, 'csrf-1')
    expect(sent[0]?.url).toBe('https://theorem.test/api/work/v1/repos/acme/widgets.js/pulls/12/comments')
    expect(sent[0]?.body).toEqual({ bodyMarkdown: 'Why?', commitId: HEAD, path: 'src/a.ts', line: 7, side: 'right' })
  })

  test('a resend from the stored request is the same request under the same key; only the CSRF token is fresh', async () => {
    const { api, sent } = recordingClient()
    await sendPrWrite(api, 'pr.create', id, open, 'csrf-1')
    const stored = JSON.parse(JSON.stringify(open)) as Record<string, unknown>
    await sendPrWrite(api, 'pr.create', id, stored, 'csrf-2')
    expect(sent[1]?.body).toEqual(sent[0]?.body)
    expect(sent[1]?.url).toBe(sent[0]?.url as string)
    expect(sent[1]?.headers['idempotency-key']).toBe(id)
    expect(sent[1]?.headers['x-csrf-token']).toBe('csrf-2')
    // The stored request never held a credential.
    expect(JSON.stringify(stored)).not.toMatch(/csrf|bearer/i)
  })

  test('a write the server could not take is refused before anything is sent', async () => {
    const { api, sent } = recordingClient()
    for (const [operation, request] of [
      ['pr.create', { ...open, base: 'fix/parser' }],
      ['pr.create', { ...open, title: '  ' }],
      ['pr.create', { ...open, owner: '-acme' }],
      ['pr.merge', { ...merge, expectedHeadSha: 'abc1234' }],
      ['pr.merge', { ...merge, mergeMethod: 'force' }],
      ['pr.comment', { ...comment, line: 0 }],
      ['pr.comment', { ...comment, side: 'both' }],
    ] as const) {
      expect(() => checkPrWrite(operation, id, request as Record<string, unknown>)).toThrow()
      await expect(sendPrWrite(api, operation, id, request as Record<string, unknown>, 'csrf')).rejects.toThrow()
    }
    expect(() => checkPrWrite('pr.create', 'not an id', open)).toThrow()
    expect(sent).toHaveLength(0)
  })
})

describe("how Theorem's answers to a pull-request write are read", () => {
  const send = (reply: () => Response | Promise<Response>, resent = false) => {
    const { api } = recordingClient(reply)
    return sendPr(() => sendPrWrite(api, 'pr.merge', id, merge, 'csrf'), { resent })
  }

  test('a moved head is a typed refusal that names both commits', async () => {
    const result = await send(() =>
      json(409, {
        type: '/problems/stale_pr_head',
        title: 'The pull request moved',
        status: 409,
        code: 'stale_pr_head',
        correlationId: 'r1',
        detail: 'head moved',
        number: 12,
        expectedHeadSha: HEAD,
        actualHeadSha: 'f'.repeat(40),
      }),
    )
    expect(result).toMatchObject({ kind: 'refused', code: 'stale_pr_head', facts: { number: 12, expectedHeadSha: HEAD, actualHeadSha: 'f'.repeat(40) } })
    expect(result.kind === 'refused' && result.message).toContain('reviewed ccccccc, now fffffff')
  })

  test('conflicts are exposed in GitHub’s words, not guessed', async () => {
    const result = await send(() =>
      json(409, { type: '/problems/pr_not_mergeable', title: 'Not mergeable', status: 409, code: 'pr_not_mergeable', correlationId: 'r2', detail: 'dirty', mergeable: false, mergeableState: 'dirty' }),
    )
    expect(result).toMatchObject({ kind: 'refused', code: 'pr_not_mergeable', facts: { mergeable: false, mergeableState: 'dirty' } })
    expect(result.kind === 'refused' && result.message).toContain('conflicts')
  })

  test('a closed pull request is refused with the server’s own reason', async () => {
    const result = await send(() =>
      json(409, { type: '/problems/pr_not_mergeable', title: 'Not mergeable', status: 409, code: 'pr_not_mergeable', correlationId: 'r3', detail: 'pull request #12 is closed' }),
    )
    expect(result).toMatchObject({ kind: 'refused', code: 'pr_not_mergeable', message: 'pull request #12 is closed' })
  })

  test('an unreachable repository and GitHub’s refusals wrote nothing', async () => {
    expect(await send(() => json(403, { type: 'x', title: 'Not reachable', status: 403, code: 'repo_not_reachable', correlationId: 'r4' }))).toMatchObject({
      kind: 'refused',
      code: 'repo_not_reachable',
    })
    expect(await send(() => json(429, { type: 'x', title: 'Slow down', status: 429, code: 'work_github_rate_limited', correlationId: 'r5' }))).toMatchObject({
      kind: 'refused',
      code: 'work_github_rate_limited',
    })
  })

  test('an unknown outcome is never read as refused', async () => {
    // GitHub did not answer: the key stays pending on the server.
    expect((await send(() => json(502, { type: 'x', title: 'Unknown', status: 502, code: 'pr_outcome_unknown', correlationId: 'r6' }))).kind).toBe('uncertain')
    // GitHub answered, but its answer could not be read: it may have merged.
    expect((await send(() => json(502, { type: 'x', title: 'Unreadable', status: 502, code: 'work_github_unreadable', correlationId: 'r7' }))).kind).toBe('uncertain')
    expect((await send(() => json(409, { type: 'x', title: 'Reused', status: 409, code: 'idempotency_key_reused', correlationId: 'r8' }))).kind).toBe('uncertain')
    // The same key still running elsewhere: it may yet write.
    expect((await send(() => json(409, { type: 'x', title: 'In flight', status: 409, code: 'work_request_in_flight', correlationId: 'r11' }))).kind).toBe('uncertain')
    expect((await send(() => json(503, { type: 'x', title: 'Down', status: 503 }))).kind).toBe('uncertain')
    expect((await send(() => json(401, { type: 'x', title: 'Sign in', status: 401, code: 'unauthorized', correlationId: 'r9' }))).kind).toBe('uncertain')
    expect(
      (
        await send(() => {
          throw new TypeError('Network request failed')
        })
      ).kind,
    ).toBe('uncertain')
  })

  test('a store failure after GitHub took the write, or a code not known to mean nothing was written, is not a refusal', async () => {
    // An older server's settle write refused by the store after GitHub opened or merged.
    expect((await send(() => json(409, { type: 'x', title: 'Conflict', status: 409, code: 'work_write_conflict', correlationId: 'r12', detail: 'the store refused the write; try again' }))).kind).toBe('uncertain')
    expect((await send(() => json(422, { type: 'x', title: 'New', status: 422, code: 'some_future_code', correlationId: 'r13' }))).kind).toBe('uncertain')
  })

  test('a resend settles only on a typed refusal', async () => {
    // An older server answered a resend whose GitHub lookup failed with the lookup's own code while
    // the earlier write stood. Only a typed refusal comes after a lookup that found nothing.
    const limited = await send(() => json(429, { type: 'x', title: 'Slow down', status: 429, code: 'work_github_rate_limited', correlationId: 'r14', detail: 'GitHub answered 429: API rate limit exceeded' }), true)
    expect(limited).toMatchObject({ kind: 'uncertain' })
    expect(limited.kind === 'uncertain' && limited.reason).toStartWith('GitHub answered 429: API rate limit exceeded. The earlier send may still have gone through')
    expect((await send(() => json(403, { type: 'x', title: 'Not reachable', status: 403, code: 'repo_not_reachable', correlationId: 'r15' }), true)).kind).toBe('uncertain')
    expect(
      await send(
        () => json(409, { type: '/problems/stale_pr_head', title: 'Moved', status: 409, code: 'stale_pr_head', correlationId: 'r16', number: 12, expectedHeadSha: HEAD, actualHeadSha: 'f'.repeat(40) }),
        true,
      ),
    ).toMatchObject({ kind: 'refused', code: 'stale_pr_head' })
    // A newer server answers the same lookup failure as an unknown outcome.
    expect((await send(() => json(502, { type: 'x', title: 'Unknown', status: 502, code: 'pr_outcome_unknown', correlationId: 'r17' }), true)).kind).toBe('uncertain')
  })

  test('one attempt per send: a 502 is not retried by the client', async () => {
    const { api, sent } = recordingClient(() => json(502, { type: 'x', title: 'Unknown', status: 502, code: 'pr_outcome_unknown', correlationId: 'r10' }))
    await sendPr(() => sendPrWrite(api, 'pr.create', id, open, 'csrf'), { resent: false })
    expect(sent).toHaveLength(1)
  })

  test('a confirmed answer is kept as plain JSON numbers', async () => {
    const { api } = recordingClient()
    const result = await sendPr(() => sendPrWrite(api, 'pr.create', id, open, 'csrf'), { resent: false })
    expect(result).toMatchObject({ kind: 'ok', result: { number: 12, head: { sha: HEAD } } })
  })
})

describe('the repository the person names', () => {
  test('owner/name and GitHub addresses name one repository', () => {
    for (const text of ['acme/widgets', ' acme/widgets ', 'https://github.com/acme/widgets', 'https://github.com/acme/widgets.git', 'git@github.com:acme/widgets.git', 'acme/widgets/'])
      expect(parseRepository(text)).toEqual({ owner: 'acme', repo: 'widgets' })
    expect(parseRepository('Acme-Labs/my_repo.v2')).toEqual({ owner: 'Acme-Labs', repo: 'my_repo.v2' })
  })

  test('anything else is not guessed into one', () => {
    for (const text of ['', 'acme', 'acme/widgets/tree/main', '-acme/widgets', 'acme-/widgets', 'acme/..', 'acme/wid gets', 'https://gitlab.com/acme/widgets', 'http://github.com/acme/widgets'])
      expect(parseRepository(text)).toBeUndefined()
  })
})
