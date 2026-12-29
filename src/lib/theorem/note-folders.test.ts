import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
} from 'bun:test'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { bootstrap } from './client'
import type { NoteEntry } from './note-library'
import {
  HOME_COLLECTION,
  canNest,
  correctionRequest,
  deleteRequest,
  fileRequest,
  folderName,
  latestFiledFolder,
  folderPath,
  folderRequest,
  membershipRequest,
  noteFolders,
  placeNotes,
  renamed,
  subfolders,
  updateRequest,
  writeMembership,
} from './note-folders'
import type { Collection } from './note-folders'

const collection = (overrides: Partial<Collection> = {}): Collection => ({
  collectionId: 'coll:1',
  name: 'Recipes',
  kind: 'manual',
  documentIds: [],
  ...overrides,
})

const entry = (documentId: string): NoteEntry => ({
  documentId,
  title: documentId,
  source: 'authored',
  retired: false,
  opens: documentId,
})

const headers = { 'X-CSRF-Token': 'csrf', 'Idempotency-Key': 'key-1' }

describe('noteFolders', () => {
  test("every collection the person made is a folder, in Theorem's order", () => {
    const { folders } = noteFolders([
      collection({ collectionId: 'coll:a', name: 'Garden' }),
      collection({ collectionId: 'coll:b', name: 'Recipes' }),
    ])
    expect(folders.map((folder) => folder.name)).toEqual(['Garden', 'Recipes'])
  })

  test("Theorem's default collection is the top level, not a folder", () => {
    const { folders, homeId } = noteFolders([
      collection({
        collectionId: 'coll:home',
        name: HOME_COLLECTION,
        kind: 'auto',
      }),
      collection({ collectionId: 'coll:a', name: 'Garden' }),
    ])
    expect(homeId).toBe('coll:home')
    expect(folders.map((folder) => folder.collectionId)).toEqual(['coll:a'])
  })

  test('a folder the person named like the default stays a folder', () => {
    const { folders, homeId } = noteFolders([
      collection({
        collectionId: 'coll:a',
        name: HOME_COLLECTION,
        kind: 'manual',
      }),
    ])
    expect(homeId).toBeUndefined()
    expect(folders).toHaveLength(1)
  })

  test('says which folders hold each note, every one of them', () => {
    const { foldersOf } = noteFolders([
      collection({
        collectionId: 'coll:home',
        name: HOME_COLLECTION,
        kind: 'auto',
        documentIds: ['doc:1'],
      }),
      collection({ collectionId: 'coll:a', documentIds: ['doc:2', 'doc:3'] }),
      collection({ collectionId: 'coll:b', documentIds: ['doc:2'] }),
    ])
    expect(foldersOf.get('doc:2')).toEqual(['coll:a', 'coll:b'])
    expect(foldersOf.get('doc:3')).toEqual(['coll:a'])
    expect(foldersOf.has('doc:1')).toBe(false)
  })

  test('one membership per folder, however often the wire names it', () => {
    const { foldersOf } = noteFolders([
      collection({ collectionId: 'coll:a', documentIds: ['doc:2', 'doc:2'] }),
    ])
    expect(foldersOf.get('doc:2')).toEqual(['coll:a'])
  })

  test('the top level is not a folder, even beside one the note is also in', () => {
    const { foldersOf } = noteFolders([
      collection({
        collectionId: 'coll:home',
        name: HOME_COLLECTION,
        kind: 'auto',
        documentIds: ['doc:2'],
      }),
      collection({ collectionId: 'coll:a', documentIds: ['doc:2'] }),
    ])
    expect(foldersOf.get('doc:2')).toEqual(['coll:a'])
  })
})

