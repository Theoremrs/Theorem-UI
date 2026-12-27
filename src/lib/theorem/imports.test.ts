// The uploads route's real response shape, served in-process; no hosted backend is running.
import { TheoremError } from '@theoremharness/sdk'
import { afterAll, beforeAll, beforeEach, expect, spyOn, test } from 'bun:test'
import { bootstrap } from './client'
import {
  importRefusal,
  importsUnavailable,
  isImportRefusal,
  isLearning,
  isTerminalImportError,
  searchNotice,
  uploadFile,
} from './imports'
import type { ImportRecord } from './imports'

let uploads: Request[] = []
let uploadReply: () => Response
const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
let fetchSpy: ReturnType<typeof spyOn>
beforeAll(() => {
  page.setURL('http://localhost:3000/')
  fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
    input,
    init,
  ) => {
    const request = new Request(input, init)
    const path = new URL(request.url).pathname
    if (path.endsWith('/bootstrap'))
      return Response.json({ csrfToken: 'csrf', tenantId: 't' })
    uploads.push(request)
    return uploadReply()
  }) as typeof fetch)
})
afterAll(() => {
  fetchSpy.mockRestore()
  page.setURL('about:blank')
})
beforeEach(async () => {
  uploads = []
  // `{ record: ChatUpload }`, as rustyred-thg-server's uploads route answers.
  uploadReply = () =>
    Response.json(
      { record: { uploadId: 'upl_7', projectId: 'proj_1', state: 'ready' } },
      { status: 201 },
    )
  await bootstrap(true)
})

test('a file goes through the project uploads route and yields its upload id', async () => {
  const file = new File(['hello'], 'notes.md', { type: 'text/markdown' })
  expect(await uploadFile('proj_1', file)).toEqual({
    uploadId: 'upl_7',
    sha256: '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824',
  })
  expect(uploads).toHaveLength(1)
  const [sent] = uploads
  expect(new URL(sent!.url).pathname).toBe(
    '/api/chat/v1/projects/proj_1/uploads',
  )
  expect(sent!.headers.get('x-file-size')).toBe('5')
  expect(sent!.headers.get('x-content-sha256')).toBe(
    '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824',
  )
  expect(sent!.headers.get('X-CSRF-Token')).toBe('csrf')
})

test('an upload answer without an upload id is an error, not an import of nothing', async () => {
  uploadReply = () =>
    Response.json({ uploadId: 'top-level-is-not-the-shape' }, { status: 201 })
  const file = new File(['hello'], 'notes.md', { type: 'text/markdown' })
  await expect(uploadFile('proj_1', file)).rejects.toThrow(
    'Upload of notes.md answered 201',
  )
})

test('a ready import still being read for the UserModel keeps the list polling', () => {
  const record = (userModel?: ImportRecord['userModel']): ImportRecord => ({
    importId: 'imp_1',
    projectId: 'proj_1',
    kind: 'text',
    title: 'Notes',
    status: 'ready',
    userModel,
    createdAtMs: 1,
    updatedAtMs: 2,
  })
  expect(
    isLearning(record({ state: 'pending', applied: 0, held: 0, rejected: 0 })),
  ).toBe(true)
  expect(
    isLearning(record({ state: 'applied', applied: 1, held: 0, rejected: 0 })),
  ).toBe(false)
  expect(isLearning(record(undefined))).toBe(false)
})

test('missing project 404 is distinct from a server that does not serve imports yet', () => {
  const err = (statusCode: number, body?: unknown) =>
    new TheoremError({ message: `HTTP ${statusCode}`, statusCode, body })
  expect(importsUnavailable(err(404))).toBe('not-served')
  expect(importsUnavailable(err(404, { detail: 'not served here' }))).toBe(
    'not-served',
  )
  expect(importsUnavailable(err(405))).toBe('not-served')
  expect(
    importsUnavailable(err(404, { code: 'chat_resource_not_found' })),
  ).toBe('no-project')
  expect(importsUnavailable(err(404, { code: 'project_not_found' }))).toBe(
    'no-project',
  )
  expect(importsUnavailable(err(401))).toBeUndefined()
  expect(importsUnavailable(err(503))).toBeUndefined()
  expect(isTerminalImportError(err(401))).toBe(true)
  expect(isTerminalImportError(err(403))).toBe(true)
  expect(isTerminalImportError(err(404))).toBe(true)
  expect(isTerminalImportError(err(405))).toBe(true)
  expect(isTerminalImportError(err(500))).toBe(false)
  expect(isTerminalImportError(new Error('offline'))).toBe(false)

  const signedOut = importRefusal(err(401))
  expect(signedOut?.refusal).toBe('signed-out')
  expect(isImportRefusal(signedOut)).toBe(true)
  expect(searchNotice(signedOut)).toBeUndefined()
  expect(importRefusal(err(403))?.refusal).toBe('forbidden')
  expect(importRefusal(err(404))?.refusal).toBe('not-served')
  expect(
    importRefusal(err(404, { code: 'chat_resource_not_found' }))?.refusal,
  ).toBe('no-project')
  expect(importRefusal(err(503))).toBeUndefined()
  expect(isImportRefusal({ items: [] })).toBe(false)
})
