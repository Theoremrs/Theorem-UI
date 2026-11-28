// SOURCING: bun:test over the mention encoding and Markdown serialization (./mention); the directive vectors are Theorem's own (theorem-surface-contracts resource_api tests composer_directives_parse_to_their_exact_resources, quoted_directives_and_malformed_names_are_handled_without_guessing, written_directives_read_back_as_the_same_resource), so the client writes and reads what the owner projects.
import { describe, expect, test } from 'bun:test'
import {
  MENTION_EFFECTS,
  MENTION_NODE_SPEC,
  decodeIdentity,
  encodeIdentity,
  mentionDirective,
  mentionMarkdown,
  mentionNodeMarkdown,
  parseDirectiveMentions,
  parseMentions,
  resourceFromDirective,
  serializeMentions,
} from './mention'
import type { ResourceIdentity } from './types'

const SAMPLES: ResourceIdentity[] = [
  { kind: 'file', workspaceId: 'theorem:v', path: 'notes/a b|c:d.md' },
  { kind: 'record', objectType: 'company', objectId: 'rec 1' },
  { kind: 'document', documentId: 'doc:1' },
  { kind: 'work-item', itemId: 'w1' },
  { kind: 'thread', threadId: 't1' },
  { kind: 'message', threadId: 't1', messageId: 'm1' },
  { kind: 'run', runId: 'r1' },
  { kind: 'extension', extensionKind: 'acme.ticket', id: '42' },
]

describe('mentions', () => {
  test('every identity round-trips through its token', () => {
    for (const resource of SAMPLES) {
      const decoded = decodeIdentity(encodeIdentity(resource))
      expect(decoded).toEqual({ known: true, resource })
    }
  })

  test('a mention in Markdown carries identity, with the label only a hint', () => {
    const md = `See ${mentionMarkdown(SAMPLES[1]!, 'Kiln [Co]')} now.`
    const [one] = parseMentions(md)
    expect(one!.label).toBe('Kiln [Co]')
    expect(one!.decoded).toEqual({ known: true, resource: SAMPLES[1]! })
    expect(serializeMentions(md)).toBe(md)
  })

  test('an unknown kind is kept verbatim on save, never dropped', () => {
    const md = 'Look at [Widget](theorem-resource:hologram|a%2Fb|c) now.'
    const parsed = parseMentions(md)
    expect(parsed[0]!.decoded).toEqual({
      known: false,
      kind: 'hologram',
      token: 'hologram|a%2Fb|c',
    })
    expect(serializeMentions(md)).toBe(md)
  })

  test('an older link of a known kind is read, and saved as the directive Theorem reads', () => {
    const md =
      'See [Doc](theorem-resource:document|d1) and [T-1](theorem-resource:work-item|wi_1).'
    expect(parseMentions(md).map((one) => one.decoded)).toEqual([
      { known: true, resource: { kind: 'document', documentId: 'd1' } },
      { known: true, resource: { kind: 'work-item', itemId: 'wi_1' } },
    ])
    expect(serializeMentions(md)).toBe(
      'See :document[Doc]{name=document:d1} and :work-item[T-1]{name=work-item:wi_1}.',
    )
  })

  test('a malformed token is kept as an unknown mention', () => {
    const md = '[Bad](theorem-resource:record|%E0%A4%A|x)'
    expect(parseMentions(md)[0]!.decoded.known).toBe(false)
    expect(serializeMentions(md)).toBe(md)
  })

  test('an unavailable resource is still a mention: identity does not depend on state', () => {
    const md = mentionMarkdown(
      { kind: 'extension', extensionKind: 'acme.ticket', id: '9' },
      'Gone ticket',
    )
    expect(serializeMentions(md)).toBe(md)
  })

  test('the node spec holds the token and writes the same link', () => {
    const token = encodeIdentity(SAMPLES[2]!)
    expect(MENTION_NODE_SPEC.atom).toBe(true)
    expect(
      MENTION_NODE_SPEC.toDOM({ attrs: { token, label: 'Doc' } })[1][
        'data-resource-mention'
      ],
    ).toBe(token)
    expect(mentionNodeMarkdown({ token, label: 'Doc' })).toBe(
      mentionMarkdown(SAMPLES[2]!, 'Doc'),
    )
  })

  test('inserting a mention changes content only', () => {
    expect(MENTION_EFFECTS).toEqual({
      changesContent: true,
      grantsAccess: false,
      notifies: false,
      startsAgent: false,
    })
  })
})

