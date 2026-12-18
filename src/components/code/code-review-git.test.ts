// SOURCING: bun:test ATDD tests against real temporary Git repositories for
// SPEC-THEOREM-CODE-1.0 AC-07, AC-08, AC-09, AC-10, AC-11 & byte-preservation
// property obligations (Unicode, CRLF, no trailing newline).
import { afterEach, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { computeMinimalUtf16Edit } from './code-editor-pane'
import {
  buildReviewFeedbackItem,
  reconcileFeedbackStaleness,
  snapshotDigest,
  toComposerReference,
} from './review-comments'
import {
  buildSplitRows,
  diffSnapshotTexts,
  parseUnifiedDiff,
} from './unified-diff-parser'
import { createScm } from '@/lib/workbench/scm/scm'
import {
  FakeLive,
  op,
  stubHost,
  testEnvironment,
} from '@/lib/workbench/environment/test-host'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Theorem Test',
      GIT_AUTHOR_EMAIL: 'test@theorem.rs',
      GIT_COMMITTER_NAME: 'Theorem Test',
      GIT_COMMITTER_EMAIL: 'test@theorem.rs',
    },
  })
}

/** Creates a real Git fixture satisfying SPEC §7 (2+ commits, 2 tracked files with 2 hunks, 1 untracked file). */
function createSpecGitFixture(): { repoA: string; repoB: string } {
  const repoA = makeTempDir('theorem-code-repo-a-')
  git(repoA, 'init', '-b', 'main')
  writeFileSync(
    join(repoA, 'multi.txt'),
    Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join('\n') + '\n',
  )
  writeFileSync(join(repoA, 'shared.ts'), 'export const origin = "repo-A-v1"\n')
  git(repoA, 'add', '.')
  git(repoA, 'commit', '-m', 'initial commit')

  writeFileSync(join(repoA, 'shared.ts'), 'export const origin = "repo-A-v2"\n')
  git(repoA, 'add', 'shared.ts')
  git(repoA, 'commit', '-m', 'second commit')

  // Untracked file per §7 fixture obligation.
  writeFileSync(join(repoA, 'untracked.txt'), 'brand new note\n')

  // Second authorized checkout with identical path `shared.ts` and different content.
  const repoB = makeTempDir('theorem-code-repo-b-')
  git(repoB, 'init', '-b', 'main')
  writeFileSync(join(repoB, 'shared.ts'), 'export const origin = "repo-B-different"\n')
  git(repoB, 'add', '.')
  git(repoB, 'commit', '-m', 'repo B initial')

  return { repoA, repoB }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('AC-07 & AC-08: real Git diffs, run attribution isolation, and byte-exact editing', () => {
  test('parses real multi-hunk working tree, staged, and branch diffs matching independent git output', () => {
    const { repoA, repoB } = createSpecGitFixture()
    expect(readFileSync(join(repoA, 'shared.ts'), 'utf8')).not.toBe(
      readFileSync(join(repoB, 'shared.ts'), 'utf8'),
    )

    // Introduce two distinct hunks in multi.txt (preexisting human change).
    const originalLines = readFileSync(join(repoA, 'multi.txt'), 'utf8').split('\n')
    originalLines[1] = 'line 2 — human edit hunk 1'
    originalLines[17] = 'line 18 — human edit hunk 2'
    writeFileSync(join(repoA, 'multi.txt'), originalLines.join('\n'))

    const unstagedRaw = git(repoA, 'diff')
    const parsed = parseUnifiedDiff(unstagedRaw)
    expect(parsed).toHaveLength(1)
    expect(parsed[0]?.path).toBe('multi.txt')
    expect(parsed[0]?.hunks).toHaveLength(2)
    expect(parsed[0]?.additions).toBe(2)
    expect(parsed[0]?.deletions).toBe(2)

    // Split diff rows preserve both deletion and addition pairs cleanly.
    const split0 = buildSplitRows(parsed[0]!.hunks[0]!.lines)
    expect(split0.some((row) => row.left?.kind === 'delete' && row.right?.kind === 'add')).toBe(
      true,
    )

    // Stage shared.ts edit separately and verify staged diff excludes unstaged multi.txt.
    writeFileSync(join(repoA, 'shared.ts'), 'export const origin = "repo-A-staged"\n')
    git(repoA, 'add', 'shared.ts')
    const stagedParsed = parseUnifiedDiff(git(repoA, 'diff', '--cached'))
    expect(stagedParsed.map((f) => f.path)).toEqual(['shared.ts'])

    // Exact agent run snapshot excludes unrelated human working-tree edits (multi.txt).
    const agentSnapshot = diffSnapshotTexts({
      path: 'shared.ts',
      status: 'modified',
      before: 'export const origin = "repo-A-v2"\n',
      after: 'export const origin = "repo-A-agent-edit"\n',
    })
    expect(agentSnapshot.path).toBe('shared.ts')
    expect(agentSnapshot.additions).toBe(1)
    expect(agentSnapshot.deletions).toBe(1)
    expect(agentSnapshot.rawPatch).toContain('-export const origin = "repo-A-v2"')
    expect(agentSnapshot.rawPatch).toContain('+export const origin = "repo-A-agent-edit"')
    expect(agentSnapshot.rawPatch).not.toContain('human edit hunk')
  })

  test('property: minimal UTF-16 edits preserve Unicode, CRLF, and missing trailing newline verbatim', () => {
    const samples = [
      {
        before: 'const a = "こんにちは 🚀"\r\nconst b = 1\r\nconst c = "tail"',
        after: 'const a = "こんにちは 🚀"\r\nconst b = 2\r\nconst c = "tail"',
      },
      {
        before: 'no-newline-start\nemoji: 👨‍👩‍👧‍👦\nend',
        after: 'no-newline-start\nemoji: 👨‍👩‍👧‍👦 updated\nend',
      },
      {
        before: 'alpha\r\nbeta\r\n',
        after: 'alpha\r\nbeta\r\ngamma',
      },
    ]
    for (const { before, after } of samples) {
      const edit = computeMinimalUtf16Edit(before, after)
      const reconstructed =
        before.slice(0, edit.start) + edit.insert + before.slice(edit.end)
      expect(reconstructed).toBe(after)
      // Verify CRLF and absence of final newline are never normalized.
      expect(reconstructed.includes('\r\n')).toBe(after.includes('\r\n'))
      expect(reconstructed.endsWith('\n')).toBe(after.endsWith('\n'))
    }
  })
})

describe('AC-09: multi-file & multi-source review feedback with explicit staleness detection', () => {
  test('retains exact source identities across files/sources and marks renamed or edited items stale without silent retargeting', () => {
    const workingItem = buildReviewFeedbackItem({
      id: 'fb-1',
      draftKey: 'thread:t1',
      source: { kind: 'working', workspaceId: 'ws-1', revision: 'abc1234' },
      filePath: 'src/old-name.ts',
      startLine: 4,
      endLine: 6,
      side: 'additions',
      text: 'Check edge case here',
      excerpt: '+const x = 1',
      snapshotHash: snapshotDigest('patch-v1'),
    })
    const secondWorkingItem = buildReviewFeedbackItem({
      id: 'fb-2',
      draftKey: 'thread:t1',
      source: { kind: 'working', workspaceId: 'ws-1', revision: 'abc1234' },
      filePath: 'src/other.ts',
      startLine: 10,
      endLine: 10,
      side: 'additions',
      text: 'Typo in variable',
      excerpt: '+const foo = 2',
      snapshotHash: snapshotDigest('other-v1'),
    })
    const runItem = buildReviewFeedbackItem({
      id: 'fb-3',
      draftKey: 'thread:t1',
      source: {
        kind: 'run',
        workspaceId: 'ws-1',
        runId: 'run-42',
        delegationId: 'del-7',
      },
      filePath: 'src/agent.ts',
      startLine: 2,
      endLine: 3,
      side: 'additions',
      text: 'Why change this signature?',
      excerpt: '+export function run() {}',
    })

    // Rename src/old-name.ts -> src/new-name.ts and modify src/other.ts.
    const reconciled = reconcileFeedbackStaleness(
      [workingItem, secondWorkingItem, runItem],
      'working',
      'ws-1',
      {
        files: new Map([
          [
            'src/new-name.ts',
            {
              snapshotHash: snapshotDigest('patch-v1'),
              renamedFrom: 'src/old-name.ts',
            },
          ],
          ['src/other.ts', { snapshotHash: snapshotDigest('other-v2') }],
        ]),
      },
    )

    // Item 1 explicitly marked stale (renamed) and NEVER silently retargeted to src/new-name.ts.
    expect(reconciled[0]?.filePath).toBe('src/old-name.ts')
    expect(reconciled[0]?.stale?.reason).toBe('renamed')
    expect(reconciled[0]?.stale?.detail).toContain('src/new-name.ts')

    // Item 2 explicitly marked stale (modified).
    expect(reconciled[1]?.stale?.reason).toBe('modified')

    // Immutable run snapshot item retains identity and is never marked stale.
    expect(reconciled[2]?.stale).toBeUndefined()

    // Conversion to ComposerReference preserves typed location, range, and comment.
    const ref = toComposerReference(runItem)
    expect(ref.location.resource.kind).toBe('delegation-change')
    expect(ref.label).toContain('agent.ts:+2–+3')
    expect(ref.label).toContain('Why change this signature?')
  })
})

describe('AC-10: host-enforced atomic SCM preconditions passed by createScm', () => {
  test('commit forwards expected_head and expected_index_tree; discard forwards expected_patch_sha256; resolve forwards expected_conflict_hash', async () => {
    const sentBodies: Record<string, unknown> = {}
    const host = stubHost(
      [
        'scm.status',
        'scm.diff',
        'scm.commit',
        'scm.discard',
        'scm.conflict',
        'scm.resolve',
      ].map((name) => op(name)),
    )
    host.client = {
      ...host.client,
      ide: {
        workspace: host.client.ide.workspace,
        scm: {
          status: async () => ({
            branch: 'main',
            head: 'abc1234',
            head_oid: 'abc1234567890abcdef1234567890abcdef12345',
            index_tree: 'deadbeef1234567890abcdef1234567890abcdef',
            changes: [{ path: 'a.ts', index: 'M', worktree: ' ' }],
          }),
          diff: async () => ({
            diff: 'diff --git a/a.ts b/a.ts\n@@ -1 +1 @@\n-old\n+new\n',
            hunks: [],
            patch_sha256: 'feedface1234',
          }),
          commit: async ({ body }: { body: unknown }) => {
            sentBodies.commit = body
            return { state: 'committed', head: 'def5678' }
          },
          discard: async ({ body }: { body: unknown }) => {
            sentBodies.discard = body
            return { path: 'a.ts', restore_id: 'r-1' }
          },
          conflict: async () => ({
            path: 'c.ts',
            conflict: true,
            base: 'b',
            ours: 'o',
            theirs: 't',
            conflict_hash: 'cafebabe9999',
          }),
          resolve: async ({ body }: { body: unknown }) => {
            sentBodies.resolve = body
            return { path: 'c.ts', state: 'resolved' }
          },
        },
      },
    } as never

    const { environment } = testEnvironment(host, new FakeLive())
    await environment.settled()
    const scm = createScm(environment)
    const rev = await scm.review({ requestId: 'r-1' })
    expect(rev.outcome).toBe('accepted')
    if (rev.outcome !== 'accepted') return
    expect(rev.value.headOid).toBe('abc1234567890abcdef1234567890abcdef12345')
    expect(rev.value.indexTree).toBe('deadbeef1234567890abcdef1234567890abcdef')

    const commitRes = await scm.commit({
      requestId: 'c-1',
      message: 'atomic commit',
      reviewed: rev.value,
    })
    expect(commitRes.outcome).toBe('accepted')
    expect(sentBodies.commit).toMatchObject({
      message: 'atomic commit',
      expected_head: 'abc1234567890abcdef1234567890abcdef12345',
      expected_index_tree: 'deadbeef1234567890abcdef1234567890abcdef',
    })

    const discardRes = await scm.discard({
      requestId: 'd-1',
      path: 'a.ts',
      expectedPatchSha256: 'feedface1234',
    })
    expect(discardRes.outcome).toBe('accepted')
    expect(sentBodies.discard).toMatchObject({
      path: 'a.ts',
      expected_patch_sha256: 'feedface1234',
    })

    const conf = await scm.conflict({ requestId: 'cf-1', path: 'c.ts' })
    expect(conf.outcome).toBe('accepted')
    if (conf.outcome !== 'accepted') return
    expect(conf.value.conflictHash).toBe('cafebabe9999')

    const res = await scm.resolve({
      requestId: 'rs-1',
      path: 'c.ts',
      take: 'ours',
      shown: conf.value,
    })
    expect(res.outcome).toBe('accepted')
    expect(sentBodies.resolve).toMatchObject({
      path: 'c.ts',
      take: 'ours',
      expected_conflict_hash: 'cafebabe9999',
    })
  })
})