describe('placeNotes', () => {
  test('a note in a folder shows there and nowhere else', () => {
    const foldersOf = new Map([['doc:2', ['coll:a']]])
    const { loose, inFolder } = placeNotes(
      [entry('doc:1'), entry('doc:2'), entry('doc:3')],
      foldersOf,
    )
    expect(loose.map((note) => note.documentId)).toEqual(['doc:1', 'doc:3'])
    expect(inFolder('coll:a').map((note) => note.documentId)).toEqual(['doc:2'])
    expect(inFolder('coll:b')).toEqual([])
  })

  test('a note in two folders shows in both, once in each', () => {
    const foldersOf = new Map([['doc:2', ['coll:a', 'coll:b']]])
    const { loose, inFolder } = placeNotes(
      [entry('doc:1'), entry('doc:2')],
      foldersOf,
    )
    expect(loose.map((note) => note.documentId)).toEqual(['doc:1'])
    expect(inFolder('coll:a').map((note) => note.documentId)).toEqual(['doc:2'])
    expect(inFolder('coll:b').map((note) => note.documentId)).toEqual(['doc:2'])
  })

  test('one row per note in a folder, whatever the membership list repeats', () => {
    const foldersOf = new Map([['doc:2', ['coll:a', 'coll:a']]])
    const { inFolder } = placeNotes([entry('doc:2')], foldersOf)
    expect(inFolder('coll:a')).toHaveLength(1)
  })

  test('an agent note made editable is placed by the copy it opens', () => {
    const copied = {
      ...entry('mem:1'),
      source: 'encoded' as const,
      opens: 'doc:9',
    }
    const { inFolder } = placeNotes([copied], new Map([['doc:9', ['coll:a']]]))
    expect(inFolder('coll:a')).toEqual([copied])
  })
})

describe('folderPath', () => {
  const trips = collection({ collectionId: 'coll:trips', name: 'Trips' })
  const rome = collection({
    collectionId: 'coll:rome',
    name: 'Rome',
    parentId: 'coll:trips',
    documentIds: ['doc:1', 'doc:2'],
  })
  const food = collection({
    collectionId: 'coll:food',
    name: 'Food',
    parentId: 'coll:rome',
    documentIds: ['doc:1'],
  })
  const folders = noteFolders([food, rome, trips])

  test('the chain runs outermost first, from the folder the filing names', () => {
    expect(folderPath(folders, 'doc:1', 'coll:food')).toEqual([
      'Trips',
      'Rome',
      'Food',
    ])
  })

  test('a note in several folders shows the filed one, never a picked one', () => {
    expect(folderPath(folders, 'doc:1', 'coll:rome')).toEqual(['Trips', 'Rome'])
  })

  test('with no receipt, one folder is the path and several are none', () => {
    expect(folderPath(folders, 'doc:2')).toEqual(['Trips', 'Rome'])
    expect(folderPath(folders, 'doc:1')).toEqual([])
  })

  test('a receipt for the top level names no folder, so one membership is the path', () => {
    const withHome = noteFolders([
      collection({
        collectionId: 'coll:home',
        name: HOME_COLLECTION,
        kind: 'auto',
      }),
      food,
      rome,
      trips,
    ])
    expect(folderPath(withHome, 'doc:2', 'coll:home')).toEqual(['Trips', 'Rome'])
    // ...but several memberships are still none, whatever the top level says.
    expect(folderPath(withHome, 'doc:1', 'coll:home')).toEqual([])
    expect(folderPath(undefined, 'doc:2', 'coll:rome')).toEqual([])
    expect(folderPath(folders, 'doc:gone', 'coll:rome')).toEqual([
      'Trips',
      'Rome',
    ])
  })
})

describe('folderName', () => {
  test('keeps what the person typed, trimmed', () => {
    expect(folderName('  Garden ', [])).toBe('Garden')
  })

  test('an empty name becomes an untitled folder', () => {
    expect(folderName('   ', [])).toBe('Untitled folder')
  })

  test('a taken name gets a number, since Theorem would reuse that folder', () => {
    expect(folderName('Garden', ['garden'])).toBe('Garden 2')
    expect(folderName('Garden', ['Garden', 'Garden 2'])).toBe('Garden 3')
  })

  test("the default collection's name is taken even before it exists", () => {
    expect(folderName(HOME_COLLECTION, [])).toBe(`${HOME_COLLECTION} 2`)
  })
})

