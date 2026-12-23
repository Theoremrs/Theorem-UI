import { afterEach, expect, spyOn, test } from 'bun:test'
import { act, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { useAppearance } from '@/lib/appearance'
import {
  buttonNamed,
  cleanup,
  click,
  render,
  waitFor,
} from '../../../test/blocks/render'
import {
  askAbout,
  useComposerReferences,
} from '@/components/chat/composer-references'
import { WorkspaceSurface } from '@/components/shell/workspace-surface'
import { pinnedAppReference } from '@/lib/theorem/app-references'
import type { TheoremArtifact } from './artifact-model'
import { useArtifactRuntimes, takeWorkspaceOnArrival } from './artifact-runtime'
import type { RuntimeRecord, RuntimeSurface } from './artifact-runtime'
import {
  ArtifactRuntimeHost,
  HostedArtifact,
  mountRuntimes,
  presentationModeOf,
  runtimeElement,
  RuntimeSurfaceContext,
  visibleArea,
} from './artifact-runtime-host'
import type { RuntimePresentation } from './artifact-runtime-host'

let startups = 0
let stops = 0
/** What each runtime's renderer was last told about where it is shown. */
const seen = new Map<string, RuntimePresentation | undefined>()
/** What each runtime's renderer was last told it runs. */
const ran = new Map<string, TheoremArtifact>()
function CounterRuntime({
  runtime,
  artifact,
  presentation,
}: {
  runtime: RuntimeRecord
  artifact: TheoremArtifact
  presentation?: RuntimePresentation
}) {
  seen.set(runtime.id, presentation)
  ran.set(runtime.id, artifact)
  const [count, setCount] = useState(0)
  useEffect(() => {
    startups++
    return () => {
      stops++
    }
  }, [])
  return (
    <div data-testid="runtime" data-for={runtime.id}>
      <button onClick={() => setCount((n) => n + 1)}>Count {count}</button>
      <button
        onClick={() =>
          askAbout(
            pinnedAppReference({
              documentId: runtime.documentId,
              title: runtime.title,
              position: '1',
            }),
          )
        }
      >
        Ask
      </button>
      <iframe title="Counter frame" />
    </div>
  )
}
function SharedView({
  runtime,
  viewId,
}: {
  runtime: RuntimeRecord
  viewId: string
}) {
  return (
    <p data-testid="shared-view">
      {runtime.title} in {viewId.split(':')[0]}
    </p>
  )
}
mountRuntimes({
  'test-counter': { Runtime: CounterRuntime },
  'test-shared': { Runtime: () => null, shared: { View: SharedView } },
})

const artifact = (extra: Partial<TheoremArtifact> = {}): TheoremArtifact => ({
  partId: 'part-1',
  artifactId: 'counter',
  revision: '1',
  kind: 'app',
  rendererId: 'theorem-app',
  contractVersion: '1',
  lifecycle: 'ready',
  patchSequence: 1,
  title: 'Counter',
  content: '',
  language: undefined,
  fallbackText: 'Counter',
  payloadRef: undefined,
  runId: undefined,
  sourceTool: undefined,
  documentId: 'counter-doc',
  documentPosition: 1,
  ...extra,
})

function View({
  surface,
  renderer = 'test-counter',
  part,
}: {
  surface: RuntimeSurface
  renderer?: string
  part?: Partial<TheoremArtifact>
}) {
  return (
    <RuntimeSurfaceContext value={surface}>
      <HostedArtifact
        artifact={artifact(part)}
        documentId="counter-doc"
        renderer={renderer}
      />
    </RuntimeSurfaceContext>
  )
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <>
      <ArtifactRuntimeHost />
      {children}
    </>
  )
}

/**
 * The shell's workspace column (chat-shell): the region a focused artifact owns,
 * where the answer and the composer are drawn.
 */
function Workspace({ children }: { children?: ReactNode }) {
  return (
    <div data-workspace-area="">
      <WorkspaceSurface />
      {children}
    </div>
  )
}

const focusedView = () =>
  document.querySelector<HTMLElement>('[data-slot="artifact-runtime-focused"]')

/** Opens the runtime its view holds as the focused workspace. */
const openWorkspace = async (viewId?: string) => {
  const state = useArtifactRuntimes.getState()
  const holder = viewId ?? Object.values(state.runtimes)[0]?.holder
  await act(() => useArtifactRuntimes.getState().expand(holder!))
  return waitFor(focusedView)
}

