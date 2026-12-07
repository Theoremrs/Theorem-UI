// SOURCING: bun:test over the pure parts of ./links (the decoders, which accept the contract's snake_case and the SDK's camelCase, and the mention rewrite) and linkMention through test/workspace's in-memory client, which keeps the If-Match conflict rule.
import { expect, test } from 'bun:test'
import { fakeWorkspace } from '../../../../test/workspace'
import { decodeLink, linkMention, linkMentionIn } from './links'
import type { Mention } from './links'

test('a link decodes from the contract and from the SDK shape alike', () => {
  const snake = decodeLink({
    from: 'People/Ada.md',
    target: 'Engine',
    resolved: 'Notes/Engine.md',
    kind: 'wikilink',
    heading: 'Parts',
    line: 3,
    fragment_exists: false,
    context: { text: 'See [[Engine#Parts]]', start: 4, end: 20 },
    from_entry_id: 'doc:a',
    resolved_entry_id: 'doc:e',
  })
  const camel = decodeLink({
    from: 'People/Ada.md',
    target: 'Engine',
    resolved: 'Notes/Engine.md',
    kind: 'wikilink',
    heading: 'Parts',
    line: 3,
    fragmentExists: false,
    context: { text: 'See [[Engine#Parts]]', start: 4, end: 20 },
    fromEntryId: 'doc:a',
    resolvedEntryId: 'doc:e',
  })
  expect(snake).toEqual(camel)
  expect(snake?.fragmentExists).toBe(false)
  expect(snake?.context?.end).toBe(20)
})

test('a property link keeps the property that holds it; a link to nothing resolves to null', () => {
  const link = decodeLink({
    from: 'a.md',
    target: 'Ada',
    kind: 'property',
    property: 'author',
    line: 1,
  })
  expect(link).toMatchObject({
    kind: 'property',
    property: 'author',
    resolved: null,
  })
  expect(decodeLink({ nonsense: true })).toBeUndefined()
})

const mention = (over: Partial<Mention> = {}): Mention => ({
  path: 'Notes/Log.md',
  entryId: 'doc:l',
  title: 'Log',
  line: 2,
  text: 'Met Ada Lovelace today',
  start: 4,
  end: 16,
  matched: 'title',
  value: 'Ada Lovelace',
  ...over,
})

test('a mention becomes a wikilink on its line and nowhere else', () => {
  const out = linkMentionIn(
    'Ada Lovelace opens\nMet Ada Lovelace today\nAda Lovelace again',
    mention(),
    'Ada Lovelace',
  )
  expect(out).toBe(
    'Ada Lovelace opens\nMet [[Ada Lovelace]] today\nAda Lovelace again',
  )
})

test('a mention that matched an alias keeps what was written as the display', () => {
  const out = linkMentionIn(
    'x\nMet Ada today',
    mention({
      start: 4,
      end: 7,
      value: 'Ada',
      matched: 'alias',
      text: 'Met Ada today',
    }),
    'Ada Lovelace',
  )
  expect(out).toBe('x\nMet [[Ada Lovelace|Ada]] today')
})

test('a moved occurrence is found again on its line, and a missing one is refused', () => {
  expect(
    linkMentionIn('x\nSo Met Ada Lovelace', mention(), 'Ada Lovelace'),
  ).toBe('x\nSo Met [[Ada Lovelace]]')
  expect(
    linkMentionIn('x\nnothing here', mention(), 'Ada Lovelace'),
  ).toBeUndefined()
  expect(
    linkMentionIn('one line', mention({ line: 9 }), 'Ada Lovelace'),
  ).toBeUndefined()
})

test('linking writes the note with If-Match and retries once when it changed underneath', async () => {
  const log = 'x\nMet Ada Lovelace today'
  const ws = fakeWorkspace({ 'Notes/Log.md': log })
  const out = await linkMention(ws.client, mention(), 'People/Ada Lovelace.md')
  expect(out.hash).toBeTruthy()
  expect(ws.text('Notes/Log.md')).toBe('x\nMet [[Ada Lovelace]] today')
  expect(ws.writes[0]!.expectedHash).toMatch(/^[0-9a-f]{64}$/)

  // Another writer edits the note between the read and the write.
  const racing = fakeWorkspace({ 'Notes/Log.md': log })
  const read = racing.client.readText
  let raced = false
  racing.client.readText = async (p) => {
    const got = await read(p)
    if (!raced) {
      raced = true
      await racing.client.write(p, `top\n${got.text}`)
    }
    return got
  }
  await linkMention(racing.client, mention(), 'People/Ada Lovelace.md')
  expect(racing.text('Notes/Log.md')).toBe('top\nx\nMet [[Ada Lovelace]] today')
  expect(racing.writes.length).toBe(3)
})