describe('requests', () => {
  test('a new folder is a manual collection', () => {
    expect(folderRequest('Garden', 'manual', headers)).toEqual({
      ...headers,
      schema: 'theorem-document/2',
      idempotencyKey: 'key-1',
      name: 'Garden',
      kind: 'manual',
    })
  })

  test('filing names the revision the person saw', () => {
    const summary = {
      documentId: 'note:1',
      revision: { position: 12, contentDigest: 'sha256:c' },
    }
    expect(fileRequest(summary, headers)).toEqual({
      ...headers,
      'If-Match': '12',
      documentIdPathParam: 'note:1',
      schema: 'theorem-document/2',
      idempotencyKey: 'key-1',
      documentId: 'note:1',
      expectedRevision: summary.revision,
    })
  })

  test('a move corrects the latest filing to the folder', () => {
    expect(correctionRequest('receipt:1', 'coll:a', headers)).toEqual({
      ...headers,
      receiptIdPathParam: 'receipt:1',
      schema: 'theorem-document/2',
      idempotencyKey: 'key-1',
      receiptId: 'receipt:1',
      destinationCollectionId: 'coll:a',
    })
  })

  test('a membership names its document, its folder, and the same key twice', () => {
    expect(membershipRequest('note:1', 'coll:a', headers)).toEqual({
      ...headers,
      documentId: 'note:1',
      body: {
        schema: 'theorem-document/2',
        idempotencyKey: 'key-1',
        collectionId: 'coll:a',
      },
    })
  })
})

describe('nested folders', () => {
  const trips = collection({ collectionId: 'coll:trips', name: 'Trips' })
  const rome = collection({
    collectionId: 'coll:rome',
    name: 'Rome',
    parentId: 'coll:trips',
  })
  const food = collection({
    collectionId: 'coll:food',
    name: 'Food',
    parentId: 'coll:rome',
  })
  const { folders } = noteFolders([food, rome, trips])

  test('a folder keeps the folder it sits in', () => {
    expect(folders.find((f) => f.collectionId === 'coll:rome')?.parentId).toBe(
      'coll:trips',
    )
  })

  test('a folder whose parent is not listed sits at the top level', () => {
    const { folders: orphaned } = noteFolders([rome])
    expect(orphaned[0]?.parentId).toBeNull()
  })

  test('a folder from a Theorem that does not nest sits at the top level', () => {
    const { parentId: _, ...flat } = trips
    expect(noteFolders([flat as Collection]).folders[0]?.parentId).toBeNull()
  })

  test('subfolders lists the folders inside one, or the top level', () => {
    expect(subfolders(folders, null).map((f) => f.name)).toEqual(['Trips'])
    expect(subfolders(folders, 'coll:trips').map((f) => f.name)).toEqual([
      'Rome',
    ])
  })

  test('a folder cannot go inside itself or anything inside it', () => {
    expect(canNest(folders, 'coll:trips', 'coll:trips')).toBe(false)
    expect(canNest(folders, 'coll:trips', 'coll:food')).toBe(false)
    expect(canNest(folders, 'coll:food', 'coll:trips')).toBe(true)
    expect(canNest(folders, 'coll:food', null)).toBe(true)
  })

  test('a folder already there is not moved there again', () => {
    expect(canNest(folders, 'coll:rome', 'coll:trips')).toBe(false)
    expect(canNest(folders, 'coll:trips', null)).toBe(false)
  })
})

describe('folder edits', () => {
  test('a new folder inside another names its parent', () => {
    expect(folderRequest('Rome', 'manual', headers, 'coll:trips')).toEqual({
      ...headers,
      schema: 'theorem-document/2',
      idempotencyKey: 'key-1',
      name: 'Rome',
      kind: 'manual',
      parentId: 'coll:trips',
    })
  })

  test('a rename sends only the name', () => {
    expect(updateRequest('coll:1', { name: 'Garden' }, headers)).toEqual({
      ...headers,
      collectionId: 'coll:1',
      schema: 'theorem-document/2',
      idempotencyKey: 'key-1',
      name: 'Garden',
    })
  })

  test('a move to the top level sends a null parent', () => {
    expect(updateRequest('coll:1', { parentId: null }, headers)).toEqual({
      ...headers,
      collectionId: 'coll:1',
      schema: 'theorem-document/2',
      idempotencyKey: 'key-1',
      parentId: null,
    })
  })

  test('a delete names only the folder', () => {
    expect(deleteRequest('coll:1', headers)).toEqual({
      ...headers,
      collectionId: 'coll:1',
    })
  })
})

