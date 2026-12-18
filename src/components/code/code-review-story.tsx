// SOURCING: isolated deterministic story surfaces for SPEC-THEOREM-CODE-1.0
// (ui-graph-plans story requirement: addressable, deterministic fixtures for
// visual and interaction verification of the T3-derived Review panel, tabs,
// editable source pane, and voice waveform pill).
import { useMemo, useState } from 'react'
import { accepted, refused } from '@/lib/workbench/environment/result'
import type { Delegations } from '@/lib/workbench/delegations/delegations'
import type {
  DocumentHandle,
  Documents,
  DocumentState,
} from '@/lib/workbench/documents/documents'
import type { Scm, ScmStatusResult } from '@/lib/workbench/scm/scm'
import type { ComposerReference } from '@/components/chat/composer-references'
import { CodeEditorPane } from './code-editor-pane'
import type { EditorTarget } from './code-editor-pane'
import { CodePanelTabs } from './code-panel-tabs'
import type { CodeLayoutMode, CodeTabId } from './code-panel-tabs'
import { CodeReviewPanel } from './code-review-panel'
import type { ReviewSourceKind } from './code-review-panel'
import { DiffStatLabel } from './diff-stat-label'
import DIFF_STAT_FIXTURE from './diff-stat-label-fixture.json'
import { ReferenceSheet } from '@/stories/reference-sheet'
import { useLevelFeed } from '@/stories/level-feed'
import { ComposerVoicePill } from '@/components/assistant-ui/elements/composer-voice'
import VOICE_FIXTURE from './voice-waveform-fixture.json'
import REVIEW_SHELL_FIXTURE from './review-shell-fixture.json'
import type { ReferenceSheetFixture } from '@/stories/reference-sheet'

const SAMPLE_FILES: Record<string, string> = {
  'rustyredcore_THG/crates/theorem-ide-runtime/src/scm.rs': [
    'pub fn commit(repo: &str, arguments: Value) -> Result<Value, RuntimeError> {',
    '    let message = required_string(&arguments, "message")?;',
    '    let amend = arguments.get("amend").and_then(Value::as_bool).unwrap_or(false);',
    '    if let Some(expected_head) = arguments.get("expected_head").and_then(Value::as_str) {',
    '        let actual_head = head_oid(repo)?.unwrap_or_default();',
    '        if actual_head != expected_head {',
    '            return Err(RuntimeError::precondition("head_mismatch", "HEAD moved"));',
    '        }',
    '    }',
    '    if let Some(expected_tree) = arguments.get("expected_index_tree").and_then(Value::as_str) {',
    '        let actual_tree = write_index_tree(repo)?;',
    '        if actual_tree != expected_tree {',
    '            return Err(RuntimeError::precondition("index_mismatch", "Index changed"));',
    '        }',
    '    }',
    '    run_git_commit(repo, &message, amend)',
    '}',
  ].join('\n'),
  'src/components/ide/follow.ts': [
    'export function revealInCode(target: WorkbenchRevealTarget) {',
    '  const state = useFollow.getState()',
    '  return state.reveal(target)',
    '}',
    '',
    'export function notifyAgentEdit(edit: AgentEditEvent) {',
    '  const state = useFollow.getState()',
    '  if (state.isDirtyBuffer(edit.path)) {',
    '    state.pauseFollowing("Paused while editing dirty buffer")',
    '    return',
    '  }',
    '  void state.reveal({ kind: "file", workspaceId: edit.workspaceId, path: edit.path })',
    '}',
  ].join('\n'),
}

