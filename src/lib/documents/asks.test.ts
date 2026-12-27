// SOURCING: bun:test over the ask runner with the real SDK client, send recovery
// and run tail. fetch is stubbed, as no Theorem is running.
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from 'bun:test'
import { waitFor } from '../../../test/workspace'
import { useDocumentAsks } from './ask-store'
import type { ObjectEntry } from '@/lib/objects/library'
import { askAbout, resumeAsks, stopAsk, writeNote } from './asks'
import { entryReference } from './mentions'
import type { AskedNote } from './asks'
import { Schema } from '@milkdown/kit/prose/model'
import { encodeNote } from '@/lib/theorem/note-canonical'
import { toBase64 } from '@/lib/blocks/state'

type Send = { key: string; text: string; contextReferences: unknown }

const runIds = new Map<string, string>()
let sends: Send[] = []
let cancelled: string[] = []
/** Sends whose reply is lost after Theorem received them. */
let lostReplies = 0
/** What a send waits for before it is answered. */
let held: Promise<void> | undefined
let documentReads: string[] = []
let documentPosition = 17
let documentFailure = false
let savedMarkdown = 'The whole note.'
const schema = new Schema({
  nodes: {
    doc: { content: '(paragraph | heading)+' },
    paragraph: { content: 'text*' },
    heading: { content: 'text*', attrs: { id: { default: '' } } },
    text: {},
  },
})
const parse = (text: string) =>
  schema.node('doc', null, [
    schema.node('paragraph', null, text ? schema.text(text) : undefined),
  ])
const documentSource = (text = 'The whole note.') => ({
  documentId: 'document-42',
  doc: parse(text),
  parse,
})
/** How the next sends are answered, in place of a run. */
let refusals: Response[] = []
/** What the third send waits for before it is answered. */
let thirdHeld: Promise<void> | undefined

/** How the next reads of a run's events are answered, in place of a reply. */
let eventAnswers: Array<() => Response> = []
const streamOf =
  (...list: object[]) =>
  () =>
    new Response(
      list.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''),
      { headers: { 'content-type': 'text/event-stream' } },
    )
const refusedRead = () => Response.json({ code: 'refused' }, { status: 401 })

const revisionConflict = () =>
  Response.json(
    {
      code: 'chat_revision_conflict',
      title: 'The chat changed before this mutation was committed',
      detail: 'chat revision conflict: expected 1, current 2',
    },
    { status: 409 },
  )

/** A finished run, whose reply says which run wrote it. */
const events = (runId: string) =>
  [
    {
      seq: 1,
      sourceEventType: 'CHAT.MESSAGE.PART',
      payload: { part: { partId: 'p1', type: 'text', text: `From ${runId}` } },
    },
    { seq: 2, sourceEventType: 'RUN.CLOSED', payload: {} },
  ]
    .map((event) => `data: ${JSON.stringify(event)}\n\n`)
    .join('')