afterEach(async () => {
  await cleanup()
  useComposerReferences.getState().take()
  useArtifactRuntimes.getState().reset()
  startups = 0
  stops = 0
  seen.clear()
  ran.clear()
})

const frame = () =>
  document.querySelector<HTMLIFrameElement>('iframe[title="Counter frame"]')

test('a runtime starts once and keeps its element, state and identity as views attach, move and close (AR-08, AR-12)', async () => {
  const { rerender } = await render(
    <Shell>
      <View surface="inline" />
    </Shell>,
  )
  const iframe = await waitFor(frame)
  const element = iframe.closest<HTMLElement>('[data-slot="artifact-runtime"]')!
  const parent = element.parentNode
  const runtimeId = element.dataset.runtimeId
  await click(buttonNamed(document.body, 'Count 0')!)

  // A docked view arrives: passive, with the three choices.
  await rerender(
    <Shell>
      <View surface="inline" />
      <View surface="docked" />
    </Shell>,
  )
  const passive = await waitFor(() =>
    document.querySelector('[data-slot="artifact-runtime-passive"]'),
  )
  expect(passive.textContent).toContain('Running in its answer')
  expect(buttonNamed(passive, 'Move here')).toBeDefined()
  expect(buttonNamed(passive, 'Start a separate copy')).toBeDefined()

  await click(buttonNamed(passive, 'Move here')!)
  const docked = document.querySelector<HTMLElement>(
    '[data-slot="artifact-runtime-view"][data-interactive]',
  )!
  expect(docked.dataset.viewId).toStartWith('docked:')
  // The inline view is passive now, and says where the runtime went.
  expect(
    document.querySelector('[data-slot="artifact-runtime-passive"]')
      ?.textContent,
  ).toContain('Running in a panel')

  // Closing the docked view returns the runtime to the answer; nothing stopped.
  await rerender(
    <Shell>
      <View surface="inline" />
    </Shell>,
  )
  // And closing the answer too keeps it running, hidden.
  await rerender(<Shell>{null}</Shell>)
  await act(() => new Promise((resolve) => setTimeout(resolve, 30)))
  expect(element.dataset.visible).toBe('false')
  await rerender(
    <Shell>
      <View surface="docked" />
    </Shell>,
  )
  expect(startups).toBe(1)
  expect(stops).toBe(0)
  expect(frame()).toBe(iframe)
  expect(iframe.closest('[data-slot="artifact-runtime"]')).toBe(element)
  expect(element.parentNode).toBe(parent)
  expect(element.dataset.runtimeId).toBe(runtimeId)
  expect(buttonNamed(document.body, 'Count 1')).toBeDefined()
})

test('a separate copy starts its own runtime with lineage; the original keeps its state', async () => {
  await render(
    <Shell>
      <View surface="inline" />
      <View surface="docked" />
    </Shell>,
  )
  await waitFor(frame)
  await click(buttonNamed(document.body, 'Count 0')!)
  const passive = await waitFor(() =>
    document.querySelector('[data-slot="artifact-runtime-passive"]'),
  )
  await click(buttonNamed(passive, 'Start a separate copy')!)
  await waitFor(() => document.querySelectorAll('iframe').length === 2)
  expect(startups).toBe(2)
  const runtimes = Object.values(useArtifactRuntimes.getState().runtimes)
  const copy = runtimes.find((one) => !one.primary)!
  const original = runtimes.find((one) => one.primary)!
  expect(copy.lineage?.from).toBe(original.id)
  expect(runtimeElement(original.id)?.textContent).toContain('Count 1')
  expect(runtimeElement(copy.id)?.textContent).toContain('Count 0')
  // Each view says what it shows.
  expect(document.body.textContent).toContain('Separate copy, started from')
})

test('a renderer that implements shared interactive views draws one in every view', async () => {
  await render(
    <Shell>
      <View surface="inline" renderer="test-shared" />
      <View surface="docked" renderer="test-shared" />
    </Shell>,
  )
  const views = await waitFor(() => {
    const found = document.querySelectorAll('[data-testid="shared-view"]')
    return found.length === 2 && found
  })
  expect([...views].map((one) => one.textContent)).toEqual([
    'Counter in inline',
    'Counter in docked',
  ])
  expect(
    document.querySelector('[data-slot="artifact-runtime-passive"]'),
  ).toBeNull()
})

