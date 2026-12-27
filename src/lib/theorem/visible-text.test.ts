import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'bun:test'
import * as visibleTextModule from './visible-text'
import {
  LONG_LINE_LIMIT,
  MAX_STYLED_MARKS,
  SHORT_TEXT_LIMIT,
  UNSEEN_FLAGS,
  visibleText,
  visibleTextBlocks,
  visibleTextSegments,
  withoutWrapPoints,
} from './visible-text'

test.each([
  // Ordinary text and kept whitespace
  ['ordinary ASCII with spaces', 'rm -rf /tmp/a', 'rm -rf /tmp/a'],
  ['newline and tab', 'line 1\n\tline 2', 'line 1\n\tline 2'],
  ['plain Arabic', 'هل تريد تشغيل هذا الأمر؟', 'هل تريد تشغيل هذا الأمر؟'],

  // Carriage returns are always shown
  ['CRLF keeps newline and shows CR', 'a\r\nb', 'a⟨U+000D⟩\nb'],
  ['lone CR', 'a\rb', 'a⟨U+000D⟩b'],

  // Controls, bidi marks/overrides, fillers, non-ASCII spaces, surrogates, noncharacters
  ['RLO bidi override', 'a\u202Eb', 'a⟨U+202E⟩b'],
  ['LRI isolate', 'a\u2066b', 'a⟨U+2066⟩b'],
  ['LRM mark stays spelled out', 'a\u200Eb', 'a⟨U+200E⟩b'],
  ['RLM mark stays spelled out', 'מחיר: 50₪\u200F', 'מחיר: 50₪⟨U+200F⟩'],
  ['ZWSP', 'a\u200Bb', 'a⟨U+200B⟩b'],
  ['ASCII escape', 'a\u001Bb', 'a⟨U+001B⟩b'],
  ['line separator', 'a\u2028b', 'a⟨U+2028⟩b'],
  ['paragraph separator', 'a\u2029b', 'a⟨U+2029⟩b'],
  ['NBSP', 'rm\u00A0-rf', 'rm⟨U+00A0⟩-rf'],
  ['hair space', 'rm\u200Afile', 'rm⟨U+200A⟩file'],
  ['ideographic space', 'rm\u3000file', 'rm⟨U+3000⟩file'],
  ['Braille blank', 'rm\u2800file', 'rm⟨U+2800⟩file'],
  ['Hangul filler', 'a\u3164b', 'a⟨U+3164⟩b'],
  ['bare tag character', 'a\u{E0041}b', 'a⟨U+E0041⟩b'],
  ['noncharacter U+FDD0', 'a\uFDD0b', 'a⟨U+FDD0⟩b'],
  ['noncharacter U+FFFE', 'a\uFFFEb', 'a⟨U+FFFE⟩b'],
  ['unpaired surrogate', 'a\uD800b', 'a⟨U+D800⟩b'],

  // Visible emoji sequences kept
  ['keycap sequences', '1️⃣ #️⃣ *️⃣', '1️⃣ #️⃣ *️⃣'],
  ['bare digit with U+FE0F spelled out', '1\uFE0F', '1⟨U+FE0F⟩'],
  ['three standard subdivision flags', '🏴󠁧󠁢󠁥󠁮󠁧󠁿 🏴󠁧󠁢󠁳󠁣󠁴󠁿 🏴󠁧󠁢󠁷󠁬󠁳󠁿', '🏴󠁧󠁢󠁥󠁮󠁧󠁿 🏴󠁧󠁢󠁳󠁣󠁴󠁿 🏴󠁧󠁢󠁷󠁬󠁳󠁿'],
  ['ZWJ emoji sequences', '👩🏽‍💻 👨‍👩‍👧 🏳️‍🌈 🏃‍♀️‍➡️ 🇺🇸', '👩🏽‍💻 👨‍👩‍👧 🏳️‍🌈 🏃‍♀️‍➡️ 🇺🇸'],
  ['U+FE0F after text-default emoji', '⚠️ ❤️ ☀️ ©️', '⚠️ ❤️ ☀️ ©️'],

  // Redundant selectors, unassigned pictographs, tag smuggling, and joiners spelled out
  ['redundant U+FE0F after default emoji', '😀\uFE0F', '😀⟨U+FE0F⟩'],
  ['extra U+FE0F after warning sign', '⚠️\uFE0F', '⚠️⟨U+FE0F⟩'],
  ['U+FE0F after ordinary letter', 'a\uFE0F', 'a⟨U+FE0F⟩'],
  [
    'U+FE0F after unassigned Extended_Pictographic code point',
    '\u{1FAFF}\uFE0F',
    '\u{1FAFF}⟨U+FE0F⟩',
  ],
  [
    'ZWJ between unassigned Extended_Pictographic code points',
    '\u{1FAFF}\u200D\u{1FAFF}',
    '\u{1FAFF}⟨U+200D⟩\u{1FAFF}',
  ],
  ['ZWJ between emoji and letter', '😀\u200Da', '😀⟨U+200D⟩a'],
  ['ZWJ between letter and emoji', 'a\u200D😀', 'a⟨U+200D⟩😀'],
  [
    'non-standard subdivision tag sequence',
    '🏴\u{E0061}\u{E0062}\u{E007F}',
    '🏴⟨U+E0061⟩⟨U+E0062⟩⟨U+E007F⟩',
  ],

  // Joining scripts and virama
  [
    'Persian ZWNJ between Arabic letters',
    'می‌خواهم فایل‌ها را بخوانم',
    'می‌خواهم فایل‌ها را بخوانم',
  ],
  [
    'double ZWNJ in Persian coalesces as one unseen run',
    'می\u200C\u200Cخواهم',
    'می⟨U+200C ×2⟩خواهم',
  ],
  ['ZWNJ between Latin letters is spelled out', 'a\u200Cb', 'a⟨U+200C⟩b'],
  ['Hindi virama + ZWJ', 'क्\u200Dष और र्\u200Dय', 'क्\u200Dष और र्\u200Dय'],
  [
    'double ZWJ after virama spells out second',
    'क्\u200D\u200Dष',
    'क्\u200D⟨U+200D⟩ष',
  ],
  ['ZWJ between Latin letters is spelled out', 'a\u200Db', 'a⟨U+200D⟩b'],
])('visibleText: %s', (_name, input, expected) => {
  expect(visibleText(input)).toBe(expected)
})

