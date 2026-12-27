import { expect, test } from 'bun:test'
import {
  MAX_OUTSIDE_BODY_SLICE,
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
  ['object replacement char U+FFFC', '\uFFFC', undefined],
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
    'alice\u202Ebob\u0007\u001B[31m\uD800\u{E0061}\u{E0080}\uFFFF\uFDD0\uFFFC',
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
    '   \t\n\u0085\u00A0  ',
    '\u200B\u200C\u200D\u202E\uFEFF\u0007',
    '\u2800',
    '\uFFFC',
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

test('cleanDisplayLabel caps length at 120 graphemes and 200 code points and rejects invisible-only cuts', () => {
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

  // When cutting drops the only visible base character, return undefined instead of invisible marks + "…".
  expect(cleanDisplayLabel(`${'\u0301'.repeat(205)}a`)).toBeUndefined()
  expect(cleanDisplayLabel(`${'\uFE0F '.repeat(130)}a`)).toBeUndefined()
})

test('cleanOutsideBodyLine, graphemeColumns, and formatOutsideBody wrap by display columns, cap marks, and check visible remainder', () => {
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

  // Stacked combining marks and ZWJ chains are capped at 32 code points per grapheme.
  const stacked = formatOutsideBody(`a${'\u0301'.repeat(120)}`, 72, 40)
  expect(stacked.truncated).toBe(false)
  expect(stacked.lines).toEqual([`a${'\u0301'.repeat(31)}`])
  const longZwj = formatOutsideBody(`👩${'\u200D👩'.repeat(35)}`, 72, 40)
  expect(longZwj.truncated).toBe(false)
  expect(Array.from(longZwj.lines[0]!).length).toBeLessThanOrEqual(32)
  expect(longZwj.lines[0]!.endsWith('\u200D')).toBe(false)

  // Trailing NBSP, variation selectors, combining marks, or U+FFFC after row 40 give no "more" row.
  const fortyLines = Array.from({ length: 40 }, (_, i) => `row ${i + 1}`).join(
    '\n',
  )
  for (const tail of [
    '\n',
    '\n   \n\u200B',
    '\n\u00A0',
    '\n\uFE0F',
    '\n\u0301',
    '\n\uFFFC',
  ]) {
    expect(formatOutsideBody(`${fortyLines}${tail}`, 72, 40)).toEqual({
      lines: fortyLines.split('\n'),
      truncated: false,
    })
  }
  // Same for non-visible remainder left on a single long line after row 40.
  const fortyWrapped = 'a'.repeat(72 * 40)
  expect(
    formatOutsideBody(`${fortyWrapped} \u00A0\uFE0F\u0301`, 72, 40).truncated,
  ).toBe(false)

  // Visible text after row 40 or past the 16 KB slice (even before row 40) sets truncated: true.
  expect(formatOutsideBody(`${fortyLines}\n\nrow 42`, 72, 40)).toEqual({
    lines: fortyLines.split('\n'),
    truncated: true,
  })
  const shortSliceVisibleTail = `hello\n${' '.repeat(MAX_OUTSIDE_BODY_SLICE)}tail`
  expect(formatOutsideBody(shortSliceVisibleTail, 72, 40)).toEqual({
    lines: ['hello', ''],
    truncated: true,
  })
  // Surrogate pair straddling the slice edge is never split (tail keeps the full emoji and marks truncated).
  expect(
    formatOutsideBody(`${' '.repeat(MAX_OUTSIDE_BODY_SLICE - 1)}🚀`, 72, 40),
  ).toEqual({
    lines: [''],
    truncated: true,
  })
  // Only blanks or combining marks past the 16 KB slice give truncated: false.
  expect(
    formatOutsideBody(`hello\n${' '.repeat(262_144)}`, 72, 40).truncated,
  ).toBe(false)
  expect(formatOutsideBody('\u0301'.repeat(262_144), 72, 40)).toEqual({
    lines: [''],
    truncated: false,
  })
  // Base char + 262 KB combining marks drops the cut grapheme and marks truncated without bloating output.
  const bigZalgo = formatOutsideBody(`a${'\u0301'.repeat(262_143)}`, 72, 40)
  expect(bigZalgo).toEqual({ lines: [''], truncated: true })
})

test('formatOutsideBody preserves flags, Indic marks, long chains, and joiners at wrap points and never splits clusters across the slice edge', () => {
  // Ordinary wrap points (including offsets around 500..515 and width-72 wrap boundaries).
  const flagAt72 = formatOutsideBody(
    `${'中'.repeat(64)}${'a'.repeat(446)}🇺🇸end`,
    72,
    40,
  )
  expect(flagAt72.lines.join('')).toContain('🇺🇸end')
  for (const row of flagAt72.lines) {
    expect(row.endsWith('🇺')).toBe(false)
    expect(row.startsWith('🇸')).toBe(false)
  }

  const twoFlags = formatOutsideBody(`${'a'.repeat(510)}🇺🇸🇬🇧tail`, 16, 40)
  for (const row of twoFlags.lines) {
    expect(row.endsWith('🇺')).toBe(false)
    expect(row.startsWith('🇸')).toBe(false)
  }
  expect(twoFlags.lines.join('')).toContain('🇺🇸🇬🇧tail')

  const devanagariAt72 = formatOutsideBody(
    `${'中'.repeat(64)}${'a'.repeat(447)}क\u093Eend`,
    72,
    40,
  )
  expect(devanagariAt72.lines.join('')).toContain('क\u093Eend')
  for (const row of devanagariAt72.lines) {
    expect(row.startsWith('\u093E')).toBe(false)
  }

  for (let pad = 500; pad <= 515; pad++) {
    const prefix = 'a'.repeat(pad)
    expect(
      formatOutsideBody(`${prefix}👩\u200B\u200D💻 tail`, 72, 40).lines.join(
        ' ',
      ),
    ).toContain('👩‍💻')
    expect(
      formatOutsideBody(`${prefix}می\u200B\u200Cخواهم`, 72, 40).lines.join(''),
    ).toContain('می‌خواهم')
    expect(formatOutsideBody(`${prefix}🇺🇸🇬🇧`, 72, 40).lines.join('')).toContain(
      '🇺🇸🇬🇧',
    )
    const markRun = formatOutsideBody(
      `${prefix}e${'\u0301'.repeat(120)}`,
      72,
      40,
    )
    for (const row of markRun.lines) {
      expect(row.startsWith('\u0301')).toBe(false)
    }
  }

  // Every offset across the 16,384 UTF-16 slice edge: never emit a lone surrogate,
  // half flag, orphaned spacing mark, dangling ZWJ, or broken invisible-preceded joiner.
  const probes = [
    { name: 'flag', seq: '🇺🇸🇬🇧tail' },
    { name: 'devanagari', seq: 'क\u093Eend' },
    { name: 'long-marks', seq: `e${'\u0301'.repeat(120)}end` },
    { name: 'long-zwj', seq: `👩${'\u200D👩'.repeat(35)}end` },
    { name: 'emoji-invis-zwj', seq: '👩\u200B\u200D💻tail' },
    { name: 'persian-invis-zwnj', seq: 'می\u200B\u200Cخواهم' },
  ]
  for (const { seq } of probes) {
    // Exact fit at MAX_OUTSIDE_BODY_SLICE is not cut.
    const exactBody = `${'\u200B'.repeat(MAX_OUTSIDE_BODY_SLICE - 20 - seq.length)}${'x'.repeat(20)}${seq}`
    expect(formatOutsideBody(exactBody, 72, 40).truncated).toBe(false)

    // Every cut offset across MAX_OUTSIDE_BODY_SLICE.
    for (let offset = -seq.length + 1; offset <= 2; offset++) {
      // Pad with invisible characters so the single line finishes well before 40 rows
      // and the probe lands directly on MAX_OUTSIDE_BODY_SLICE.
      const padLen = MAX_OUTSIDE_BODY_SLICE - 20 + offset
      const body = `${'\u200B'.repeat(padLen)}${'x'.repeat(20)}${seq}`
      const res = formatOutsideBody(body, 72, 40)
      expect(res.truncated).toBe(true)
      const joined = res.lines.join('\n')
      // No lone surrogate anywhere in emitted lines.
      for (let i = 0; i < joined.length; i++) {
        const code = joined.charCodeAt(i)
        if (code >= 0xd800 && code <= 0xdbff) {
          const next = joined.charCodeAt(i + 1)
          expect(next >= 0xdc00 && next <= 0xdfff).toBe(true)
          i += 1
        } else {
          expect(code >= 0xdc00 && code <= 0xdfff).toBe(false)
        }
      }
      // Last emitted row must not end with half a flag, lone base before dropped mark, or dangling joiner.
      const last = res.lines.at(-1) ?? ''
      expect(last.endsWith('🇺')).toBe(false)
      expect(last.endsWith('🇬')).toBe(false)
      expect(last.endsWith('\u200D')).toBe(false)
      expect(last.endsWith('\u200C')).toBe(false)
      expect(last.endsWith('क')).toBe(false)
    }
  }
})

test('formatOutsideBody matches a plain whole-body reference on seeded random inputs under the slice', () => {
  const seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  const lineBreaks = /\r\n|\r|\n|\u0085|\u2028|\u2029/
  const cap32 = (g: string) => {
    const pts = Array.from(g)
    if (pts.length <= 32) return g
    return pts
      .slice(0, 32)
      .join('')
      .replace(/[\u200C\u200D]+$/, '')
  }

  function referenceFormat(text: string, width: number, maxLines: number) {
    const rawLines = text
      .replaceAll('\u000B', '\n')
      .replaceAll('\u000C', '\n')
      .split(lineBreaks)
    const lines: string[] = []
    let truncated = false
    for (const rawLine of rawLines) {
      const cleaned = cleanOutsideBodyLine(rawLine)
      if (lines.length >= maxLines) {
        if (hasVisibleText(cleaned)) truncated = true
        continue
      }
      const gs = [...seg.segment(cleaned)].map((e) => e.segment)
      if (gs.length === 0) {
        lines.push('')
        continue
      }
      let start = 0
      while (start < gs.length) {
        if (lines.length >= maxLines) {
          if (hasVisibleText(gs.slice(start).join(''))) truncated = true
          break
        }
        let fit = start
        let used = 0
        while (fit < gs.length) {
          const cols = graphemeColumns(gs[fit]!)
          if (used + cols > width && fit > start) break
          used += cols
          fit += 1
        }
        if (fit === gs.length) {
          lines.push(gs.slice(start).map(cap32).join(''))
          break
        }
        let splitAt = fit
        for (let i = fit; i > start; i--) {
          if (gs[i - 1] === ' ') {
            splitAt = i
            break
          }
        }
        lines.push(gs.slice(start, splitAt).map(cap32).join('').trimEnd())
        start = splitAt
        while (start < gs.length && gs[start] === ' ') start += 1
      }
    }
    return { lines, truncated }
  }

  const alphabet = [
    'a',
    'word',
    ' ',
    '   ',
    '\n',
    '\r\n',
    '\r',
    '\u0085',
    '\u2028',
    '中',
    '🇺🇸',
    'क\u093E',
    '👩‍💻',
    'می\u200B\u200Cخواهم',
    '\u200B',
    '\u0301',
    '\uFE0F',
    '\u00A0',
    '\t',
  ]
  let seed = 0x12345678
  const nextInt = (max: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed % max
  }

  for (let trial = 0; trial < 100; trial++) {
    const len = 10 + nextInt(400)
    let text = ''
    for (let i = 0; i < len; i++) {
      text += alphabet[nextInt(alphabet.length)]!
    }
    const width = [16, 40, 72][trial % 3]!
    const cap = [5, 12, 40][trial % 3]!
    expect(formatOutsideBody(text, width, cap)).toEqual(
      referenceFormat(text, width, cap),
    )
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
    '\uFFFC',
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