async function theoremApi(input: RequestInfo | URL, init?: RequestInit) {
  const request = new Request(input, init)
  const path = new URL(request.url).pathname
  // As Theorem answers: the principal is what a saved send's owner is checked
  // against when it is replayed.
  if (path.endsWith('/bootstrap'))
    return Response.json({
      csrfToken: 'csrf',
      tenantId: 't',
      principalId: 'person',
    })
  if (path.startsWith('/api/documents/v2/documents/')) {
    documentReads.push(path)
    if (documentFailure)
      return Response.json(
        {
          detail: 'The selected note is unavailable',
          code: 'document_not_found',
        },
        { status: 404 },
      )
    return Response.json({
      summary: {
        documentId: 'document-42',
        documentKind: 'authored',
        revision: { position: documentPosition, contentDigest: 'hash' },
      },
      canonical: {
        placement: 'inline',
        bytesBase64: toBase64(encodeNote(savedMarkdown)),
      },
      markdownProjection: 'STALE PROJECTION MUST NOT BE USED',
    })
  }
  if (path.endsWith('/events')) {
    const answer = eventAnswers.shift()
    if (answer) return answer()
    return new Response(events(path.split('/').at(-2)!), {
      headers: { 'content-type': 'text/event-stream' },
    })
  }
  // A run's snapshot, asked for when its stream drops: still running.
  if (/\/runs\/[^/]+$/.test(path))
    return Response.json({
      schema: 'theorem.chat.run-snapshot/v1',
      runId: path.split('/').at(-1),
      threadId: 'thread-1',
      status: 'running',
      terminal: false,
      actor: 'agent',
      events: [],
      nextAfterSeq: 1,
      hasMore: false,
      undeliveredMessages: [],
    })
  if (path.endsWith('/cancel')) {
    cancelled.push(path.split('/').at(-2)!)
    return Response.json({})
  }
  if (path.endsWith('/messages') && request.method === 'POST') {
    const key = request.headers.get('Idempotency-Key') ?? ''
    const { text, contextReferences } = (await request.json()) as {
      text: string
      contextReferences: unknown
    }
    sends.push({ key, text, contextReferences })
    await held
    if (sends.length === 3) await thirdHeld
    if (lostReplies > 0) {
      lostReplies -= 1
      throw new TypeError('Network disconnected')
    }
    const refusal = refusals.shift()
    if (refusal) return refusal
    const runId = runIds.get(key) ?? `run-${runIds.size + 1}`
    runIds.set(key, runId)
    return Response.json({ run: { runId } }, { status: 201 })
  }
  return Response.json({
    thread: { selectedBranchId: 'branch-1', revision: 1 },
    messages: [],
  })
}

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
let fetchSpy: ReturnType<typeof spyOn>
beforeAll(() => {
  page.setURL('http://localhost:3000/')
  fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(
    theoremApi as typeof fetch,
  )
})
afterAll(() => {
  fetchSpy.mockRestore()
  page.setURL('about:blank')
})

/** A note with a conversation of its own, as each test's sends stay apart. */
function aNote(): AskedNote {
  const id = crypto.randomUUID()
  const note = {
    key: `note-${id}`,
    projectId: 'project-1',
    workspaceId: 'workspace-1',
    path: 'note.md',
    title: 'Note',
    text: 'The whole note.',
  }
  useDocumentAsks.getState().setThread(note.key, `thread-${id}`)
  return note
}

const ask = (note: AskedNote, question: string, sendKey?: string) =>
  askAbout(
    note,
    question,
    { part: 'selected text', text: 'The whole', at: 0 },
    { exact: 'The whole' },
    sendKey,
  )

const stored = (note: AskedNote, id: string) =>
  useDocumentAsks.getState().asks[note.key]?.find((known) => known.id === id)

const settled = (note: AskedNote, id: string, status: string) =>
  waitFor(() => stored(note, id)?.status === status)

beforeEach(() => {
  eventAnswers = []
  runIds.clear()
  sends = []
  cancelled = []
  lostReplies = 0
  held = undefined
  documentReads = []
  documentPosition = 17
  documentFailure = false
  savedMarkdown = 'The whole note.'
  refusals = []
  thirdHeld = undefined
})

test('a document-backed ask reads and sends the canonical note identity and saved revision', async () => {
  const note = { ...aNote(), documentSource: documentSource() }
  const id = ask(note, 'Explain')
  await settled(note, id, 'done')
  expect(documentReads).toEqual([
    '/api/documents/v2/documents/document-42/snapshot',
  ])
  expect(sends[0]?.contextReferences).toEqual([
    {
      location: {
        resource: {
          kind: 'graph-object',
          objectId: 'document-42',
          objectType: 'authored',
        },
        revision: '17',
      },
      excerpt: 'The whole',
      label: 'Note · selected text',
      markable: true,
    },
  ])
})

test('a failed canonical note read does not send an unpinned file fallback', async () => {
  documentFailure = true
  const note = { ...aNote(), documentSource: documentSource() }
  const id = ask(note, 'Explain')
  await settled(note, id, 'failed')
  expect(stored(note, id)?.error).toContain('The selected note is unavailable')
  expect(sends).toHaveLength(0)
})

