import { expect, test } from 'bun:test'
import { appDocumentFixture } from '../../../test/blocks/app-documents'
import { AppDocument } from './apps'
import { appSourceRef } from './app-dossier'
import {
  appContextReference,
  appRepairReference,
  captureAppSelection,
  notebookReference,
  pinnedAppReference,
} from './app-references'
import {
  locationSource,
  readReferenceLocation,
  sameLocation,
  sourceLocation,
} from '../blocks/artifact-runtime'

test('a selected row keeps the revision actually selected instead of becoming current evidence', async () => {
  const store = await appDocumentFixture()
  const app = new AppDocument('app-document', store.api, store.change)
  const initial = await app.load()
  const selected = {
    source: initial.html,
    revision: initial.revision,
    selection: { text: 'Firefox', rowId: 'firefox', field: 'privacy' },
  }
  const newer = {
    ...initial,
    revision: { position: 2, contentDigest: 'new-state' },
  }
  expect(appContextReference(newer, selected).location.revision).toBe('1')
  expect(JSON.parse(appContextReference(newer, selected).excerpt!)).toEqual({
    selection: selected.selection,
  })
})
test('a selection from replaced App source is never attached to the new source', async () => {
  const store = await appDocumentFixture()
  const app = new AppDocument('app-document', store.api, store.change)
  const initial = await app.load()
  await store.remote('<p>Different App layout</p>')
  const current = await app.load()
  const ref = appContextReference(current, {
    source: initial.html,
    revision: initial.revision,
    selection: { text: 'old row' },
  })
  expect(ref.excerpt).toBeUndefined()
  expect(ref.location.revision).toBe('2')
})

test('pending App state cannot become a saved selection or whole-App reference', async () => {
  const store = await appDocumentFixture()
  const app = new AppDocument('app-document', store.api, store.change)
  const snapshot = { ...(await app.load()), pendingState: true }
  expect(
    captureAppSelection(snapshot.html, snapshot, { text: 'Unsaved' }),
  ).toBeUndefined()
  expect(() => appContextReference(snapshot)).toThrow(
    'Save the App changes before asking',
  )
})

test('selection capture requires the same saved source and retains its exact revision', async () => {
  const store = await appDocumentFixture()
  const app = new AppDocument('app-document', store.api, store.change)
  const snapshot = await app.load()
  const selection = { text: 'Saved' }
  expect(captureAppSelection(snapshot.html, null, selection)).toBeUndefined()
  expect(captureAppSelection('different', snapshot, selection)).toBeUndefined()
  expect(captureAppSelection(snapshot.html, snapshot, selection)).toEqual({
    source: snapshot.html,
    revision: snapshot.revision,
    selection,
  })
})

test('a selected entity is context on its own, and names the reference', async () => {
  const store = await appDocumentFixture()
  const app = new AppDocument('app-document', store.api, store.change)
  const snapshot = await app.load()
  const selection = {
    text: '',
    entityId: 'gpu-lane-7',
    entityLabel: 'GPU lane 7',
  }
  const ref = appContextReference(snapshot, {
    source: snapshot.html,
    revision: snapshot.revision,
    selection,
  })
  expect(ref.label).toBe(`${snapshot.title}: GPU lane 7`)
  expect(JSON.parse(ref.excerpt!)).toEqual({ selection })
})

test('a pinned revision is referenced at that revision, never the current one', () => {
  const ref = pinnedAppReference(
    { documentId: 'app-document', title: 'CPU vs GPU', position: 1 },
    { text: '', entityId: 'warp-2', entityLabel: 'Warp 2' },
  )
  expect(ref.location).toEqual({
    resource: {
      kind: 'graph-object',
      objectId: 'app-document',
      objectType: 'theorem.app',
    },
    revision: '1',
    revisionKind: 'native_document',
  })
  expect(ref.label).toBe('CPU vs GPU (revision 1): Warp 2')
  expect(JSON.parse(ref.excerpt!).selection.entityId).toBe('warp-2')
  expect(
    pinnedAppReference({ documentId: 'd', title: 'T', position: 3 }).excerpt,
  ).toBeUndefined()
})

