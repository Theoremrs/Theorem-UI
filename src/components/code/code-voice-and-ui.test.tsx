// SOURCING: bun:test + happy-dom mounted component tests for SPEC-THEOREM-CODE-1.0
// AC-03 (Code panel tabs & single-owner chrome), AC-12 (accessibility/keyboard),
// and AC-14 (T3-inspired voice waveform UI regression & stale-thread guard).
import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test'
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from '@tanstack/react-router'
import { act } from 'react'
import * as assistantUi from '@assistant-ui/react'
import { cleanup, render } from '../../../test/workspace'
import { ComposerVoice } from '@/components/assistant-ui/elements/composer-voice'
import { guardDictationSessionForThread, useMicLevel } from '@/lib/speech/dictation'
import { useShell } from '@/components/shell/shell-state'
import { CodeEditorPane } from './code-editor-pane'
import { CodePanelTabs  } from './code-panel-tabs'
import type {CodeTabId} from './code-panel-tabs';
import { CodeStatusBar } from './code-status-bar'
import { DiffStatLabel, formatCompactDiffCount } from './diff-stat-label'
import { useFollow } from '@/components/ide/follow'
import { useComposer } from '@/components/canvas/composer-state'
import type { ComposerReference } from '@/components/chat/composer-references'
import { CodeReviewPanel } from './code-review-panel'
import type { Scm } from '@/lib/workbench/scm/scm'
import { accepted } from '@/lib/workbench/environment/result'

afterEach(() => {
  cleanup()
  mock.restore()
})

