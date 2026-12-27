import { expect, spyOn, test } from 'bun:test'
import {
  cleanDisplayLabel,
  cleanOutsideBodyLine,
  cleanOutsideLabel,
  formatOutsideBody,
  githubItemUrl,
  graphemeColumns,
  hasVisibleText,
  outsideHeading,
  outsideSource,
  quoteSafeName,
  splitOutsideBodyLines,
} from './outside-origin'

test.each<[string, unknown, string | undefined]>([
  ['whitespace only', '   \t\n  ', undefined],
  ['NEL U+0085 only', '\u0085  \u0085', undefined],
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
  [
    'unicode tag characters U+E0000-U+E007F',
    '\u{E0001}\u{E0061}\u{E007F}',
    undefined,
  ],
  ['unassigned tag block U+E0080-U+E00FF', '\u{E0080}\u{E00FF}', undefined],
  [
    'unicode noncharacters',
    '\uFDD0\uFDEF\uFFFE\uFFFF\u{1FFFE}\u{10FFFF}',
    undefined,
  ],
  [
    'strips embedded controls, bidi, surrogate, tags & noncharacters',
    'alice\u202Ebob\u0007\u001B[31m\uD800\u{E0061}\u{E0080}\uFFFF\uFDD0',
    'alicebob[31m',
  ],
  [
    'strips embedded braille blank & fillers',
    'a\u2800b\u034Fc\u180Ed\u3164e\uFFA0f',
    'abcdef',
  ],
  ['strips Latin ZWJ and ZWNJ', 'alice\u200Dbob\u200Ccarol', 'alicebobcarol'],
  [
    'collapses whitespace, newlines, and U+0085 NEL',
    'alice\n\tYou\u0085said:   approve',
    'alice You said: approve',
  ],
  ['strips LRM/RLM/isolates', '  \u200E\u2066hubot\u2069\u200F  ', 'hubot'],
  [
    'keeps double quotes neutral in cleanDisplayLabel',
    '“You” "bot"',
    '“You” "bot"',
  ],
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

test('hasVisibleText uses the same strip set and visible-base rule without altering text', () => {
  for (const invisible of [
    '',
    '   \t\n\u0085  ',
    '\u200B\u200C\u200D\u202E\uFEFF\u0007',
    '\u2800',
    '\uFE0F',
    '\uFE0E',
    '\u{E0100}',
    '\u0301',
    '\u20DD',
    '\u034F\u115F\u1160\u17B4\u17B5\u180E\u3164\uFFA0',
    '\uD800',
    '\u{E0001}\u{E0080}\u{E00FF}',
    '\uFDD0\uFDEF\uFFFE\uFFFF\u{10FFFF}',
  ]) {
    expect(hasVisibleText(invisible)).toBe(false)
  }
  expect(hasVisibleText(null)).toBe(false)
  expect(hasVisibleText(undefined)).toBe(false)

  for (const visible of [
    'hello',
    '  \u2800x\uFFFF  ',
    'e\u0301',
    '👩‍💻',
    'می‌خواهم',
  ]) {
    expect(hasVisibleText(visible)).toBe(true)
  }
})

test('cleanDisplayLabel caps length at 120 graphemes and 200 code points without splitting emoji', () => {
  const exact = 'a'.repeat(120)
  expect(cleanDisplayLabel(exact)).toBe(exact)

  const long = 'a'.repeat(5000)
  const capped = cleanDisplayLabel(long)!
  expect(capped.length).toBe(120)
  expect(capped.endsWith('…')).toBe(true)

  const emojiLong = `${'a'.repeat(118)}👩‍💻extra`
  const emojiCapped = cleanDisplayLabel(emojiLong)!
  expect(emojiCapped).toBe(`${'a'.repeat(118)}👩‍💻…`)

  // 120 emoji ZWJ graphemes = 360 code points -> cut between graphemes to <= 200 code points.
  const manyEmoji = '👩‍💻'.repeat(120)
  const emojiPointCapped = cleanDisplayLabel(manyEmoji)!
  expect(Array.from(emojiPointCapped).length).toBeLessThanOrEqual(200)
  expect(emojiPointCapped).toBe(`${'👩‍💻'.repeat(66)}…`)

  // A single overlong combining-mark grapheme is cut inside itself by code point to <= 200.
  const zalgo = `a${'\u0301'.repeat(500)}`
  const zalgoCapped = cleanDisplayLabel(zalgo)!
  expect(Array.from(zalgoCapped).length).toBe(200)
  expect(zalgoCapped.startsWith('a')).toBe(true)
  expect(zalgoCapped.endsWith('…')).toBe(true)

  // Even with a larger maxGraphemes argument, 200 Unicode code points is a hard ceiling.
  const highMax = cleanDisplayLabel('a'.repeat(250), 250)!
  expect(Array.from(highMax).length).toBe(200)
  expect(highMax).toBe(`${'a'.repeat(199)}…`)
})

test('cleanOutsideBodyLine, graphemeColumns, and formatOutsideBody wrap by display columns and stop early', () => {
  expect(cleanOutsideBodyLine('hello\u202Eworld\u001B[31m\u0007\t👩‍💻')).toBe(
    'helloworld[31m  👩‍💻',
  )

  expect(graphemeColumns('a')).toBe(1)
  expect(graphemeColumns('❯')).toBe(1)
  expect(graphemeColumns('中')).toBe(2)
  expect(graphemeColumns('Ａ')).toBe(2)
  expect(graphemeColumns('김')).toBe(2)
  expect(graphemeColumns('👩‍💻')).toBe(2)

  expect(
    splitOutsideBodyLines(
      'a\r\nb\rc\nd\u0085e\u2028f\u2029g\u000Bh\u000Ci',
      40,
    ),
  ).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'])

  // Wide CJK + fake prompt (64 graphemes but > 100 display columns) must wrap within 72 columns.
  const widePrompt = `${'中'.repeat(37)} ❯ Approve and run rm -rf /`
  const wrappedWide = splitOutsideBodyLines(widePrompt, 72)
  expect(wrappedWide).toHaveLength(2)
  expect(wrappedWide[0]).toBe('中'.repeat(36))
  expect(wrappedWide[1]).toBe('中 ❯ Approve and run rm -rf /')

  const wideEmoji = '👩‍💻'.repeat(72)
  const wrappedEmoji = splitOutsideBodyLines(wideEmoji, 72)
  expect(wrappedEmoji).toHaveLength(2)
  expect(wrappedEmoji[0]).toBe('👩‍💻'.repeat(36))
  expect(wrappedEmoji[1]).toBe('👩‍💻'.repeat(36))

  // 40 lines + trailing newline or empty/invisible rest is not truncated; non-empty rest is.
  const fortyLines = Array.from({ length: 40 }, (_, i) => `row ${i + 1}`).join(
    '\n',
  )
  expect(formatOutsideBody(`${fortyLines}\n`, 72, 40)).toEqual({
    lines: fortyLines.split('\n'),
    truncated: false,
  })
  expect(formatOutsideBody(`${fortyLines}\n   \n\u200B`, 72, 40)).toEqual({
    lines: fortyLines.split('\n'),
    truncated: false,
  })
  expect(formatOutsideBody(`${fortyLines}\n\nrow 42`, 72, 40)).toEqual({
    lines: fortyLines.split('\n'),
    truncated: true,
  })

  // Early stop on a 256 KB single-paragraph body: only a small prefix is segmented.
  const bigSingleLine = 'word '.repeat(52_428)
  let segmentedChars = 0
  const originalSegment = Intl.Segmenter.prototype.segment
  const segmentSpy = spyOn(
    Intl.Segmenter.prototype,
    'segment',
  ).mockImplementation(function (
    this: Intl.Segmenter,
    input: string,
  ): Intl.Segments {
    segmentedChars += input.length
    return originalSegment.call(this, input)
  })
  try {
    const preview = formatOutsideBody(bigSingleLine, 72, 40)
    expect(preview.lines).toHaveLength(40)
    expect(preview.truncated).toBe(true)
    expect(segmentedChars).toBeLessThan(16_000)
  } finally {
    segmentSpy.mockRestore()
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

test('outsideSource, quoteSafeName, and outsideHeading quote sender names safely and drop invisible items', () => {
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
    '\u{E0080}',
    '\uFFFF',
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

  // Double quotes in sender names are replaced by single quotes inside headings, while cleanDisplayLabel stays neutral.
  expect(quoteSafeName('“You” "bot"')).toBe("‘You’ 'bot'")
  expect(
    outsideHeading({
      from: 'You” on octo/app#1',
      place: 'a GitHub comment',
    }),
  ).toBe('GitHub comment by “You’ on octo/app#1”')
  expect(outsideHeading({ from: '“A” and "B"' })).toBe(
    "Message from outside, signed “‘A’ and 'B'”",
  )
})
