import { expect, test } from 'bun:test'
import {
  byteCount,
  currentUpdate,
  currentWrite,
  progressState,
  readToolProgress,
  recordStale,
} from './tool-progress'
import type { ContentPart, ToolProgress } from './tool-progress'

const part = (extra: Record<string, unknown> = {}) => ({
  type: 'tool_progress',
  partId: 'p1',
  toolName: 'write_app',
  status: 'running',
  streaming: true,
  step: 1,
  callIndex: 0,
  bytesStreamed: 2048,
  linesStreamed: 40,
  ...extra,
})

const data = (extra: Record<string, unknown> = {}): ContentPart => ({
  type: 'data',
  name: 'theorem-tool_progress',
  data: part(extra),
})

const call = (extra: Partial<ContentPart> = {}): ContentPart => ({
  type: 'tool-call',
  toolCallId: 'c1',
  toolName: 'write_app',
  ...extra,
})

const artifact = (documentId: string): ContentPart => ({
  type: 'data',
  name: 'theorem-artifact',
  data: {
    type: 'artifact',
    partId: 'a1',
    artifactId: 'app',
    revision: '1',
    kind: 'app',
    payload: { title: 'App', documentId },
  },
})

const stateOf = (content: ReadonlyArray<ContentPart>, live = true) =>
  progressState(
    content,
    readToolProgress(content[0]?.data) as ToolProgress,
    0,
    live,
  )

test('reads the live part and the stored one, and nothing about other tools', () => {
  const live = readToolProgress(part({ title: 'Dunes', documentId: 'doc' }))
  expect(live).toMatchObject({
    partId: 'p1',
    toolName: 'write_app',
    streaming: true,
    bytes: 2048,
    lines: 40,
    title: 'Dunes',
    documentId: 'doc',
    modules: [],
    milestones: [],
  })
  expect(readToolProgress({ partId: 'p1', payload: part() })).toMatchObject({
    partId: 'p1',
    bytes: 2048,
  })
  expect(readToolProgress(part({ toolName: 'bash' }))).toBeUndefined()
  expect(readToolProgress(undefined)).toBeUndefined()
  expect(readToolProgress('write_app')).toBeUndefined()
})

test('everything optional may be missing or malformed', () => {
  expect(readToolProgress({ toolName: 'patch_app' })).toMatchObject({
    partId: 'patch_app:0:0',
    status: 'running',
    streaming: true,
    bytes: 0,
    lines: 0,
    modules: [],
    milestones: [],
    sourcePreview: undefined,
  })
  const odd = readToolProgress(
    part({
      bytesStreamed: -1,
      linesStreamed: Number.NaN,
      modules: [null, {}, { path: 'main.js', status: 'surprise' }],
      milestones: ['camera', 'camera', 4, ''],
      backgroundColor: 'url(https://example.invalid/pixel)',
      stageTone: 'loud',
    }),
  )
  expect(odd).toMatchObject({
    bytes: 0,
    lines: 0,
    modules: [{ path: 'main.js', status: 'streaming', bytes: 0, lines: 0 }],
    milestones: ['camera'],
    backgroundColor: undefined,
    stageTone: undefined,
  })
  expect(readToolProgress(part({ backgroundColor: '#0a0d1a' }))).toMatchObject({
    backgroundColor: '#0a0d1a',
  })
})

test('the source preview is held to 28 lines and 1800 characters', () => {
  const long = Array.from({ length: 200 }, (_, n) => `line ${n}`).join('\n')
  const kept = readToolProgress(part({ sourcePreview: long }))!.sourcePreview!
  expect(kept.split('\n')).toHaveLength(28)
  expect(kept.endsWith('line 199')).toBeTrue()
  expect(
    readToolProgress(part({ sourcePreview: 'x'.repeat(5000) }))!.sourcePreview,
  ).toHaveLength(1800)
})