test('the host lays the runtime over its holder’s slot, clipped to what can be seen, and hides it with the slot', async () => {
  const rects = new Map<string, DOMRect>()
  const rect = spyOn(
    Element.prototype,
    'getBoundingClientRect',
  ).mockImplementation(function (this: HTMLElement) {
    return rects.get(this.dataset.slot ?? '') ?? new DOMRect(0, 0, 0, 0)
  })
  try {
    rects.set('artifact-runtime-slot', new DOMRect(40, 600, 300, 400))
    rects.set('scroller', new DOMRect(0, 0, 1024, 2000))
    await render(
      <Shell>
        <div data-slot="scroller" style={{ overflowY: 'auto' }}>
          <View surface="docked" />
        </div>
      </Shell>,
    )
    const element = await waitFor(() =>
      document.querySelector<HTMLElement>(
        '[data-slot="artifact-runtime"][data-visible="true"]',
      ),
    )
    expect(element.style.transform).toBe('translate(40px, 600px)')
    expect(element.style.width).toBe('300px')
    expect(element.style.height).toBe('400px')
    // The window is 768 high: the part of the slot below it is clipped.
    expect(element.style.clipPath).toBe(
      `inset(0px 0px ${600 + 400 - window.innerHeight}px 0px)`,
    )
    // The slot leaves the screen: the runtime is hidden, not stopped.
    rects.set('artifact-runtime-slot', new DOMRect(0, 0, 0, 0))
    await waitFor(() => element.dataset.visible === 'false')
    expect(element.inert).toBe(true)
    expect(startups).toBe(1)
    expect(stops).toBe(0)
  } finally {
    rect.mockRestore()
  }
})

test('what covers the scrolling content clips the runtime under it', () => {
  const scroller = document.createElement('div')
  const slot = document.createElement('div')
  const composer = document.createElement('div')
  composer.dataset.runtimeOccluder = ''
  scroller.append(slot, composer)
  document.body.append(scroller)
  const rect = spyOn(
    Element.prototype,
    'getBoundingClientRect',
  ).mockImplementation(function (this: HTMLElement) {
    return this === scroller
      ? new DOMRect(0, 0, 800, 700)
      : this === composer
        ? new DOMRect(0, 560, 800, 140)
        : new DOMRect(0, 0, 0, 0)
  })
  try {
    const visible = visibleArea(
      slot,
      { left: 20, top: 300, right: 620, bottom: 900 },
      [scroller],
    )
    expect(visible).toEqual({ left: 20, top: 300, right: 620, bottom: 560 })
  } finally {
    rect.mockRestore()
    scroller.remove()
  }
})

test('a focused App is the workspace itself, not a card over the stage (D3, AP-02)', async () => {
  const sizing = spyOn(
    Element.prototype,
    'getBoundingClientRect',
  ).mockImplementation(function (this: HTMLElement) {
    // The column the composer leaves: the scene is 1000 wide and ends at 560,
    // where the composer's card stands.
    if (this.hasAttribute('data-workspace-surface'))
      return new DOMRect(0, 0, 1000, 560)
    if (this.closest('[data-appearance-part="composer"]'))
      return new DOMRect(300, 560, 400, 140)
    if (this.dataset.slot === 'artifact-runtime-slot')
      return new DOMRect(0, 0, 1000, 560)
    return new DOMRect(0, 0, 0, 0)
  })
  try {
    await render(
      <Shell>
        <Workspace>
          <View surface="docked" />
          <div data-appearance-part="composer" />
        </Workspace>
      </Shell>,
    )
    const element = await waitFor(() =>
      document.querySelector<HTMLElement>(
        '[data-slot="artifact-runtime"][data-visible="true"]',
      ),
    )
    const focused = await openWorkspace()
    const surface = document.querySelector<HTMLElement>(
      '[data-workspace-surface]',
    )!
    // The scene is drawn where the workspace is, not in the stage's own card.
    expect(focused.parentElement).toBe(surface)
    expect(
      document.querySelector('dialog[data-runtime-stage]')!.contains(focused),
    ).toBe(false)
    // No title bar, and no status row at rest: the App has the rectangle.
    expect(focused.querySelector('h2')).toBeNull()
    expect(
      focused.querySelector('[data-slot="artifact-runtime-status"]'),
    ).toBeNull()
    // The frame fills it edge to edge, down to where the composer stands.
    await waitFor(() => element.style.height === '560px')
    expect(element.style.transform).toBe('translate(0px, 0px)')
    expect(element.style.width).toBe('1000px')
    // Emptying the room hides the runtime instead of stopping it.
    expect(element.dataset.visible).toBe('true')
    expect(startups).toBe(1)
  } finally {
    sizing.mockRestore()
  }
})

