// A projection whose target another owner reads, in the editor: the tool draws
// the renderer installed for the declaration's `rendererBinding`, never asks the
// projection route for that target, and leaves the mounted view in place across
// patches that do not change its source (TR-U06).
//
// The renderer here is a stand-in, so the case is about the join (binding ->
// installed renderer) and the slot's identity, not about what an artifact draws;
// `artifact-projection.test.tsx` holds that half.
import { afterEach, expect, test } from 'bun:test'
import EditorJS from '@editorjs/editorjs'
import { LoroDoc } from 'loro-crdt/base64'
import { useEffect } from 'react'
import { TheoremSchemaAdapter } from '@theorem/document-engine'
import type {
  BlockDescriptor,
  BlockRegistration,
} from '@theorem/document-engine'
import { LoroEditorSession, mountEditorJs } from '@theorem/loro-editorjs'
import type { EditorBridge } from '@theorem/loro-editorjs'
import registrationJson from '../../../../packages/document-engine/fixtures/blocks-registration.json'
import type {
  NoteProjectionHost,
  ProjectionAnswer,
  ProjectionRequest,
} from './projection'
import {
  PROJECTION_RENDERERS,
  projectionRendererFor,
} from './projection-renderers'
import type { ProjectionRendererProps } from './projection-renderers'
import { nativeToolsFor } from './tools'

const REGISTRATION = registrationJson as unknown as BlockRegistration

/** How many times the installed renderer was mounted: one per React root. */
let mounts = 0

function StandIn({ reference }: ProjectionRendererProps) {
  useEffect(() => {
    mounts += 1
  }, [])
  return <span data-test-renderer={reference.id} />
}

/**
 * A projection kind declared the way the roster declares one: the class says
 * `projection`, the field says where the source lives and what it admits.
 */
function artifactDescriptor(): BlockDescriptor {
  const base = REGISTRATION.blocks.find((block) => block.kind === 'divider')
  if (base === undefined) throw new Error('the capture has no bodyless kind')
  return {
    ...base,
    kind: 'artifact',
    stableId: 'blk.artifact.v1',
    class: { class: 'projection', edit: 'read_only' },
    textBearing: false,
    inToolbox: false,
    toolbox: { title: 'Artifact', icon: 'artifact' },
    rendererBinding: 'theorem.block.artifact',
    inlineTools: [],
    tunes: [],
    conversion: [],
    dataSchema: {
      kind: 'artifact',
      fields: [
        {
          name: 'source',
          class: 'immutable',
          required: true,
          value: { reference: { target: 'artifact' } },
        },
      ],
    },
    sanitize: {},
    paste: {},
  }
}

interface Harness {
  readonly bridge: EditorBridge
  readonly holder: HTMLElement
  readonly requests: ProjectionRequest[]
  /** Fires the note's accepted-revision event, as a commit does. */
  readonly commit: () => void
  readonly artifact: string
}

const mounted: Harness[] = []

afterEach(() => {
  while (mounted.length > 0) {
    const harness = mounted.pop()
    if (harness === undefined) continue
    harness.bridge.dispose()
    ;(harness.bridge.editor as unknown as { destroy?: () => void }).destroy?.()
    harness.holder.remove()
  }
})