test('recovery replays the already pinned document revision without reading its newer contents', async () => {
  const note = { ...aNote(), documentSource: documentSource() }
  lostReplies = 1
  const first = ask(note, 'Explain')
  await settled(note, first, 'failed')
  documentPosition = 18
  const retry = ask(note, 'Explain', stored(note, first)?.sendKey)
  useDocumentAsks.getState().dismiss(note.key, first)
  await settled(note, retry, 'done')
  expect(documentReads).toHaveLength(1)
  expect(sends).toHaveLength(2)
  expect(sends[1]?.contextReferences).toEqual(sends[0]?.contextReferences)
  expect(sends[1]?.contextReferences).toMatchObject([
    { location: { revision: '17' } },
  ])
})

test('a definitive refusal lets a document retry admit its current saved revision', async () => {
  const note = { ...aNote(), documentSource: documentSource() }
  lostReplies = 1
  const first = ask(note, 'Explain')
  await settled(note, first, 'failed')
  documentPosition = 18
  refusals = [revisionConflict()]
  const retry = ask(note, 'Explain', stored(note, first)?.sendKey)
  useDocumentAsks.getState().dismiss(note.key, first)
  await settled(note, retry, 'done')
  expect(documentReads).toHaveLength(2)
  expect(sends).toHaveLength(3)
  expect(sends[1]?.contextReferences).toEqual(sends[0]?.contextReferences)
  expect(sends[1]?.contextReferences).toMatchObject([
    { location: { revision: '17' } },
  ])
  expect(sends[2]?.contextReferences).toMatchObject([
    { location: { revision: '18' } },
  ])
  expect(stored(note, retry)?.error).toBeUndefined()
})

test('unsaved or stale editor content cannot be tagged with a newer canonical revision', async () => {
  const note = {
    ...aNote(),
    documentSource: documentSource('Unsaved edited paragraph'),
  }
  const id = ask(note, 'Explain')
  await settled(note, id, 'failed')
  expect(stored(note, id)?.error).toContain('Save or refresh')
  expect(stored(note, id)?.question).toBe('Explain')
  expect(sends).toHaveLength(0)
})

test('frontmatter does not change the saved prose selection', async () => {
  savedMarkdown = '---\ntitle: Metadata\n---\nThe whole note.'
  const note = { ...aNote(), documentSource: documentSource() }
  const id = ask(note, 'Explain')
  await settled(note, id, 'done')
  expect(sends[0]?.contextReferences).toMatchObject([
    { location: { revision: '17' } },
  ])
})

test('the empty paragraph an editor keeps after a last block is not an unsaved edit', async () => {
  const note = {
    ...aNote(),
    documentSource: {
      ...documentSource(),
      doc: schema.node('doc', null, [
        schema.node('paragraph', null, schema.text('The whole note.')),
        schema.node('paragraph'),
      ]),
    },
  }
  const id = ask(note, 'Explain')
  await settled(note, id, 'done')
  expect(sends).toHaveLength(1)
})

test('a heading id the editor derived from its text is not an unsaved edit', async () => {
  savedMarkdown = '# Leverage points'
  const heading = (id: string) =>
    schema.node('heading', { id }, schema.text('Leverage points'))
  const note = {
    ...aNote(),
    documentSource: {
      documentId: 'document-42',
      doc: schema.node('doc', null, [heading('leverage-points')]),
      parse: (markdown: string) =>
        schema.node('doc', null, [
          markdown.startsWith('# ') ? heading('') : parse(markdown).child(0),
        ]),
    },
  }
  const id = ask(note, 'Explain')
  await settled(note, id, 'done')
  expect(sends).toHaveLength(1)
})

test('a note the person writes is kept as theirs, done, and asks Theorem nothing', () => {
  const note = aNote()
  const id = writeNote(
    note.key,
    'selected paragraph',
    { exact: 'The whole note.' },
    'Check the numbers.',
  )
  expect(stored(note, id)).toMatchObject({
    question: '',
    reply: 'Check the numbers.',
    status: 'done',
    author: 'person',
  })
  expect(typeof stored(note, id)?.at).toBe('number')
  expect(sends).toHaveLength(0)
  expect(documentReads).toHaveLength(0)
})

