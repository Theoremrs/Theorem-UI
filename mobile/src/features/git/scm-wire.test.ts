// SOURCING: bun:test; the real @theoremharness/sdk WorkspaceScm over a client whose generated
// `ide.scm` operations record the request they would send. The expected argument names are the
// owner's (Theorem theorem-ide-runtime scm.rs / scm_effects.rs / scm_guard.rs).
// Supports (unit level): MT3-T05 whole-file commit of exactly the reviewed paths, MT3-T07 stale
// HEAD fenced on the wire, MT3-T18 / MT3-X05 a resend rebuilds the identical request under the same id.
import { describe, expect, test } from 'bun:test'
import { type TheoremClient, WorkspaceScm } from '@theoremharness/sdk'
import { type CommitRequest, commitPlan } from './commit-draft'
import { checkWrite, isOperationId, sendWrite } from './scm-wire'

const HEAD = 'a'.repeat(40)
const BLOB = 'b'.repeat(40)
const id = '0f8fad5b-d9cb-469f-a165-70867728950e'

type Sent = { operation: string; workspaceId: string; key: string; body: Record<string, unknown> }

/** WorkspaceScm over a client that records each generated operation's request. */
function recordingScm() {
  const sent: Sent[] = []
  const operation =
    (name: string) =>
    async (request: { workspaceId: string; 'Idempotency-Key': string; body: Record<string, unknown> }) => {
      sent.push({ operation: name, workspaceId: request.workspaceId, key: request['Idempotency-Key'], body: request.body })
      return { state: 'ok' }
    }
  const client = { ide: { scm: { commit: operation('commit'), branch: operation('branch'), push: operation('push'), pull: operation('pull') } } }
  const scm = new WorkspaceScm({ client: client as unknown as TheoremClient, workspaceId: 'ws-1', csrfToken: 'csrf' })
  // JSON is what crosses the wire: undefined keys disappear, null stays.
  const wire = () => sent.map((entry) => ({ ...entry, body: JSON.parse(JSON.stringify(entry.body)) as Record<string, unknown> }))
  return { scm, wire }
}

const reviewed: CommitRequest = {
  paths: ['src/a.ts', 'gone.txt'],
  message: 'Fix the parser',
  expectedHead: HEAD,
  expectedBranch: 'main',
  expectedContent: { 'src/a.ts': BLOB, 'gone.txt': null },
}

describe('a journaled write through the SDK', () => {
  test('a commit names every reviewed path, fences HEAD, branch and content, and keys the header by the id', async () => {
    const { scm, wire } = recordingScm()
    await sendWrite(scm, 'commit', id, commitPlan(reviewed).commit)
    expect(wire()).toEqual([
      {
        operation: 'commit',
        workspaceId: 'ws-1',
        key: id,
        body: {
          operation_id: id,
          expected_head: HEAD,
          expected_branch: 'main',
          message: 'Fix the parser',
          paths: ['src/a.ts', 'gone.txt'],
          expected_content: { 'src/a.ts': BLOB, 'gone.txt': null },
        },
      },
    ])
  })

  test('null fences reach the wire: "expected unborn" and "expected detached", never "unchecked"', async () => {
    const { scm, wire } = recordingScm()
    await sendWrite(scm, 'push', id, { expectedHead: null, expectedBranch: 'main' })
    await sendWrite(scm, 'pull', id, { expectedHead: HEAD, expectedBranch: null })
    const [push, pull] = wire()
    expect(push!.body).toEqual({ operation_id: id, expected_head: null, expected_branch: 'main' })
    expect(pull!.body).toEqual({ operation_id: id, expected_head: HEAD, expected_branch: null })
  })

  test('push sends no remote, refspec, upstream change or force', async () => {
    const { scm, wire } = recordingScm()
    await sendWrite(scm, 'push', id, { expectedHead: HEAD, expectedBranch: 'feature/x' })
    expect(Object.keys(wire()[0]!.body).sort()).toEqual(['expected_branch', 'expected_head', 'operation_id'])
  })

  test('checkout and branch creation both switch by name through scm.branch', async () => {
    const { scm, wire } = recordingScm()
    await sendWrite(scm, 'checkout', id, { name: 'feature/x', create: false, expectedHead: HEAD, expectedBranch: 'main' })
    await sendWrite(scm, 'branch', id, { name: 'feature/y', create: true, expectedHead: HEAD, expectedBranch: 'main' })
    expect(wire().map(({ operation, body }) => [operation, body.name, body.create])).toEqual([
      ['branch', 'feature/x', false],
      ['branch', 'feature/y', true],
    ])
  })

  test('the phone never names the repository or the actor; the host binds them', async () => {
    const { scm, wire } = recordingScm()
    await sendWrite(scm, 'commit', id, commitPlan(reviewed).commit)
    await sendWrite(scm, 'push', id, { expectedHead: HEAD, expectedBranch: 'main' })
    for (const { body } of wire()) for (const key of ['repository', 'cwd', 'live', 'workspace_id', 'actor']) expect(key in body).toBe(false)
  })

  test('a resend from the stored request sends the identical request under the same id', async () => {
    // The owner digests the request exactly as sent; the stored request has been through JSON (SQLite).
    const { scm, wire } = recordingScm()
    const request = commitPlan(reviewed).commit
    await sendWrite(scm, 'commit', id, request)
    await sendWrite(scm, 'commit', id, JSON.parse(JSON.stringify(request)) as Record<string, unknown>)
    const [first, again] = wire()
    expect(JSON.stringify(again)).toBe(JSON.stringify(first))
  })

  test('requests the owner cannot take fail before anything is sent', async () => {
    const { scm, wire } = recordingScm()
    expect(() => checkWrite('commit', 'has space', commitPlan(reviewed).commit)).toThrow()
    expect(() => checkWrite('commit', id, { ...reviewed, createBranch: 'feature/z' })).toThrow()
    await expect(sendWrite(scm, 'commit', id, { ...reviewed, createBranch: 'feature/z' })).rejects.toThrow()
    expect(wire()).toEqual([])
    expect(isOperationId(id)).toBe(true)
    expect(isOperationId('')).toBe(false)
    expect(isOperationId('x'.repeat(129))).toBe(false)
  })
})

describe('commit plan', () => {
  test('without a feature branch it is one commit', () => {
    expect(commitPlan(reviewed)).toEqual({ commit: reviewed })
  })

  test('a feature branch is its own step, and the commit is fenced on it at the same HEAD', () => {
    const plan = commitPlan({ ...reviewed, createBranch: 'feature/fix-parser' })
    expect(plan.branch).toEqual({ name: 'feature/fix-parser', create: true, expectedHead: HEAD, expectedBranch: 'main' })
    expect(plan.commit).toEqual({ ...reviewed, expectedBranch: 'feature/fix-parser' })
    expect('createBranch' in plan.commit).toBe(false)
  })
})
