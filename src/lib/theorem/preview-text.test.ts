import { describe, expect, test } from 'bun:test'
import {
  decodeHtmlEntities,
  normalizeHtmlMetadataText,
  normalizeSearchSnippetText,
  truncateCodePoints,
} from './preview-text'

describe('decodeHtmlEntities', () => {
  test('decodes HTML5 named, decimal, hex and Windows-1252 numeric references once', () => {
    const raw =
      'Theorem &mdash; Evidence &amp; O&#x27;Reilly&rsquo;s Guide &hellip; &le; 12.4 ms &plusmn; 0.3 &deg;C &#128;49 &#146;26 &#151; &#128512; &#x1F642;'
    const expected =
      "Theorem — Evidence & O'Reilly’s Guide … ≤ 12.4 ms ± 0.3 °C €49 ’26 — 😀 🙂"
    expect(decodeHtmlEntities(raw)).toBe(expected)
  })

  test('does not double-decode intentionally escaped entity syntax or strip backslashes', () => {
    expect(decodeHtmlEntities('&amp;lt;Report&amp;gt;')).toBe('&lt;Report&gt;')
    expect(decodeHtmlEntities('&amp;mdash;')).toBe('&mdash;')
    expect(decodeHtmlEntities('&amp;#32;')).toBe('&#32;')
    expect(decodeHtmlEntities('C:\\Users\\docs\\_index &amp; &notarealentity;')).toBe(
      'C:\\Users\\docs\\_index & &notarealentity;',
    )
  })

  test('replaces invalid numeric code points with U+FFFD', () => {
    expect(
      decodeHtmlEntities('&#0; &#xD800; &#xDFFF; &#x110000; &#999999999999999999999;'),
    ).toBe('\uFFFD \uFFFD \uFFFD \uFFFD \uFFFD')
  })
})

describe('normalizeSearchSnippetText (S-07 / C-03 / AC-06)', () => {
  // Independently specified raw provider payloads and expected human-readable
  // text: never derived from the implementation.
  const cases: ReadonlyArray<{
    name: string
    raw: string
    expected: string
  }> = [
    {
      name: 'raw search-provider highlight tags and HTML5 entities',
      raw: 'Measured <strong>p50</strong> latency &mdash; <em>12.4 ms</em> (&le; 15 ms SLA) on O&#x27;Reilly&rsquo;s benchmark&hellip;',
      expected:
        "Measured p50 latency — 12.4 ms (≤ 15 ms SLA) on O'Reilly’s benchmark…",
    },
    {
      name: 'escaped emphasis tags and entity-encoded attributes',
      raw: 'Latency fell &lt;em&gt;42%&lt;/em&gt; with &lt;strong class=&quot;hl&quot;&gt;Theorem&lt;/strong&gt; &amp; &lt;mark&gt;zero-copy&lt;/mark&gt; reads.',
      expected: 'Latency fell 42% with Theorem & zero-copy reads.',
    },
    {
      name: 'nested paired emphasis and break tags preserve word order and units',
      raw: '<p>Step 1: <strong><em>exact</em> 4.2&nbsp;GiB</strong></p><p>Step 2: <span>12.4&nbsp;ms</span><br/>verified.</p>',
      expected: 'Step 1: exact 4.2\u00a0GiB Step 2: 12.4\u00a0ms verified.',
    },
    {
      name: 'intentional literal code inside <code> and <pre><code> stays literal',
      raw: 'Use <code>&lt;em&gt;important&lt;/em&gt;</code> and <pre><code>&lt;strong&gt;bold&lt;/strong&gt;</code></pre> instead of <b>legacy</b> <em>tags</em>.',
      expected:
        'Use <em>important</em> and <strong>bold</strong> instead of legacy tags.',
    },
    {
      name: 'nested literal <code> example inside <code> stays intact',
      raw: 'Render <code>&lt;code&gt;x&lt;/code&gt; &amp; &lt;em&gt;y&lt;/em&gt;</code> with <strong>React</strong>.',
      expected: 'Render <code>x</code> & <em>y</em> with React.',
    },
    {
      name: 'intentional literal code inside Markdown backtick spans stays literal',
      raw: 'Render `<em>hello</em>`, `&lt;strong&gt;x&lt;/strong&gt;`, `&mdash;` and `&amp;mdash;` in <strong>templates</strong>.',
      expected:
        'Render `<em>hello</em>`, `<strong>x</strong>`, `&mdash;` and `&mdash;` in templates.',
    },
    {
      name: 'generics, math comparisons, and unpaired tag mentions stay intact',
      raw: 'Use Array<string> and Vec<T> when a < b && c > d; the <em> element and <meta> tag stay literal.',
      expected:
        'Use Array<string> and Vec<T> when a < b && c > d; the <em> element and <meta> tag stay literal.',
    },
    {
      name: 'code comparison touching single-letter HTML tag name does not swallow following emphasis',
      raw: 'Check if (a<b && <em>active</em>) holds for <b>all</b> n.',
      expected: 'Check if (a<b && active) holds for all n.',
    },
    {
      name: 'Unicode (CJK, RTL, combining marks, astral emoji) and qualifiers stay exact',
      raw: '🧬 <strong>原文</strong> &mdash; café vs cafe\u0301, العربية, &plusmn;0.3 &deg;C (&ge; 99.9% CI).',
      expected: '🧬 原文 — café vs cafe\u0301, العربية, ±0.3 °C (≥ 99.9% CI).',
    },
    {
      name: 'active HTML payloads outside code are stripped while code examples remain inert text',
      raw: '<script>window.__xss=1</script><style>.hide{display:none}</style><img src="https://evil.example/p.gif" onerror="window.__xss=2"><svg onload="window.__xss=3"><svg></svg>after</svg><video src="x">fallback</video><a href="javascript:alert(1)">Safe link</a> and `<script>literal()</script>` `&#60;em&#62;`',
      expected: 'Safe link and `<script>literal()</script>` `<em>`',
    },
  ]

  for (const { name, raw, expected } of cases) {
    test(name, () => {
      expect(normalizeSearchSnippetText(raw)).toBe(expected)
    })
  }
})

