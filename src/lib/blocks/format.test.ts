// SOURCING: bun:test over the pure live-block fence parser and serializer in ./format.
import { describe, expect, test } from 'bun:test'
import {
  closedFence,
  fenceCode,
  fenceInfo,
  liveBlocksIn,
  pinnedBody,
  pinnedOutput,
  serializeLiveBlock,
  withFenceCode,
  withFenceId,
} from './format'

const fences: Record<string, string> = {
  tsx: '```tsx {.live #streak}\nconst days = 3\ndisplay(days)\n```',
  'query with odd spacing': [
    '```query   { .live   #habits  view=table }',
    'from: Data/habits.csv',
    'view:   table',
    '```',
  ].join('\n'),
  'agent with tildes, attributes first and a padded close': [
    '~~~~agent {#nightly .live trigger="manual"}',
    'prompt: Summarize the day',
    'inputs: [streak, Data/habits.csv]',
    '~~~~   ',
  ].join('\n'),
  'indented fence':
    '  ```tsx{.live #indented}\n  const x = 2\n      deeper\n  ```',
  'blank lines and trailing spaces': [
    '```ts {.live #spaces}',
    'const a = 1   ',
    '',
    '',
    '\tconst b = 2',
    '```',
  ].join('\n'),
  'live on a language nothing runs': '```python {.live #py}\nprint(1)\n```',
  'longer fence holding a fence': [
    '````tsx {.live #nested}',
    'const md = `',
    '```',
    '`',
    '````',
  ].join('\n'),
}

describe('fence helpers', () => {
  test('an output for another block is left as Markdown', () => {
    const [block] = liveBlocksIn(
      '```tsx {.live #a}\n1\n```\n\n<!-- theorem:output #b -->\n\nx\n\n<!-- /theorem:output -->\n',
    )
    expect(block?.output).toBeNull()
  })

  test('info strings parse with md-attr-parser', () => {
    expect(fenceInfo(fences['query with odd spacing']!)).toEqual({
      lang: 'query',
      kind: 'query',
      id: 'habits',
      classes: ['live'],
      attributes: { view: 'table' },
    })
    expect(fenceInfo('```tsx {.wide}\n```')).toBeNull()
    expect(fenceInfo('```tsx\n```')).toBeNull()
    expect(
      fenceInfo(fences['live on a language nothing runs']!)?.kind,
    ).toBeNull()
  })

  test('code is read without the fence indentation and written back with it', () => {
    const fence = fences['indented fence']!
    expect(fenceCode(fence)).toBe('const x = 2\n    deeper')
    expect(withFenceCode(fence, fenceCode(fence))).toBe(fence)
    expect(withFenceCode(fence, 'const y = 3')).toBe(
      '  ```tsx{.live #indented}\n  const y = 3\n  ```',
    )
  })

  test('code holding a closing fence lengthens the fence', () => {
    const fence = '```tsx {.live #a}\n1\n```'
    const next = withFenceCode(fence, 'const s = `\n```\n`')
    expect(next).toBe('````tsx {.live #a}\nconst s = `\n```\n`\n````')
    expect(fenceCode(next)).toBe('const s = `\n```\n`')
  })

  test('an id goes inside the attribute block', () => {
    expect(withFenceId('```tsx {.live}\n1\n```', 'b1')).toBe(
      '```tsx {.live #b1}\n1\n```',
    )
    expect(withFenceId('  ~~~~ts {.live x=1}  \n1\n  ~~~~', 'b1')).toBe(
      '  ~~~~ts {.live x=1 #b1}  \n1\n  ~~~~',
    )
  })

  test('renaming replaces the id and leaves the rest as written', () => {
    expect(withFenceId('```tsx {.live #old  x=1}\n1\n```', 'streak')).toBe(
      '```tsx {.live #streak  x=1}\n1\n```',
    )
    expect(withFenceId('```query {#old .live}\nfrom: x\n```', 'new')).toBe(
      '```query {#new .live}\nfrom: x\n```',
    )
    expect(fenceInfo(withFenceId('```tsx {.live #a}\n```', 'b'))?.id).toBe('b')
  })

  test('an unclosed fence is closed when written', () => {
    expect(closedFence('```tsx {.live}\nconst a = 1')).toBe(
      '```tsx {.live}\nconst a = 1\n```',
    )
    expect(liveBlocksIn('```tsx {.live #open}\nconst a = 1\n')[0]?.code).toBe(
      'const a = 1\n',
    )
  })

  test('pinned outputs are built and read back', () => {
    const output = pinnedOutput('total', '**3**\n')
    expect(output).toBe(
      '<!-- theorem:output #total -->\n\n**3**\n\n<!-- /theorem:output -->',
    )
    expect(pinnedBody(output)).toBe('**3**')
    expect(
      serializeLiveBlock({
        fence: '```tsx {.live #total}\n1\n```',
        gap: '\n\n',
        output,
      }),
    ).toBe(`\`\`\`tsx {.live #total}\n1\n\`\`\`\n\n${output}`)
  })
})