describe('AC-03 & AC-12: CodePanelTabs accessible tablist & DiffStatLabel', () => {
  test('CodePanelTabs exposes ARIA tablist, supports ArrowRight/ArrowLeft/Home/End, and marks selected tab without color-only cues', async () => {
    const selected: CodeTabId[] = []
    let active: CodeTabId = 'review'
    let splitToggled = 0

    const view = await render(
      <CodePanelTabs
        tabs={[
          { id: 'review', label: 'Review' },
          { id: 'editor', label: 'Editor', dirty: true },
        ]}
        activeTab={active}
        layoutMode="tabbed"
        canSplit
        onSelectTab={(id) => {
          active = id
          selected.push(id)
        }}
        onToggleSplit={() => {
          splitToggled += 1
        }}
      />,
    )

    const tablist = view.container.querySelector('[role="tablist"]')
    expect(tablist).not.toBeNull()
    const tabs = view.container.querySelectorAll('[role="tab"]')
    expect(tabs).toHaveLength(2)
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('true')
    expect(tabs[1]?.getAttribute('aria-selected')).toBe('false')

    await act(async () => {
      tablist!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
      )
    })
    expect(selected.at(-1)).toBe('editor')

    await act(async () => {
      tablist!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Home', bubbles: true }),
      )
    })
    expect(selected.at(-1)).toBe('review')

    const splitBtn = view.container.querySelector<HTMLButtonElement>(
      'button[aria-label="Show review beside editor"]',
    )
    expect(splitBtn).not.toBeNull()
    await act(async () => {
      splitBtn!.click()
    })
    expect(splitToggled).toBe(1)
  })

  test('DiffStatLabel exposes accessible summary and non-color +/- signs', async () => {
    expect(formatCompactDiffCount(12)).toBe('12')
    expect(formatCompactDiffCount(1500)).toBe('1.5k')
    const { container } = await render(
      <DiffStatLabel additions={14} deletions={3} layout="inline" />,
    )
    const group = container.querySelector('[role="group"]')
    expect(group?.getAttribute('aria-label')).toBe('14 additions, 3 deletions')
    expect(group?.textContent).toContain('+14')
    expect(group?.textContent).toContain('-3')
  })

  test('CodeReviewPanel displays explicit Attribution unavailable state when run has no delegation receipt', async () => {
    const { container } = await render(
      <CodeReviewPanel
        workspaceId="ws-1"
        draftKey="thread:t1"
        scm={undefined}
        delegations={undefined}
        source="run"
        runTarget={{ runId: 'run-no-receipt' }}
        onEditFile={() => {}}
        onAttachToDraft={() => {}}
      />,
    )
    const notice = container.querySelector(
      '[data-slot="review-attribution-unavailable"]',
    )
    expect(notice).not.toBeNull()
    expect(notice?.textContent).toContain('Attribution unavailable')
  })

  test('CodeReviewPanel merges source/refresh into the single file bar, omits hunk headers, and supports text-selection Quote & Side chat', async () => {
    useComposer.getState().close()
    const edited: Array<{ path: string; line?: number }> = []
    const attached: Array<{ draftKey: string; ref: ComposerReference }> = []
    const sources: string[] = []
    const answers = { workspaceId: 'ws-1', requestId: 'req-1' }
    const singleDiff = [
      'diff --git a/src/app.ts b/src/app.ts',
      'index 1111111..2222222 100644',
      '--- a/src/app.ts',
      '+++ b/src/app.ts',
      '@@ -1,2 +1,3 @@ export const headerCheck = true',
      ' export const a = 1',
      '+export const b = 2',
      ' export const c = 3',
    ].join('\n')
    const scm = {
      status: async () =>
        accepted(answers, {
          branch: 'main',
          head: 'abc1234',
          headOid: 'abc1234000000000000000000000000000000000',
          indexTree: '1111111000000000000000000000000000000000',
          staged: [],
          unstaged: [{ path: 'src/app.ts', index: ' ', worktree: 'M' }],
          untracked: [],
          conflicted: [],
          unclassified: [],
        }),
      diff: async () =>
        accepted(answers, {
          text: singleDiff,
          hunks: [],
          staged: false,
          patchSha256: 'sha-1',
        }),
      branches: async () =>
        accepted(answers, [{ name: 'main', remote: false, current: true, upstream: null }]),
    } as unknown as Scm

    const { container } = await render(
      <CodeReviewPanel
        workspaceId="ws-1"
        draftKey="thread:t1"
        scm={scm}
        delegations={undefined}
        onSourceChange={(next) => sources.push(next)}
        onEditFile={(path, line) => edited.push({ path, line })}
        onAttachToDraft={(key, ref) => attached.push({ draftKey: key, ref })}
      />,
    )
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    // Only one header bar exists inside the panel, holding both the source selector and file controls.
    const article = container.querySelector('article[data-diff-file="src/app.ts"]')
    expect(article).not.toBeNull()
    expect(article?.className).not.toContain('rounded-lg')
    const fileHeader = article!.querySelector('header')
    expect(fileHeader).not.toBeNull()
    const sourceTrigger = fileHeader!.querySelector<HTMLButtonElement>(
      'button[aria-label="Review source"]',
    )
    expect(sourceTrigger).not.toBeNull()
    expect(sourceTrigger?.dataset.value).toBe('working')
    expect(sourceTrigger?.textContent).toContain('Working tree')
    expect(
      fileHeader!.querySelector('button[aria-label="Refresh diff"]'),
    ).not.toBeNull()

    // No separate 2nd bar, no Unified/Split buttons, no hunk header text, no custom review-note textarea.
    expect(container.querySelector('button[aria-label="Unified diff"]')).toBeNull()
    expect(container.querySelector('button[aria-label="Split diff"]')).toBeNull()
    expect(container.querySelector('nav[aria-label="Changed files"]')).toBeNull()
    expect(container.querySelector('button[aria-label="Changed files"]')).toBeNull()
    expect(container.textContent).not.toContain('@@ -1,2 +1,3 @@')
    expect(container.querySelector('#code-review-comment-input')).toBeNull()

    // Edit file stays accessible and invokes onEditFile at the first added line.
    const editBtn = Array.from(fileHeader!.querySelectorAll('button')).find((b) =>
      b.textContent.includes('Edit file'),
    )
    expect(editBtn).toBeDefined()
    await act(async () => {
      editBtn!.click()
    })
    expect(edited).toEqual([{ path: 'src/app.ts', line: 2 }])

    // Highlighting diff code opens the floating selection toolbar with Quote and Side chat.
    const addedLine = container.querySelector<HTMLElement>('[data-diff-line="2"]')
    expect(addedLine).not.toBeNull()
    const codeSpan = addedLine!.querySelector('.select-text')!
    const textNode = codeSpan.firstChild!
    const selectCode = async () => {
      const range = document.createRange()
      range.setStart(textNode, 0)
      range.setEnd(textNode, textNode.textContent!.length)
      await act(async () => {
        const sel = window.getSelection()!
        sel.removeAllRanges()
        sel.addRange(range)
        addedLine!.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
      })
    }

    await selectCode()
    const quoteBtn = document.body.querySelector<HTMLButtonElement>(
      '[data-slot="selection-toolbar-quote"]',
    )
    expect(quoteBtn).not.toBeNull()
    await act(async () => {
      quoteBtn!.click()
    })
    expect(attached).toHaveLength(1)
    expect(attached[0]?.draftKey).toBe('thread:t1')
    expect(attached[0]?.ref.excerpt).toContain('export const b = 2')

    await selectCode()
    const sideChatBtn = document.body.querySelector<HTMLButtonElement>(
      '[data-slot="selection-toolbar-side-chat"]',
    )
    expect(sideChatBtn).not.toBeNull()
    await act(async () => {
      sideChatBtn!.click()
    })
    const sideReq = useComposer.getState().request
    expect(sideReq?.place).toBe(false)
    expect(sideReq?.references).toHaveLength(1)
    expect(sideReq?.references?.[0]?.excerpt).toContain('export const b = 2')
    useComposer.getState().close()

    // Switching review source through the coss dropdown notifies onSourceChange.
    await act(async () => {
      sourceTrigger!.click()
    })
    const stagedOption = Array.from(
      document.body.querySelectorAll<HTMLElement>('[role="menuitemradio"]'),
    ).find((item) => item.textContent.trim() === 'Staged')
    expect(stagedOption).toBeDefined()
    await act(async () => {
      stagedOption!.click()
    })
    expect(sources).toEqual(['staged'])
  })

  test('CodeReviewPanel exposes file-jump dropdown and wide rail only for multi-file diffs', async () => {
    const answers = { workspaceId: 'ws-1', requestId: 'req-2' }
    const multiDiff = [
      'diff --git a/src/a.ts b/src/a.ts',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -1 +1 @@',
      '-const a = 1',
      '+const a = 2',
      'diff --git a/src/b.ts b/src/b.ts',
      '--- a/src/b.ts',
      '+++ b/src/b.ts',
      '@@ -1 +1 @@',
      '-const b = 1',
      '+const b = 2',
    ].join('\n')
    const scm = {
      status: async () =>
        accepted(answers, {
          branch: 'main',
          head: 'abc1234',
          staged: [],
          unstaged: [
            { path: 'src/a.ts', index: ' ', worktree: 'M' },
            { path: 'src/b.ts', index: ' ', worktree: 'M' },
          ],
          untracked: [],
          conflicted: [],
          unclassified: [],
        }),
      diff: async () =>
        accepted(answers, {
          text: multiDiff,
          hunks: [],
          staged: false,
        }),
      branches: async () =>
        accepted(answers, [{ name: 'main', remote: false, current: true, upstream: null }]),
    } as unknown as Scm

    const { container } = await render(
      <CodeReviewPanel
        workspaceId="ws-1"
        draftKey="thread:t1"
        scm={scm}
        delegations={undefined}
        onEditFile={() => {}}
        onAttachToDraft={() => {}}
      />,
    )
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(
      container.querySelector('button[aria-label="Changed files"]'),
    ).not.toBeNull()
    expect(
      container.querySelector('nav[aria-label="Changed files"]'),
    ).not.toBeNull()
  })
})

