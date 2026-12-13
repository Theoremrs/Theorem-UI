import { describe, expect, test } from 'bun:test'
import {
  assertSeparateOutputOrigin,
  OUTPUT_FRAME_BOOTSTRAP_PATH,
  resolveOutputFrameUrl,
} from './bootstrap-url'

describe('output-frame bootstrap URL resolution', () => {
  test('accepts a strictly separate loopback or HTTPS origin', () => {
    expect(
      assertSeparateOutputOrigin(
        'http://127.0.0.1:4199/__output-frame/v2/',
        'http://127.0.0.1:3000',
      ),
    ).toBe('http://127.0.0.1:4199/__output-frame/v2/')
    expect(
      assertSeparateOutputOrigin(
        'https://output.theorem.rs/__output-frame/v2/',
        'https://theorem.rs',
      ),
    ).toBe('https://output.theorem.rs/__output-frame/v2/')
  })

  test('rejects same-origin, insecure remote HTTP, or embedded credentials', () => {
    expect(() =>
      assertSeparateOutputOrigin(
        'http://127.0.0.1:3000/__output-frame/v2/',
        'http://127.0.0.1:3000',
      ),
    ).toThrow(/separate/i)
    expect(() =>
      assertSeparateOutputOrigin(
        'http://example.com/__output-frame/v2/',
        'https://theorem.rs',
      ),
    ).toThrow(/HTTPS|loopback/i)
    expect(() =>
      assertSeparateOutputOrigin(
        'https://user:pass@output.theorem.rs/__output-frame/v2/',
        'https://theorem.rs',
      ),
    ).toThrow(/credential/i)
  })

  test('resolves explicit > meta > env > desktop blockOrigin in order', async () => {
    const fakeDoc = {
      querySelector: (selector: string) =>
        selector === 'meta[name="theorem:output-frame-url"]'
          ? { content: 'https://meta-output.theorem.rs/__output-frame/v2/' }
          : null,
    } as unknown as Document

    expect(
      await resolveOutputFrameUrl({
        explicitUrl: 'https://explicit-output.theorem.rs/__output-frame/v2/',
        pageOrigin: 'https://theorem.rs',
        doc: fakeDoc,
        envUrl: 'https://env-output.theorem.rs/__output-frame/v2/',
        resolveBlockOrigin: async () => 'http://127.0.0.1:4199',
      }),
    ).toBe('https://explicit-output.theorem.rs/__output-frame/v2/')

    expect(
      await resolveOutputFrameUrl({
        pageOrigin: 'https://theorem.rs',
        doc: fakeDoc,
        envUrl: 'https://env-output.theorem.rs/__output-frame/v2/',
        resolveBlockOrigin: async () => 'http://127.0.0.1:4199',
      }),
    ).toBe('https://meta-output.theorem.rs/__output-frame/v2/')

    expect(
      await resolveOutputFrameUrl({
        pageOrigin: 'https://theorem.rs',
        envUrl: 'https://env-output.theorem.rs/__output-frame/v2/',
        resolveBlockOrigin: async () => 'http://127.0.0.1:4199',
      }),
    ).toBe('https://env-output.theorem.rs/__output-frame/v2/')

    expect(
      await resolveOutputFrameUrl({
        pageOrigin: 'http://127.0.0.1:3000',
        envUrl: '',
        resolveBlockOrigin: async () => 'http://127.0.0.1:4199',
      }),
    ).toBe(`http://127.0.0.1:4199${OUTPUT_FRAME_BOOTSTRAP_PATH}`)
  })

  test('fails visibly when no separate-origin bootstrap is available', async () => {
    await expect(
      resolveOutputFrameUrl({
        pageOrigin: 'https://theorem.rs',
        envUrl: '',
        resolveBlockOrigin: async () => {
          throw new Error('The block listener answered 404')
        },
      }),
    ).rejects.toThrow(/separate-origin output-frame bootstrap/i)
  })
})