test('visibleTextSegments separates spelled-out codes from literal ⟨U+202E⟩ text', () => {
  expect(visibleTextSegments('literal ⟨U+202E⟩ vs \u202E!')).toEqual([
    { kind: 'text', text: 'literal ⟨U+202E⟩ vs ' },
    { kind: 'code', text: '⟨U+202E⟩' },
    { kind: 'text', text: '!' },
  ])
})

test('visibleTextSegments keeps clean text with emoji as a single text segment', () => {
  expect(visibleTextSegments('Send ⚠️ to 👩🏽‍💻')).toEqual([
    { kind: 'text', text: 'Send ⚠️ to 👩🏽‍💻' },
  ])
})

test('a run of the same unseen character coalesces into one mark', () => {
  const huge = '\u200B'.repeat(349_525)
  expect(visibleTextSegments(huge)).toEqual([
    { kind: 'code', text: '⟨U+200B ×349525⟩' },
  ])
})

test('caps styled marks at 200 per field while keeping all later codes as plain text', () => {
  const alternating = '\u200B\u200C'.repeat(250) // 500 distinct alternating chars
  const parts = visibleTextSegments(alternating)
  const styled = parts.filter((part) => part.kind === 'code')
  expect(styled).toHaveLength(MAX_STYLED_MARKS)
  expect(parts.length).toBeLessThanOrEqual(MAX_STYLED_MARKS + 1)
  const full = parts.map((part) => part.text).join('')
  expect(full.split('⟨U+200B⟩')).toHaveLength(251)
  expect(full.split('⟨U+200C⟩')).toHaveLength(251)
})