test('a notebook selection names the App revision and the cell, point or entity selected', () => {
  const notebook = {
    documentId: 'doc-crossover',
    position: 3,
    title: 'GPU crossover',
    cellIds: ['chart', 'timings'],
  }
  const point = notebookReference(notebook, {
    text: '',
    cellId: 'chart',
    entityId: 'gpu-total-1e6',
    entityLabel: 'GPU at 1,000,000 items',
  })
  // The backend refuses `kind: 'artifact'`; a notebook is an App document.
  expect(point.location).toEqual({
    resource: { kind: 'graph-object', objectId: 'doc-crossover', objectType: 'theorem.app' },
    revision: '3',
    revisionKind: 'native_document',
  })
  expect(point.label).toBe('GPU crossover: GPU at 1,000,000 items')
  // The backend derives the entity locator; an explicit one would replace it.
  const pointed = JSON.parse(point.excerpt!).selection
  expect(pointed.entityId).toBe('gpu-total-1e6')
  expect(pointed.locator).toBeUndefined()

  const cell = notebookReference(notebook, { text: '', cellId: 'timings' })
  expect(cell.label).toBe('GPU crossover: cell timings')
  expect(JSON.parse(cell.excerpt!).selection.locator).toEqual({
    kind: 'notebook_cell',
    cellId: 'timings',
  })
  // A cell the revision is not known to have would refuse the turn, so it gets no locator.
  const unknown = notebookReference(notebook, { text: '', cellId: 'cell-4' })
  expect(JSON.parse(unknown.excerpt!).selection).toEqual({ text: '', cellId: 'cell-4' })

  const whole = notebookReference(notebook, { text: '' })
  expect(whole.label).toBe('GPU crossover')
  expect(whole.excerpt).toBeUndefined()
})

// IMP-COR-002: an App reference says what its revision is and, when the App
// has it, the digest of that revision's content, so it names the revision
// exactly and survives a trip through another reference family.
test('an App reference names its revision as the document store counts it and keeps the digest', async () => {
  const store = await appDocumentFixture()
  const app = new AppDocument('app-document', store.api, store.change)
  const snapshot = await app.load()
  const { location } = appContextReference(snapshot)
  expect(location.revisionKind).toBe('native_document')
  expect(location.revision).toBe(String(snapshot.revision.position))
  expect(location.contentDigest).toBe(snapshot.revision.contentDigest)
  // The same revision the artifact source names, spelled by the other family.
  const bridged = sourceLocation(appSourceRef(snapshot))
  expect(bridged.revisionKind).toBe(location.revisionKind)
  expect(bridged.contentDigest).toBe(location.contentDigest)
  expect(sameLocation({ ...location, resource: bridged.resource }, bridged)).toBe(true)
  const wire = JSON.parse(JSON.stringify(location))
  expect(readReferenceLocation(wire)).toEqual(location)
})

test('the revision a selection was made at keeps its own digest, not the newer one', async () => {
  const store = await appDocumentFixture()
  const app = new AppDocument('app-document', store.api, store.change)
  const initial = await app.load()
  const newer = { ...initial, revision: { position: 2, contentDigest: 'new-state' } }
  const ref = appContextReference(newer, {
    source: initial.html,
    revision: initial.revision,
    selection: { text: 'Firefox', rowId: 'firefox' },
  })
  expect(ref.location.revision).toBe(String(initial.revision.position))
  expect(ref.location.contentDigest).toBe(initial.revision.contentDigest)
  expect(ref.location.contentDigest).not.toBe('new-state')
})

test('a pinned or notebook reference carries a digest only when its caller has one', () => {
  expect(
    pinnedAppReference({ documentId: 'd', title: 'T', position: 3 }).location,
  ).not.toHaveProperty('contentDigest')
  expect(
    pinnedAppReference({ documentId: 'd', title: 'T', position: 3, contentDigest: 'c3' }).location,
  ).toMatchObject({ revision: '3', revisionKind: 'native_document', contentDigest: 'c3' })
  const notebook = { documentId: 'd', position: 3, title: 'N', cellIds: [] }
  expect(notebookReference(notebook).location).not.toHaveProperty('contentDigest')
  expect(notebookReference({ ...notebook, contentDigest: 'c3' }).location.contentDigest).toBe('c3')
})

test('a repair reference names the revision with problems, its kind and its digest', async () => {
  const store = await appDocumentFixture()
  const app = new AppDocument('app-document', store.api, store.change)
  const snapshot = await app.load()
  const { location } = appRepairReference(snapshot, [])
  expect(location).toMatchObject({
    revision: String(snapshot.revision.position),
    revisionKind: 'native_document',
    contentDigest: snapshot.revision.contentDigest,
  })
  expect(locationSource({ ...location, resource: sourceLocation(appSourceRef(snapshot)).resource }).status).toBe('ok')
})
