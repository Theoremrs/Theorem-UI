import { afterEach, expect, spyOn, test } from 'bun:test'
import { act, useEffect, useState } from 'react'
import {
  AssistantRuntimeProvider,
  MessagePrimitive,
  ThreadPrimitive,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { ThreadMessageLike } from '@assistant-ui/react'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import * as esbuild from 'esbuild-wasm'
import { TheoremPartRenderers } from '@/components/chat/theorem-parts'
import * as hosted from '@/lib/blocks/hosted-app'
import * as apps from '@/lib/theorem/apps'
import { appDocumentFixture } from '../../../test/blocks/app-documents'
import {
  buttonNamed,
  cleanup,
  click,
  render,
  waitFor,
} from '../../../test/blocks/render'
import { useArtifactRuntimes } from './artifact-runtime'
import { ArtifactRuntimeHost } from './artifact-runtime-host'
import { useArtifactView } from './artifact-view'
import { notebookPart } from '@/stories/fixtures/notebook-parts'
import {
  zigzagNotebook,
  ZIGZAG_DOCUMENT,
} from '@/stories/fixtures/notebook-zigzag'

afterEach(async () => {
  await cleanup()
  useArtifactView.getState().reset()
})

const ORIGINAL = '<!doctype html><p>Original explanation</p>'
const REVISED = '<!doctype html><p>Revised explanation</p>'

function revisionPart(revision: number, content: string) {
  return {
    type: 'data' as const,
    name: 'theorem-artifact',
    data: {
      partId: `app-part-${revision}`,
      artifactId: 'answer-app',
      artifactRevision: String(revision),
      artifactKind: 'app',
      rendererId: 'theorem-app',
      contractVersion: 'theorem-artifact-v1',
      lifecycle: 'ready',
      patchSequence: revision,
      fallbackText: 'Authored explanation',
      payload: {
        documentId: 'app-document',
        revision: { position: revision },
        title: 'Authored explanation',
        content,
        language: 'html',
      },
    },
  }
}

function Message() {
  return (
    <MessagePrimitive.Root>
      <MessagePrimitive.Parts />
    </MessagePrimitive.Root>
  )
}

function Conversation({ continuation }: { continuation: string }) {
  const messages: ThreadMessageLike[] = [
    {
      id: 'original-answer',
      role: 'assistant',
      status: { type: 'complete', reason: 'stop' },
      content: [revisionPart(1, ORIGINAL)],
    },
    {
      id: 'revised-answer',
      role: 'assistant',
      status: { type: 'complete', reason: 'stop' },
      content: [revisionPart(2, REVISED), { type: 'text', text: continuation }],
    },
  ]
  const runtime = useExternalStoreRuntime({
    messages,
    convertMessage: (message: ThreadMessageLike) => message,
    isRunning: false,
    onNew: async () => {},
  })
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <TheoremPartRenderers />
      <ThreadPrimitive.Root>
        <ThreadPrimitive.Messages components={{ Message }} />
      </ThreadPrimitive.Root>
    </AssistantRuntimeProvider>
  )
}