test('what became of a call is read from what follows it, never from "complete" alone', () => {
  const done = { status: 'complete', streaming: false }
  expect(stateOf([data()])).toBe('writing')
  expect(stateOf([data({ status: 'complete', streaming: false })])).toBe(
    'checking',
  )
  expect(stateOf([data({ status: 'complete' }), call()])).toBe('checking')
  expect(stateOf([data(done), call({ result: {} })])).toBe('settled')
  expect(stateOf([data(done), call({ result: {}, isError: true })])).toBe(
    'refused',
  )
  // By id, a result says so even of a part that never stopped streaming.
  expect(
    stateOf([data({ callId: 'c1' }), call({ result: {}, isError: true })]),
  ).toBe('refused')
  // With no id, a call that has ended cannot be the one still being written.
  expect(stateOf([data(), call({ result: {} })])).toBe('writing')
  expect(stateOf([data({ status: 'incomplete' })])).toBe('interrupted')
  // The run ended with nothing to show for the call.
  expect(stateOf([data({ status: 'complete' })], false)).toBe('unsaved')
  // Cancelled: the last update still says it is streaming.
  expect(stateOf([data()], false)).toBe('interrupted')
  // An accepted call with no revision once the reply ends saved nothing.
  expect(stateOf([data(done), call({ result: {} })], false)).toBe('unsaved')
  // A patch can replace its App's part where it already stands.
  expect(
    progressState(
      [
        artifact('doc'),
        data({ ...done, documentId: 'doc' }),
        call({ result: {} }),
      ],
      readToolProgress(part({ ...done, documentId: 'doc' }))!,
      1,
      false,
    ),
  ).toBe('settled')
  const sent = { status: 'complete', streaming: false }
  expect(stateOf([data(sent), artifact('doc')], false)).toBe('settled')
  expect(
    stateOf([data({ ...sent, documentId: 'other' }), artifact('doc')]),
  ).toBe('checking')
  // A part still being written has no revision yet, whatever follows it.
  expect(stateOf([data(), artifact('doc')])).toBe('writing')
})

test('a call is matched by its id, or by the next call of its tool', () => {
  const other = call({ toolCallId: 'c0', result: {}, isError: true })
  expect(stateOf([data({ callId: 'c1' }), other])).toBe('writing')
  expect(stateOf([data(), call({ toolName: 'bash', result: {} })])).toBe(
    'writing',
  )
  // The next write's call is not this one's.
  expect(stateOf([data(), data({ partId: 'p2' }), call({ result: {} })])).toBe(
    'writing',
  )
})

test('one draft at a time: the newest open write of the latest step', () => {
  const two = [
    data({ partId: 'a', title: 'First' }),
    data({ partId: 'b', callIndex: 1, title: 'Second' }),
  ]
  expect(currentWrite(two, true)?.progress.partId).toBe('b')
  expect(
    currentWrite(
      [data({ partId: 'a' }), data({ partId: 'b', status: 'incomplete' })],
      true,
    )?.progress.partId,
  ).toBe('a')
  expect(
    currentWrite([data({ partId: 'a' }), data({ partId: 'b', step: 2 })], true)
      ?.progress.partId,
  ).toBe('b')
  expect(currentWrite([data({ toolName: 'patch_app' })], true)).toBeUndefined()
  expect(currentWrite([], true)).toBeUndefined()
})

test('an update is matched to its document', () => {
  const patch = data({ toolName: 'patch_app', documentId: 'doc' })
  expect(currentUpdate([patch], 'doc', true)?.state).toBe('writing')
  expect(currentUpdate([patch], 'other', true)).toBeUndefined()
  // A patch that names no document may be to the App on screen.
  expect(
    currentUpdate([data({ toolName: 'patch_app' })], 'doc', true)?.state,
  ).toBe('writing')
  expect(currentUpdate([data()], 'doc', true)).toBeUndefined()
})

/** The shape current servers send: no status, call id or line count. */
const old = (extra: Record<string, unknown> = {}): ContentPart => ({
  type: 'data',
  name: 'theorem-tool_progress',
  data: {
    type: 'tool_progress',
    partId: 'p1',
    callIndex: 0,
    toolName: 'write_app',
    documentId: null,
    title: null,
    bytesStreamed: 512,
    stage: 'receiving_source',
    modules: [],
    streaming: true,
    ...extra,
  },
})
const received = { stage: 'source_received', streaming: false }