describe('a send whose reply was lost', () => {
  test('is recovered for its ask before the next ask takes its turn', async () => {
    const note = aNote()
    lostReplies = 1
    const first = ask(note, 'First')
    await settled(note, first, 'failed')

    const second = ask(note, 'Second')
    await settled(note, second, 'done')

    expect(stored(note, first)).toMatchObject({
      status: 'done',
      runId: 'run-1',
      reply: 'From run-1',
    })
    expect(stored(note, first)?.error).toBeUndefined()
    expect(stored(note, second)).toMatchObject({
      runId: 'run-2',
      reply: 'From run-2',
    })
    const [lost, replay, next] = sends
    expect(sends.map((send) => send.text)).toEqual(['First', 'First', 'Second'])
    expect(replay?.key).toBe(lost?.key ?? '')
    expect(next?.key).not.toBe(lost?.key)
  })

  test('is what a retry follows, without asking again', async () => {
    const note = aNote()
    lostReplies = 1
    const first = ask(note, 'First')
    await settled(note, first, 'failed')

    const retry = ask(note, 'First', stored(note, first)?.sendKey)
    useDocumentAsks.getState().dismiss(note.key, first)
    await settled(note, retry, 'done')

    expect(stored(note, retry)).toMatchObject({
      runId: 'run-1',
      reply: 'From run-1',
    })
    expect(sends).toHaveLength(2)
    expect(sends[1]?.key).toBe(sends[0]?.key ?? '')
  })

  test.each(['failed', 'running'] as const)(
    'is recovered when the note opens again on a %s ask',
    async (status) => {
      const note = aNote()
      lostReplies = 1
      const first = ask(note, 'First')
      await settled(note, first, 'failed')
      useDocumentAsks.getState().patch(note.key, first, { status })

      resumeAsks(note.key)
      await settled(note, first, 'done')

      expect(stored(note, first)).toMatchObject({
        runId: 'run-1',
        reply: 'From run-1',
      })
    },
  )

  test('is cancelled when the person stopped its ask', async () => {
    const note = aNote()
    lostReplies = 1
    const first = ask(note, 'First')
    await settled(note, first, 'failed')
    stopAsk(note.key, first)

    const second = ask(note, 'Second')
    await settled(note, second, 'done')

    expect(stored(note, first)?.status).toBe('stopped')
    expect(stored(note, first)?.runId).toBeUndefined()
    expect(cancelled).toEqual(['run-1'])
    expect(stored(note, second)?.runId).toBe('run-2')
  })

  test('is cancelled when its ask was dismissed', async () => {
    const note = aNote()
    lostReplies = 1
    const first = ask(note, 'First')
    await settled(note, first, 'failed')
    useDocumentAsks.getState().dismiss(note.key, first)

    const second = ask(note, 'Second')
    await settled(note, second, 'done')

    expect(cancelled).toEqual(['run-1'])
    expect(stored(note, second)?.runId).toBe('run-2')
  })

  test('holds the next ask back, and says why, until a replay gets through', async () => {
    const note = aNote()
    lostReplies = 2
    const first = ask(note, 'First')
    await settled(note, first, 'failed')

    const second = ask(note, 'Second')
    await settled(note, second, 'failed')

    expect(stored(note, second)?.error).toBe(stored(note, first)?.error)
    expect(stored(note, second)?.error).not.toContain('awaiting recovery')
    expect(sends.map((send) => send.text)).toEqual(['First', 'First'])

    const third = ask(note, 'Third')
    await settled(note, third, 'done')

    expect(stored(note, first)?.runId).toBe('run-1')
    expect(stored(note, third)?.runId).toBe('run-2')
  })

  test('stops with its ask, even while the replay is under way', async () => {
    const note = aNote()
    lostReplies = 1
    const first = ask(note, 'First')
    await settled(note, first, 'failed')

    const { promise, resolve } = Promise.withResolvers<void>()
    held = promise
    resumeAsks(note.key)
    await waitFor(() => stored(note, first)?.status === 'running')
    stopAsk(note.key, first)
    resolve()

    const second = ask(note, 'Second')
    await settled(note, second, 'done')

    expect(stored(note, first)?.status).toBe('stopped')
    expect(cancelled).toEqual(['run-1'])
    expect(stored(note, second)?.runId).toBe('run-2')
  })
})