test('UNSEEN stays internal and uses only the u regex flag (never v)', () => {
  expect('UNSEEN' in visibleTextModule).toBe(false)
  expect(UNSEEN_FLAGS).toBe('gu')
  expect(UNSEEN_FLAGS.includes('v')).toBe(false)
  const sourcePath = fileURLToPath(
    new URL('./visible-text.ts', import.meta.url),
  )
  const source = readFileSync(sourcePath, 'utf8')
  expect(source).not.toMatch(/export\s+const\s+UNSEEN\b/)
  expect(source).not.toMatch(/new\s+RegExp\([\s\S]*?['"][a-z]*v[a-z]*['"]\s*\)/)
  expect(source).not.toMatch(/\/[^\n/]+\/[a-z]*v[a-z]*/)
  expect(source).not.toContain('\\p{RGI_Emoji}')
})

test('visibleTextBlocks keeps text up to 16 KB in a single uncut piece', () => {
  const exact16k = 'x'.repeat(SHORT_TEXT_LIMIT)
  const withCode = `prefix\u200B${'y'.repeat(4_100)}`
  const withNewline = `${'a'.repeat(4_096)}\nb`

  for (const sample of [exact16k, withCode, withNewline]) {
    const blocks = visibleTextBlocks(sample)
    expect(blocks).toHaveLength(1)
    expect(blocks[0]!.continuesToNext).toBe(false)
  }
})

test('visibleTextBlocks cuts longer multi-line text only at existing newlines and replaces that one newline', () => {
  const lines = Array.from({ length: 3_000 }, (_, i) => `line_${i}`)
  const text = lines.join('\n')
  const blocks = visibleTextBlocks(text)

  expect(blocks.length).toBeGreaterThan(1)
  for (const block of blocks) {
    expect(block.continuesToNext).toBe(false)
  }
  const reconstructed = blocks
    .map((block) => block.parts.map((part) => part.text).join(''))
    .join('\n')
  expect(reconstructed).toBe(text)

  // Trailing newline right past 16 KB must not leave an empty trailing block.
  const trailing = `${'a'.repeat(SHORT_TEXT_LIMIT + 10)}\n`
  const trailingBlocks = visibleTextBlocks(trailing)
  expect(trailingBlocks).toHaveLength(1)
  expect(trailingBlocks[0]!.parts.map((p) => p.text).join('')).toBe(trailing)

  // Blank line straddling 16 KB must never leave a trailing `\n` at a block seam
  // (Blink collapses trailing `\n` at block end during copy).
  const blankAt16k = `${'a'.repeat(SHORT_TEXT_LIMIT - 1)}\n\nb\nc`
  const blankBlocks = visibleTextBlocks(blankAt16k)
  for (let i = 0; i < blankBlocks.length - 1; i += 1) {
    const t = blankBlocks[i]!.parts.map((p) => p.text).join('')
    expect(t.endsWith('\n')).toBe(false)
  }
  expect(
    blankBlocks.map((b) => b.parts.map((p) => p.text).join('')).join('\n'),
  ).toBe(blankAt16k)
})

test('visibleTextBlocks keeps a single line up to 64 KB uncut even when over 16 KB', () => {
  const single32k = `prefix\u200B${'y'.repeat(32_000)}`
  const exact64k = 'z'.repeat(LONG_LINE_LIMIT)
  for (const sample of [single32k, exact64k]) {
    const blocks = visibleTextBlocks(sample)
    expect(blocks).toHaveLength(1)
    expect(blocks[0]!.continuesToNext).toBe(false)
    expect(blocks[0]!.parts.map((part) => part.text).join('')).toBe(
      visibleText(sample),
    )
  }
})

test('visibleTextBlocks cuts a > 64 KB single line on grapheme boundaries, never inside ⟨U+…⟩, and keeps a leading styled mark inline', () => {
  // ZWJ emoji straddling 64 KB cut boundary (4 × 16 KB)
  const emojiText = `${'a'.repeat(LONG_LINE_LIMIT - 2)}👩🏽‍💻tail`
  const emojiBlocks = visibleTextBlocks(emojiText)
  expect(emojiBlocks.length).toBeGreaterThan(1)
  for (let i = 0; i < emojiBlocks.length; i += 1) {
    expect(emojiBlocks[i]!.continuesToNext).toBe(i < emojiBlocks.length - 1)
  }
  const emojiBeforeTail = emojiBlocks[emojiBlocks.length - 2]!.parts.map(
    (p) => p.text,
  ).join('')
  const emojiLast = emojiBlocks[emojiBlocks.length - 1]!.parts.map(
    (p) => p.text,
  ).join('')
  expect(emojiBeforeTail.endsWith('👩🏽‍💻')).toBe(true)
  expect(emojiLast).toBe('tail')

  // Combining mark straddling 64 KB cut boundary
  const combiningText = `${'a'.repeat(LONG_LINE_LIMIT - 1)}e\u0301tail`
  const combiningBlocks = visibleTextBlocks(combiningText)
  expect(combiningBlocks.length).toBeGreaterThan(1)
  expect(
    combiningBlocks[combiningBlocks.length - 2]!.parts.map((p) => p.text)
      .join('')
      .endsWith('e\u0301'),
  ).toBe(true)
  expect(
    combiningBlocks[combiningBlocks.length - 1]!.parts.map((p) => p.text).join(
      '',
    ),
  ).toBe('tail')

  // Styled mark before a > 64 KB piece stays inline in block 0
  const ledByCode = `prefix\u200B${'y'.repeat(LONG_LINE_LIMIT + 500)}`
  const ledBlocks = visibleTextBlocks(ledByCode)
  expect(ledBlocks.length).toBeGreaterThan(1)
  expect(ledBlocks[0]!.parts[0]).toEqual({ kind: 'text', text: 'prefix' })
  expect(ledBlocks[0]!.parts[1]).toEqual({ kind: 'code', text: '⟨U+200B⟩' })
  expect(ledBlocks[0]!.parts[2]?.kind).toBe('text')
  expect(ledBlocks[0]!.parts[2]!.text.startsWith('yyy')).toBe(true)
  expect(ledBlocks[0]!.continuesToNext).toBe(true)

  // Post-200-mark alternating unseen chars follow the exact same path and never split ⟨U+…⟩
  // Leading 3-char prefix ensures 16 KB falls strictly inside a ⟨U+…⟩ mark without the guard.
  const alt = `Alt${'\u200B\u200C'.repeat(10_000)}` // 20,003 chars -> 160,003 rendered chars
  const altBlocks = visibleTextBlocks(alt)
  expect(altBlocks.length).toBeGreaterThan(2)
  for (let i = 0; i < altBlocks.length; i += 1) {
    const blockText = altBlocks[i]!.parts.map((p) => p.text).join('')
    if (i > 0) expect(blockText.startsWith('⟨')).toBe(true)
    expect(blockText.endsWith('⟩')).toBe(true)
    expect(altBlocks[i]!.continuesToNext).toBe(i < altBlocks.length - 1)
  }
  expect(
    altBlocks.map((b) => b.parts.map((p) => p.text).join('')).join(''),
  ).toBe(visibleText(alt))
})

test("only the server's own wrap points leave a summary", () => {
  const zwsp = '\u200B'
  const word = 'x'.repeat(40)
  // As the server writes them: after every 40 characters with no space.
  expect(withoutWrapPoints(`Run ${word}${zwsp}${word}${zwsp}x end`)).toBe(
    `Run ${word}${word}x end`,
  )
  // A line break starts a new word, and a pair of code units is one character.
  expect(withoutWrapPoints(`ab\n${word}${zwsp}x`)).toBe(`ab\n${word}x`)
  expect(withoutWrapPoints(`${'😀'.repeat(40)}${zwsp}x`)).toBe(
    `${'😀'.repeat(40)}x`,
  )
  // Anywhere else it is a character someone hid, and stays to be spelled out.
  for (const hidden of [
    `r${zwsp}m`,
    `${word}`.slice(1) + `${zwsp}x`,
    `${word}x${zwsp}x`,
    `${word}${zwsp} x`,
    `${word}${zwsp}\nnext`,
    `${word}${zwsp}`,
  ])
    expect(withoutWrapPoints(hidden)).toBe(hidden)
  expect(withoutWrapPoints(`${word}${zwsp}${zwsp}x`)).toBe(`${word}${zwsp}x`)
})
