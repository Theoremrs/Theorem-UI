// SOURCING: none — bun:test over ./inventory with organization reads built by hand
import { describe, expect, test } from 'bun:test'
import type { OrganizationRead, ThreadEntry } from '@/lib/theorem/organization'
import { buildInventory, shownText } from './inventory'

const thread = (
  id: string,
  attention: ThreadEntry['attention'],
): ThreadEntry => ({
  threadId: id,
  title: `Thread ${id}`,
  homeProjectId: 'p',
  revision: 1,
  createdAtMs: 1,
  memberships: [],
  attention,
})

const org = (threads: ThreadEntry[], complete = true): OrganizationRead =>
  ({
    threads,
    projects: [],
    complete,
    served: true,
  }) as unknown as OrganizationRead

describe('inventory', () => {
  test('running, waiting and failed threads are listed; resting ones are not', () => {
    const inv = buildInventory({
      at: 5,
      organization: org([
        thread('a', { reasons: [], running: true, runId: 'run-a' }),
        thread('b', { reasons: [], running: false }),
        thread('c', {
          reasons: [{ kind: 'failed', runId: 'run-c', atMs: 2 }],
          running: false,
        }),
        thread('d', {
          reasons: [
            {
              kind: 'review',
              reviewId: 'rv',
              title: 'x',
              optionCount: 2,
              atMs: 3,
            },
          ],
          running: true,
          runId: 'run-d',
        }),
      ]),
      terminals: [],
    })
    expect(inv.entries.map((e) => [e.resource, e.execution, e.runId])).toEqual([
      ['a', 'running', 'run-a'],
      ['c', 'failed', 'run-c'],
      ['d', 'waiting', 'run-d'],
    ])
    expect(inv.entries[2]?.waiting).toEqual({ for: 'approval', ref: 'rv' })
  })

  test('an approval waits, a queued turn is queued, and the active run is kept', () => {
    const inv = buildInventory({
      at: 5,
      organization: org([
        thread('e', {
          reasons: [
            {
              kind: 'approval',
              runId: 'run-e',
              approvalId: 'ap',
              toolName: 'bash',
              atMs: 1,
            },
          ],
          running: true,
          runId: 'run-e',
        }),
        thread('f', {
          reasons: [{ kind: 'pending_turn', messageId: 'm', atMs: 1 }],
          running: false,
        }),
        thread('g', {
          reasons: [{ kind: 'failed', runId: 'run-old', atMs: 1 }],
          running: true,
          runId: 'run-new',
        }),
      ]),
      terminals: [],
    })
    expect(
      inv.entries.map((e) => [e.resource, e.execution, e.runId ?? null]),
    ).toEqual([
      ['e', 'waiting', 'run-e'],
      ['f', 'queued', null],
      ['g', 'running', 'run-new'],
    ])
    expect(inv.entries[0]?.waiting).toEqual({ for: 'approval', ref: 'ap' })
  })

  test('lists durable project runs and specialists without a workspace source', () => {
    const inv = buildInventory({
      at: 10,
      projectRuns: {
        complete: true,
        stale: false,
        rows: [
          {
            runId: 'lead',
            projectId: 'p',
            threadId: 't',
            parentRunId: null,
            label: 'Lead',
            status: 'agent_acting',
          },
          {
            runId: 'child',
            projectId: 'p',
            threadId: 't',
            parentRunId: 'lead',
            label: 'Specialist',
            status: 'closed',
          },
        ],
      },
    })
    expect(
      inv.entries.map((entry) => [
        entry.source,
        entry.resource,
        entry.execution,
      ]),
    ).toEqual([
      ['run', 'lead', 'running'],
      ['delegation', 'child', 'succeeded'],
    ])
    expect(inv.entries[1]?.parentRunId).toBe('lead')
    expect(inv.completeness.gaps).not.toContain(
      'Project runs have not been listed.',
    )
  })

  test('keeps one row for a thread’s current run and lists its earlier attempts', () => {
    const current = {
      runId: 'current',
      projectId: 'p',
      threadId: 'a',
      parentRunId: null,
      label: 'Current assignment',
      status: 'agent_acting',
    }
    const inv = buildInventory({
      at: 10,
      organization: org([
        thread('a', { reasons: [], running: true, runId: current.runId }),
      ]),
      projectRuns: {
        complete: true,
        stale: false,
        rows: [current, { ...current, runId: 'earlier', status: 'closed' }],
      },
    })
    expect(
      inv.entries.map((entry) => [entry.source, entry.resource, entry.runId]),
    ).toEqual([
      ['thread', 'a', 'current'],
      ['run', 'earlier', 'earlier'],
    ])
  })

  test('a lost terminal session is not shown as running or current', () => {
    const inv = buildInventory({
      at: 0,
      organization: org([]),
      terminals: [
        { workspace: 'w', session: 's3', label: 'zsh', state: 'lost' },
      ],
    })
    expect(inv.entries).toMatchObject([
      { resource: 'w/s3', execution: 'unknown', observation: 'stale' },
    ])
  })

  test('it never claims to be complete, and names what it could not read', () => {
    const inv = buildInventory({ at: 0, organization: org([], false) })
    expect(inv.completeness.complete).toBe(false)
    expect(inv.completeness.gaps.join(' ')).toContain(
      'Project runs have not been listed',
    )
    expect(inv.completeness.gaps.join(' ')).toContain('first page of threads')
    expect(inv.completeness.gaps.join(' ')).toContain('Terminal sessions')
  })

  test("a terminal's exit is the program's, not an agent outcome, and stays a report", () => {
    const inv = buildInventory({
      at: 0,
      organization: org([]),
      terminals: [
        { workspace: 'w', session: 's1', label: 'zsh', exitCode: 0 },
        {
          workspace: 'w',
          session: 's2',
          label: 'Claude Code',
          runId: 'run-7',
          exitCode: null,
        },
      ],
    })
    expect(inv.entries).toMatchObject([
      {
        resource: 'w/s1',
        execution: 'unknown',
        reported: true,
        detail: 'Program exited with code 0',
      },
      { resource: 'w/s2', execution: 'running', runId: 'run-7' },
    ])
  })

  test('only a terminal the host says is running is working', () => {
    const inv = buildInventory({
      at: 0,
      terminals: [
        { workspace: 'w', session: 'a', label: 'a', state: 'running' },
        {
          workspace: 'w',
          session: 'b',
          label: 'b',
          state: 'lost',
          exitCode: null,
        },
        { workspace: 'w', session: 'c', label: 'c', state: 'exited' },
        { workspace: 'w', session: 'd', label: 'd', state: 'paused' },
      ],
    })
    expect(inv.entries.map((e) => [e.resource, e.execution, e.detail])).toEqual(
      [
        ['w/a', 'running', undefined],
        ['w/b', 'unknown', 'The host lost this terminal'],
        ['w/c', 'unknown', 'Program exited'],
        ['w/d', 'unknown', 'The host reports it paused'],
      ],
    )
  })

  test('a side chat whose thread is listed shows once, and a closed one says so', () => {
    const inv = buildInventory({
      at: 0,
      organization: org([
        thread('side-t', { reasons: [], running: true, runId: 'r' }),
      ]),
      terminals: [],
      sideChats: [
        { conversationId: 'side-1', threadId: 'side-t', running: true },
        { conversationId: 'side-2', threadId: 'side-u', detached: true },
        { conversationId: 'side-3' },
      ],
      delegations: [
        {
          runId: 'd1',
          parentRunId: 'r',
          label: 'Reviewer',
          execution: 'running',
        },
      ],
    })
    expect(inv.entries.map((e) => e.key)).toEqual([
      'sideChat:side-t',
      'sideChat:side-u',
      'delegation:d1',
    ])
    expect(inv.entries[0]).toMatchObject({
      label: 'Thread side-t',
      execution: 'running',
      runId: 'r',
      detail: 'A side chat open in the workspace',
    })
    expect(inv.entries[1]?.detail).toContain('reopen')
    expect(inv.entries[2]?.parentRunId).toBe('r')
  })

  test("a side chat keeps its one key when its thread's run finishes", () => {
    const sideChats = [{ conversationId: 'side-1', threadId: 'side-t' }]
    const running = buildInventory({
      at: 0,
      organization: org([
        thread('side-t', { reasons: [], running: true, runId: 'r' }),
      ]),
      sideChats,
    })
    const resting = buildInventory({
      at: 1,
      organization: org([thread('side-t', { reasons: [], running: false })]),
      sideChats: [
        { conversationId: 'side-1', threadId: 'side-t', running: true },
      ],
    })
    expect(running.entries.map((e) => e.key)).toEqual(['sideChat:side-t'])
    expect(resting.entries.map((e) => e.key)).toEqual(['sideChat:side-t'])
  })
})

describe('shownText', () => {
  test('a terminal label loses control and invisible direction marks', () => {
    expect(shownText('  build\u0007 ‮gnirts‬ ')).toBe('build gnirts')
    expect(shownText('​')).toBe('')
    expect(shownText('\u061cabc')).toBe('abc')
  })
})