describe('a send Theorem refuses for good', () => {
  async function lostSend(note: AskedNote) {
    lostReplies = 1
    const first = ask(note, 'First')
    await settled(note, first, 'failed')
    refusals = [revisionConflict()]
    return first
  }

  test('fails its ask, says why, and lets the next ask through', async () => {
    const note = aNote()
    const first = await lostSend(note)

    const second = ask(note, 'Second')
    await settled(note, second, 'done')

    expect(stored(note, first)?.status).toBe('failed')
    expect(stored(note, first)?.error).toBe(
      'Your message was not sent. The chat changed before this mutation was committed',
    )
    expect(stored(note, second)?.runId).toBe('run-1')
    expect(sends.map((send) => send.text)).toEqual(['First', 'First', 'Second'])
    expect(sends[2]?.key).not.toBe(sends[0]?.key ?? '')
  })

  test('is sent afresh by a retry', async () => {
    const note = aNote()
    const first = await lostSend(note)

    const retry = ask(note, 'First', stored(note, first)?.sendKey)
    useDocumentAsks.getState().dismiss(note.key, first)
    await settled(note, retry, 'done')

    expect(stored(note, retry)).toMatchObject({
      runId: 'run-1',
      reply: 'From run-1',
    })
    expect(stored(note, retry)?.error).toBeUndefined()
    expect(sends.map((send) => send.text)).toEqual(['First', 'First', 'First'])
    expect(sends[1]?.key).toBe(sends[0]?.key ?? '')
    expect(sends[2]?.key).not.toBe(sends[0]?.key ?? '')
  })

  test('can still be stopped during the retry that sends it afresh', async () => {
    const note = aNote()
    const first = await lostSend(note)
    const { promise, resolve } = Promise.withResolvers<void>()
    thirdHeld = promise

    const retry = ask(note, 'First', stored(note, first)?.sendKey)
    useDocumentAsks.getState().dismiss(note.key, first)
    await waitFor(() => sends.length === 3)
    stopAsk(note.key, retry)
    resolve()
    await waitFor(() => cancelled.length === 1)

    expect(stored(note, retry)?.status).toBe('stopped')
    expect(cancelled).toEqual(['run-1'])
  })

  test.each(['stopped', 'dismissed'] as const)(
    'does not fail the next ask when its ask was %s',
    async (how) => {
      const note = aNote()
      const first = await lostSend(note)
      if (how === 'stopped') stopAsk(note.key, first)
      else useDocumentAsks.getState().dismiss(note.key, first)

      const second = ask(note, 'Second')
      await settled(note, second, 'done')

      expect(stored(note, second)?.error).toBeUndefined()
      expect(stored(note, second)?.runId).toBe('run-1')
      expect(cancelled).toEqual([])
    },
  )

  test('fails its ask when the note opens again, and frees the note', async () => {
    const note = aNote()
    const first = await lostSend(note)
    useDocumentAsks.getState().patch(note.key, first, { status: 'running' })

    resumeAsks(note.key)
    await settled(note, first, 'failed')

    expect(stored(note, first)?.error).toContain('Your message was not sent.')
    const second = ask(note, 'Second')
    await settled(note, second, 'done')
    expect(stored(note, second)?.runId).toBe('run-1')
  })
})

