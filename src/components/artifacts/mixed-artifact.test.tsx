// SOURCING: none — bun:test over the print editor's crop and slot edits, with
// test/media-theorem's typed fixtures (contracts.md C8.7) answering the SDK. The engine does
// not serve revision-checked slot edits or crops yet.
import { afterEach, beforeAll, expect, test } from 'bun:test'
import { act } from 'react'
import {
  ASSET,
  installMediaFake,
  png,
  problem,
} from '../../../test/media-theorem'
import {
  buttonNamed,
  cleanup,
  click,
  waitFor,
} from '../../../test/blocks/render'
import { renderRouted } from '../../../test/media-view'
import { RunOutputs } from '@/components/program/run-outputs'
import { cropOf } from './crop-editor'
import { MixedArtifactEditor, MixedArtifactReply } from './mixed-artifact'
import { readMixedArtifact } from './artifact-model'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))

/**
 * Every element reports this box until `mockRestore`. The prototype is shared by every test file
 * in the process, and bun's spyOn leaves a stand-in on it after `mockRestore`, which broke the
 * layout tests that ran later: take the property off again by hand.
 */
function measureAs(rect: DOMRect) {
  const own = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    'getBoundingClientRect',
  )
  Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', {
    configurable: true,
    value: () => rect,
  })
  return {
    mockRestore: () => {
      if (own)
        Object.defineProperty(
          HTMLElement.prototype,
          'getBoundingClientRect',
          own,
        )
      else
        delete (HTMLElement.prototype as Partial<HTMLElement>)
          .getBoundingClientRect
    },
  }
}

let fake: ReturnType<typeof installMediaFake> | undefined
let measured: { mockRestore: () => void } | undefined
afterEach(async () => {
  await cleanup()
  fake?.restore()
  fake = undefined
  measured?.mockRestore()
  measured = undefined
})

const SLOT = '/api/artifacts/v1/mixed/mixed%3A1/slots/hero'
const GET = 'GET /api/artifacts/v1/mixed/:id'
const POST = 'POST /api/artifacts/v1/mixed/:id/slots/:slot'
const ASSET_ROUTE = 'GET /api/media/v1/assets/:asset'

const printOf = (revision: number, hero: object = {}) => ({
  artifactId: 'mixed:1',
  title: 'Courtyard print',
  revision,
  parameters: {},
  mediaSlots: {
    hero: {
      slotId: 'hero',
      assetId: ASSET,
      generationId: 'g',
      prompt: '',
      ...hero,
    },
  },
})

/** A server holding one print, moving its revision on each accepted edit. */
function server() {
  let held = printOf(1)
  return {
    routes: {
      [GET]: () => ({ artifact: held }),
      [POST]: async (_: unknown, request: Request) => {
        const edit = await request.json()
        if (edit.expectedRevision !== held.revision)
          return problem(409, 'artifact_revision_conflict', 'moved')
        held = printOf(held.revision + 1, { crop: edit.crop ?? undefined })
        return { artifact: held }
      },
      [ASSET_ROUTE]: png,
    },
    /** Another client edits the print. */
    elsewhere: () => {
      held = printOf(held.revision + 4)
    },
  }
}

const key = (element: Element, name: string, shiftKey = false) =>
  act(async () => {
    element.dispatchEvent(
      new KeyboardEvent('keydown', { key: name, shiftKey, bubbles: true }),
    )
  })

test('a selection becomes fractions of the image, and the whole image is no crop', () => {
  expect(cropOf({ unit: '%', x: 0, y: 0, width: 100, height: 100 })).toBeNull()
  expect(cropOf({ unit: '%', x: 25, y: 10, width: 50, height: 90 })).toEqual({
    x: 0.25,
    y: 0.1,
    width: 0.5,
    height: 0.9,
  })
  // Never outside the image.
  expect(
    cropOf({ unit: '%', x: 60, y: 0, width: 70, height: 100 })?.width,
  ).toBe(0.4)
})

