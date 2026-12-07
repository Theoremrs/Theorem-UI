// SOURCING: bun:test + happy-dom mounted tests for TR-I04-03 (Review isolation). Review's reads are
// asynchronous; what it shows and what its actions send must belong to the source, run and owner it is
// showing now, never to a read that finished after the person moved on.
import { afterEach, describe, expect, test } from 'bun:test'
import { act } from 'react'
import type { ComponentProps } from 'react'
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, settle } from '../../../test/workspace'
import { CodeReviewPanel } from './code-review-panel'
import type { Scm } from '@/lib/workbench/scm/scm'
import type { Delegations } from '@/lib/workbench/delegations/delegations'
import { accepted, refused } from '@/lib/workbench/environment/result'

afterEach(() => cleanup())

const answers = { workspaceId: 'ws-1', requestId: 'req' }

function patch(path: string, line: string) {
  return [
    `diff --git a/${path} b/${path}`,
    'index 1111111..2222222 100644',
    `--- a/${path}`,
    `+++ b/${path}`,
    '@@ -1,1 +1,2 @@',
    ' keep',
    `+${line}`,
  ].join('\n')
}

function statusOf(indexTree: string) {
  return {
    branch: 'main',
    head: 'abc1234',
    headOid: 'abc1234000000000000000000000000000000000',
    indexTree,
    staged: [],
    unstaged: [],
    untracked: [],
    conflicted: [],
    unclassified: [],
  }
}

interface Gate<T> {
  promise: Promise<T>
  open: (value: T) => void
}
function gate<T>(): Gate<T> {
  let open!: (value: T) => void
  const promise = new Promise<T>((resolve) => {
    open = resolve
  })
  return { promise, open }
}

/** An scm owner whose diff answers are released by the test, one per request, in request order. */
function gatedScm(indexTree = 'tree-a') {
  const diffs: Array<{ staged: boolean; gate: Gate<string> }> = []
  const commits: unknown[] = []
  const scm = {
    status: async () => accepted(answers, statusOf(indexTree)),
    review: async () =>
      accepted(answers, {
        indexTree,
        files: [],
        digest: `review-${indexTree}`,
      }),
    branches: async () =>
      accepted(answers, [
        { name: 'main', remote: false, current: true, upstream: null },
      ]),
    diff: async (request: { staged?: boolean }) => {
      const g = gate<string>()
      diffs.push({ staged: Boolean(request.staged), gate: g })
      const text = await g.promise
      return accepted(answers, {
        text,
        hunks: [],
        staged: Boolean(request.staged),
      })
    },
    commit: async (request: unknown) => {
      commits.push(request)
      return accepted(answers, { oid: 'c0ffee' })
    },
  } as unknown as Scm
  return { scm, diffs, commits }
}

type PanelProps = ComponentProps<typeof CodeReviewPanel>

async function mount(props: Partial<PanelProps>) {
  const base: PanelProps = {
    workspaceId: 'ws-1',
    draftKey: 'thread:t1',
    scm: undefined,
    delegations: undefined,
    onEditFile: () => {},
    onAttachToDraft: () => {},
  }
  const view = await render(<CodeReviewPanel {...base} {...props} />)
  const queryClient = view.queryClient
  return {
    ...view,
    async show(next: Partial<PanelProps>) {
      act(() =>
        view.root.render(
          <QueryClientProvider client={queryClient}>
            <CodeReviewPanel {...base} {...next} />
          </QueryClientProvider>,
        ),
      )
      await settle()
    },
  }
}

async function release(g: Gate<string>, text: string) {
  await act(async () => {
    g.open(text)
    await Promise.resolve()
  })
  await settle(8)
}

const text = (el: Element) => el.textContent

