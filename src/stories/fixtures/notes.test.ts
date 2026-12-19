import { expect, test } from 'bun:test'
import { blockView, loadPage, outline } from '@theorem/automerge-editorjs'
import { contentDigest } from '@/lib/theorem/note-canonical'
import { theorem } from '@/lib/theorem/client'
import { installFakeTheorem } from '../fake-theorem'
import { storyRoutes } from '../routes'
import { documentFixtures, documentSnapshot } from './notes'

test('a fixture snapshot is the Automerge page the block editor opens', async () => {
  for (const [documentId, title] of [
    ['doc-checks', 'Before shipping'],
    ['doc-data', 'Runs'],
  ] as const) {
    const markdown = documentFixtures[documentId]!
    const snapshot = await documentSnapshot(documentId, markdown, 0)
    expect(snapshot.summary.title).toBe(title)
    expect(snapshot.markdownProjection).toBe(markdown)
    expect(snapshot.canonical.placement).toBe('inline')
    const bytes = Uint8Array.from(
      atob(snapshot.canonical.bytesBase64),
      (char) => char.charCodeAt(0),
    )
    expect(await contentDigest(bytes)).toBe(snapshot.canonical.digest)
    expect(snapshot.summary.revision.contentDigest).toBe(
      snapshot.canonical.digest,
    )
    const page = loadPage(bytes, 'test')
    expect(
      outline(page).ordered.map(([id]) => blockView(page, id).text),
    ).toEqual([markdown])
  }
})

test('story transport serves one canonical snapshot to reads and the editor', async () => {
  const { happyDOM } = window as unknown as {
    happyDOM: { setURL: (url: string) => void }
  }
  const previous = window.location.href
  happyDOM.setURL('http://localhost:3000/')
  const restore = installFakeTheorem(storyRoutes(0))
  try {
    const request = {
      documentId: 'doc-checks',
      schema: 'theorem-document/2',
    }
    const read = await theorem().documents.get(request)
    const snapshot = await theorem().documents.snapshot(request)
    expect(snapshot.canonical).toEqual(read.canonical)
    expect(snapshot.summary.revision).toEqual(read.summary.revision)
    const updates = await theorem().documents.updates({
      ...request,
      since: 'cursor',
    })
    expect(updates.updateBase64).toBe('')
    expect(updates.versionVectorBase64).toBe('cursor')
    expect(updates.revision).toEqual(snapshot.summary.revision)
  } finally {
    restore()
    happyDOM.setURL(previous)
  }
})