const WORKING_DIFF = `diff --git a/rustyredcore_THG/crates/theorem-ide-runtime/src/scm.rs b/rustyredcore_THG/crates/theorem-ide-runtime/src/scm.rs
index 81f3a01..c9e7b24 100644
--- a/rustyredcore_THG/crates/theorem-ide-runtime/src/scm.rs
+++ b/rustyredcore_THG/crates/theorem-ide-runtime/src/scm.rs
@@ -246,7 +246,19 @@ pub fn commit(repo: &str, arguments: Value) -> Result<Value, RuntimeError> {
     let message = required_string(&arguments, "message")?;
     let amend = arguments.get("amend").and_then(Value::as_bool).unwrap_or(false);
-    run_git_commit(repo, &message, amend)
+    if let Some(expected_head) = arguments.get("expected_head").and_then(Value::as_str) {
+        let actual_head = head_oid(repo)?.unwrap_or_default();
+        if actual_head != expected_head {
+            return Err(RuntimeError::precondition("head_mismatch", "HEAD moved"));
+        }
+    }
+    if let Some(expected_tree) = arguments.get("expected_index_tree").and_then(Value::as_str) {
+        let actual_tree = write_index_tree(repo)?;
+        if actual_tree != expected_tree {
+            return Err(RuntimeError::precondition("index_mismatch", "Index changed"));
+        }
+    }
+    run_git_commit(repo, &message, amend)
 }
diff --git a/src/components/ide/follow.ts b/src/components/ide/follow.ts
index 4b29f11..e71a904 100644
--- a/src/components/ide/follow.ts
+++ b/src/components/ide/follow.ts
@@ -1,6 +1,13 @@
-import { connectToChild } from 'penpal'
+export function revealInCode(target: WorkbenchRevealTarget) {
+  const state = useFollow.getState()
+  return state.reveal(target)
+}
+
+export function notifyAgentEdit(edit: AgentEditEvent) {
+  const state = useFollow.getState()
+  if (state.isDirtyBuffer(edit.path)) {
+    state.pauseFollowing("Paused while editing dirty buffer")
+    return
+  }
+  void state.reveal({ kind: "file", workspaceId: edit.workspaceId, path: edit.path })
+}
`

const STAGED_DIFF = `diff --git a/src/components/ide/follow.ts b/src/components/ide/follow.ts
index 4b29f11..e71a904 100644
--- a/src/components/ide/follow.ts
+++ b/src/components/ide/follow.ts
@@ -1,4 +1,6 @@
-import { connectToChild } from 'penpal'
+export function revealInCode(target: WorkbenchRevealTarget) {
+  const state = useFollow.getState()
+  return state.reveal(target)
+}
`