describe('TR-I04-03: a Review read that finishes late writes nothing', () => {
  test('a working-tree read that answers after the switch to Staged is not shown under Staged', async () => {
    const { scm, diffs } = gatedScm()
    const view = await mount({ scm, source: 'working' })
    expect(diffs).toHaveLength(1)
    await view.show({ scm, source: 'staged' })
    expect(diffs).toHaveLength(2)
    await release(diffs[1]!.gate, patch('staged-only.ts', 'staged'))
    await release(diffs[0]!.gate, patch('working-only.ts', 'working'))
    expect(text(view.container)).toContain('staged-only.ts')
    expect(text(view.container)).not.toContain('working-only.ts')
  })

  test('A, then B, then A again: the first A read answering last never replaces the second', async () => {
    const { scm, diffs } = gatedScm()
    const view = await mount({ scm, source: 'working' })
    await view.show({ scm, source: 'staged' })
    await view.show({ scm, source: 'working' })
    expect(diffs).toHaveLength(3)
    await release(diffs[2]!.gate, patch('fresh.ts', 'second read'))
    await release(diffs[1]!.gate, patch('staged.ts', 'staged'))
    await release(diffs[0]!.gate, patch('stale.ts', 'first read'))
    expect(text(view.container)).toContain('fresh.ts')
    expect(text(view.container)).not.toContain('stale.ts')
    expect(text(view.container)).not.toContain('staged.ts')
  })

  test('while B loads, A content and its actions are not shown under B', async () => {
    const { scm, diffs } = gatedScm()
    const view = await mount({ scm, source: 'working' })
    await release(diffs[0]!.gate, patch('working-file.ts', 'w'))
    expect(text(view.container)).toContain('working-file.ts')
    await view.show({ scm, source: 'staged' })
    // B has not answered: nothing of A, and no Commit offered over A's files.
    expect(text(view.container)).not.toContain('working-file.ts')
    expect(view.container.querySelector('#code-commit-msg')).toBeNull()
  })
})

describe('TR-I04-03: runs in one workspace stay apart', () => {
  function gatedDelegations() {
    const reads: Array<{ runId: string; gate: Gate<Array<{ path: string }>> }> =
      []
    const delegations = {
      changes: async ({ runId }: { runId: string }) => {
        const g = gate<Array<{ path: string }>>()
        reads.push({ runId, gate: g })
        const entries = await g.promise
        return accepted(
          answers,
          entries.map((e) => ({
            path: e.path,
            change: 'modify',
            binary: false,
            hasBefore: true,
            hasAfter: true,
          })),
        )
      },
      content: async ({ path, side }: { path: string; side: string }) =>
        accepted(answers, { text: `${path} ${side}\n` }),
    } as unknown as Delegations
    return { delegations, reads }
  }

  test("run 1's changes answering after the switch to run 2 are not shown as run 2's", async () => {
    const { delegations, reads } = gatedDelegations()
    const view = await mount({
      delegations,
      source: 'run',
      runTarget: { runId: 'run-1', delegationId: 'd-1' },
    })
    await view.show({
      delegations,
      source: 'run',
      runTarget: { runId: 'run-2', delegationId: 'd-2' },
    })
    const second = reads.find((r) => r.runId === 'run-2')!
    const first = reads.find((r) => r.runId === 'run-1')!
    await act(async () => second.gate.open([{ path: 'run-two.ts' }]))
    await settle(8)
    await act(async () => first.gate.open([{ path: 'run-one.ts' }]))
    await settle(8)
    expect(text(view.container)).toContain('run-two.ts')
    expect(text(view.container)).not.toContain('run-one.ts')
  })

  test("a refused read of run 2's changes is named, and run 1's files are not shown in its place", async () => {
    let refuse = false
    const delegations = {
      changes: async ({ runId }: { runId: string }) =>
        refuse
          ? refused(answers, 'forbidden', `run ${runId} is not readable here`)
          : accepted(answers, [
              {
                path: 'run-one.ts',
                change: 'modify',
                binary: false,
                hasBefore: true,
                hasAfter: true,
              },
            ]),
      content: async ({ path, side }: { path: string; side: string }) =>
        accepted(answers, { text: `${path} ${side}\n` }),
    } as unknown as Delegations
    const view = await mount({
      delegations,
      source: 'run',
      runTarget: { runId: 'run-1', delegationId: 'd-1' },
    })
    expect(text(view.container)).toContain('run-one.ts')
    refuse = true
    await view.show({
      delegations,
      source: 'run',
      runTarget: { runId: 'run-2', delegationId: 'd-2' },
    })
    expect(text(view.container)).not.toContain('run-one.ts')
    const notice = view.container.querySelector(
      '[data-slot="review-attribution-unavailable"]',
    )
    expect(text(notice!)).toContain('forbidden')
  })

  test("a refused content read is shown as that file's unavailable side, not as an empty file", async () => {
    const delegations = {
      changes: async () =>
        accepted(answers, [
          {
            path: 'readable.ts',
            change: 'modify',
            binary: false,
            hasBefore: true,
            hasAfter: true,
          },
          {
            path: 'unreadable.ts',
            change: 'modify',
            binary: false,
            hasBefore: true,
            hasAfter: true,
          },
        ]),
      content: async ({ path, side }: { path: string; side: string }) =>
        path === 'unreadable.ts' && side === 'after'
          ? refused(answers, 'not_found', 'the snapshot was pruned')
          : accepted(answers, { text: `${path} ${side}\n` }),
    } as unknown as Delegations
    const view = await mount({
      delegations,
      source: 'run',
      runTarget: { runId: 'run-1', delegationId: 'd-1' },
    })
    const partial = view.container.querySelector('[data-slot="review-partial"]')
    expect(partial).not.toBeNull()
    expect(text(partial!)).toContain('unreadable.ts')
    expect(text(partial!)).toContain('not_found')
    expect(text(partial!)).not.toContain('readable.ts after')
  })
})