/** A note holding a paragraph and one placed artifact, mounted in Editor.js. */
async function mountPlacement(): Promise<Harness> {
  const registration: BlockRegistration = {
    ...REGISTRATION,
    blocks: [...REGISTRATION.blocks, artifactDescriptor()],
  }
  const doc = new LoroDoc()
  doc.setPeerId('7')
  const session = new LoroEditorSession({
    doc,
    adapter: new TheoremSchemaAdapter({ registration }),
    peer: '7',
    undo: { mergeInterval: 0 },
  })
  session.addBlock({
    id: 'a',
    parent: null,
    kind: 'paragraph',
    text: 'Beside it',
  })
  session.addBlock({ id: 'b', parent: null, kind: 'artifact', text: '' })
  // `addBlock` names the block it was given, not the TreeID it minted: the
  // block's containers are addressed by the id the document actually holds.
  const artifact = session.childIds(null)[1]
  if (artifact === undefined) throw new Error('the artifact block is seeded')
  doc
    .getMap(`attrs:${artifact}`)
    .set(
      'source',
      JSON.stringify({ type: 'artifact', id: 'artifact-document' }),
    )
  doc.commit()

  const requests: ProjectionRequest[] = []
  let listener: (() => void) | undefined
  const host: NoteProjectionHost = {
    documentId: 'host-note',
    revision: () => '5',
    subscribe(next) {
      listener = next
      return () => {
        listener = undefined
      }
    },
    async read(request: ProjectionRequest): Promise<ProjectionAnswer> {
      requests.push(request)
      throw new Error('the projection route is not asked for an artifact')
    },
  }
  const holder = document.createElement('div')
  document.body.appendChild(holder)
  const bridge = await mountEditorJs({
    session,
    holder,
    EditorJS: EditorJS as never,
    nativeTools: nativeToolsFor(registration, {
      projections: host,
      renderers: { 'theorem.block.artifact': StandIn },
    }),
  })
  const harness: Harness = {
    bridge,
    holder,
    requests,
    commit: () => listener?.(),
    artifact,
  }
  mounted.push(harness)
  return harness
}

test('the artifact placement is drawn by the renderer installed for its binding', () => {
  // The entry is the app's own, which loads the artifact's owner when a
  // placement is first drawn; what it draws is
  // `artifact-projection.test.tsx`'s half.
  expect(
    projectionRendererFor(PROJECTION_RENDERERS, 'theorem.block.artifact'),
  ).toBeDefined()
  // A transclusion has no installed renderer: the route draws it, as before.
  expect(
    projectionRendererFor(PROJECTION_RENDERERS, 'theorem.block.transclusion'),
  ).toBeUndefined()
})

test('a placement draws its own owner and never asks the projection route', async () => {
  mounts = 0
  const harness = await mountPlacement()
  const region = await waitForRegion(harness)
  expect(region.dataset.source).toBe('artifact')
  expect(
    region
      .querySelector('[data-test-renderer]')
      ?.getAttribute('data-test-renderer'),
  ).toBe('artifact-document')
  expect(harness.requests).toHaveLength(0)
  expect(mounts).toBe(1)
})

test('an accepted revision and an unrelated patch keep the mounted view', async () => {
  mounts = 0
  const harness = await mountPlacement()
  const region = await waitForRegion(harness)
  expect(mounts).toBe(1)

  // The note commits: the accepted revision moves, and every mounted tool is
  // told. The artifact's source did not change, so its view must not be
  // rebuilt -- a running artifact would lose what it is doing.
  harness.commit()
  await settle()
  expect(harness.holder.querySelector('[data-renderer]')).toBe(region)
  expect(mounts).toBe(1)

  // A patch to a neighbour, and an attribute patch on this block that does not
  // touch its source: the same region, the same mounted view.
  const doc = harness.bridge.session.doc
  const paragraph = harness.bridge.session.childIds(null)[0]
  if (paragraph === undefined) throw new Error('the paragraph is seeded')
  doc.getText(`text:${paragraph}`).insert(0, ' still')
  doc.getMap(`attrs:${harness.artifact}`).set('width', 'wide')
  doc.commit()
  await settle()
  expect(harness.holder.querySelector('[data-renderer]')).toBe(region)
  expect(mounts).toBe(1)
  expect(harness.requests).toHaveLength(0)
})

/** The region the installed renderer was drawn in, once its view has mounted. */
async function waitForRegion(harness: Harness): Promise<HTMLElement> {
  for (let attempt = 0; attempt < 300; attempt++) {
    const found = harness.holder.querySelector<HTMLElement>(
      '[data-renderer="theorem.block.artifact"] [data-test-renderer]',
    )
    // The effect runs after the render it belongs to, so the element is on the
    // page a tick before the mount is counted.
    if (found !== null && mounts > 0) return found.parentElement as HTMLElement
    await settle()
  }
  throw new Error('the installed renderer was never drawn')
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 10))