describe('AC-08 & AC-14: CodeEditorPane historical disclosure & ComposerVoice waveform pill', () => {
  test('CodeEditorPane renders historical snapshot read-only with explicit disclosure and Edit current working copy action', async () => {
    const editedCurrent: Array<{ path: string; line?: number }> = []
    const { container } = await render(
      <CodeEditorPane
        documents={undefined}
        draftKey="thread:t1"
        target={{
          workspaceId: 'ws-1',
          path: 'src/index.ts',
          startLine: 2,
          historical: {
            revisionLabel: 'Run run-1234',
            text: 'const a = 1\nconst b = 2\n',
          },
        }}
        onEditCurrentWorkingCopy={(path, line) =>
          editedCurrent.push({ path, line })
        }
      />,
    )

    const pane = container.querySelector('[data-slot="code-editor-pane"]')
    expect(pane?.getAttribute('data-editor-readonly')).toBe('true')
    const textarea = container.querySelector('textarea')
    expect(textarea?.readOnly).toBe(true)
    expect(textarea?.value).toBe('const a = 1\nconst b = 2\n')

    const editCurrentBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent.includes('Edit current working copy'),
    )
    expect(editCurrentBtn).toBeDefined()
    await act(async () => {
      editCurrentBtn!.click()
    })
    expect(editedCurrent).toEqual([{ path: 'src/index.ts', line: 2 }])
  })

  test('ComposerVoice renders T3-inspired 24-bar waveform pill while recording and transcribing shimmer once stopped', async () => {
    spyOn(assistantUi, 'useAuiState').mockImplementation((() => ({
      status: { type: 'running' },
    })) as typeof assistantUi.useAuiState)
    useMicLevel.setState({ level: 0.7, capturing: true })

    const { container } = await render(<ComposerVoice />)
    const root = container.querySelector('[data-slot="composer-voice"]')
    expect(root?.getAttribute('data-recording')).toBe('true')
    const bars = container.querySelectorAll('[data-slot="voice-waveform"] span')
    expect(bars).toHaveLength(24)
    expect(container.querySelector('[role="status"]')?.textContent).toBe('Listening')

    // Once recording stops and transcription is pending, shimmer replaces timer.
    await act(async () => {
      useMicLevel.setState({ level: 0, capturing: false })
    })
    expect(container.textContent).toContain('Transcribing')
    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      'Transcribing your voice',
    )
  })

  test('switching threads cancels active dictation and drops late transcripts (AC-14)', () => {
    useShell.getState().setChatThreadId('thread-a')
    let cancelled = 0
    const speechCallbacks: Array<(r: { transcript: string; isFinal?: boolean }) => void> = []
    const endCallbacks: Array<(r: { transcript: string; isFinal?: boolean }) => void> = []

    const inner = {
      status: { type: 'running' as const },
      stop: async () => {},
      cancel: () => {
        cancelled += 1
      },
      onSpeechStart: () => () => {},
      onSpeech: (cb: (r: { transcript: string; isFinal?: boolean }) => void) => {
        speechCallbacks.push(cb)
        return () => {}
      },
      onSpeechEnd: (cb: (r: { transcript: string; isFinal?: boolean }) => void) => {
        endCallbacks.push(cb)
        return () => {}
      },
    }

    const guarded = guardDictationSessionForThread(inner)
    const received: string[] = []
    guarded.onSpeech((r) => received.push(`speech:${r.transcript}`))
    guarded.onSpeechEnd((r) => received.push(`end:${r.transcript}`))

    // While on thread-a, transcripts deliver normally.
    speechCallbacks.forEach((cb) => cb({ transcript: 'hello', isFinal: false }))
    expect(received).toEqual(['speech:hello'])

    // Switching to thread-b cancels the underlying session and suppresses late emissions.
    useShell.getState().setChatThreadId('thread-b')
    expect(cancelled).toBe(1)
    expect(guarded.status).toEqual({ type: 'ended', reason: 'cancelled' })

    speechCallbacks.forEach((cb) => cb({ transcript: 'stale partial', isFinal: false }))
    endCallbacks.forEach((cb) => cb({ transcript: 'stale final', isFinal: true }))
    expect(received).toEqual(['speech:hello'])
  })

  test('CodeStatusBar is the Code sidebar toolbar: branch, changes, Settings and Follow at sidebar size', async () => {
    useFollow.setState({
      workbenchStatus: {
        workspaceId: 'ws-1',
        branch: 'feat/terminal-ide-0.3',
        head: 'abc1234567',
        dirtyCount: 2,
        activePath: 'src/app.ts',
      },
      following: true,
      pausedReason: undefined,
      followedRuns: [],
      lastRevealError: undefined,
    })

    const root = createRootRoute({ component: CodeStatusBar })
    const router = createRouter({
      routeTree: root,
      history: createMemoryHistory({ initialEntries: ['/'] }),
    })
    const { container } = await render(<RouterProvider router={router} />)
    await act(async () => {
      await router.load()
    })
    const footer = container.querySelector('[role="toolbar"][data-slot="code-status-bar"]')
    expect(footer).not.toBeNull()
    expect(footer?.getAttribute('aria-label')).toBe('Code status')
    // Sized like the sidebar's own controls, not the old 18px strip.
    expect(footer?.className).not.toContain('h-[18px]')
    expect(footer?.querySelector('a[aria-label="Settings"]')?.className).toContain('size-8')
    // Left rail owns the persistent Terminal trigger; the toolbar does not duplicate it.
    expect(footer?.querySelector('[aria-label="Terminal"]')).toBeNull()
    expect(footer?.textContent).toContain('feat/terminal-ide-0.3')
    expect(footer?.textContent).toContain('2 changed')
    // The open file is the Editor's own tab; the narrow sidebar does not repeat it.
    expect(footer?.textContent).not.toContain('src/app.ts')
    expect(footer?.textContent).toContain('Follow on')

    const followBtn = footer?.querySelector<HTMLButtonElement>('button[aria-pressed]')
    expect(followBtn?.getAttribute('aria-pressed')).toBe('true')
    await act(async () => {
      followBtn!.click()
    })
    expect(followBtn?.getAttribute('aria-pressed')).toBe('false')
    expect(footer?.textContent).toContain('Follow paused')
  })
})
