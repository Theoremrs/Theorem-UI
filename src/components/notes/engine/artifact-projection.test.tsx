// The artifact placement's component: the saved-artifact host the note already
// has, reached from a block whose declared source names the artifact's document.
//
// What these cases hold to (TR-U06): the artifact is drawn by its own owner and
// its mounted renderer (no second read, no projection route); a refresh the
// owner cannot complete leaves the artifact it already read on screen while it
// says why; and a placement whose artifact was never read shows only its own
// immutable source -- never a derived text a writer could have filled with the
// artifact's source.
import { afterEach, expect, spyOn, test } from 'bun:test'
import * as esbuild from 'esbuild-wasm'
import { act } from 'react'
import * as hosted from '@/lib/blocks/hosted-app'
import * as apps from '@/lib/theorem/apps'
import type { ProjectionReference } from './projection'
import { ArtifactProjection } from './artifact-projection'
import { appDocumentFixture } from '../../../../test/blocks/app-documents'
import { cleanup, render, waitFor } from '../../../../test/blocks/render'

const REFERENCE: ProjectionReference = {
  type: 'artifact',
  id: 'app-document',
}

const restores: Array<() => void> = []

afterEach(async () => {
  await cleanup()
  for (const restore of restores.splice(0)) restore()
})

/** The App document owner, over the fixture, with the hosted page built as the
 * other App component tests build it (Bun's esbuild entry, real renderer). */
function owner(api: Awaited<ReturnType<typeof appDocumentFixture>>['api']) {
  const original = apps.appDocumentFor
  const document = new apps.AppDocument(REFERENCE.id, api, async (run) =>
    run({
      'X-CSRF-Token': 'test-csrf',
      'Idempotency-Key': crypto.randomUUID(),
    }),
  )
  const spy = spyOn(apps, 'appDocumentFor').mockImplementation((id) =>
    id === REFERENCE.id ? document : original(id),
  )
  restores.push(() => spy.mockRestore())
  const originalHosted = hosted.hostedAppDocument
  const compile = spyOn(hosted, 'hostedAppDocument').mockImplementation(
    (html, _esbuild, options) => originalHosted(html, esbuild, options),
  )
  restores.push(() => compile.mockRestore())
  return document
}

test('a placement draws the saved artifact its owner reads', async () => {
  const store = await appDocumentFixture()
  owner(store.api)
  const view = await render(<ArtifactProjection reference={REFERENCE} />)

  const region = await waitFor(() =>
    view.container.querySelector<HTMLElement>('[data-saved-artifact]'),
  )
  expect(region.dataset.savedArtifact).toBe('app-document')
  expect(region.dataset.revision).toBe('1')
  // The artifact's own form and revision are stated, as a note panel states
  // them: this is the document's head, drawn by the host that owns it.
  expect(region.textContent).toContain('Comparison')
  expect(region.textContent).toContain('revision 1')
  // The block's declared source is not shown as a fallback while it is read.
  expect(view.container.querySelector('[data-projection-fallback]')).toBeNull()
})

test('a refresh that fails keeps the artifact it already read', async () => {
  const store = await appDocumentFixture()
  // The first read answers; every later one fails, as an owner that goes away
  // between two refreshes does.
  let reads = 0
  const api = {
    ...store.api,
    get: async (request: Parameters<typeof store.api.get>[0]) => {
      reads += 1
      if (reads > 1) throw new Error('the artifact is offline now')
      return store.api.get(request)
    },
  }
  owner(api)
  const view = await render(<ArtifactProjection reference={REFERENCE} />)
  const region = await waitFor(() =>
    view.container.querySelector<HTMLElement>('[data-saved-artifact]'),
  )

  // The owner reads again when the page regains focus, and cannot this time.
  await act(async () => {
    window.dispatchEvent(new Event('focus'))
  })
  const status = await waitFor(() => {
    const line = region.querySelector<HTMLElement>(':scope > [role="status"]')
    return line?.textContent.includes('the artifact is offline now')
      ? line
      : null
  })
  expect(status.textContent).toContain('the artifact is offline now')
  // The artifact is still the one that was read: a failed refresh is not a
  // reason to take the working view away.
  expect(view.container.querySelector('[data-saved-artifact]')).toBe(region)
  expect(region.dataset.revision).toBe('1')
})

test('a placement that was never read shows its own source and why', async () => {
  const store = await appDocumentFixture()
  // The owner cannot answer at all: no snapshot was ever read for this
  // document, so there is nothing cached to draw.
  owner({
    ...store.api,
    get: async () => {
      throw new Error('the artifact is offline')
    },
  })
  const view = await render(<ArtifactProjection reference={REFERENCE} />)

  const fallback = await waitFor(() => {
    const found = view.container.querySelector<HTMLElement>(
      '[data-projection-fallback="artifact"]',
    )
    return found?.textContent.includes('the artifact is offline') ? found : null
  })
  expect(fallback.dataset.artifact).toBe('app-document')
  expect(fallback.textContent).toContain('app-document')
  expect(view.container.querySelector('[data-saved-artifact]')).toBeNull()
})