test('the older shape: what it names is shown, and nothing is made up', () => {
  const progress = readToolProgress(
    old({
      modules: [
        { path: 'main.js', bytes: 400, status: 'writing' },
        { path: 'scene.js', bytes: 100, status: 'ready' },
        { path: 'gone.js', bytes: 0, status: 'deleted' },
        { path: 'odd.js', bytes: 1, status: 'something-new' },
      ],
    }).data,
  )!
  expect(progress).toMatchObject({
    status: 'running',
    streaming: true,
    step: 0,
    lines: 0,
    milestones: [],
    title: undefined,
    documentId: undefined,
    stack: undefined,
    stageTone: undefined,
    backgroundColor: undefined,
    sourcePreview: undefined,
  })
  expect(progress.modules.map((one) => [one.path, one.status])).toEqual([
    ['main.js', 'streaming'],
    ['scene.js', 'ready'],
    ['odd.js', 'streaming'],
  ])
  expect(stateOf([old()])).toBe('writing')
  expect(stateOf([old(received)])).toBe('checking')
  expect(stateOf([old(received), call()])).toBe('checking')
  expect(stateOf([old(received), call({ result: {} })])).toBe('settled')
  expect(stateOf([old()], false)).toBe('interrupted')
  expect(stateOf([old(received)], false)).toBe('unsaved')
})

test('a partId used again is read as the later call, not the finished one', () => {
  const first = call({ result: {}, isError: true })
  const retry = [old(), first]
  expect(stateOf(retry)).toBe('writing')
  // Seen while being written, the finished call stays somebody else's, in the
  // moment after the source arrives and before its own call shows.
  const stale = recordStale(new Map(), retry)
  expect([...stale.get('p1')!]).toEqual(['c1'])
  expect(recordStale(stale, retry)).toBe(stale)
  const sent = [old(received), first]
  const at = (content: ReadonlyArray<ContentPart>) =>
    progressState(
      content,
      readToolProgress(content[0]?.data) as ToolProgress,
      0,
      true,
      stale,
    )
  expect(at(sent)).toBe('checking')
  expect(at([...sent, artifact('doc')])).toBe('checking')
  expect(at([...sent, call({ toolCallId: 'c2' })])).toBe('checking')
  expect(
    at([...sent, call({ toolCallId: 'c2', result: {} }), artifact('doc')]),
  ).toBe('settled')
  // Read from history, the later call is the one that counts.
  expect(
    stateOf([old(received), first, call({ toolCallId: 'c2', result: {} })]),
  ).toBe('settled')
})

test('calls that name nothing answer the parts of their tool in order', () => {
  const content = [
    old({ ...received, partId: 'a' }),
    old({ ...received, partId: 'b', callIndex: 1 }),
    call({ toolCallId: 'a1', result: {}, isError: true }),
    call({ toolCallId: 'b1', result: {} }),
  ]
  const at = (index: number) =>
    progressState(
      content,
      readToolProgress(content[index]?.data) as ToolProgress,
      index,
      false,
    )
  expect(at(0)).toBe('refused')
  expect(at(1)).toBe('unsaved')
})

// An engine gives a call its own id and keeps the model's beside it.
const engineCall = (extra: Partial<ContentPart> = {}) =>
  call({ toolCallId: 'engine-1', providerCallId: 'c1', ...extra })

test("a call is found by the model's id for it", () => {
  const sent = data({ callId: 'c1', status: 'complete', streaming: false })
  expect(stateOf([sent, engineCall({ result: {}, isError: true })])).toBe(
    'refused',
  )
  expect(stateOf([sent, engineCall({ result: { saved: false } })])).toBe(
    'refused',
  )
  expect(stateOf([sent, engineCall({ result: { saved: true } })])).toBe(
    'settled',
  )
  // A script that made the write answers under the same id: not the write's.
  expect(
    stateOf([
      sent,
      engineCall({ toolName: 'run_code', result: {}, isError: true }),
    ]),
  ).toBe('checking')
})