describe('normalizeHtmlMetadataText', () => {
  test('normalizes HTML metadata entities and formatting while preserving single-pass escaping and literal tags', () => {
    expect(
      normalizeHtmlMetadataText('Theorem &mdash; &lt;em&gt;Semantic&lt;/em&gt; Guide &rsquo;26'),
    ).toBe('Theorem — Semantic Guide ’26')
    expect(normalizeHtmlMetadataText('&amp;lt;Report&amp;gt;')).toBe('&lt;Report&gt;')
    expect(normalizeHtmlMetadataText('Literal &lt;meta&gt; title')).toBe(
      'Literal <meta> title',
    )
    expect(normalizeHtmlMetadataText('Two\u00a0words')).toBe('Two\u00a0words')
    expect(normalizeHtmlMetadataText('  &lt;strong&gt;  &lt;/strong&gt;  ')).toBe('')
    expect(
      normalizeHtmlMetadataText(
        'Use &lt;code&gt;&lt;em&gt;tag&lt;/em&gt;&lt;/code&gt; for &lt;em&gt;emphasis&lt;/em&gt;',
      ),
    ).toBe('Use <em>tag</em> for emphasis')
  })

  test('stays linear on pathological unclosed tags and backticks', () => {
    for (const payload of [
      '<em '.repeat(6_000),
      '<code>'.repeat(6_000),
      '`'.repeat(6_000),
      '<!-- '.repeat(6_000),
    ]) {
      const started = performance.now()
      normalizeSearchSnippetText(payload)
      expect(performance.now() - started).toBeLessThan(500)
    }
  })
})

describe('truncateCodePoints', () => {
  test('never splits UTF-16 surrogate pairs across a truncation boundary', () => {
    const text = `${'a'.repeat(139)}🧬tail`
    const truncated = truncateCodePoints(text, 140, '…')
    expect(truncated).toBe(`${'a'.repeat(139)}🧬…`)
    // Verify no lone high or low UTF-16 surrogates exist in the truncated text.
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(truncated)).toBe(
      false,
    )
  })
})
