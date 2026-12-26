// The panel is the document half of assistant-ui's canvas split: its header
// says whether the turn is still writing the revision shown, and its body
// carries the writing caret until the reply that writes it finishes.
import { act } from 'react'
import { afterEach, expect, test } from 'bun:test'
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { ThreadMessageLike } from '@assistant-ui/react'
import { cleanup, render, waitFor } from '../../../test/blocks/render'
import { notebookPart } from '@/stories/fixtures/notebook-parts'
import {
  zigzagNotebook,
  ZIGZAG_DOCUMENT,
} from '@/stories/fixtures/notebook-zigzag'
import { ArtifactPanel } from './artifact-panel'
import { ArtifactRuntimeHost } from './artifact-runtime-host'
import { useArtifactView } from './artifact-view'
import { useXanaduDock } from '@/lib/theorem/xanadu-dock'

afterEach(async () => {
  await cleanup()
  useArtifactView.getState().reset()
  useXanaduDock.getState().reset()
})

function draft(revision: number, running = false): ThreadMessageLike {
  return {
    id: `draft-${revision}`,
    role: 'assistant',
    status: running
      ? { type: 'running' }
      : { type: 'complete', reason: 'stop' },
    content: [
      {
        type: 'data',
        name: 'theorem-artifact',
        data: {
          artifactId: 'notes',
          artifactRevision: String(revision),
          artifactKind: 'document',
          rendererId: 'theorem-document',
          patchSequence: revision,
          lifecycle: 'ready',
          payload: {
            title: 'Field notes',
            content: `# Draft ${revision}`,
            language: 'markdown',
          },
        },
      },
    ],
  }
}

function Panel({
  messages,
  isRunning,
}: {
  messages: ThreadMessageLike[]
  isRunning: boolean
}) {
  const runtime = useExternalStoreRuntime({
    messages,
    isRunning,
    onNew: async () => {},
    convertMessage: (item: ThreadMessageLike) => item,
  })
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ArtifactPanel artifactId="notes" onClose={() => {}} />
    </AssistantRuntimeProvider>
  )
}

const header = (root: ParentNode) =>
  root.querySelector('[data-slot="canvas-split-header"]')?.textContent ?? ''
const caret = (root: ParentNode) =>
  root.querySelector('[data-slot="canvas-split-body"] > span[aria-hidden]')

test('the revision the turn is writing reads editing, with the caret, until its reply finishes', async () => {
  const { container, rerender } = await render(
    <Panel messages={[draft(1, true)]} isRunning />,
  )
  await waitFor(() => container.querySelector('h1'))
  expect(
    container.querySelector('[data-slot="canvas-split-document"]'),
  ).not.toBeNull()
  expect(header(container)).toContain('Field notes')
  expect(header(container)).toContain('v1')
  expect(header(container)).toContain('editing')
  expect(caret(container)).not.toBeNull()

  await rerender(<Panel messages={[draft(1)]} isRunning={false} />)
  await waitFor(() => header(container).includes('saved'))
  expect(header(container)).not.toContain('editing')
  expect(caret(container)).toBeNull()
})

test('an older revision reads saved while the turn writes the newest', async () => {
  const { container } = await render(
    <Panel messages={[draft(1), draft(2, true)]} isRunning />,
  )
  await waitFor(() => header(container).includes('v2 of 2'))
  expect(header(container)).toContain('editing')
  await act(async () => useArtifactView.getState().select('notes', '1'))
  await waitFor(() => header(container).includes('v1 of 2'))
  expect(header(container)).toContain('saved')
  expect(caret(container)).toBeNull()
})

test('the header keeps one Copy, the one that reports a failed copy in place', async () => {
  const { container } = await render(
    <Panel messages={[draft(1)]} isRunning={false} />,
  )
  await waitFor(() => container.querySelector('h1'))
  const copies = container.querySelectorAll(
    '[data-slot="canvas-split-header"] [aria-label^="Copy"]',
  )
  expect(copies).toHaveLength(1)
  expect(
    container.querySelector(
      '[data-slot="canvas-split-header"] [aria-label="Close the canvas"]',
    ),
  ).not.toBeNull()
})

/** The panel beside a reply that carries a hosted notebook. */
function NotebookPanel({ messages }: { messages: ThreadMessageLike[] }) {
  const runtime = useExternalStoreRuntime({
    messages,
    isRunning: false,
    onNew: async () => {},
    convertMessage: (item: ThreadMessageLike) => item,
  })
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ArtifactRuntimeHost />
      <ArtifactPanel artifactId="artifact:zigzag-notebook" onClose={() => {}} />
    </AssistantRuntimeProvider>
  )
}

