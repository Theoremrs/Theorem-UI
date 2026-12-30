// SOURCING: bun:test over the composer's directive parser (./composer-directive-text):
// which directives a run of text holds, read with assistant-ui's own default
// formatter as the oracle for the syntax it writes, and how inline code and
// link marks mask directive chips.
import { defaultDirectiveFormatter } from '@assistant-ui/react'
import { describe, expect, test } from 'bun:test'
import { blockDirectives, findDirectives } from './composer-directive-text'

describe('findDirectives', () => {
  test('finds every directive the composer writes, as assistant-ui writes it', () => {
    const picks = [
      { id: 'recall', type: 'tool', label: 'recall' },
      { id: 'pack:review', type: 'skill', label: 'Review' },
      { id: 'record:Person/person:noor', type: 'record', label: 'Noor' },
      { id: 'document:doc:kiln', type: 'document', label: 'Kiln [notes]' },
    ]
    const written = picks.map((pick) =>
      defaultDirectiveFormatter.serialize(pick),
    )
    const text = `ask ${written.join(' and ')}.`
    const found = findDirectives(text)
    expect(found.map(({ type, label }) => [type, label])).toEqual(
      picks.map(({ type, label }) => [type, label]),
    )
    expect(found.map(({ from, to }) => text.slice(from, to))).toEqual(written)
  })

  test('another type, or unfinished syntax, is ordinary text', () => {
    expect(findDirectives(':note[Noor]{name=x} :tool[] :record[Noor')).toEqual(
      [],
    )
  })
})

describe('blockDirectives', () => {
  test('a directive can span ordinary marks', () => {
    const text = 'ask :record[Noor]'
    const found = blockDirectives(text, [{ name: 'italic', start: 14, end: 16 }])
    expect(found.map(({ label }) => label)).toEqual(['Noor'])
  })

  test('inline code and a link label stay as written', () => {
    const codePart = ':record[example]{name=x}'
    const linkPart = ':tool[recall]'
    const realPart = ':tool[real]'
    const text = `see ${codePart} and ${linkPart} then ${realPart}`
    const codeStart = 4
    const linkStart = codeStart + codePart.length + 5
    const found = blockDirectives(text, [
      { name: 'code', start: codeStart, end: codeStart + codePart.length },
      { name: 'link', start: linkStart, end: linkStart + linkPart.length },
    ])
    expect(found.map(({ label }) => label)).toEqual(['real'])
  })

  test('no directive reaches across inline code or a line break', () => {
    expect(
      blockDirectives(':record[Noxor]', [{ name: 'code', start: 10, end: 11 }]),
    ).toEqual([])
    expect(blockDirectives(':record[No\nor]{name=x}')).toEqual([])
  })
})