test('a crop drawn with the keyboard is saved, drawn on the print, and reset', async () => {
  const backend = server()
  fake = installMediaFake({ routes: backend.routes })
  // happy-dom lays nothing out: the image being cropped is 200 by 100.
  measured = measureAs(new DOMRect(0, 0, 200, 100))
  const { container } = await renderRouted(
    <MixedArtifactEditor artifactId="mixed:1" />,
  )
  await click(await waitFor(() => buttonNamed(container, 'Crop')))
  const handle = await waitFor(() =>
    container.querySelector('[aria-label="Right edge"]'),
  )
  for (let presses = 0; presses < 5; presses += 1)
    await key(handle, 'ArrowLeft', true)
  await click(buttonNamed(container, 'Save crop')!)
  await waitFor(() => container.textContent.includes('Revision 2'))
  // This server kept the rectangle, so nothing is said about it.
  expect(container.querySelector('[role="alert"]')).toBeNull()
  const [saved] = fake.at('POST', SLOT)
  expect(saved!.body.expectedRevision).toBe(1)
  expect(saved!.body.assetId).toBe(ASSET)
  expect(saved!.body.crop.x).toBe(0)
  expect(saved!.body.crop.width).toBeLessThan(1)
  expect(saved!.body.crop.width).toBeGreaterThan(0)

  await click(buttonNamed(container, 'Done')!)
  await waitFor(() => container.querySelector('[data-slot="cropped-image"]'))

  await click(buttonNamed(container, 'Crop')!)
  await click(await waitFor(() => buttonNamed(container, 'Reset')))
  await waitFor(() => container.textContent.includes('Revision 3'))
  expect(fake.at('POST', SLOT)[1]!.body.crop).toBeNull()
  // No operation ran and nothing was generated.
  expect(fake.at('POST', '/api/environment/v1/program-runs')).toEqual([])
})

test('a server that saves the slot without the crop is reported, not shown as cropped', async () => {
  // The lane server today: 200, a new revision, and no crop on the slot.
  let revision = 1
  fake = installMediaFake({
    routes: {
      [GET]: () => ({ artifact: printOf(revision) }),
      [POST]: () => ({ artifact: printOf((revision += 1)) }),
      [ASSET_ROUTE]: png,
    },
  })
  measured = measureAs(new DOMRect(0, 0, 200, 100))
  const { container } = await renderRouted(
    <MixedArtifactEditor artifactId="mixed:1" />,
  )
  await click(await waitFor(() => buttonNamed(container, 'Crop')))
  const handle = await waitFor(() =>
    container.querySelector('[aria-label="Right edge"]'),
  )
  await key(handle, 'ArrowLeft', true)
  await click(buttonNamed(container, 'Save crop')!)
  await waitFor(() =>
    container
      .querySelector('[role="alert"]')
      ?.textContent.includes('did not keep the crop'),
  )
})

test('the card and run outputs draw the crop; the raw image output does not', async () => {
  const crop = { x: 0.25, y: 0, width: 0.5, height: 1 }
  fake = installMediaFake({
    routes: {
      [GET]: () => ({ artifact: printOf(2, { crop }) }),
      [ASSET_ROUTE]: png,
    },
  })
  const artifact = readMixedArtifact({ artifactId: 'mixed:1', revision: 2 })!
  const reply = await renderRouted(
    <MixedArtifactReply artifact={artifact} latest />,
  )
  const framed = await waitFor(() =>
    reply.container.querySelector('[data-slot="cropped-image"] img'),
  )
  expect((framed as HTMLImageElement).style.width).toBe('200%')
  expect((framed as HTMLImageElement).style.transform).toBe(
    'translate(-25%, 0%)',
  )
  await cleanup()

  const { container } = await renderRouted(
    <RunOutputs
      origin={{}}
      outputs={[
        {
          name: 'image',
          nodeId: 'generate',
          port: 'asset',
          kind: 'media',
          value: { assetId: ASSET },
        },
        {
          name: 'print',
          nodeId: 'artifact',
          port: 'artifact',
          kind: 'mixed_artifact',
          value: { artifactId: 'mixed:1', revision: 2 },
        },
      ]}
    />,
  )
  await waitFor(() => container.querySelectorAll('img').length === 2)
  expect(
    container.querySelectorAll('[data-slot="cropped-image"]'),
  ).toHaveLength(1)
  expect(
    container.querySelector('figure [data-slot="cropped-image"]'),
  ).toBeNull()
})

