// The host, not the guest, decides where an attach lands and whether it names
// lines of the diff; and which mounted Review an outside command acts on.
import { expect, test } from 'bun:test'
import type { ComposerReference } from '@/components/chat/composer-references'
import { CUSTOMIZE_OPERATIONS } from './operations'
import { createScopedReviewBridge } from './review-bridge'
import type { ScopedReviewProjection } from './review-bridge'
import { pickReviewHandle } from './store'
import type { MountedReviewHandle } from './store'

const projection: ScopedReviewProjection = {
  projectId: 'p',
  workspaceId: 'w',
  repoId: 'r',
  worktreeId: '/wt',
  headOid: 'abc',
  sourceKind: 'working',
  attribution: null,
  files: [
    {
      path: 'src/a.ts',
      status: 'modified',
      additions: 2,
      deletions: 0,
      hunks: [
        {
          oldStart: 1,
          oldLines: 0,
          newStart: 1,
          newLines: 2,
          lines: [
            { kind: 'add', newLine: 1, text: 'const a = 1' },
            { kind: 'add', newLine: 2, text: 'const b = 2' },
          ],
        },
      ],
    },
  ],
}

function bridge(landed: string[], labels: (string | undefined)[] = []) {
  return createScopedReviewBridge({
    projectId: 'p',
    workspaceId: 'w',
    repoId: 'r',
    worktreeId: '/wt',
    loadProjection: async () => projection,
    attachDraft: () => 'thread:mine',
    onAttachToDraft: (draft: string, reference: ComposerReference) => {
      landed.push(draft)
      labels.push(reference.label)
    },
  })
}

const request = {
  targetDraftId: 'thread:someone-elses',
  path: 'src/a.ts',
  startLine: 1,
  endLine: 2,
  side: 'additions' as const,
  snippet: '+const a = 1\n+const b = 2',
}

test('an attach lands in the draft the host chose, not the one the guest named', async () => {
  const landed: string[] = []
  const labels: (string | undefined)[] = []
  const result = await bridge(landed, labels).host.attachReference({
    requestId: 'ok',
    ...request,
  })
  expect(result.ok && result.value.targetDraftId).toBe('thread:mine')
  expect(landed).toEqual(['thread:mine'])
  // What a person reads names the lines, not an internal id.
  expect(labels).toEqual(['a.ts:+1–+2'])
})

test.each([
  ['a file outside the diff', { path: 'src/other.ts' }],
  [
    'lines outside the diff',
    { startLine: 9, endLine: 9, snippet: 'const a = 1' },
  ],
  ['text the diff does not have', { snippet: '+const a = 999\n+const b = 2' }],
])('an attach naming %s is refused', async (_name, change) => {
  const landed: string[] = []
  const result = await bridge(landed).host.attachReference({
    requestId: 'bad',
    ...request,
    ...change,
  })
  expect(result.ok).toBe(false)
  expect(landed).toEqual([])
})

test('an outside command acts on the Review that holds focus', () => {
  const handle = (instanceId: string) =>
    ({ instanceId }) as unknown as MountedReviewHandle
  const handles = { one: handle('one'), two: handle('two') }
  const host = document.createElement('div')
  host.dataset.instanceId = 'two'
  const button = host.appendChild(document.createElement('button'))
  expect(pickReviewHandle(handles, button, 'one')?.instanceId).toBe('two')
  expect(pickReviewHandle(handles, null, 'two')?.instanceId).toBe('two')
  expect(pickReviewHandle(handles, null, 'gone')?.instanceId).toBe('one')
  expect(pickReviewHandle({}, button, 'one')).toBeUndefined()
})

test("the tool tells an author the signature within the engine's size limit", () => {
  const [operation] = CUSTOMIZE_OPERATIONS
  expect(operation.description).toContain('groupChanges(projection, settings)')
  expect(
    new TextEncoder().encode(operation.description).length,
  ).toBeLessThanOrEqual(1024)
})