describe('a run read in steps that carry no content', () => {
  const answered = {
    seq: 2,
    sourceEventType: 'CHAT.MESSAGE.PART',
    payload: { part: { partId: 'p1', type: 'text', text: 'The answer.' } },
  }
  const started = { seq: 1, sourceEventType: 'RUN.STARTED', payload: {} }
  const ending = (sourceEventType: string, payload: object = {}) => ({
    seq: 3,
    sourceEventType,
    payload,
  })

  /** A note reopened on an ask whose run was still going. */
  async function reopened(reply = '', cursor?: number) {
    const key = `note-${crypto.randomUUID()}`
    useDocumentAsks.getState().add(key, {
      id: 'a',
      question: 'Why?',
      passage: { exact: 'x' },
      part: 'body',
      reply,
      cursor,
      marks: [],
      edits: {},
      status: 'running',
      runId: `run-${key}`,
    })
    resumeAsks(key)
    const ask = () => useDocumentAsks.getState().asks[key]![0]!
    await waitFor(() => ask().status !== 'running', { timeout: 4_000 })
    return ask()
  }

  test('a run that fails before its first part shows its own error', async () => {
    eventAnswers = [
      streamOf(ending('RUN.FAILED', { message: 'The model refused.' })),
    ]
    expect(await reopened()).toMatchObject({
      status: 'failed',
      error: 'The model refused.',
    })
  })

  test('a run cancelled before its first part is stopped', async () => {
    eventAnswers = [streamOf(ending('RUN.CANCELLED'))]
    const ask = await reopened()
    expect(ask.status).toBe('stopped')
    expect(ask.error).toBeUndefined()
  })

  test('a stream dropped before the first part is followed to the answer', async () => {
    eventAnswers = [streamOf(started), streamOf(answered, ending('RUN.CLOSED'))]
    expect(await reopened()).toMatchObject({
      status: 'done',
      reply: 'The answer.',
    })
  })

  test('a replay that drops partway keeps the longer stored reply', async () => {
    const first = {
      seq: 1,
      sourceEventType: 'CHAT.MESSAGE.PART',
      payload: { part: { partId: 'p0', type: 'text', text: 'First.' } },
    }
    eventAnswers = [streamOf(first), refusedRead]
    const resumed = await reopened('First.\n\nThe answer.', 2)
    expect(resumed.status).toBe('failed')
    expect(resumed.reply).toBe('First.\n\nThe answer.')
  })

  test('a reply records how far it reaches, and a full replay renews it', async () => {
    eventAnswers = [streamOf(answered, ending('RUN.CLOSED'))]
    expect(await reopened('Stale.', 2)).toMatchObject({
      status: 'done',
      reply: 'The answer.',
      cursor: 3,
    })
  })

  test.each([
    ['on the first read', [refusedRead]],
    ['after a dropped stream', [streamOf(started), refusedRead]],
  ] as const)(
    'a read refused %s keeps the stored reply and says why',
    async (_, answers) => {
      eventAnswers = [...answers]
      const ask = await reopened('Stored words.')
      expect(ask.status).toBe('failed')
      expect(ask.reply).toBe('Stored words.')
      expect(ask.error).toBeDefined()
      expect(ask.error).not.toContain('filter')
    },
  )
})

test('a model that cannot start fails the ask without holding up the next', async () => {
  const note = aNote()
  refusals = [
    Response.json(
      {
        code: 'chat_run_start_pending',
        detail: 'chat_model_unknown: no such model',
      },
      { status: 422 },
    ),
  ]
  const first = ask(note, 'First')
  await settled(note, first, 'failed')

  expect(stored(note, first)?.error).toContain('chat_model_unknown')
  expect(stored(note, first)?.error).not.toContain('Reload')

  const second = ask(note, 'Second')
  await settled(note, second, 'done')
  expect(stored(note, second)?.runId).toBe('run-1')
  expect(sends[1]?.key).not.toBe(sends[0]?.key ?? '')
})

test('opening a note stops an ask that never reached Theorem', async () => {
  const note = aNote()
  const id = crypto.randomUUID()
  useDocumentAsks.getState().add(note.key, {
    id,
    question: 'First',
    passage: { exact: 'The whole' },
    part: 'selected text',
    reply: '',
    marks: [],
    edits: {},
    status: 'running',
  })

  resumeAsks(note.key)

  expect(stored(note, id)?.status).toBe('stopped')
  expect(sends).toHaveLength(0)
})

test('objects @-named in the question travel with it as context', async () => {
  const note = aNote()
  const alpha = {
    ref: 'record:project/p-1',
    title: 'Alpha',
    cls: { id: 'project', type: { name_singular: 'project' } },
    record: { id: 'p-1', values: {}, relations: {} },
  } as unknown as ObjectEntry
  const id = askAbout(
    note,
    'How is @Alpha going?',
    { part: 'selected text', text: 'The whole', at: 0 },
    { exact: 'The whole' },
    undefined,
    [entryReference(alpha)],
  )
  await settled(note, id, 'done')
  expect(sends[0]?.contextReferences).toMatchObject([
    { label: 'Note · selected text' },
    { label: 'Note' },
    {
      location: {
        resource: { kind: 'record', objectType: 'project', objectId: 'p-1' },
      },
      label: 'Alpha',
    },
  ])
})