test('asking about the focused App asks without leaving the workspace (D3, AP-09)', async () => {
  await render(
    <Shell>
      <Workspace>
        <View surface="inline" />
      </Workspace>
    </Shell>,
  )
  await waitFor(frame)
  const id = await waitFor(
    () => Object.values(useArtifactRuntimes.getState().runtimes)[0]?.id,
  )
  await openWorkspace()
  await click(buttonNamed(document.body, 'Ask')!)
  // The question is recorded, and the scene the person is working in stays.
  expect(useComposerReferences.getState().references).toHaveLength(1)
  expect(useArtifactRuntimes.getState().expanded).toBe(id)
  expect(useArtifactRuntimes.getState().runtimes[id]!.holder).toBe(
    `expanded:${id}`,
  )
  expect(focusedView()).not.toBeNull()
  expect(startups).toBe(1)
})

test('Escape closes a panel of the scene first, and the workspace after it (D3, AP-12)', async () => {
  await render(
    <Shell>
      <Workspace>
        <View surface="inline" />
      </Workspace>
    </Shell>,
  )
  await waitFor(frame)
  await openWorkspace()
  const escape = (on: EventTarget) =>
    act(async () => {
      on.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Escape',
          bubbles: true,
          cancelable: true,
        }),
      )
    })
  // A menu or panel the scene opened handles Escape itself, as the menu
  // primitive does: the workspace is not what closes.
  const panel = document.createElement('div')
  panel.tabIndex = 0
  panel.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    panel.dataset.closed = 'true'
  })
  document.querySelector('[data-runtime-stage]')!.append(panel)
  await escape(panel)
  expect(panel.dataset.closed).toBe('true')
  expect(useArtifactRuntimes.getState().expanded).toBeDefined()
  panel.remove()
  // Escape that ends an IME's composition is the composition's, not the
  // workspace's: a person typing in another script keeps their scene.
  await act(async () => {
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
        isComposing: true,
      }),
    )
  })
  expect(useArtifactRuntimes.getState().expanded).toBeDefined()
  // Nothing local consumed it: the workspace goes, as the shell's own policy
  // says, not by a modal dialog's default.
  await escape(document.body)
  expect(useArtifactRuntimes.getState().expanded).toBeUndefined()
  expect(focusedView()).toBeNull()
  // And with no workspace open, Escape is not the host's to spend.
  await escape(document.body)
  expect(useArtifactRuntimes.getState().runtimes).not.toEqual({})
})

test('showing the conversation returns to the view and the control it covered (D3, AP-12)', async () => {
  const { container } = await render(
    <Shell>
      <Workspace>
        <View surface="inline" />
        <button type="button">Article</button>
      </Workspace>
    </Shell>,
  )
  await waitFor(frame)
  const article = buttonNamed(container, 'Article')!
  await act(async () => article.focus())
  await openWorkspace()
  const show = await waitFor(() =>
    buttonNamed(document.body, 'Show conversation'),
  )
  // Focus was on what the scene covered, so it moves to the scene's own visible
  // control (WCAG 2.4.11), and the covered answer is still mounted.
  expect(document.activeElement).toBe(show)
  expect(buttonNamed(container, 'Article')).toBe(article)
  await click(show)
  expect(useArtifactRuntimes.getState().expanded).toBeUndefined()
  await waitFor(() => document.activeElement === article)
  expect(
    Object.values(useArtifactRuntimes.getState().runtimes)[0]?.holder,
  ).toBe('inline:part-1')
  expect(startups).toBe(1)
})

test('a workspace opening under the person leaves the composer where they type (D3, WCAG 2.4.11)', async () => {
  const { container } = await render(
    <Shell>
      <Workspace>
        <View surface="inline" />
        <div data-appearance-part="composer" data-runtime-exclusion="">
          <textarea aria-label="Message input" />
        </div>
      </Workspace>
    </Shell>,
  )
  await waitFor(frame)
  const input = container.querySelector('textarea')!
  await act(async () => input.focus())
  await openWorkspace()
  // The composer is not the scene's to take: an answer arriving, or the person
  // asking for the workspace, does not move them out of what they are writing.
  expect(document.activeElement).toBe(input)
})