test('an id used again for a later step is not answered by the earlier call', () => {
  const content = [
    engineCall({ result: {}, isError: true }),
    data({ callId: 'c1' }),
  ]
  expect(
    progressState(
      content,
      readToolProgress(content[1]?.data) as ToolProgress,
      1,
      true,
    ),
  ).toBe('writing')
})

const script = (extra: Partial<ContentPart> = {}) =>
  engineCall({ toolName: 'run_code', ...extra })
const drafted = data({
  callId: 'c1',
  documentId: 'doc',
  status: 'complete',
  streaming: false,
})

test('a script that caught a refused write says nothing was refused', () => {
  const content = [drafted, script({ result: {} })]
  expect(stateOf(content)).toBe('checking')
  expect(stateOf(content, false)).toBe('unsaved')
})

test('a script that saved an app and then failed still saved it', () => {
  const failed = script({ result: {}, isError: true })
  for (const live of [true, false])
    expect(stateOf([drafted, failed, artifact('doc')], live)).toBe('settled')
  // The same, when the last snapshot of the part never arrived.
  expect(
    stateOf(
      [data({ callId: 'c1', documentId: 'doc' }), failed, artifact('doc')],
      false,
    ),
  ).toBe('settled')
  // A patch can replace its App's part where the reply already has it.
  const patched = [
    artifact('doc'),
    data({
      callId: 'c1',
      toolName: 'patch_app',
      documentId: 'doc',
      status: 'complete',
      streaming: false,
    }),
    failed,
  ]
  expect(
    progressState(
      patched,
      readToolProgress(patched[1]?.data) as ToolProgress,
      1,
      false,
    ),
  ).toBe('settled')
})

test('a draft still running when its run has ended was stopped', () => {
  expect(stateOf([data({ callId: 'c1' })], false)).toBe('interrupted')
  expect(stateOf([data({ callId: 'c1' }), engineCall()], false)).toBe(
    'interrupted',
  )
})

const stateAt = (
  content: ReadonlyArray<ContentPart>,
  index: number,
  live = false,
  lost = false,
) =>
  progressState(
    content,
    readToolProgress(content[index]?.data) as ToolProgress,
    index,
    live,
    undefined,
    lost,
  )
const appOf = (documentId: string, title: string): ContentPart => ({
  type: 'data',
  name: 'theorem-artifact',
  data: {
    type: 'artifact',
    partId: documentId,
    artifactId: documentId,
    revision: '1',
    kind: 'app',
    payload: { title, documentId },
  },
})

test('once the run has ended, an App after the call wins over a part still streaming', () => {
  // The part's last snapshot was lost, or history holds a running one.
  expect(stateAt([data({ callId: 'c1' }), artifact('doc')], 0)).toBe('settled')
  expect(
    stateAt(
      [old({}), call({ toolCallId: 'c1', result: {} }), artifact('doc')],
      0,
    ),
  ).toBe('settled')
})

test('an unrelated write’s App does not settle a different call', () => {
  const content = [
    data({ callId: 'a', title: 'Dunes', status: 'complete' }),
    data({ partId: 'p2', callId: 'b', title: 'Kelp', status: 'complete' }),
    appOf('kelp-doc', 'Kelp'),
  ]
  expect(stateAt(content, 0)).toBe('unsaved')
  expect(stateAt(content, 1)).toBe('settled')
})

test('a run the page lost has no verdict', () => {
  expect(stateAt([data({ callId: 'c1' })], 0, false, true)).toBe('unknown')
  // What the run did say still holds.
  expect(
    stateAt([data({ callId: 'c1', status: 'incomplete' })], 0, false, true),
  ).toBe('interrupted')
  expect(
    stateAt(
      [data({ callId: 'c1' }), call({ result: {}, isError: true })],
      0,
      false,
      true,
    ),
  ).toBe('refused')
})

test('byte counts', () => {
  expect(byteCount(1536)).toBe('1.5 KB')
})