test('a hosted notebook fills the panel, as a hosted App does (D7, AP-11)', async () => {
  // A notebook has no live session, and its view is still the runtime's
  // rectangle: read as a session, this panel gave the slot no height, and the
  // host had nowhere to lay the frame.
  const notebook: ThreadMessageLike = {
    id: 'notebook-answer',
    role: 'assistant',
    status: { type: 'complete', reason: 'stop' },
    content: [
      {
        type: 'data',
        name: 'theorem-artifact',
        data: {
          ...notebookPart(ZIGZAG_DOCUMENT, zigzagNotebook),
          partId: 'zigzag-part',
        },
      },
    ],
  }
  const { container } = await render(<NotebookPanel messages={[notebook]} />)
  const body = await waitFor(
    () => container.querySelector('[data-slot="canvas-split-body"]'),
    10_000,
  )
  expect(body.className).toContain('flex-1')
  const view = await waitFor(
    () =>
      container.querySelector<HTMLElement>(
        '[data-slot="artifact-runtime-view"]',
      ),
    10_000,
  )
  expect(view.className).toContain('flex-1')
  expect(view.dataset.viewId?.startsWith('docked:')).toBe(true)
}, 20_000)

test('docked ArtifactPanel renders workspace attention mode switcher and forwards mode changes to useXanaduDock (Spec §3.3)', async () => {
  const modeCalls: Array<{ mode: string; viewId?: string }> = []
  useXanaduDock.setState({
    dock: {
      openDiscussionBeside: () => {},
      closeDiscussion: () => {},
      setAttentionMode: (mode, viewId) => {
        modeCalls.push({ mode, viewId })
      },
    },
  })
  function DockedPanel() {
    const runtime = useExternalStoreRuntime({
      messages: [draft(1)],
      isRunning: false,
      onNew: async () => {},
      convertMessage: (item: ThreadMessageLike) => item,
    })
    return (
      <AssistantRuntimeProvider runtime={runtime}>
        <ArtifactPanel artifactId="notes" viewId="view-notes" keepable onClose={() => {}} />
      </AssistantRuntimeProvider>
    )
  }
  const { container } = await render(<DockedPanel />)
  const switcher = await waitFor(() =>
    container.querySelector('[data-slot="workspace-attention-mode"]'),
  )
  for (const mode of [
    'conversation_led',
    'balanced',
    'instrument_led',
    'compare',
  ]) {
    expect(
      switcher.querySelector(`[data-attention-mode="${mode}"]`),
    ).not.toBeNull()
  }
  const instrumentBtn = switcher.querySelector<HTMLButtonElement>(
    '[data-attention-mode="instrument_led"]',
  )!
  await act(async () => {
    instrumentBtn.click()
  })
  expect(useXanaduDock.getState().attentionMode).toBe('instrument_led')
  expect(modeCalls).toEqual([{ mode: 'instrument_led', viewId: 'view-notes' }])
})

test('inTabBar mode omits inner headers and portals a single flat toolbar onto the existing Dockview tab line', async () => {
  const tabSlot = document.createElement('div')
  document.body.appendChild(tabSlot)
  try {
    function TabbedPanel() {
      const runtime = useExternalStoreRuntime({
        messages: [draft(1), draft(2)],
        isRunning: false,
        onNew: async () => {},
        convertMessage: (item: ThreadMessageLike) => item,
      })
      return (
        <AssistantRuntimeProvider runtime={runtime}>
          <ArtifactPanel
            artifactId="notes"
            viewId="view-tabbed"
            keepable
            inTabBar
            tabToolbarHost={tabSlot}
            onOpenBeside={() => {}}
            onExpandedChange={() => {}}
            onClose={() => {}}
          />
        </AssistantRuntimeProvider>
      )
    }
    const { container } = await render(<TabbedPanel />)
    await waitFor(() => container.querySelector('h1'))
    // Zero inner CanvasSplitHeader or sub-bars inside the panel body — only 1 layer of nesting
    expect(
      container.querySelector('[data-slot="canvas-split-header"]'),
    ).toBeNull()
    // Toolbar is portaled directly onto the existing tab line slot
    const toolbar = tabSlot.querySelector('[data-slot="artifact-tab-toolbar"]')
    expect(toolbar).not.toBeNull()
    expect(toolbar!.textContent).toContain('v2/2')
    expect(
      toolbar!.querySelector('[data-slot="workspace-attention-mode"]'),
    ).not.toBeNull()
    expect(
      toolbar!.querySelector('[aria-label="Keep open in other chats"]'),
    ).not.toBeNull()
    expect(toolbar!.querySelector('[aria-label="Expand"]')).not.toBeNull()
    expect(
      toolbar!.querySelector('[aria-label="More artifact actions"]'),
    ).not.toBeNull()
    // Secondary actions collapse into the single `...` overflow menu so Split panes never clip
    expect(
      toolbar!.querySelector('[aria-label^="Download"]'),
    ).toBeNull()
    // No duplicate Close button on the toolbar since the Dockview tab owns Close
    expect(
      toolbar!.querySelector('[aria-label="Close the canvas"]'),
    ).toBeNull()
  } finally {
    tabSlot.remove()
  }
})