test('a workspace closing under the person leaves the composer where they type (D3, AC-05)', async () => {
  const { container } = await render(
    <Shell>
      <Workspace>
        <View surface="inline" />
        <button type="button">Article</button>
        <div data-appearance-part="composer" data-runtime-exclusion="">
          <textarea aria-label="Message input" />
        </div>
      </Workspace>
    </Shell>,
  )
  await waitFor(frame)
  const article = buttonNamed(container, 'Article')!
  await act(async () => article.focus())
  await openWorkspace()
  const show = await waitFor(() =>
    buttonNamed(document.body, 'Show conversation'),
  )
  expect(document.activeElement).toBe(show)
  // The person moves to the composer to write about what they are looking at,
  // and the scene gives the conversation back with them there (Escape, or the
  // host's own restore): the draft keeps the place, not the answer behind it.
  const input = container.querySelector('textarea')!
  await act(async () => input.focus())
  await act(async () => useArtifactRuntimes.getState().restore())
  await waitFor(() => focusedView() === null)
  expect(document.activeElement).toBe(input)
  expect(buttonNamed(container, 'Article')).toBe(article)
})

test('the same runtime, frame and state survive inline → panel → focused → inline (AP-03)', async () => {
  const { rerender } = await render(
    <Shell>
      <Workspace>
        <View surface="inline" />
      </Workspace>
    </Shell>,
  )
  const iframe = await waitFor(frame)
  const element = iframe.closest<HTMLElement>('[data-slot="artifact-runtime"]')!
  const parent = element.parentNode
  const id = element.dataset.runtimeId
  // Execution is paused mid-way (a counted tap): the surface moves, the state
  // does not restart.
  await click(buttonNamed(document.body, 'Count 0')!)
  await rerender(
    <Shell>
      <Workspace>
        <View surface="inline" />
        <View surface="docked" />
      </Workspace>
    </Shell>,
  )
  const passive = await waitFor(() =>
    document.querySelector('[data-slot="artifact-runtime-passive"]'),
  )
  await click(buttonNamed(passive, 'Move here')!)
  const docked = await waitFor(() =>
    document.querySelector<HTMLElement>(
      '[data-slot="artifact-runtime-view"][data-interactive]',
    ),
  )
  await openWorkspace(docked.dataset.viewId)
  await click(buttonNamed(document.body, 'Show conversation')!)
  await rerender(
    <Shell>
      <Workspace>
        <View surface="inline" />
      </Workspace>
    </Shell>,
  )
  await waitFor(() =>
    document.querySelector<HTMLElement>(
      '[data-slot="artifact-runtime-view"][data-interactive]',
    ),
  )
  expect(startups).toBe(1)
  expect(stops).toBe(0)
  expect(frame()).toBe(iframe)
  expect(element.parentNode).toBe(parent)
  expect(element.dataset.runtimeId).toBe(id)
  expect(buttonNamed(document.body, 'Count 1')).toBeDefined()
})

test('a new main answer takes the workspace only while the person follows the agent (D3)', async () => {
  await render(
    <Shell>
      <Workspace>
        <View surface="inline" />
      </Workspace>
    </Shell>,
  )
  await waitFor(frame)
  const id = await waitFor(
    () => Object.values(useArtifactRuntimes.getState().runtimes)[0]?.id,
  )
  // Follow paused: an answer that arrives stays where it is, so nothing takes
  // the workspace from what the person is doing.
  await act(async () => takeWorkspaceOnArrival('inline:part-1', false))
  expect(useArtifactRuntimes.getState().expanded).toBeUndefined()
  // Follow on: the answer's App is what they asked for, and it opens.
  await act(async () => takeWorkspaceOnArrival('inline:part-1', true))
  expect(useArtifactRuntimes.getState().expanded).toBe(id)
  // It opened once: a scene the person closed stays closed.
  await act(async () => useArtifactRuntimes.getState().restore())
  expect(useArtifactRuntimes.getState().expanded).toBeUndefined()
})

test('a runtime is told the revision its view attached, and follows the newest one (AP-03)', async () => {
  const { rerender } = await render(
    <Shell>
      <View surface="inline" part={{ partId: 'part-4', documentPosition: 4 }} />
    </Shell>,
  )
  const iframe = await waitFor(frame)
  const id = iframe.closest<HTMLElement>('[data-slot="artifact-runtime"]')!
    .dataset.runtimeId!
  // The renderer draws what it was given: the part's own identity, not the
  // document's newest revision resolved a second time.
  await waitFor(() => ran.get(id)?.partId === 'part-4')
  expect(ran.get(id)?.documentPosition).toBe(4)
  // A newer revision of the same document keeps the one runtime and tells it
  // what runs now.
  await rerender(
    <Shell>
      <View surface="inline" part={{ partId: 'part-5', documentPosition: 5 }} />
    </Shell>,
  )
  await waitFor(() => ran.get(id)?.partId === 'part-5')
  expect(
    iframe
      .closest('[data-slot="artifact-runtime"]')
      ?.getAttribute('data-runtime-id'),
  ).toBe(id)
  expect(startups).toBe(1)
})

