import { expect, test } from 'bun:test'
import {
  cleanOutsideLabel,
  githubItemUrl,
  outsideHeading,
  outsideSource,
} from './outside-origin'

test('cleanOutsideLabel strips control, bidi and invisible characters and collapses whitespace', () => {
  expect(cleanOutsideLabel('   \t\n  ')).toBeUndefined()
  expect(
    cleanOutsideLabel('\u200B\u200C\u200D\u202E\uFEFF\u0007'),
  ).toBeUndefined()
  expect(cleanOutsideLabel('alice\u202Ebob\u0007\u001B[31m')).toBe(
    'alicebob[31m',
  )
  expect(cleanOutsideLabel('alice\n\tYou said:   approve')).toBe(
    'alice You said: approve',
  )
  expect(cleanOutsideLabel('  \u200Ehubot\u200F  ')).toBe('hubot')
  expect(cleanOutsideLabel('a\u2066b\u2069c\u061Cd\u3164e')).toBe('abcde')
})

test('cleanOutsideLabel keeps emoji with joiners and ordinary non-Latin names intact', () => {
  for (const name of [
    '👩‍💻 Dev',
    '👨‍👩‍👧‍👦 Team',
    '🏳️‍🌈 Pride',
    '👩🏽‍🔬 Marie',
    '田中太郎',
    'أحمد',
    'Ελένη',
    '김철수',
    'Ольга',
    'José García',
  ]) {
    expect(cleanOutsideLabel(name)).toBe(name)
  }
})

test('cleanOutsideLabel caps length at 120 graphemes with an ellipsis without splitting emoji', () => {
  const exact = 'a'.repeat(120)
  expect(cleanOutsideLabel(exact)).toBe(exact)

  const long = 'a'.repeat(5000)
  const capped = cleanOutsideLabel(long)!
  expect(capped.length).toBe(120)
  expect(capped.endsWith('…')).toBe(true)

  const emojiLong = `${'a'.repeat(118)}👩‍💻extra`
  const emojiCapped = cleanOutsideLabel(emojiLong)!
  expect(emojiCapped).toBe(`${'a'.repeat(118)}👩‍💻…`)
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

test('outsideSource handles parenthesis-free GitHub items and drops blank items with links', () => {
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
  expect(
    outsideSource({
      from: '   \u200B  ',
      place: 'a GitHub comment on    (https://github.com/octo/app/issues/1)',
    }),
  ).toEqual({
    from: undefined,
    github: true,
    item: undefined,
    url: undefined,
  })
  expect(
    outsideHeading({
      from: '👩‍💻 田中太郎',
      place:
        'a GitHub comment on octo/app#42 (https://github.com/octo/app/issues/42)',
    }),
  ).toBe('GitHub comment from 👩‍💻 田中太郎 on octo/app#42')
})