/** The Review panel's owners over the committed sample files: Scm, Delegations and Documents in memory. */
export function createStoryFixture(workingDiff: string = WORKING_DIFF) {
  const answers = { workspaceId: 'story-ws', requestId: 'story-req' }
  const files = new Map<string, string>(Object.entries(SAMPLE_FILES))
  const staged = new Set<string>(['src/components/ide/follow.ts'])

  const entryOf = (path: string, index: string, worktree: string) => ({
    resource: {
      type: 'document' as const,
      workspace: 'story-ws',
      resourceId: path,
    },
    path,
    index,
    worktree,
  })

  const statusValue = (): ScmStatusResult => ({
    branch: 'feat/terminal-ide-0.3',
    head: 'da8141e82f',
    headOid: 'da8141e82f4e901234567890abcdef1234567890',
    indexTree: '4b825dc642cb6eb9a060e54bf8d69288fbee4904',
    staged: [...staged].map((path) => entryOf(path, 'M', ' ')),
    unstaged: [
      entryOf(
        'rustyredcore_THG/crates/theorem-ide-runtime/src/scm.rs',
        ' ',
        'M',
      ),
      entryOf('src/components/ide/follow.ts', ' ', 'M'),
    ],
    untracked: [],
    conflicted: [],
    unclassified: [],
  })

  const scm: Scm = {
    status: async () => accepted(answers, statusValue()),
    diff: async (req) =>
      accepted(answers, {
        text: req.staged ? STAGED_DIFF : workingDiff,
        hunks: [],
        staged: Boolean(req.staged),
        patchSha256: 'story-patch-sha256-digest',
        headOid: statusValue().headOid,
        indexTree: statusValue().indexTree,
      }),
    diffCommit: async () =>
      accepted(answers, { text: WORKING_DIFF, hunks: [], staged: false }),
    show: async ({ path, reference }) =>
      accepted(answers, {
        path,
        reference: String(reference),
        exists: files.has(path),
        text: files.get(path) ?? '',
      }),
    stage: async ({ paths }) => {
      for (const p of paths) staged.add(p)
      return accepted(answers, { paths })
    },
    unstage: async ({ paths }) => {
      for (const p of paths) staged.delete(p)
      return accepted(answers, { paths })
    },
    discard: async ({ path }) =>
      accepted(answers, { path, restoreId: 'story-restore-1' }),
    restore: async ({ restoreId }) => accepted(answers, { restoreId }),
    review: async () => {
      const s = statusValue()
      return accepted(answers, {
        head: s.head,
        headOid: s.headOid,
        indexTree: s.indexTree,
        staged: s.staged.map((entry) => entry.path),
        digest: 'story-review-digest',
      })
    },
    commit: async () => accepted(answers, {}),
    branches: async () =>
      accepted(answers, [
        {
          name: 'feat/terminal-ide-0.3',
          remote: false,
          current: true,
          upstream: null,
        },
        { name: 'main', remote: false, current: false, upstream: null },
      ]),
    switchBranch: async ({ name }) => accepted(answers, { name }),
    createBranch: async ({ name }) => accepted(answers, { name }),
    merge: async () => accepted(answers, { merged: true, conflicts: [] }),
    conflict: async ({ path }) =>
      accepted(answers, {
        path,
        conflict: false,
        binary: false,
      }),
    resolve: async ({ path }) => accepted(answers, { path }),
    fetch: async () => accepted(answers, {}),
    push: async () => accepted(answers, {}),
    log: async () => accepted(answers, { commits: [] }),
    blame: async ({ path }) => accepted(answers, { path, hunks: [] }),
  }

  const delegations: Delegations = {
    workspaceId: 'story-ws',
    changes: async () =>
      accepted(answers, [
        {
          path: 'rustyredcore_THG/crates/theorem-ide-runtime/src/scm.rs',
          change: 'modify',
          binary: false,
          hasBefore: true,
          hasAfter: true,
        },
        {
          path: 'src/components/ide/follow.ts',
          change: 'modify',
          binary: false,
          hasBefore: true,
          hasAfter: true,
        },
      ]),
    content: async ({ path, side }) => {
      const after = files.get(path) ?? ''
      if (side === 'after') return accepted(answers, { text: after })
      const before =
        path === 'src/components/ide/follow.ts'
          ? "import { connectToChild } from 'penpal'\n"
          : [
              'pub fn commit(repo: &str, arguments: Value) -> Result<Value, RuntimeError> {',
              '    let message = required_string(&arguments, "message")?;',
              '    let amend = arguments.get("amend").and_then(Value::as_bool).unwrap_or(false);',
              '    run_git_commit(repo, &message, amend)',
              '}',
            ].join('\n')
      return accepted(answers, { text: before })
    },
    cached: () => ({ blobs: 2, bytes: 1024 }),
    reset: () => {},
    dispose: () => {},
  }

  const documents = {
    workspaceId: 'story-ws',
    open: async ({ path }: { path: string }) => {
      const initial = files.get(path)
      if (initial === undefined) {
        return refused(answers, 'not_found', `File ${path} not found in story fixture`)
      }
      let rev = 1
      const state: DocumentState = {
        text: initial,
        revision: { scheme: 'seq', value: rev },
        savedRevision: { scheme: 'seq', value: rev },
        dirty: false,
        saveUncertain: false,
        pending: [],
        retired: false,
        local: { state: 'accepted' },
      }
      const handle = {
        path,
        resource: { type: 'document' as const, workspace: 'story-ws', resourceId: path },
        get state() {
          return state
        },
        edit: async ({ edits }: { edits: Array<{ start: number; end: number; insert: string }> }) => {
          for (const e of edits) {
            state.text =
              state.text.slice(0, e.start) + e.insert + state.text.slice(e.end)
          }
          rev += 1
          state.revision = { scheme: 'seq', value: rev }
          state.dirty = true
          return accepted(answers, { revision: state.revision })
        },
        save: async () => {
          files.set(path, state.text)
          state.savedRevision = state.revision
          state.dirty = false
          return accepted(answers, { revision: state.revision })
        },
        reconcile: async () =>
          accepted(answers, { text: state.text, revision: state.revision }),
        settle: () => {},
        close: async () => accepted(answers, { path }),
        on: () => () => {},
      } as unknown as DocumentHandle
      return accepted(answers, handle)
    },
    dispose: () => {},
  } as unknown as Documents

  return { scm, delegations, documents }
}