test('a view drawing the same artifact again leaves the store and the runtime alone (S5)', async () => {
  const { rerender } = await render(
    <Shell>
      <View surface="inline" />
    </Shell>,
  )
  const iframe = await waitFor(frame)
  const id = iframe.closest<HTMLElement>('[data-slot="artifact-runtime"]')!
    .dataset.runtimeId!
  const record = useArtifactRuntimes.getState().runtimes[id]
  const writes: Array<unknown> = []
  const unsubscribe = useArtifactRuntimes.subscribe((state, before) => {
    if (state.runtimes !== before.runtimes) writes.push(state.runtimes)
  })
  try {
    // A streaming reply re-renders its parts, and a part builds its artifact
    // again from the same values each time (`readArtifact`): the view is the
    // same view of the same revision, so nothing here is news to the runtime.
    await rerender(
      <Shell>
        <View surface="inline" />
      </Shell>,
    )
    await rerender(
      <Shell>
        <View surface="inline" />
      </Shell>,
    )
    expect(writes).toHaveLength(0)
    // The runtime's record is the one it had: the renderer draws the revision
    // it was given, not a copy of it per draw of the reply.
    expect(useArtifactRuntimes.getState().runtimes[id]).toBe(record)
    expect(ran.get(id)).toBe(record?.artifact)
  } finally {
    unsubscribe()
  }
})

test('each surface a view is drawn on has one wire mode (D1)', () => {
  expect(
    (['inline', 'docked', 'expanded', 'cabinet'] as const).map(
      presentationModeOf,
    ),
  ).toEqual(['inline', 'panel', 'expanded', 'inline'])
})

test('a hosted runtime is told where its holder shows it: the mode and the holder’s slot (AP-04, D1)', async () => {
  const { rerender } = await render(
    <Shell>
      <Workspace>
        <View surface="inline" />
      </Workspace>
    </Shell>,
  )
  const iframe = await waitFor(frame)
  const id = iframe.closest<HTMLElement>('[data-slot="artifact-runtime"]')!
    .dataset.runtimeId!
  const slot = (within: ParentNode = document) =>
    within.querySelector<HTMLElement>('[data-slot="artifact-runtime-slot"]')
  // The answer's own slot is what the frame fills, and the wire says inline.
  await waitFor(() => seen.get(id)?.room === slot())
  expect(seen.get(id)).toEqual({ mode: 'inline', room: slot(), fill: false })

  // The dock takes the runtime: the panel's slot decides, and the frame is told
  // it is in a panel.
  await rerender(
    <Shell>
      <Workspace>
        <View surface="inline" />
        <View surface="docked" />
      </Workspace>
    </Shell>,
  )
  const passive = await waitFor(() =>
    document.querySelector('[data-slot="artifact-runtime-passive"]'),
  )
  await click(buttonNamed(passive, 'Move here')!)
  const interactive = () =>
    document.querySelector<HTMLElement>(
      '[data-slot="artifact-runtime-view"][data-interactive]',
    )
  await waitFor(() => seen.get(id)?.room === slot(interactive()!))
  expect(seen.get(id)).toEqual({
    mode: 'panel',
    room: slot(interactive()!),
    fill: true,
  })

  // The focused workspace: the host's own view holds it, as the expanded mode.
  const holder = useArtifactRuntimes.getState().runtimes[id]!.holder!
  const expanded = await openWorkspace(holder)
  await waitFor(() => seen.get(id)?.room === slot(expanded))
  expect(seen.get(id)).toEqual({
    mode: 'expanded',
    room: slot(expanded),
    fill: true,
  })
})

