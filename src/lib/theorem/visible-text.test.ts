import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'bun:test'
import {
  MAX_STYLED_MARKS,
  UNSEEN,
  visibleText,
  visibleTextSegments,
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

  // Redundant selectors, tag smuggling, and joiners beside ordinary letters spelled out
  ['redundant U+FE0F after default emoji', '😀\uFE0F', '😀⟨U+FE0F⟩'],
  ['extra U+FE0F after warning sign', '⚠️\uFE0F', '⚠️⟨U+FE0F⟩'],
  ['U+FE0F after ordinary letter', 'a\uFE0F', 'a⟨U+FE0F⟩'],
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

test('uses only the u regex flag and never reintroduces the v flag', () => {
  expect(UNSEEN.flags).toBe('gu')
  expect(UNSEEN.flags.includes('v')).toBe(false)
  const sourcePath = fileURLToPath(
    new URL('./visible-text.ts', import.meta.url),
  )
  const source = readFileSync(sourcePath, 'utf8')
  expect(source).not.toMatch(/new\s+RegExp\([\s\S]*?['"][a-z]*v[a-z]*['"]\s*\)/)
  expect(source).not.toMatch(/\/[^\n/]+\/[a-z]*v[a-z]*/)
  expect(source).not.toContain('\\p{RGI_Emoji}')
})