test('an older answer opens the existing latest App without creating another mutable runtime', async () => {
  useArtifactView.getState().reset()
  const store = await appDocumentFixture()
  await store.remote(REVISED)
  const document = new apps.AppDocument('app-document', store.api, store.change)
  const originalOwner = apps.appDocumentFor
  const owner = spyOn(apps, 'appDocumentFor').mockImplementation((id) =>
    id === 'app-document' ? document : originalOwner(id),
  )
  // Use the same hosted page builder with Bun's esbuild entry, as the other
  // App component tests do; the renderer, bridge and document owner are real.
  const originalHosted = hosted.hostedAppDocument
  const compile = spyOn(hosted, 'hostedAppDocument').mockImplementation(
    (html, _esbuild, options) => originalHosted(html, esbuild, options),
  )
  let continueAnswer!: (text: string) => void
  function Page() {
    const [continuation, setContinuation] = useState('Here is the revision.')
    // The test continues the answer from outside React: the setter is handed
    // over once, after render, rather than assigned during it.
    useEffect(() => {
      continueAnswer = setContinuation
    }, [])
    return <Conversation continuation={continuation} />
  }
  const router = createRouter({
    routeTree: createRootRoute({ component: Page }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  try {
    await router.load()
    const { container } = await render(<RouterProvider router={router} />)
    const current = await waitFor(() =>
      container.querySelector<HTMLDialogElement>(
        '[data-slot="inline-artifact"][data-part-id="app-part-2"][data-current="true"]',
      ),
    )
    const previous = container.querySelector<HTMLDialogElement>(
      '[data-slot="inline-artifact"][data-part-id="app-part-1"]',
    )!
    const liveFrame = await waitFor(
      () => current.querySelector('iframe'),
      10_000,
    )
    expect(previous.querySelector('pre')?.textContent).toBe(ORIGINAL)
    expect(previous.querySelector('iframe')).toBeNull()
    expect(container.querySelectorAll('iframe')).toHaveLength(1)
    await click(buttonNamed(previous, 'Run this revision')!)
    const pinnedFrame = await waitFor(
      () => previous.querySelector('iframe'),
      10_000,
    )
    const liveControls = () =>
      [...container.querySelectorAll('button')].filter(
        (button) => button.textContent.trim() === 'Stop App',
      )

    expect(liveControls()).toHaveLength(1)
    expect(buttonNamed(current, 'Stop App')).toBeDefined()
    expect(buttonNamed(previous, 'Stop App')).toBeUndefined()
    expect(previous.querySelector('[data-slot="app-revision"]')).not.toBeNull()
    expect(previous.textContent).toContain(
      'Changes you make here are not saved',
    )
    expect(container.querySelectorAll('iframe')).toHaveLength(2)

    // A DOM-only test has no viewport layout; retain the real focus action
    // while recording the request to bring the current answer into view.
    const scroll = spyOn(current, 'scrollIntoView').mockImplementation(() => {})
    try {
      await click(buttonNamed(previous, 'Open latest')!)
      expect(scroll).toHaveBeenCalledWith({ block: 'center' })
      expect(globalThis.document.activeElement).toBe(current)
      expect(useArtifactView.getState().openId).toBeUndefined()
      expect(liveControls()).toHaveLength(1)
      expect(current.querySelector('iframe')).toBe(liveFrame)
      expect(previous.querySelector('iframe')).toBe(pinnedFrame)
      expect(container.querySelectorAll('iframe')).toHaveLength(2)

      // Updating the surrounding answer goes through the actual part
      // renderer and its key, without changing either App revision.
      await act(() =>
        continueAnswer('Here is the revision, with more explanation.'),
      )
      expect(current.isConnected).toBe(true)
      expect(current.querySelector('iframe')).toBe(liveFrame)
      expect(previous.querySelector('iframe')).toBe(pinnedFrame)
      expect(liveControls()).toHaveLength(1)
      expect(container.querySelectorAll('iframe')).toHaveLength(2)
    } finally {
      scroll.mockRestore()
    }
  } finally {
    await cleanup()
    compile.mockRestore()
    owner.mockRestore()
  }
}, 30_000)

/**
 * A working turn whose one answer is `revision` of the same App part, so a
 * later revision arrives while the answer is still being written.
 */
function Answer({ revision, running }: { revision: number; running: boolean }) {
  const messages: ThreadMessageLike[] = [
    {
      id: 'answer',
      role: 'assistant',
      status: running
        ? { type: 'running' }
        : { type: 'complete', reason: 'stop' },
      content: [
        {
          type: 'data',
          name: 'theorem-artifact',
          data: {
            // One part, written again: the answer stays where it is and its
            // revision moves.
            partId: 'answer-app',
            artifactId: 'answer-app',
            artifactRevision: String(revision),
            artifactKind: 'app',
            rendererId: 'theorem-app',
            contractVersion: 'theorem-artifact-v1',
            lifecycle: 'ready',
            patchSequence: revision,
            fallbackText: 'Authored explanation',
            payload: {
              documentId: 'answer-document',
              revision: { position: revision },
              title: 'Authored explanation',
              content: `<p>Revision ${revision}</p>`,
              language: 'html',
            },
          },
        },
      ],
    },
  ]
  const runtime = useExternalStoreRuntime({
    messages,
    convertMessage: (message: ThreadMessageLike) => message,
    isRunning: running,
    onNew: async () => {},
  })
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ArtifactRuntimeHost />
      <TheoremPartRenderers />
      <ThreadPrimitive.Root>
        <ThreadPrimitive.Messages components={{ Message }} />
      </ThreadPrimitive.Root>
    </AssistantRuntimeProvider>
  )
}

test('an App turned away with its draft does not open over the next draft', async () => {
  useArtifactView.getState().reset()
  useArtifactRuntimes.getState().reset()
  const store = await appDocumentFixture()
  await store.remote(REVISED)
  const document = new apps.AppDocument(
    'answer-document',
    store.api,
    store.change,
  )
  const originalOwner = apps.appDocumentFor
  const owner = spyOn(apps, 'appDocumentFor').mockImplementation((id) =>
    id === 'answer-document' ? document : originalOwner(id),
  )
  const originalHosted = hosted.hostedAppDocument
  const compile = spyOn(hosted, 'hostedAppDocument').mockImplementation(
    (html, _esbuild, options) => originalHosted(html, esbuild, options),
  )
  try {
    // The person closed this run's draft before its App arrived.
    useArtifactRuntimes.setState({ declinedRuns: ['answer'] })
    await render(<Answer revision={1} running />)
    await waitFor(
      () => Object.keys(useArtifactRuntimes.getState().runtimes).length > 0,
      10_000,
    )
    expect(useArtifactRuntimes.getState().expanded).toBeUndefined()
    // The run starts another App, which lifts the run's refusal.
    await act(() => useArtifactRuntimes.getState().holdDraft('next', 'answer'))
    await act(() => useArtifactRuntimes.getState().holdDraft(undefined))
    expect(useArtifactRuntimes.getState().expanded).toBeUndefined()
  } finally {
    await cleanup()
    useArtifactRuntimes.getState().reset()
    compile.mockRestore()
    owner.mockRestore()
  }
}, 30_000)

test('a later revision of the same answer does not reopen a workspace the person closed (D3, §4.1)', async () => {
  useArtifactView.getState().reset()
  const store = await appDocumentFixture()
  await store.remote(REVISED)
  const document = new apps.AppDocument(
    'answer-document',
    store.api,
    store.change,
  )
  const originalOwner = apps.appDocumentFor
  const owner = spyOn(apps, 'appDocumentFor').mockImplementation((id) =>
    id === 'answer-document' ? document : originalOwner(id),
  )
  const originalHosted = hosted.hostedAppDocument
  const compile = spyOn(hosted, 'hostedAppDocument').mockImplementation(
    (html, _esbuild, options) => originalHosted(html, esbuild, options),
  )
  try {
    const { rerender } = await render(<Answer revision={1} running />)
    // The answer arriving while the turn runs opens it, once (D3).
    const id = await waitFor(
      () => useArtifactRuntimes.getState().expanded,
      10_000,
    )
    // The person closes the workspace and goes back to the conversation.
    await act(() => useArtifactRuntimes.getState().restore())
    expect(useArtifactRuntimes.getState().expanded).toBeUndefined()
    // The turn writes the same answer again. Arrival opens a workspace for an
    // answer, not for each revision it is written in, so a revision the person
    // did not ask for does not take the workspace back (§4.1).
    await rerender(<Answer revision={2} running />)
    await waitFor(
      () =>
        useArtifactRuntimes.getState().runtimes[id]?.artifact.revision === '2',
      10_000,
    )
    expect(useArtifactRuntimes.getState().expanded).toBeUndefined()
  } finally {
    await cleanup()
    compile.mockRestore()
    owner.mockRestore()
  }
}, 30_000)

/** A reply whose answer is one notebook part, with the runtime host mounted. */
function NotebookAnswer() {
  const messages: ThreadMessageLike[] = [
    {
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
    },
  ]
  const runtime = useExternalStoreRuntime({
    messages,
    convertMessage: (message: ThreadMessageLike) => message,
    isRunning: false,
    onNew: async () => {},
  })
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ArtifactRuntimeHost />
      <TheoremPartRenderers />
      <ThreadPrimitive.Root>
        <ThreadPrimitive.Messages components={{ Message }} />
      </ThreadPrimitive.Root>
    </AssistantRuntimeProvider>
  )
}

test('a notebook in the answer is an inline view of its runtime (D7, AP-11)', async () => {
  await render(<NotebookAnswer />)
  // The answer draws a notebook bare, with no card around it. Its frame is the
  // reply's view of the runtime, so the host lays it in the reply and tells it
  // `inline` — not the panel's surface, which a view outside a context would
  // otherwise take.
  const view = await waitFor(
    () =>
      document.querySelector<HTMLElement>(
        '[data-slot="artifact-runtime-view"]',
      ),
    10_000,
  )
  expect(view.dataset.viewId).toBe('inline:zigzag-part')
  expect(
    document.querySelector('[data-slot="theorem-artifact-bare"]'),
  ).not.toBeNull()
  expect(
    useArtifactRuntimes.getState().runtimes[view.dataset.runtimeId!]?.holder,
  ).toBe('inline:zigzag-part')
}, 20_000)