export function CodeReviewStory() {
  const fixture = useMemo(() => createStoryFixture(), [])
  const [activeTab, setActiveTab] = useState<CodeTabId>('review')
  const [layoutMode, setLayoutMode] = useState<CodeLayoutMode>('split')
  const [reviewSource, setReviewSource] = useState<ReviewSourceKind>('working')
  const [editorTarget, setEditorTarget] = useState<EditorTarget>({
    workspaceId: 'story-ws',
    path: 'rustyredcore_THG/crates/theorem-ide-runtime/src/scm.rs',
    startLine: 4,
    endLine: 15,
  })
  const [dirty, setDirty] = useState(false)
  const [attached, setAttached] = useState<ComposerReference[]>([])

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-sheet text-ink">
      <CodePanelTabs
        tabs={[
          { id: 'review', label: 'Review', badge: 2 },
          { id: 'editor', label: 'Editor', dirty },
        ]}
        activeTab={activeTab}
        layoutMode={layoutMode}
        canSplit
        onSelectTab={setActiveTab}
        onToggleSplit={() =>
          setLayoutMode((mode) => (mode === 'split' ? 'tabbed' : 'split'))
        }
      />

      {attached.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-b border-separator bg-raised px-3 py-1.5 text-xs">
          <span className="font-medium text-ink">Attached to chat draft:</span>
          {attached.map((ref, idx) => (
            <span
              key={idx}
              className="rounded-md border border-separator bg-sheet px-2 py-0.5 font-mono text-[11px] text-ink-muted"
            >
              {ref.label}
            </span>
          ))}
        </div>
      )}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div
          className={
            layoutMode === 'split'
              ? 'min-h-0 min-w-0 flex-1 border-r border-separator'
              : activeTab === 'review'
                ? 'min-h-0 min-w-0 flex-1'
                : 'hidden'
          }
        >
          <CodeReviewPanel
            workspaceId="story-ws"
            draftKey="story:draft"
            scm={fixture.scm}
            delegations={fixture.delegations}
            source={reviewSource}
            runTarget={{
              runId: 'run-code-1',
              delegationId: 'del-1',
              label: 'Atomic SCM & native Follow',
            }}
            onSourceChange={setReviewSource}
            onEditFile={(path, line) => {
              setEditorTarget({
                workspaceId: 'story-ws',
                path,
                startLine: line,
              })
              if (layoutMode !== 'split') setActiveTab('editor')
            }}
            onAttachToDraft={(_draftKey, ref) =>
              setAttached((prev) => [...prev, ref])
            }
          />
        </div>

        <div
          className={
            layoutMode === 'split'
              ? 'min-h-0 min-w-0 flex-1'
              : activeTab === 'editor'
                ? 'min-h-0 min-w-0 flex-1'
                : 'hidden'
          }
        >
          <CodeEditorPane
            documents={fixture.documents}
            draftKey="story:draft"
            target={editorTarget}
            onDirtyChange={(nextDirty) => setDirty(nextDirty)}
          />
        </div>
      </div>

      <footer className="flex h-7 shrink-0 items-center justify-between border-t border-separator bg-raised px-3 text-[11px] text-ink-muted">
        <div className="flex items-center gap-3">
          <span className="font-medium text-ink">feat/terminal-ide-0.3</span>
          <span>2 changed · 1 staged</span>
          <span>Follow: On</span>
        </div>
        <span>Terminal IDE · zero Penpal / Codicons</span>
      </footer>
    </div>
  )
}

