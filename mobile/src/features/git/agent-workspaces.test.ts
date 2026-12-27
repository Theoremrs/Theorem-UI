// SOURCING: bun:test. Envelopes shaped as theorem.native.invoke/v1. Supports (unit level): MT3-T15 worktree selection through the owner.
import { describe, expect, test } from 'bun:test'
import { agentWorkspaces, parseWorkspace, readAnswer } from './agent-workspaces'

const record = {
  workspace_id: 'aw_1',
  repo_root: '/repos/app',
  path: '/repos/theorem-agent-workspaces/aw_1/checkout',
  purpose: 'work',
  label: 'task-42',
  start_revision: 'main',
  start_commit: 'abc',
  branch: 'agent/task-42',
  holder: 'anonymous',
  status: 'active',
  updated_at: '2026-12-06T00:00:00Z',
}
const ok = (result: unknown) => ({ schema: 'theorem.native.invoke/v1', operation: 'agent_workspace', ok: true, result, duration_ms: 1 })

describe('agent workspace adapter', () => {
  test('lists workspaces from the owner record', async () => {
    const calls: unknown[] = []
    const answer = await agentWorkspaces(async (name, body) => {
      calls.push([name, body])
      return ok({ workspaces: [record, { nonsense: true }] })
    }).list('plan-1')
    expect(calls).toEqual([['agent_workspace', { action: 'list', plan_id: 'plan-1' }]])
    expect(answer).toEqual({ kind: 'ok', value: [parseWorkspace(record)!] })
  })

  test('an in-band refusal and an envelope refusal both read as refused', () => {
    expect(readAnswer(ok({ error: 'workspace_not_held', message: 'Held by another agent' }), () => ({}))).toEqual({
      kind: 'refused',
      code: 'workspace_not_held',
      message: 'Held by another agent',
    })
    expect(
      readAnswer({ ok: false, refusal: { code: 'repo_root_not_admitted', message: 'Not admitted', class: 'authorization' } }, () => ({})),
    ).toMatchObject({ kind: 'refused', code: 'repo_root_not_admitted' })
  })

  test('provision sends only the fields the owner schema allows (no actor)', async () => {
    let sent: Record<string, unknown> = {}
    await agentWorkspaces(async (_name, body) => {
      sent = body
      return ok({ workspace: record })
    }).provision({ repoRoot: '/repos/app', label: 'task-42', purpose: 'work' })
    expect(sent).toEqual({ action: 'provision', repo_root: '/repos/app', label: 'task-42', purpose: 'work' })
    expect('actor' in sent).toBe(false)
  })
})
