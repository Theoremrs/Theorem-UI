import { afterEach, describe, expect, test } from 'bun:test'
import { PUBLIC_HOSTS_ENV } from '@/server/public-hosts'
import {
  HOST_NAME_META,
  HOST_SLUG_META,
  documentHostSlug,
  hostRewrite,
  reachedByHost,
} from './host-route'

const slugFor = (host: string) =>
  host.split(':')[0] === 'join.example.test' ? 'join' : null
const rewrite = hostRewrite(slugFor)

const input = (href: string) => {
  const result = rewrite.input?.({ url: new URL(href) })
  return result === undefined ? undefined : String(result)
}
const output = (href: string) => {
  const result = rewrite.output?.({ url: new URL(href) })
  return result === undefined ? undefined : String(result)
}

describe('host routing', () => {
  test('`/` on an allowlisted host is answered by that slug’s route, query kept', () => {
    expect(input('https://join.example.test/')).toBe(
      'https://join.example.test/p/join',
    )
    expect(input('https://join.example.test:8443/?revision=r1')).toBe(
      'https://join.example.test:8443/p/join?revision=r1',
    )
  })

  test('every other path, and every other host, routes as before', () => {
    expect(input('https://join.example.test/chat')).toBeUndefined()
    expect(input('https://join.example.test/p/other')).toBeUndefined()
    expect(input('https://theorem.example.test/')).toBeUndefined()
  })

  test('the address a person sees stays `/` (output maps back; nothing else does)', () => {
    expect(output('https://join.example.test/p/join?revision=r1')).toBe(
      'https://join.example.test/?revision=r1',
    )
    expect(output('https://join.example.test/p/other')).toBeUndefined()
    expect(output('https://theorem.example.test/p/join')).toBeUndefined()
  })

  describe('reachedByHost', () => {
    const saved = process.env[PUBLIC_HOSTS_ENV]
    afterEach(() => {
      if (saved === undefined) delete process.env[PUBLIC_HOSTS_ENV]
      else process.env[PUBLIC_HOSTS_ENV] = saved
    })

    test('is decided by the request host against the allowlist, never by the path', () => {
      process.env[PUBLIC_HOSTS_ENV] = '{"join.example.test":"join"}'
      expect(reachedByHost('join.example.test', 'join')).toBe(true)
      expect(reachedByHost('join.example.test:8443', 'join')).toBe(true)
      // Theorem's own host reaching the route through `/P/join`, `/p/join/`
      // or `/p/%6Aoin`: whatever the path, that host has no publication.
      expect(reachedByHost('theorem.example.test', 'join')).toBe(false)
      // An allowlisted host never answers for another slug.
      expect(reachedByHost('join.example.test', 'other')).toBe(false)
      expect(reachedByHost('', 'join')).toBe(false)
    })

    test('unset or invalid allowlists route nothing (fail closed)', () => {
      delete process.env[PUBLIC_HOSTS_ENV]
      expect(reachedByHost('join.example.test', 'join')).toBe(false)
      process.env[PUBLIC_HOSTS_ENV] = 'not json'
      expect(reachedByHost('join.example.test', 'join')).toBe(false)
    })
  })
})

describe('the decision the server rendered', () => {
  afterEach(() => {
    for (const meta of document.querySelectorAll(
      `meta[name="${HOST_SLUG_META}"], meta[name="${HOST_NAME_META}"]`,
    ))
      meta.remove()
  })

  const rendered = (name: string, content: string) => {
    const meta = document.createElement('meta')
    meta.name = name
    meta.content = content
    document.head.append(meta)
  }

  test('the browser reads the slug the server rendered for its own host', () => {
    expect(documentHostSlug('join.example.test')).toBeNull()
    rendered(HOST_SLUG_META, 'join')
    rendered(HOST_NAME_META, 'join.example.test')
    expect(documentHostSlug('join.example.test')).toBe('join')
  })

  test('a decision for another host, or without its host, is never applied', () => {
    rendered(HOST_SLUG_META, 'join')
    expect(documentHostSlug('join.example.test')).toBeNull()
    rendered(HOST_NAME_META, 'join.example.test')
    expect(documentHostSlug('theorem.example.test')).toBeNull()
  })

  test('a meta that does not name a slug is ignored', () => {
    rendered(HOST_SLUG_META, '../chat')
    rendered(HOST_NAME_META, 'join.example.test')
    expect(documentHostSlug('join.example.test')).toBeNull()
  })
})