describe('membership writes', () => {
  // The client's own requests reach the fake, so what Theorem is asked is what
  // this suite reads: no request is answered that was not installed here.
  const page = (
    window as unknown as { happyDOM: { setURL: (url: string) => void } }
  ).happyDOM
  beforeAll(() => page.setURL('http://localhost:3000'))
  afterAll(() => page.setURL('about:blank'))
  let restore = () => {}
  afterEach(() => restore())

  type Asked = { path: string; body: unknown; headers: Headers }

  /** One deployment's membership routes, recording every write they answer. */
  const deployment = (
    answer: (asked: Asked) => Response | unknown = () => undefined,
  ) => {
    const asked: Asked[] = []
    const take = async (_params: Record<string, string>, request: Request) => {
      const write = {
        path: new URL(request.url).pathname,
        body: await request.json(),
        headers: request.headers,
      }
      asked.push(write)
      return answer(write)
    }
    restore = installFakeTheorem({
      'GET /api/chat/v1/bootstrap': () => ({
        csrfToken: 'csrf',
        tenantId: 't',
        principalId: 'p',
      }),
      'POST /api/documents/v2/documents/:documentId/memberships': take,
      'POST /api/documents/v2/documents/:documentId/membership-retirements':
        take,
    })
    return asked
  }

  test('asserting a folder files nothing: one membership, no filing write', async () => {
    const asked = deployment(() => ({
      asserted: true,
      collectionId: 'coll:a',
      documentId: 'note:1',
      generation: 3,
      receiptId: 'membership:note:1:3',
      reused: false,
      schema: 'theorem-document/2',
    }))
    await bootstrap(true)
    await writeMembership('note:1', 'coll:a', true)
    // A filing write would have been a second request the fake has no answer
    // for, so the count is the whole record of what the note was asked to do.
    expect(asked).toHaveLength(1)
    expect(decodeURIComponent(asked[0]?.path ?? '')).toBe(
      '/api/documents/v2/documents/note:1/memberships',
    )
    expect(asked[0]?.body).toEqual({
      schema: 'theorem-document/2',
      idempotencyKey: asked[0]?.headers.get('Idempotency-Key'),
      collectionId: 'coll:a',
    })
    expect(asked[0]?.headers.get('X-CSRF-Token')).toBe('csrf')
  })

  test('retiring a folder names that folder alone', async () => {
    const asked = deployment(() => ({
      asserted: false,
      collectionId: 'coll:b',
      documentId: 'note:1',
      generation: 4,
      receiptId: 'membership:note:1:4',
      reused: false,
      schema: 'theorem-document/2',
    }))
    await bootstrap(true)
    await writeMembership('note:1', 'coll:b', false)
    expect(asked).toHaveLength(1)
    expect(decodeURIComponent(asked[0]?.path ?? '')).toBe(
      '/api/documents/v2/documents/note:1/membership-retirements',
    )
    // coll:a, the note's other folder, is not in the request at all.
    expect(asked[0]?.body).toMatchObject({ collectionId: 'coll:b' })
  })

  test('the filed shelf is refused by the authority, and nothing else is tried', async () => {
    const asked = deployment(() =>
      Response.json(
        {
          code: 'filed_destination',
          title:
            'the document is filed here; correcting its filing moves that shelf',
        },
        { status: 422 },
      ),
    )
    await bootstrap(true)
    const refused = await writeMembership('note:1', 'coll:a', false).catch(
      (error: unknown) => error,
    )
    expect(refused).toMatchObject({ statusCode: 422 })
    // The refusal is the answer, not a reason to file or move anything.
    expect(asked).toHaveLength(1)
  })
})

describe('renamed', () => {
  const recipes = { collectionId: 'coll:r', name: 'Recipes', parentId: null }
  const folders = [
    recipes,
    { collectionId: 'coll:g', name: 'Garden', parentId: null },
    { collectionId: 'coll:s', name: 'Soups', parentId: 'coll:r' },
  ]

  test('a new name is kept as typed, trimmed', () => {
    expect(renamed(folders, recipes, '  Cooking ')).toBe('Cooking')
  })

  test('the same name, or none, changes nothing', () => {
    expect(renamed(folders, recipes, 'Recipes')).toBeUndefined()
    expect(renamed(folders, recipes, '   ')).toBeUndefined()
  })

  test('a name taken beside it gets the next number', () => {
    expect(renamed(folders, recipes, 'Garden')).toBe('Garden 2')
  })

  test('a name taken only inside another folder is free', () => {
    expect(renamed(folders, recipes, 'Soups')).toBe('Soups')
  })
})

describe('latestFiledFolder', () => {
  test('is the shelf the last receipt names, and null (not undefined, which a query refuses) with none', () => {
    expect(latestFiledFolder([])).toBeNull()
    expect(
      latestFiledFolder([{ destinationCollectionId: 'a' }, { destinationCollectionId: 'b' }]),
    ).toBe('b')
  })
})
