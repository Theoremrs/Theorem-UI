import { expect, test } from 'bun:test'
import {
  cleanDisplayLabel,
  cleanOutsideBodyLine,
  cleanOutsideLabel,
  githubItemUrl,
  outsideHeading,
  outsideSource,
  splitOutsideBodyLines,
} from './outside-origin'

test.each<[string, unknown, string | undefined]>([
  ['whitespace only', '   \t\n  ', undefined],
  ['non-string', 42, undefined],
  [
    'zero-width & bidi controls',
    '\u200B\u200C\u200D\u202E\uFEFF\u0007',
    undefined,
  ],
  ['braille pattern blank U+2800', '\u2800', undefined],
  ['braille blank with spaces', '  \u2800\u2800  ', undefined],
  ['standalone variation selector FE0F', '\uFE0F', undefined],
  ['standalone variation selector FE0E', '\uFE0E', undefined],
  ['standalone supplemental variation selector E0100', '\u{E0100}', undefined],
  ['standalone combining acute accent', '\u0301', undefined],
  ['standalone enclosing circle mark', '\u20DD', undefined],
  ['braille blank + combining mark', '\u2800\u0301', undefined],
  ['combining grapheme joiner U+034F', '\u034F', undefined],
  [
    'hangul fillers U+115F/U+1160/U+3164/U+FFA0',
    '\u115F\u1160\u3164\uFFA0',
    undefined,
  ],
  ['khmer inherent vowels U+17B4/U+17B5', '\u17B4\u17B5', undefined],
  ['mongolian vowel separator U+180E', '\u180E', undefined],
  ['lone surrogate', '\uD800', undefined],
  ['unicode tag characters', '\u{E0001}\u{E0061}\u{E007F}', undefined],
  [
    'strips embedded controls, bidi, surrogate & tags',
    'alice\u202Ebob\u0007\u001B[31m\uD800\u{E0061}',
    'alicebob[31m',
  ],
  [
    'strips embedded braille blank & fillers',
    'a\u2800b\u034Fc\u180Ed\u3164e\uFFA0f',
    'abcdef',
  ],
  ['strips Latin ZWJ and ZWNJ', 'alice\u200Dbob\u200Ccarol', 'alicebobcarol'],
  [
    'collapses whitespace and newlines',
    'alice\n\tYou said:   approve',
    'alice You said: approve',
  ],
  ['strips LRM/RLM/isolates', '  \u200E\u2066hubot\u2069\u200F  ', 'hubot'],
  ['preserves emoji ZWJ profession', '👩‍💻 Dev', '👩‍💻 Dev'],
  ['preserves emoji ZWJ family', '👨‍👩‍👧‍👦 Team', '👨‍👩‍👧‍👦 Team'],
  ['preserves emoji ZWJ with variation selector', '🏳️‍🌈 Pride', '🏳️‍🌈 Pride'],
  ['preserves emoji ZWJ with skin tone', '👩🏽‍🔬 Marie', '👩🏽‍🔬 Marie'],
  ['preserves emoji heart on fire', '❤️‍🔥 Team', '❤️‍🔥 Team'],
  ['preserves Persian ZWNJ', 'می‌خواهم', 'می‌خواهم'],
  ['preserves Sinhala ZWJ', 'ක්\u200Dෂ', 'ක්\u200Dෂ'],
  ['preserves Japanese', '田中太郎', '田中太郎'],
  ['preserves Arabic', 'أحمد', 'أحمد'],
  ['preserves Greek', 'Ελένη', 'Ελένη'],
  ['preserves Korean', '김철수', '김철수'],
  ['preserves Cyrillic', 'Ольга', 'Ольга'],
  ['preserves accented Latin', 'José García', 'José García'],
  ['preserves base + combining mark', 'e\u0301', 'e\u0301'],
])('cleanDisplayLabel: %s', (_label, input, expected) => {
  expect(cleanDisplayLabel(input)).toBe(expected)
  expect(cleanOutsideLabel(input)).toBe(expected)
})

test('cleanDisplayLabel caps length at 120 graphemes with an ellipsis without splitting emoji', () => {
  const exact = 'a'.repeat(120)
  expect(cleanDisplayLabel(exact)).toBe(exact)

  const long = 'a'.repeat(5000)
  const capped = cleanDisplayLabel(long)!
  expect(capped.length).toBe(120)
  expect(capped.endsWith('…')).toBe(true)

  const emojiLong = `${'a'.repeat(118)}👩‍💻extra`
  const emojiCapped = cleanDisplayLabel(emojiLong)!
  expect(emojiCapped).toBe(`${'a'.repeat(118)}👩‍💻…`)
})

