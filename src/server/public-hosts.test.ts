import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import {
  PUBLIC_HOSTS_ENV,
  configuredPublicHosts,
  hostNameOf,
  parsePublicHosts,
  resolvePublicHost,
} from './public-hosts'

describe('THEOREM_PUBLIC_HOSTS', () => {
  test('unset or blank is no hosts and no problem', () => {
    expect(parsePublicHosts(undefined)).toEqual({ hosts: new Map() })
    expect(parsePublicHosts('  ')).toEqual({ hosts: new Map() })
  })

  test('a host → slug object is read, keys lowercased', () => {
    const { hosts, problem } = parsePublicHosts(
      '{"Join.Example.Test":"join","read.example.test":"reference-2"}',
    )
    expect(problem).toBeUndefined()
    expect([...hosts]).toEqual([
      ['join.example.test', 'join'],
      ['read.example.test', 'reference-2'],
    ])
  })

  test('anything invalid is refused whole (fail closed), naming the rule broken', () => {
    const cases: Array<[string, string]> = [
      ['not json', 'not-json'],
      ['["join.example.test"]', 'not-an-object'],
      ['"join"', 'not-an-object'],
      ['{"join.example.test:8443":"join"}', 'invalid-host'],
      ['{"https://join.example.test":"join"}', 'invalid-host'],
      ['{"*.example.test":"join"}', 'invalid-host'],
      ['{"join.example.test/path":"join"}', 'invalid-host'],
      ['{"127.0.0.1":"join"}', 'invalid-host'],
      ['{"":"join"}', 'invalid-host'],
      ['{"join.example.test":"Join"}', 'invalid-slug'],
      ['{"join.example.test":"-join"}', 'invalid-slug'],
      ['{"join.example.test":7}', 'invalid-slug'],
      [
        '{"ok.example.test":"ok","JOIN.example.test":"one","join.example.test":"two"}',
        'duplicate-host',
      ],
    ]
    for (const [raw, problem] of cases) {
      const parsed = parsePublicHosts(raw)
      expect(parsed.problem).toBe(problem as never)
      expect(parsed.hosts.size).toBe(0)
    }
  })
})

describe('matching a request host', () => {
  const hosts = parsePublicHosts('{"join.example.test":"join"}').hosts

  test('exact on the lowercased name; the port and a trailing dot are ignored', () => {
    for (const host of [
      'join.example.test',
      'JOIN.Example.Test',
      'join.example.test:8443',
      'join.example.test.',
      'join.example.test.:80',
    ])
      expect(resolvePublicHost(hosts, host)).toBe('join')
  })

  test('anything else resolves nothing', () => {
    for (const host of [
      'www.join.example.test',
      'example.test',
      'join.example.test.evil.test',
      'join.example.testx',
      'join.example.test:port',
      '[::1]:3000',
      '127.0.0.1',
      '',
      null,
      undefined,
    ])
      expect(resolvePublicHost(hosts, host)).toBeNull()
  })

  test('an empty allowlist resolves nothing', () => {
    expect(resolvePublicHost(new Map(), 'join.example.test')).toBeNull()
  })

  test('hostNameOf strips only a numeric port', () => {
    expect(hostNameOf('localhost:3000')).toBe('localhost')
    expect(hostNameOf('a.b:99999')).toBe('a.b')
    expect(hostNameOf('a.b:123456')).toBeNull()
  })
})

describe('the configured allowlist', () => {
  let warn: ReturnType<typeof spyOn> | undefined
  afterEach(() => warn?.mockRestore())

  test('an invalid value is logged once, without the hosts or slugs in it', () => {
    warn = spyOn(console, 'warn').mockImplementation(() => {})
    const raw = '{"secret-host.example.test":"Secret_Slug"}'
    expect(configuredPublicHosts({ [PUBLIC_HOSTS_ENV]: raw }).size).toBe(0)
    expect(configuredPublicHosts({ [PUBLIC_HOSTS_ENV]: raw }).size).toBe(0)
    configuredPublicHosts({})
    expect(configuredPublicHosts({ [PUBLIC_HOSTS_ENV]: raw }).size).toBe(0)
    expect(warn).toHaveBeenCalledTimes(1)
    const message = String(warn.mock.calls[0]?.[0])
    expect(message).toContain(PUBLIC_HOSTS_ENV)
    expect(message).toContain('invalid-slug')
    expect(message).not.toMatch(/secret|Secret_Slug|example\.test/i)
  })

  test('a valid value is read and nothing is logged', () => {
    warn = spyOn(console, 'warn').mockImplementation(() => {})
    const hosts = configuredPublicHosts({
      [PUBLIC_HOSTS_ENV]: '{"join.example.test":"join"}',
    })
    expect(resolvePublicHost(hosts, 'join.example.test:443')).toBe('join')
    expect(configuredPublicHosts({}).size).toBe(0)
    expect(warn).not.toHaveBeenCalled()
  })
})