describe('directives, as Theorem reads them', () => {
  test("Theorem's composer vectors read to the same resources", () => {
    const text =
      'See :record[Acme]{name=record:company/r1} and :document[Plan]{name=document:d1}, ' +
      'use :tool[search], then :work-item[Fix it]{name=work-item:wi_1} ' +
      'and :message[that]{name=message:t1/m9}.'
    const found = parseDirectiveMentions(text)
    expect(found.map((one) => one.decoded)).toEqual([
      {
        known: true,
        resource: { kind: 'record', objectType: 'company', objectId: 'r1' },
      },
      { known: true, resource: { kind: 'document', documentId: 'd1' } },
      { known: true, resource: { kind: 'work-item', itemId: 'wi_1' } },
      {
        known: true,
        resource: { kind: 'message', threadId: 't1', messageId: 'm9' },
      },
    ])
    expect(text.slice(found[0]!.start, found[0]!.end)).toBe(
      ':record[Acme]{name=record:company/r1}',
    )
    expect(found[0]!.label).toBe('Acme')
  })

  test('quoted labels read; a bare label or a name of another kind names nothing', () => {
    const text =
      'x :record{label="A]B" name="record:deal/7"} :record[Bare] :run[r]{name=artifact:a}'
    const found = parseDirectiveMentions(text)
    expect(found[0]!.label).toBe('A]B')
    expect(found[0]!.decoded).toEqual({
      known: true,
      resource: { kind: 'record', objectType: 'deal', objectId: '7' },
    })
    // A named directive of a mention kind that decodes to nothing is kept as unknown.
    expect(found.slice(1).map((one) => one.decoded.known)).toEqual([false])
    expect(found[1]!.raw).toBe(':run[r]{name=artifact:a}')
    expect(parseDirectiveMentions(':record[open{name=record:a/b}')).toEqual([])
    expect(parseDirectiveMentions('time 10:30 :: done, see:this[1]')).toEqual(
      [],
    )
  })

  test('a directive with no name counts when its label is a name', () => {
    expect(
      parseDirectiveMentions(':work-item[work-item:wi_1]')[0]!.decoded,
    ).toEqual({
      known: true,
      resource: { kind: 'work-item', itemId: 'wi_1' },
    })
  })

  test("written directives match Theorem's form and read back as the same resource", () => {
    expect(
      mentionDirective(
        { kind: 'record', objectType: 'company', objectId: 'r1' },
        'Acme',
      ),
    ).toBe(':record[Acme]{name=record:company/r1}')
    expect(
      mentionDirective({ kind: 'work-item', itemId: 'wi_9' }, 'Has ] bracket'),
    ).toBe(':work-item{label="Has ] bracket" name="work-item:wi_9"}')
    expect(mentionDirective({ kind: 'thread', threadId: 't1' }, 'Chat')).toBe(
      ':conversation[Chat]{name=conversation:t1}',
    )
    expect(
      mentionDirective({ kind: 'graph-object', objectId: 'o1' }, 'Note'),
    ).toBe(':document[Note]{name=document:o1}')
    for (const resource of SAMPLES) {
      const text = mentionDirective(resource, 'Label [x] "y"')
      if (resource.kind === 'file' || resource.kind === 'extension') {
        expect(text).toBeUndefined()
        continue
      }
      const [one] = parseDirectiveMentions(text!)
      expect(one!.decoded).toEqual({ known: true, resource })
      expect(one!.label).toBe('Label [x] "y"')
    }
  })

  test('a mention kind whose name does not decode names nothing', () => {
    expect(resourceFromDirective('record', 'record:no-slash')).toBeUndefined()
    expect(resourceFromDirective('run', 'run: ')).toBeUndefined()
    expect(resourceFromDirective('hologram', 'hologram:a')).toBeUndefined()
  })
})