test('cleanOutsideBodyLine and splitOutsideBodyLines split all line breaks, strip control/bidi, and wrap long lines', () => {
  expect(cleanOutsideBodyLine('hello\u202Eworld\u001B[31m\u0007\t👩‍💻')).toBe(
    'helloworld[31m  👩‍💻',
  )

  expect(
    splitOutsideBodyLines(
      'a\r\nb\rc\nd\u0085e\u2028f\u2029g\u000Bh\u000Ci',
      40,
    ),
  ).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'])

  const wrapped = splitOutsideBodyLines('word '.repeat(25).trim(), 30)
  expect(wrapped.length).toBeGreaterThan(3)
  for (const row of wrapped) {
    expect(row.length).toBeLessThanOrEqual(30)
  }
})

test('githubItemUrl links only real GitHub issues, pull, discussions and commit URLs', () => {
  for (const valid of [
    'https://github.com/octo/app/issues/1',
    'https://github.com/octo/app/issues/1#issuecomment-123456',
    'https://github.com/octo/my.repo/pull/42?w=1#discussion_r99',
    'https://github.com/my-org/app_1/discussions/7#discussioncomment-8',
    'https://github.com/octo/app/commit/a1b2c3d',
    'https://github.com/octo/app/commit/0123456789abcdef0123456789abcdef01234567?w=1#commitcomment-5',
  ]) {
    expect(githubItemUrl(valid)).toBe(valid)
  }

  for (const invalid of [
    '',
    'https://github.com/octo/app',
    'https://github.com/logout',
    'https://github.com/octo/app/releases/1',
    'https://github.com/octo/app/issues/0',
    'https://github.com/octo/app/issues/1/extra',
    'https://github.com/octo/app/issues/1/',
    'https://github.com/octo/app/commit/short',
    'https://github.com/octo/app/commit/nothex12',
    'https://github.com/..',
    'https://github.com/octo/./issues/1',
    'https://github.com/octo/../issues/1',
    'https://github.com/octo/app/issues/1/../../logout',
    'https://github.com/octo/./app/issues/1',
    'https://github.com//octo/app/issues/1',
    'https://github.com/octo/app/issues//1',
    'https://github.com/octo/app/%2f..%2fevil',
    'https://github.com/octo/app/issues/1%2f2',
    'https://github.com/octo/app/issues/1%2e2',
    'https://github.com/octo/app/issues/1#foo%ZZ',
    'https://github.com/%ZZ',
    'http://github.com/octo/app/issues/1',
    'https://github.com:443/octo/app/issues/1',
    'https://user@github.com/octo/app/issues/1',
    'https://github.com.evil.example/octo/app/issues/1',
    'https://github.com\\@evil.example/octo/app/issues/1',
    'javascript:alert(1)',
  ]) {
    expect(githubItemUrl(invalid)).toBeUndefined()
  }
})

test('outsideSource and outsideHeading quote sender names, handle parenthesis-free items, and drop invisible items', () => {
  expect(
    outsideSource({
      from: 'hubot',
      place: 'a GitHub comment on app#1',
    }),
  ).toEqual({
    from: 'hubot',
    github: true,
    item: 'app#1',
    url: undefined,
  })
  expect(
    outsideSource({
      from: 'hubot',
      place: 'a GitHub comment on app#1; relation: NONE',
    }),
  ).toEqual({
    from: 'hubot',
    github: true,
    item: 'app#1',
    url: undefined,
  })
  for (const invisible of [
    '   \u200B  ',
    '\u2800',
    '\uFE0F',
    '\u{E0100}',
    '\u0301',
  ]) {
    expect(
      outsideSource({
        from: invisible,
        place: `a GitHub comment on ${invisible} (https://github.com/octo/app/issues/1)`,
      }),
    ).toEqual({
      from: undefined,
      github: true,
      item: undefined,
      url: undefined,
    })
  }
  expect(
    outsideHeading({
      from: '👩‍💻 田中太郎',
      place:
        'a GitHub comment on octo/app#42 (https://github.com/octo/app/issues/42)',
    }),
  ).toBe('GitHub comment by “👩‍💻 田中太郎” on octo/app#42')
  expect(outsideHeading({ from: 'You' })).toBe(
    'Message from outside, signed “You”',
  )
  expect(outsideHeading({})).toBe('Message from outside')
})