test('an edit to a moved revision says so, reloads it and writes nothing over it', async () => {
  const backend = server()
  fake = installMediaFake({ routes: backend.routes })
  const { container } = await renderRouted(
    <MixedArtifactEditor artifactId="mixed:1" />,
  )
  const input = await waitFor(() =>
    container.querySelector<HTMLInputElement>('input[placeholder]'),
  )
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, 'second')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  backend.elsewhere()
  await click(buttonNamed(container, 'Place there too')!)
  await waitFor(() => container.textContent.includes('changed elsewhere'))
  await waitFor(() => container.textContent.includes('Revision 5'))
  // What the person typed is still there, and nothing was sent again on its own.
  expect(input.value).toBe('second')
  expect(fake.calls.filter((call) => call.method === 'POST')).toHaveLength(1)

  await click(buttonNamed(container, 'Place there too')!)
  await waitFor(() => container.textContent.includes('Revision 6'))
  const posts = fake.calls.filter((call) => call.method === 'POST')
  expect(posts[1]!.body.expectedRevision).toBe(5)
})

test('a print a graph made opens that graph; one without a graph offers none', async () => {
  fake = installMediaFake({
    routes: {
      [GET]: () => ({ artifact: printOf(1) }),
      [ASSET_ROUTE]: png,
    },
  })
  const plain = readMixedArtifact({ artifactId: 'mixed:1', revision: 1 })!
  const without = await renderRouted(
    <MixedArtifactReply artifact={plain} latest />,
  )
  await waitFor(() => without.container.querySelector('img'))
  expect(buttonNamed(without.container, 'Open graph')).toBeUndefined()
  await cleanup()

  const made = readMixedArtifact({
    artifactId: 'mixed:1',
    revision: 1,
    nodeId: 'graph-1',
    runId: 'run-1',
  })!
  expect(made.runId).toBe('run-1')
  const { container, router } = await renderRouted(
    <MixedArtifactReply artifact={made} latest />,
  )
  await click(await waitFor(() => buttonNamed(container, 'Open graph')))
  await waitFor(() => router.state.location.pathname === '/spaces')
  expect(router.state.location.search).toEqual({ mediaGraph: 'graph-1' })
})

test('video slot plays without image-only controls, shows sources, and refuses unknown media types by name', async () => {
  const VIDEO =
    'asset:sha256:9999999999999999999999999999999999999999999999999999999999999999'
  const POSTER =
    'asset:sha256:8888888888888888888888888888888888888888888888888888888888888888'
  const artifactWithVideo = {
    artifactId: 'mixed:video',
    title: 'Turntable reel',
    revision: 1,
    parameters: {},
    mediaSlots: {
      turntable: {
        slotId: 'turntable',
        assetId: VIDEO,
        mediaType: 'video/mp4',
        posterAssetId: POSTER,
        generationId: 'g-v',
        prompt: 'Turntable animation',
      },
      mystery: {
        slotId: 'mystery',
        assetId: 'asset:sha256:7777',
        mediaType: 'application/x-alien',
        generationId: 'g-m',
        prompt: '',
      },
    },
    sources: [
      {
        label: 'Blender scene',
        assetId: 'asset:sha256:blend2',
        mediaType: 'application/x-blender',
        byteLength: 2048,
      },
      {
        label: 'Unlabeled source',
        assetId: 'asset:sha256:notype2',
      },
    ],
  }
  fake = installMediaFake({
    routes: {
      [GET]: () => ({ artifact: artifactWithVideo }),
      [ASSET_ROUTE]: png,
    },
  })

  const { container } = await renderRouted(
    <MixedArtifactEditor artifactId="mixed:video" />,
  )
  const video = await waitFor(() => container.querySelector('video'))
  expect(video.getAttribute('src')).toBe(
    `/api/media/v1/assets/${encodeURIComponent(VIDEO)}`,
  )
  expect(video.getAttribute('poster')).toBe(
    `/api/media/v1/assets/${encodeURIComponent(POSTER)}`,
  )
  expect(video.hasAttribute('controls')).toBe(true)
  // Neither video nor unknown slot is ever passed to <img>.
  expect(container.querySelector('img')).toBeNull()
  // Image-only controls are not offered for the video slot.
  expect(buttonNamed(container, 'Crop')).toBeUndefined()
  expect(buttonNamed(container, 'Replace image')).toBeUndefined()
  expect(buttonNamed(container, 'Use as input')).toBeUndefined()
  expect(buttonNamed(container, 'Place there too')).toBeUndefined()
  // Unknown media type is refused by name.
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    'application/x-alien',
  )
  // Artifact sources render with downloadable links (including no mediaType).
  expect(container.querySelector('a[download="Blender-scene.blend"]')).toBeTruthy()
  expect(container.querySelector('a[download="Unlabeled-source"]')).toBeTruthy()
})