/** One fixture case of the voice pill: elapsed seconds and the microphone levels that arrived, in order. */
type VoiceCase = { seconds: number; levels: readonly number[] }

function VoicePillCase({ seconds, levels }: VoiceCase) {
  const level = useLevelFeed(levels)
  return <ComposerVoicePill recording level={level} tick={0} seconds={seconds} />
}

/**
 * Ledger row C01: the voice pill that ComposerVoice draws while listening, fed its committed fixture levels one
 * sample per commit (`?live` keeps them cycling, for the motion oracle), on the shared reference sheet the
 * upstream reference at the pin was captured on (scripts/e2e/upstream-reference/). The transcribing state has no
 * upstream counterpart in the attributed file; code-voice-and-ui.test.tsx covers it.
 */
export function CodeVoiceWaveformStory() {
  return (
    <ReferenceSheet
      fixture={VOICE_FIXTURE}
      component={VoicePillCase}
    />
  )
}

/**
 * Ledger row C02: DiffStatLabel over its committed fixture (both, additions only, deletions only, zero,
 * singular, and compact thousands, millions and billions, each aligned and inline), on the shared reference
 * sheet the upstream reference at the pin was captured on (scripts/e2e/upstream-reference/).
 */
export function CodeDiffStatLabelStory() {
  return (
    <ReferenceSheet
      fixture={DIFF_STAT_FIXTURE as ReferenceSheetFixture<Parameters<typeof DiffStatLabel>[0]>}
      component={DiffStatLabel}
    />
  )
}

/** One fixture case of the review shell: the files the working tree diff holds, and the one whose header is compared. */
type ReviewShellCaseProps = {
  compare: string
  files: readonly { path: string; lines: readonly string[] }[]
}

/** A unified diff (one hunk per file) over the fixture's prefixed lines, for the panel's own parser. */
function unifiedDiffOf(files: ReviewShellCaseProps['files']) {
  return files
    .map(({ path, lines }) => {
      const before = lines.filter((l) => !l.startsWith('+')).length
      const after = lines.filter((l) => !l.startsWith('-')).length
      return [
        `diff --git a/${path} b/${path}`,
        'index 1111111..2222222 100644',
        `--- a/${path}`,
        `+++ b/${path}`,
        `@@ -1,${before} +1,${after} @@`,
        ...lines,
      ].join('\n')
    })
    .join('\n')
    .concat('\n')
}

function ReviewShellCase({ compare, files }: ReviewShellCaseProps) {
  const fixture = useMemo(
    () => createStoryFixture(unifiedDiffOf(files)),
    [files],
  )
  return (
    <div
      data-review-shell-case=""
      data-compare={compare}
      className="h-full w-full"
    >
      <CodeReviewPanel
        workspaceId="story-ws"
        draftKey="story:review-shell"
        scm={fixture.scm}
        delegations={fixture.delegations}
        onEditFile={() => {}}
        onAttachToDraft={() => {}}
      />
    </div>
  )
}

/**
 * Ledger row C04: the real Review panel over a two-file working tree diff (the collapse toggle shows only when
 * there is more than one file), on the shared reference sheet the upstream DiffPanelShell reference at the pin
 * was captured on (scripts/e2e/upstream-reference/). The second file's header is the one compared; its collapsed
 * state is reached by clicking its toggle, on both pages, by the interaction oracle.
 */
export function CodeReviewShellStory() {
  return (
    <ReferenceSheet
      fixture={REVIEW_SHELL_FIXTURE}
      component={ReviewShellCase}
    />
  )
}
