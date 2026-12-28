import { expect, test } from 'bun:test'
import { toHistoryMessages } from '@/lib/theorem/message-history'
import {
  byteCount,
  currentUpdate,
  currentWrite,
  progressState,
  readToolProgress,
  recordStale,
  revisedAfter,
  superseded,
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

const artifact = (documentId: string, title = 'App'): ContentPart => ({
  type: 'data',
  name: 'theorem-artifact',
  data: {
    type: 'artifact',
    partId: 'a1',
    artifactId: 'app',
    revision: '1',
    kind: 'app',
    payload: { title, documentId },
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
  // An App already in the reply is not this call's, unless the call says it
  // saved it: a repeat of a saved call shows no App again.
  for (const [result, state] of [
    [{}, 'unsaved'],
    [{ saved: true }, 'settled'],
  ] as const)
    expect(
      progressState(
        [
          artifact('doc'),
          data({ ...done, documentId: 'doc' }),
          call({ result }),
        ],
        readToolProgress(part({ ...done, documentId: 'doc' }))!,
        1,
        false,
      ),
    ).toBe(state)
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

test('an App written before a patch is not proof that the patch saved', () => {
  // An older engine reuses one partId across steps, so in the saved reply the
  // patch's part stands where the write's did: ahead of the write's call and App.
  const write = [call({ toolCallId: 'w1', result: {} }), artifact('doc')]
  const patch = (extra: Record<string, unknown> = {}) => [
    old({ toolName: 'patch_app', documentId: 'doc', ...extra }),
    ...write,
  ]
  expect(stateOf(patch(), false)).toBe('interrupted')
  expect(stateOf(patch(received), false)).toBe('unsaved')
  expect(stateOf(patch(received))).toBe('checking')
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
  // A patch gets a part of its own, after the one the reply already has.
  expect(
    stateAt(
      [artifact('doc'), patchOf({ callId: 'c1' }), failed, artifact('doc')],
      1,
    ),
  ).toBe('settled')
})

/** A patch whose source has fully arrived. */
const patchOf = (extra: Record<string, unknown> = {}): ContentPart =>
  data({
    toolName: 'patch_app',
    documentId: 'doc',
    status: 'complete',
    streaming: false,
    ...extra,
  })

const patchCall = (id: string, extra: Partial<ContentPart> = {}): ContentPart =>
  call({ toolName: 'patch_app', toolCallId: id, providerCallId: id, ...extra })

const failedAt = (content: ReadonlyArray<ContentPart>, index: number) => ({
  progress: readToolProgress(content[index]?.data) as ToolProgress,
  index,
})

test('an earlier App of the document does not say a later patch of it saved', () => {
  const stopped = [artifact('doc'), patchOf({ partId: 'p2', callId: 'm2' })]
  expect(stateAt(stopped, 1)).toBe('unsaved')
  expect(stateAt(stopped, 1, false, true)).toBe('unknown')
  expect(stateAt(stopped, 1, true)).toBe('checking')
  // The call was made and the run ended before it answered.
  expect(stateAt([...stopped, patchCall('m2')], 1)).toBe('unsaved')
  // A script made it, and what the script says is not about the patch.
  const scripted = [
    ...stopped,
    script({
      toolCallId: 'm2',
      providerCallId: 'm2',
      result: { saved: false },
      isError: true,
    }),
  ]
  expect(stateAt(scripted, 1)).toBe('unsaved')
})

test('a repeat of a saved call is settled by the call’s own word', () => {
  const repeat = [
    patchCall('m1', { result: { saved: true } }),
    artifact('doc'),
    patchOf({ partId: 'p2', callId: 'm2', step: 2 }),
    patchCall('m2', { result: { saved: true } }),
  ]
  expect(stateAt(repeat, 2)).toBe('settled')
  // With no App of it anywhere in the reply, nothing says it can be used.
  expect(stateAt(repeat.slice(2), 0)).toBe('unsaved')
})

test('of two patches in a step, one’s App says nothing about the other', () => {
  const drafts = [
    patchOf({ partId: 'pa', callId: 'a', callIndex: 0 }),
    patchOf({ partId: 'pb', callId: 'b', callIndex: 1 }),
  ]
  const first = [patchCall('a', { result: { saved: true } }), artifact('doc')]
  const refused = [
    ...drafts,
    ...first,
    patchCall('b', { result: {}, isError: true }),
  ]
  expect(stateAt(refused, 0)).toBe('settled')
  expect(stateAt(refused, 1)).toBe('refused')
  expect(superseded(refused, failedAt(refused, 1))).toBe(false)
  // But the App did change after its source arrived, so it is not said to be
  // as it was.
  expect(revisedAfter(refused, failedAt(refused, 1).progress)).toBe(true)
  expect(revisedAfter(refused.slice(0, 2), failedAt(refused, 1).progress)).toBe(
    false,
  )
  // The run stopped before the second ran.
  const stopped = [...drafts, ...first]
  expect(stateAt(stopped, 1)).toBe('unsaved')
  expect(stateAt(stopped, 1, true)).toBe('checking')
  expect(superseded(stopped, failedAt(stopped, 1))).toBe(false)
  // The first refused and the second saved: still not a second attempt at it.
  const second = [
    ...drafts,
    patchCall('a', { result: {}, isError: true }),
    patchCall('b', { result: { saved: true } }),
    artifact('doc'),
  ]
  expect(superseded(second, failedAt(second, 0))).toBe(false)
})

test('a later step’s App makes good on a failed patch', () => {
  const retried = [
    patchOf({ partId: 'p1', callId: 'm1' }),
    patchCall('m1', { result: { saved: false } }),
    patchOf({ partId: 'p2', callId: 'm2', step: 2 }),
    patchCall('m2', { result: { saved: true } }),
    artifact('doc'),
  ]
  expect(stateAt(retried, 0)).toBe('refused')
  expect(superseded(retried, failedAt(retried, 0))).toBe(true)
})

test('a retry cut off before it ran leaves the refusal in view', () => {
  const content = [
    artifact('doc'),
    patchOf({ partId: 'p2', callId: 'm2' }),
    patchCall('m2', { result: { saved: false } }),
    patchOf({ partId: 'p3', callId: 'm3', step: 2 }),
  ]
  expect(stateAt(content, 1)).toBe('refused')
  expect(stateAt(content, 3)).toBe('unsaved')
  expect(superseded(content, failedAt(content, 1))).toBe(false)
})

test('an engine that numbers no step is judged from the failed call on', () => {
  const unnumbered = { step: undefined, callId: undefined }
  const sameStep = [
    patchOf({ ...unnumbered, partId: 'pa' }),
    patchOf({ ...unnumbered, partId: 'pb' }),
    patchCall('a', { result: { saved: true } }),
    artifact('doc'),
    patchCall('b', { result: {}, isError: true }),
  ]
  expect(superseded(sameStep, failedAt(sameStep, 1))).toBe(false)
  const firstRefused = [
    patchOf({ ...unnumbered, partId: 'pa' }),
    patchOf({ ...unnumbered, partId: 'pb' }),
    patchCall('a', { result: {}, isError: true }),
    patchCall('b', { result: { saved: true } }),
    artifact('doc'),
  ]
  expect(superseded(firstRefused, failedAt(firstRefused, 0))).toBe(false)
  const retried = [
    patchOf({ ...unnumbered, partId: 'pa' }),
    patchCall('a', { result: {}, isError: true }),
    patchOf({ ...unnumbered, partId: 'pb' }),
    patchCall('b', { result: { saved: true } }),
    artifact('doc'),
  ]
  expect(superseded(retried, failedAt(retried, 0))).toBe(true)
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

test('a later App under another title is the draft’s only if its own call made it', () => {
  const draft = data({ title: 'Dune field', streaming: false })
  const made = [call(), script({ result: {} })]
  // The write never answered; a script then made a different App.
  expect(
    stateOf([draft, ...made, artifact('other', 'Tide table')], false),
  ).toBe('unsaved')
  // Under the draft's own title it is still the draft's.
  expect(stateOf([draft, ...made, artifact('doc', 'Dune field')], false)).toBe(
    'settled',
  )
  // So is the App that follows its call, whatever the server named it.
  const renamed = [draft, call({ result: {} }), artifact('doc', 'Dune field 2')]
  expect(stateOf(renamed, false)).toBe('settled')
})

test('a draft cut off before its call takes no App a script made', () => {
  const cut = data({ title: 'Dune field', streaming: false })
  const later = artifact('other', 'Tide table')
  expect(stateOf([cut, script({ result: {} }), later], false)).toBe('unsaved')
  // With no call between them, the App that follows is still the draft's.
  expect(stateOf([cut, artifact('doc', 'Dune field 2')], false)).toBe('settled')
})

test('byte counts', () => {
  expect(byteCount(1536)).toBe('1.5 KB')
})

test('an untitled draft belongs to its own call even when another script saves an App', () => {
  const draft = data({ callId: 'write1', streaming: false })
  const own = call({ toolCallId: 'write1' })
  const later = script({
    toolCallId: 'script2',
    providerCallId: 'script2',
    result: {},
  })
  const saved = artifact('other', 'Tide table')
  expect(stateOf([draft, own, later, saved], false)).toBe('unsaved')
  expect(stateOf([draft, own, saved], false)).toBe('settled')
})

test('an interrupted untitled draft cannot claim a later script’s saved App', () => {
  const draft = data({
    callId: 'write1',
    streaming: false,
    status: 'incomplete',
  })
  const saved = artifact('other', 'Tide table')
  const later = script({
    providerCallId: 'script2',
    toolCallId: 'write1',
    result: {},
  })
  expect(stateOf([draft, later, saved], false)).toBe('interrupted')
  const same = script({ providerCallId: 'write1', result: {} })
  expect(stateOf([draft, same, saved], false)).toBe('settled')
  const byDocument = data({
    callId: 'write1',
    documentId: 'other',
    streaming: false,
    status: 'incomplete',
  })
  expect(stateOf([byDocument, later, saved], false)).toBe('settled')
})

test('the producing script distinguishes two drafts with the same title', () => {
  const cut = data({
    callId: 'a',
    title: 'Dunes',
    status: 'incomplete',
    streaming: false,
  })
  const second = data({
    partId: 'p2',
    callId: 'b',
    title: 'Dunes',
    status: 'complete',
    streaming: false,
  })
  const made = script({ toolCallId: 'a', providerCallId: 'b', result: {} })
  const saved = artifact('doc', 'Dunes')
  const content = [cut, second, made, saved]
  expect(stateAt(content, 0)).toBe('interrupted')
  expect(stateAt(content, 1)).toBe('settled')
  expect(stateAt([cut, made, saved], 0)).toBe('settled')
})

for (const [mode, first, second, provider] of [
  ['both ids', 'a', 'b', 'b'],
  ['missing provider', 'a', 'b', undefined],
  ['missing first id', undefined, 'b', 'b'],
  ['missing second id', 'a', undefined, 'b'],
  ['both progress ids missing', undefined, undefined, 'b'],
] as const) {
  test(`same-title script ownership with ${mode}`, () => {
    const content = [
      data({ partId: 'p1', callId: first, title: 'Map', status: 'incomplete' }),
      data({
        partId: 'p2',
        callId: second,
        title: 'Map',
        callIndex: 1,
        status: 'complete',
        streaming: false,
      }),
      script({ toolCallId: 'b', providerCallId: provider, result: {} }),
      artifact('doc2', 'Map'),
    ]
    expect(stateAt(content, 0)).toBe('interrupted')
    expect(stateAt(content, 1)).toBe(first || second ? 'settled' : 'unsaved')
  })
}

test('two older same-title drafts each settle from their own direct save', () => {
  const draft = (i: number) =>
    data({
      title: 'Map',
      partId: 'p' + i,
      step: 1,
      callIndex: i,
      streaming: false,
      callId: undefined,
      status: undefined,
    })
  const made = (i: number) =>
    call({ toolCallId: 'w' + i, result: { saved: true } })
  const content = [
    draft(0),
    draft(1),
    made(0),
    artifact('doc0', 'Map'),
    made(1),
    artifact('doc1', 'Map'),
  ]
  expect([stateAt(content, 0), stateAt(content, 1)]).toEqual([
    'settled',
    'settled',
  ])
  expect(stateAt(content.slice(0, 5), 1)).toBe('unsaved')
})

test('a script with one identified draft leaves both ambiguous drafts interrupted', () => {
  const drafts = [0, 1, 2].map((i) =>
    data({
      title: 'Map',
      partId: 'p' + i,
      step: 1,
      callIndex: i,
      streaming: false,
      callId: i === 2 ? 'cc' : undefined,
      status: i === 2 ? 'complete' : 'incomplete',
    }),
  )
  const content = [
    ...drafts,
    script({ providerCallId: 'cc', result: {} }),
    artifact('doc', 'Map'),
  ]
  expect([0, 1, 2].map((i) => stateAt(content, i))).toEqual([
    'interrupted',
    'interrupted',
    'settled',
  ])
})

for (const [mode, first, second] of [
  ['both ids', 'first', 'second'],
  ['only the first id', 'first', undefined],
  ['only the second id', undefined, 'second'],
  ['neither id', undefined, undefined],
] as const) {
  test(`interrupted draft before a completed direct write with ${mode}`, () => {
    const content = [
      data({
        partId: 'a',
        title: 'Map',
        callId: first,
        status: 'incomplete',
        streaming: false,
      }),
      data({
        partId: 'b',
        title: 'Map',
        callIndex: 1,
        callId: second,
        status: 'complete',
        streaming: false,
      }),
      call({ toolCallId: 'second', result: { saved: true } }),
      appOf('doc2', 'Map'),
    ]
    expect([stateAt(content, 0), stateAt(content, 1)]).toEqual([
      'interrupted',
      'settled',
    ])
  })
}

test('a streaming legacy draft leaves the direct call for the finished draft', () => {
  const content = [
    old({ title: 'Map' }),
    old({ ...received, partId: 'p2', callIndex: 1, title: 'Map' }),
    call({ toolCallId: 'second', result: { saved: true } }),
    appOf('doc2', 'Map'),
  ]
  expect([stateAt(content, 0), stateAt(content, 1)]).toEqual([
    'interrupted',
    'settled',
  ])
})

test('an explicitly named direct call is reserved before pairing completed drafts', () => {
  const drafts = [
    old({ ...received, title: 'Map' }),
    data({
      partId: 'p2',
      step: 0,
      callId: 'named',
      callIndex: 1,
      title: 'Map',
      status: 'complete',
    }),
  ]
  const content = [
    ...drafts,
    call({
      toolCallId: 'engine',
      providerCallId: 'named',
      result: { saved: true },
    }),
    appOf('doc2', 'Map'),
  ]
  expect([stateAt(content, 0), stateAt(content, 1)]).toEqual([
    'unsaved',
    'settled',
  ])
  const later = [
    ...content,
    call({ toolCallId: 'other', result: {}, isError: true }),
  ]
  expect([stateAt(later, 0), stateAt(later, 1)]).toEqual(['refused', 'settled'])
})

for (const toolName of ['patch_app', 'write_app'] as const) {
  for (const interrupted of [true, false]) {
    test(`one direct save for two legacy ${toolName} drafts, first interrupted=${interrupted}`, () => {
      const draft = { toolName, documentId: 'doc', title: 'Map' }
      const content = [
        old({ ...draft, ...(interrupted ? {} : received) }),
        old({ ...draft, ...received, partId: 'p2', callIndex: 1 }),
        call({ toolName, toolCallId: 'save', result: { saved: true } }),
        appOf('doc', 'Map'),
      ]
      expect([stateAt(content, 0), stateAt(content, 1)]).toEqual(
        interrupted ? ['interrupted', 'settled'] : ['settled', 'unsaved'],
      )
    })
  }
}

test('one reused patch part reports its last call and can receive several revisions', () => {
  const draft = old({ ...received, toolName: 'patch_app', documentId: 'doc' })
  const first = [
    draft,
    patchCall('a', { result: {} }),
    artifact('doc'),
    patchCall('b', { result: {} }),
  ]
  expect(stateAt(first, 0)).toBe('unsaved')
  expect(
    stateAt(
      [...first, artifact('other'), artifact('doc'), appOf('doc', 'Map')],
      0,
    ),
  ).toBe('settled')
})

test('a duplicate provider id cannot assign one direct call twice', () => {
  const content = [
    patchOf({ callId: 'id' }),
    patchOf({ partId: 'p2', callId: 'id' }),
    patchCall('id', { result: { saved: true } }),
    artifact('doc'),
  ]
  expect([stateAt(content, 0), stateAt(content, 1)]).toEqual([
    'settled',
    'unsaved',
  ])
})

test('ambiguous revision evidence cannot settle two drafts without a direct call', () => {
  const drafts = [patchOf(), patchOf({ partId: 'p2' })]
  for (const middle of [[], [script({ result: {} })]]) {
    const content = [...drafts, ...middle, artifact('doc')]
    expect([stateAt(content, 0), stateAt(content, 1)]).toEqual([
      'unsaved',
      'unsaved',
    ])
  }
  const identified = [
    patchOf({ callId: 'a' }),
    patchOf({ partId: 'p2', callId: 'b' }),
    script({ providerCallId: 'b', result: {} }),
    artifact('doc'),
  ]
  expect([stateAt(identified, 0), stateAt(identified, 1)]).toEqual([
    'unsaved',
    'settled',
  ])
})

test('a revision without a call needs one owner even across steps or missing document ids', () => {
  const drafts = [
    data({ partId: 'a', title: 'Map', step: 1, status: 'complete' }),
    data({ partId: 'b', title: 'Map', step: 2, status: 'complete' }),
  ]
  const rename = [
    data({ partId: 'a', status: 'complete' }),
    data({ partId: 'b', status: 'complete' }),
  ]
  for (const parts of [drafts, rename]) {
    const content = [...parts, artifact('doc', 'Map')]
    expect([stateAt(content, 0), stateAt(content, 1)]).toEqual([
      'unsaved',
      'unsaved',
    ])
  }
  const noDocument = {
    type: 'data',
    name: 'theorem-artifact',
    data: {
      type: 'artifact',
      partId: 'app',
      artifactId: 'app',
      revision: '1',
      kind: 'app',
      payload: { title: 'Map' },
    },
  }
  const distinct = [
    drafts[0]!,
    data({ partId: 'b', title: 'Lake', status: 'complete' }),
    noDocument,
  ]
  expect([stateAt(distinct, 0), stateAt(distinct, 1)]).toEqual([
    'settled',
    'unsaved',
  ])
})

test('an unmatched direct call cannot assign separate revisions to different unfinished drafts', () => {
  const content = [
    old({ toolName: 'patch_app', documentId: 'doc1' }),
    old({ toolName: 'patch_app', partId: 'p2', documentId: 'doc2' }),
    patchCall('a', { result: {} }),
    artifact('doc1'),
    artifact('doc2'),
  ]
  expect([stateAt(content, 0), stateAt(content, 1)]).toEqual([
    'interrupted',
    'interrupted',
  ])
})

test('a draft that appears after a direct call cannot own its revision', () => {
  const content = [patchCall('a', { result: {} }), patchOf(), artifact('doc')]
  expect(stateAt(content, 1)).toBe('unsaved')
})

test('calls sharing an id consume the named drafts in order', () => {
  const msg = [
    patchOf({ callId: 'z' }),
    patchOf({ partId: 'p2', callId: 'z' }),
    patchCall('a', { providerCallId: 'z', result: { saved: false } }),
    patchCall('b', { providerCallId: 'z', result: { saved: true } }),
    artifact('doc'),
  ]
  expect([stateAt(msg, 0), stateAt(msg, 1)]).toEqual(['refused', 'settled'])
})

test('only the unfinished owner can use a revision without a result', () => {
  const msg = [
    old({ title: 'Map' }),
    data({ partId: 'p2', callId: 'z', status: 'complete', title: 'Lake' }),
    call({ toolCallId: 'a' }),
    artifact('doc', 'Map'),
  ]
  expect([stateAt(msg, 0), stateAt(msg, 1)]).toEqual(['settled', 'unsaved'])
})

test('a stale saved revision does not settle a streaming replacement', () => {
  const msg = [
    old({ title: 'Lake' }),
    call({ result: { saved: true } }),
    artifact('doc', 'Map'),
  ]
  const stale = recordStale(new Map(), msg)
  expect(progressState(msg, failedAt(msg, 0).progress, 0, false, stale)).toBe(
    'interrupted',
  )
})

function retryHistory(slot: number, accepted: boolean, collapsed = false) {
  const draft = (i: number) => ({
    type: 'tool_progress',
    partId: 'p' + i,
    callIndex: i,
    toolName: 'patch_app',
    documentId: i === 0 ? 'Lake' : 'Map',
    streaming: false,
  })
  const invoke = (id: string, ok: boolean) => [
    {
      type: 'tool_call',
      partId: 'start' + id,
      toolCallId: id,
      toolName: 'patch_app',
      providerCallId: 'provider' + id,
    },
    {
      type: 'tool_result',
      partId: 'result' + id,
      toolName: 'patch_app',
      toolCallId: id,
      safeOutput: { saved: ok },
      status: ok ? 'complete' : 'failed',
    },
  ]
  const app = (documentId: string) => ({
    type: 'artifact',
    partId: documentId,
    artifactId: documentId,
    revision: '1',
    kind: 'app',
    payload: { title: documentId, documentId },
  })
  const parts = [
    draft(0),
    draft(1),
    ...invoke('a', !accepted),
    ...(!accepted ? [app('Lake')] : []),
    ...invoke('b', true),
    app('Map'),
    ...(collapsed ? [] : [draft(slot)]),
    ...invoke('c', accepted),
    ...(accepted ? [app('Lake')] : []),
  ].map((payload) => ({ partId: payload.partId, type: payload.type, payload }))
  return toHistoryMessages([
    {
      schema: 'theorem.chat.message.v1',
      messageId: 'm',
      tenantId: 't',
      threadId: 'thread',
      originBranchId: 'branch',
      role: 'assistant',
      createdAtMs: 0,
      parts,
    },
  ])[0]?.content as ReadonlyArray<ContentPart>
}

for (const slot of [0, 1]) {
  test(`rejected retry of patch slot ${slot} leaves the other save alone`, () => {
    const msg = retryHistory(slot, false)
    expect([stateAt(msg, 0), stateAt(msg, 1)]).toEqual(
      slot === 0 ? ['refused', 'settled'] : ['settled', 'refused'],
    )
  })
}
test('an accepted retry replaces the refusal for its own slot', () => {
  const msg = retryHistory(0, true)
  expect([stateAt(msg, 0), stateAt(msg, 1)]).toEqual(['settled', 'settled'])
})
test('collapsed history cannot identify which of two slots was retried', () => {
  const msg = retryHistory(0, false, true)
  expect(msg).toEqual(retryHistory(1, false, true))
  expect([stateAt(msg, 0), stateAt(msg, 1)]).toEqual(['settled', 'settled'])
})
test('a lone draft can still be retried without a slot', () => {
  const msg = [
    patchOf(),
    patchCall('a', { result: { saved: true } }),
    artifact('doc'),
    patchCall('b', { result: { saved: false } }),
  ]
  expect(stateAt(msg, 0)).toBe('refused')
})

test('an extra call can only reuse a slot from its own numbered step', () => {
  const msg = [
    patchOf({ step: 1, partId: 'a' }),
    patchCall('a', { result: { saved: true } }),
    artifact('doc'),
    patchOf({ step: 2, partId: 'b' }),
    patchCall('b', { result: { saved: true } }),
    artifact('doc'),
    patchCall('c', { result: { saved: false } }),
  ]
  expect([stateAt(msg, 0), stateAt(msg, 3)]).toEqual(['settled', 'refused'])
})

test('known slots take waiting drafts out of order and remove only their own entry', () => {
  const drafts = [patchOf({ partId: 'lake' }), patchOf({ partId: 'map' })]
  const map = patchCall('b', {
    progressPartId: 'map',
    result: { saved: false },
  })
  for (const progressPartId of ['lake', undefined]) {
    const lake = patchCall('a', { progressPartId, result: { saved: true } })
    const msg = [...drafts, map, lake, artifact('doc')]
    expect([stateAt(msg, 0), stateAt(msg, 1)]).toEqual(['settled', 'refused'])
  }
})

test('a missing slot cannot consume a waiting draft or reuse an earlier step', () => {
  const msg = [
    patchOf({ partId: 'lake', step: 1 }),
    patchCall('a', { result: { saved: true } }),
    artifact('doc'),
    patchOf({ partId: 'map', step: 2 }),
    patchCall('b', { progressPartId: 'lake', result: { saved: false } }),
  ]
  expect([stateAt(msg, 0), stateAt(msg, 3)]).toEqual(['settled', 'unsaved'])
})

test('a missing slot consumes only the matching named reservation', () => {
  const msg = [
    patchOf({ partId: 'named', callId: 'a' }),
    patchOf({ partId: 'waiting' }),
    patchCall('a', { progressPartId: 'missing', result: { saved: false } }),
    patchCall('a', { result: { saved: true } }),
    artifact('doc'),
  ]
  expect([stateAt(msg, 0), stateAt(msg, 1)]).toEqual(['refused', 'unsaved'])
})