test('the focused workspace publishes the width its own control takes (B2, D2)', async () => {
  const rects = spyOn(
    Element.prototype,
    'getBoundingClientRect',
  ).mockImplementation(function (this: HTMLElement) {
    if (this.dataset.slot === 'artifact-runtime-chrome')
      return new DOMRect(0, 0, 148, 36)
    if (this.dataset.slot === 'artifact-runtime-slot')
      return new DOMRect(0, 0, 1000, 560)
    if (this.hasAttribute('data-workspace-surface'))
      return new DOMRect(0, 0, 1000, 560)
    return new DOMRect(0, 0, 0, 0)
  })
  try {
    await render(
      <Shell>
        <Workspace>
          <View surface="inline" />
        </Workspace>
      </Shell>,
    )
    await waitFor(frame)
    await openWorkspace()
    const stage = document.querySelector<HTMLElement>(
      'dialog[data-runtime-stage]',
    )!
    // The App's own chrome over the same scene reads this to start after the
    // host's control instead of under it.
    expect(
      stage.style.getPropertyValue('--artifact-host-chrome-inline-size'),
    ).toBe('148px')
    // The workspace closes, and the corner it kept goes with it.
    await act(() => useArtifactRuntimes.getState().restore())
    expect(
      stage.style.getPropertyValue('--artifact-host-chrome-inline-size'),
    ).toBe('')
  } finally {
    rects.mockRestore()
  }
})

test('an App that never asks where the overlays are is kept clear of them, without starting again (N-07)', async () => {
  const rects = spyOn(
    Element.prototype,
    'getBoundingClientRect',
  ).mockImplementation(function (this: HTMLElement) {
    if (this.dataset.testid === 'sidebar') return new DOMRect(0, 0, 232, 560)
    if (this.dataset.testid === 'composer')
      return new DOMRect(300, 440, 400, 100)
    if (
      this.parentElement?.dataset.slot === 'artifact-runtime-chrome' &&
      this.hasAttribute('data-runtime-exclusion')
    )
      return new DOMRect(240, 8, 148, 36)
    if (
      this.dataset.slot === 'artifact-runtime-focused' ||
      this.dataset.slot === 'artifact-runtime-slot' ||
      this.hasAttribute('data-workspace-surface')
    )
      return new DOMRect(0, 0, 1000, 560)
    return new DOMRect(0, 0, 0, 0)
  })
  try {
    await render(
      <Shell>
        <div data-runtime-exclusion="" data-testid="sidebar" />
        <div data-runtime-exclusion="" data-testid="composer" />
        <Workspace>
          <View surface="inline" />
        </Workspace>
      </Shell>,
    )
    const iframe = await waitFor(frame)
    const runtime = iframe.closest<HTMLElement>(
      '[data-slot="artifact-runtime"]',
    )!
    await click(buttonNamed(runtime, 'Count 0')!)
    await openWorkspace()
    const section = () =>
      document.querySelector<HTMLElement>(
        '[data-slot="artifact-runtime-focused"]',
      )!
    const before = startups
    // A frame that says nothing of where it is takes the whole stage.
    expect(section().style.padding).toBe('')

    iframe.dataset.hostGeometry = 'unread'
    // Beside the sidebar, below the control's row, above the composer.
    await waitFor(() => section().style.padding === '44px 0px 120px 240px')
    expect(
      runtime.style.getPropertyValue('--artifact-host-chrome-inline-size'),
    ).toBe('0px')

    // It asks: the whole stage is its own again.
    iframe.dataset.hostGeometry = 'read'
    await waitFor(() => section().style.padding === '')
    expect(
      runtime.style.getPropertyValue('--artifact-host-chrome-inline-size'),
    ).toBe('')

    // A revision loading behind the one in use does not speak for it.
    const standby = document.createElement('div')
    standby.dataset.slotState = 'standby'
    const next = document.createElement('iframe')
    next.dataset.hostGeometry = 'unread'
    standby.append(next)
    runtime.append(standby)
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(section().style.padding).toBe('')
    standby.dataset.slotState = 'active'
    await waitFor(() => section().style.padding !== '')
    standby.remove()

    // Nothing was made again for any of it.
    expect(startups).toBe(before)
    expect(runtime.isConnected).toBe(true)
    expect(buttonNamed(runtime, 'Count 1')).toBeTruthy()
  } finally {
    rects.mockRestore()
  }
})

test('a quiet hosted view shows no status row, and one says what happened when the runtime needs the person (D4)', async () => {
  await render(
    <Shell>
      <View surface="docked" />
    </Shell>,
  )
  const iframe = await waitFor(frame)
  const id = iframe.closest<HTMLElement>('[data-slot="artifact-runtime"]')!
    .dataset.runtimeId!
  // While it starts, quietly, the view shows the runtime and no row of its own.
  expect(
    document.querySelector('[data-slot="artifact-runtime-status"]'),
  ).toBeNull()
  // The saved revision needs a restart to run: the row says so, in context.
  await act(() =>
    useArtifactRuntimes.getState().report(id, { committed: '2', running: '1' }),
  )
  const row = await waitFor(() =>
    document.querySelector('[data-slot="artifact-runtime-status"]'),
  )
  expect(row.textContent).toContain('restart to run it')
})

