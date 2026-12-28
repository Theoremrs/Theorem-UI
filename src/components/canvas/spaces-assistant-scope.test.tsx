// Regression tests for MM-06: the canvas a Spaces message is sent from, what is selected
// on it, and origin-canvas attribution across Canvas A -> Canvas B navigation.
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import {
  CANVAS_OBJECT_TYPE,
  buildSpacesCanvasContextReference,
  resolveMessageTarget,
  prepareSpacesCanvasContextReference,
  useSpacesAssistantScope,
} from '@/lib/canvas/assistant-scope'
import { createLocalHost } from '@/lib/patch/local-host'
import {
  announceCanvas,
  announceSelection,
  useOpenCanvas,
} from '@/lib/patch/open-canvas'
import { createPatchStore } from '@/lib/patch/store'
import type { PatchStore } from '@/lib/patch/store'

const host = createLocalHost({ delayMs: 0 })
let made = 0

/** Open a canvas with one input and one text step, as Spaces does. */
async function openCanvas(title: string): Promise<PatchStore> {
  const id = `canvas-${++made}`
  host.seed({
    id,
    title,
    nodes: [
      { id: 'idea', op: 'input', label: 'Idea' },
      { id: 'line', op: 'text.template' },
    ],
    wires: [],
  })
  const store = createPatchStore({ send: host.send, pollMs: 0 })
  await store.getState().load(id)
  announceCanvas(store)
  return store
}

type SentReference = {
  location: {
    resource: { kind: string; objectId: string; objectType: string }
    revision?: string
  }
  label: string
  excerpt: string
}

describe('MM-06: Spaces assistant canvas target contract and cross-canvas attribution', () => {
  beforeEach(() => {
    useSpacesAssistantScope.setState({
      mode: 'canvas',
      turnTargets: {},
      latestByThread: {},
      pendingTarget: undefined,
    })
  })
  afterEach(() => {
    useOpenCanvas.setState({ store: undefined, selected: [] })
  })

  it('captures A and its selection before waiting, even after the user opens B', async () => {
    const a = await openCanvas('A')
    const aId = a.getState().patchId!
    const gate = Promise.withResolvers<void>()
    a.setState({ waitForSave: () => gate.promise })
    announceSelection(a, ['idea'])
    const sending = prepareSpacesCanvasContextReference()
    const b = await openCanvas('B')
    b.setState({ waitForSave: () => Promise.reject(new Error('B must not be awaited')) })
    announceSelection(b, ['line'])
    gate.resolve()
    const { reference, target } = await sending
    expect(target.canvasId).toBe(aId)
    expect(target.selectedNodeIds).toEqual(['idea'])
    expect((reference as unknown as SentReference).location.resource.objectId).toBe(aId)
  })

  it('reports a refused save on A and skips the save wait in general mode', async () => {
    const a = await openCanvas('A')
    const gate = Promise.withResolvers<void>()
    a.setState({ waitForSave: () => gate.promise })
    const sending = prepareSpacesCanvasContextReference()
    await openCanvas('B')
    const refused = sending.catch((error: unknown) => error)
    gate.reject(new Error('Save refused'))
    expect(await refused).toEqual(new Error('Save refused'))
    announceCanvas(a)
    useSpacesAssistantScope.getState().setMode('general')
    expect((await prepareSpacesCanvasContextReference()).reference).toBeUndefined()
  })

  it('sends the open canvas and the selected node, and nothing of their contents', async () => {
    const store = await openCanvas('Canvas Alpha')
    announceSelection(store, ['idea', 'not-on-the-canvas'])
    const { reference, target } = buildSpacesCanvasContextReference('canvas')
    const canvasId = store.getState().patchId!
    expect(target).toMatchObject({
      mode: 'canvas',
      canvasId,
      canvasName: 'Canvas Alpha',
      selectedNodeIds: ['idea'],
      selectedNodeLabel: 'Idea',
    })

    const sent = reference as unknown as SentReference
    expect(sent.location.resource).toEqual({
      kind: 'canvas',
      objectId: canvasId,
      objectType: CANVAS_OBJECT_TYPE,
    })
    // No revision is pinned: Core reads the canvas itself when the turn starts.
    expect(sent.location.revision).toBeUndefined()
    expect(sent.label).toBe('Canvas: Canvas Alpha · Idea')
    expect(JSON.parse(sent.excerpt)).toEqual({ selectedNodeIds: ['idea'] })
  })

  it('names a step by its kind when it has no name, and counts several', async () => {
    const store = await openCanvas('Canvas Alpha')
    announceSelection(store, ['line'])
    expect(buildSpacesCanvasContextReference('canvas').target.selectedNodeLabel).toBe('Text')
    announceSelection(store, ['idea', 'line'])
    expect(buildSpacesCanvasContextReference('canvas').target.selectedNodeLabel).toBe('2 nodes')
    announceSelection(store, [])
    const { reference, target } = buildSpacesCanvasContextReference('canvas')
    expect(target.selectedNodeLabel).toBeUndefined()
    expect((reference as unknown as SentReference).label).toBe('Canvas: Canvas Alpha')
  })

  it('sends no canvas in General chat mode, or with no canvas open', async () => {
    await openCanvas('Canvas Alpha')
    const general = buildSpacesCanvasContextReference('general')
    expect(general.target.mode).toBe('general')
    expect(general.reference).toBeUndefined()
    // The same call in canvas mode does send one: the mode is what withheld it.
    expect(buildSpacesCanvasContextReference('canvas').reference).toBeDefined()

    useOpenCanvas.setState({ store: undefined, selected: [] })
    const closed = buildSpacesCanvasContextReference('canvas')
    expect(closed.target.mode).toBe('general')
    expect(closed.reference).toBeUndefined()
  })

  it('keeps a request started on Canvas A attributed to Canvas A after navigating to Canvas B', async () => {
    const alpha = await openCanvas('Canvas Alpha')
    const { target: targetA } = buildSpacesCanvasContextReference('canvas')
    useSpacesAssistantScope
      .getState()
      .recordSendTarget('thread-1', 'msg-user-1', 0, targetA)

    // The person opens Canvas B while the turn for Canvas A is in flight or completing.
    const beta = await openCanvas('Canvas Beta')
    const openNow = useOpenCanvas.getState().store?.getState().patchId
    const attributed = resolveMessageTarget(
      useSpacesAssistantScope.getState(),
      'thread-1',
      'msg-user-1',
      0,
    )
    expect(openNow).toBe(beta.getState().patchId)
    expect(attributed?.canvasId).toBe(alpha.getState().patchId)
    expect(attributed?.canvasName).toBe('Canvas Alpha')
    expect(attributed?.canvasId !== openNow).toBe(true)
  })
})