describe('TR-I04-03: two Review instances keep their own files, index and preconditions', () => {
  test('each instance commits the index it reviewed through its own owner', async () => {
    const a = gatedScm('tree-a')
    const b = gatedScm('tree-b')
    const view = await render(
      <div>
        <div data-testid="a">
          <CodeReviewPanel
            workspaceId="ws-a"
            draftKey="thread:a"
            scm={a.scm}
            delegations={undefined}
            source="staged"
            onEditFile={() => {}}
            onAttachToDraft={() => {}}
          />
        </div>
        <div data-testid="b">
          <CodeReviewPanel
            workspaceId="ws-b"
            draftKey="thread:b"
            scm={b.scm}
            delegations={undefined}
            source="staged"
            onEditFile={() => {}}
            onAttachToDraft={() => {}}
          />
        </div>
      </div>,
    )
    await release(a.diffs[0]!.gate, patch('only-a.ts', 'a'))
    await release(b.diffs[0]!.gate, patch('only-b.ts', 'b'))
    const paneA = view.container.querySelector('[data-testid="a"]')!
    const paneB = view.container.querySelector('[data-testid="b"]')!
    expect(text(paneA)).toContain('only-a.ts')
    expect(text(paneA)).not.toContain('only-b.ts')
    expect(text(paneB)).toContain('only-b.ts')
    for (const pane of [paneA, paneB]) {
      const input = pane.querySelector<HTMLInputElement>('#code-commit-msg')!
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value',
        )!.set!
        setter.call(input, 'message')
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      const button = [...pane.querySelectorAll('button')].find((el) =>
        text(el).includes('Commit staged'),
      )!
      await act(async () => button.click())
      await settle(8)
    }
    expect(a.commits).toHaveLength(1)
    expect(b.commits).toHaveLength(1)
    expect(
      (a.commits[0] as { reviewed: { indexTree: string } }).reviewed.indexTree,
    ).toBe('tree-a')
    expect(
      (b.commits[0] as { reviewed: { indexTree: string } }).reviewed.indexTree,
    ).toBe('tree-b')
  })
})