test('the focused workspace says what the runtime reports, over the scene (D4, S4)', async () => {
  await render(
    <Shell>
      <Workspace>
        <View surface="inline" />
      </Workspace>
    </Shell>,
  )
  const iframe = await waitFor(frame)
  const id = iframe.closest<HTMLElement>('[data-slot="artifact-runtime"]')!
    .dataset.runtimeId!
  const focused = await openWorkspace()
  const said = () =>
    focused.querySelector<HTMLElement>('[data-slot="artifact-runtime-status"]')
  const band = () => focused.querySelector('[data-runtime-exclusion]')
  // At rest the scene says nothing of its own — not a row, and not an empty
  // band the frame would be told to keep clear of.
  expect(said()).toBeNull()
  expect(band()).toBeNull()
  // The saved revision needs a restart to run. The answer's own row is behind
  // the scene, which marks the covered transcript inert, so the workspace has
  // to be the one to say it.
  await act(() =>
    useArtifactRuntimes.getState().report(id, { committed: '2', running: '1' }),
  )
  const row = await waitFor(said)
  expect(row.textContent).toContain('restart to run it')
  // It floats over the scene's own rectangle, marked as an overlay the frame
  // keeps what it draws out of (D5), and never inside the slot the scene has.
  expect(row.closest('[data-runtime-exclusion]')).not.toBeNull()
  expect(row.closest('[data-slot="artifact-runtime-slot"]')).toBeNull()
  // A build that failed is the same kind of news.
  await act(() =>
    useArtifactRuntimes
      .getState()
      .report(id, { committed: '2', running: '1', failed: true }),
  )
  await waitFor(() => said()?.textContent.includes("Couldn't build"))
  expect(band()).not.toBeNull()
})

test('the focused workspace says a draft revision is still arriving (D4, S4)', async () => {
  await render(
    <Shell>
      <Workspace>
        <View
          surface="inline"
          part={{ lifecycle: 'draft', documentPosition: 5 }}
        />
      </Workspace>
    </Shell>,
  )
  await waitFor(frame)
  const focused = await openWorkspace()
  const row = await waitFor(() =>
    focused.querySelector<HTMLElement>('[data-slot="artifact-runtime-status"]'),
  )
  expect(row.textContent).toContain('Writing')
  expect(row.textContent).toContain('revision 5')
})

test('a construction under the workspace wears the workspace’s glass, and gives it back (AC-05, D3)', async () => {
  // What the person chose is what the composer wears everywhere else; a scene
  // under it is the one place the picture is meant to show through.
  const store = useAppearance.getState()
  const chose = store.appearance.materials.composer
  try {
    await render(
      <Shell>
        <Workspace>
          <View surface="inline" />
        </Workspace>
      </Shell>,
    )
    await waitFor(frame)
    expect(useAppearance.getState().appearance.materials.composer).toBe(chose)

    await openWorkspace()
    expect(useAppearance.getState().appearance.materials.composer).toBe('glass')

    const runtimeId = Object.values(useArtifactRuntimes.getState().runtimes)[0]!
      .id
    await act(() => useArtifactRuntimes.getState().restore(runtimeId))
    await waitFor(() => !focusedView())
    expect(useAppearance.getState().appearance.materials.composer).toBe(chose)
  } finally {
    useAppearance.getState().setOverrides({ materials: { composer: chose } })
  }
})

test('the guard around a runtime adds no box, so a filling root resolves its height against the element the host sizes (D2)', async () => {
  await render(
    <Shell>
      <View surface="docked" />
    </Shell>,
  )
  const iframe = await waitFor(frame)
  const element = iframe.closest<HTMLElement>('[data-slot="artifact-runtime"]')!
  // The keyboard guards stand either side of the runtime's subtree. The wrapper
  // between them must take no space of its own: `height: 100%` inside a runtime
  // that fills a slot has to resolve against the slot's rectangle, not against
  // a wrapper whose height is its content.
  const wrapper = element.querySelector<HTMLElement>('[data-runtime-guard]')
  expect(wrapper).not.toBeNull()
  expect(wrapper!.parentElement).toBe(element)
  const content = element.querySelector<HTMLElement>(':scope > div')
  expect(content?.className).toContain('contents')
  expect(element.querySelectorAll('[data-runtime-guard]')).toHaveLength(2)
})
