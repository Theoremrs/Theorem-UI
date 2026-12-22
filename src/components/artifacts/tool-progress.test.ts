import { expect, test } from 'bun:test'
import {
  byteCount,
  currentUpdate,
  currentWrite,
  progressState,
  readToolProgress,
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
    title: 'App',
    documentId,
  },
})

const stateOf = (content: ReadonlyArray<ContentPart>, live = true) =>
  progressState(
    content,
    readToolProgress(content[0].data) as ToolProgress,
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
  expect(stateOf([data()])).toBe('writing')
  expect(stateOf([data({ status: 'complete', streaming: false })])).toBe(
    'checking',
  )
  expect(stateOf([data({ status: 'complete' }), call()])).toBe('checking')
  expect(stateOf([data(), call({ result: {} })])).toBe('settled')
  expect(stateOf([data(), call({ result: {}, isError: true })])).toBe('refused')
  expect(stateOf([data({ status: 'incomplete' })])).toBe('interrupted')
  // The run ended with nothing to show for the call.
  expect(stateOf([data({ status: 'complete' })], false)).toBe('interrupted')
  expect(stateOf([data()], false)).toBe('interrupted')
  expect(stateOf([data(), artifact('doc')], false)).toBe('settled')
  expect(stateOf([data({ documentId: 'other' }), artifact('doc')])).toBe(
    'writing',
  )
})

test('a call is matched by its id, or by the next call of its tool', () => {
  const other = call({ toolCallId: 'c0', result: {}, isError: true })
  expect(stateOf([data({ callId: 'c1' }), other])).toBe('writing')
  expect(stateOf([data(), call({ toolName: 'bash', result: {} })])).toBe(
    'writing',
  )
  // The next write's call is not this one's.
  expect(
    stateOf([data(), data({ partId: 'p2' }), call({ result: {} })]),
  ).toBe('writing')
})

test('one draft at a time: the newest open write of the latest step', () => {
  const two = [
    data({ partId: 'a', title: 'First' }),
    data({ partId: 'b', callIndex: 1, title: 'Second' }),
  ]
  expect(currentWrite(two, true)?.progress.partId).toBe('b')
  expect(
    currentWrite(
      [two[0], data({ partId: 'b', status: 'incomplete' })],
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

test('byte counts', () => {
  expect(byteCount(1536)).toBe('1.5 KB')
})
