// SOURCING: bun:test covering CDF 1.3 (C13-11) early Mermaid fence settling,
// incomplete-diagram guards, memo prop stability during streaming, and SVG
// accessibility injection (`<title>`, `<desc>`, `aria-label`).

import { describe, expect, test } from 'bun:test'
import {
  injectSvgAccessibility,
  isIncompleteDiagramCode,
  isMermaidFenceClosed,
} from './mermaid-diagram'
import {
  sameMermaidProps,
  shouldDeferMermaidRender,
} from './mermaid-diagram.aui'
import type { MermaidDiagramProps } from './mermaid-diagram.aui'

describe('Mermaid early closed-fence settling', () => {
  test('recognizes unfinished Mermaid transitions in source text', () => {
    for (const arrow of ['->', '-->', '->>', '-->>']) {
      expect(isIncompleteDiagramCode(`sequenceDiagram\nA${arrow}B`)).toBe(true)
      expect(isIncompleteDiagramCode(`sequenceDiagram\nA${arrow}B: Ready`)).toBe(false)
    }
    expect(isIncompleteDiagramCode('stateDiagram-v2\nReady -->   ')).toBe(true)
    expect(isIncompleteDiagramCode('stateDiagram-v2\nReady --> Done')).toBe(false)
  })

  test('defers rendering while the mermaid fence is still open mid-stream', () => {
    const code = 'flowchart LR\n  Request --> Validate'
    const streamingText = `Here is the flow:\n\n\`\`\`mermaid\n${code}`

    expect(isMermaidFenceClosed(streamingText, code)).toBe(false)
    expect(
      shouldDeferMermaidRender({
        partRunning: true,
        messageRunning: true,
        fullText: streamingText,
        code,
      }),
    ).toBe(true)
  })

  test('settles and renders as soon as the mermaid fence closes even while surrounding response is still streaming', () => {
    const code = 'flowchart LR\n  Request --> Validate\n  Validate --> Render'
    const streamingText = [
      'Here is the architecture:',
      '',
      '```mermaid',
      code,
      '```',
      '',
      'Now continuing to stream prose tokens after the diagram...',
    ].join('\n')

    expect(isMermaidFenceClosed(streamingText, code)).toBe(true)
    expect(isIncompleteDiagramCode(code)).toBe(false)
    expect(
      shouldDeferMermaidRender({
        partRunning: true,
        messageRunning: true,
        fullText: streamingText,
        code,
      }),
    ).toBe(false)
  })

  test('keeps deferring a closed fence if the diagram syntax is structurally incomplete', () => {
    const broken = 'flowchart LR\n  Request -->'
    const text = `\`\`\`mermaid\n${broken}\n\`\`\`\nMore text`

    expect(isMermaidFenceClosed(text, broken)).toBe(true)
    expect(isIncompleteDiagramCode(broken)).toBe(true)
    expect(
      shouldDeferMermaidRender({
        partRunning: true,
        messageRunning: true,
        fullText: text,
        code: broken,
      }),
    ).toBe(true)
  })

  test('disambiguates multiple mermaid fences in one streaming response', () => {
    const first = 'flowchart LR\n  A --> B'
    const second = 'flowchart LR\n  C --> D'
    const text = [
      '```mermaid',
      first,
      '```',
      '',
      'Next diagram still streaming:',
      '',
      '```mermaid',
      second,
    ].join('\n')

    expect(isMermaidFenceClosed(text, first)).toBe(true)
    expect(isMermaidFenceClosed(text, second)).toBe(false)
  })

  test('sameMermaidProps ignores fresh node objects so tokens after the closed fence do not cause rerenders', () => {
    const prev: MermaidDiagramProps = {
      code: 'flowchart LR\n  A --> B',
      language: 'mermaid',
      components: {} as MermaidDiagramProps['components'],
      node: { position: { start: { line: 3 } } } as MermaidDiagramProps['node'],
    }
    const next: MermaidDiagramProps = {
      code: 'flowchart LR\n  A --> B',
      language: 'mermaid',
      components: {} as MermaidDiagramProps['components'],
      node: { position: { start: { line: 3 } } } as MermaidDiagramProps['node'],
    }
    expect(sameMermaidProps(prev, next)).toBe(true)
    expect(
      sameMermaidProps(prev, {
        ...next,
        code: 'flowchart LR\n  A --> C',
      }),
    ).toBe(false)
  })

  test('injectSvgAccessibility adds role=img, aria-label, title, and desc with XML escaping', () => {
    const raw = '<svg width="300" height="120"><g></g></svg>'
    const accessible = injectSvgAccessibility(
      raw,
      'Pipeline <v1>',
      'Flowchart with 2 steps & 1 connection: A flows to B.',
    )
    expect(accessible).toContain('role="img"')
    expect(accessible).toContain(
      'aria-label="Flowchart with 2 steps &amp; 1 connection: A flows to B."',
    )
    expect(accessible).toContain('<title>Pipeline &lt;v1&gt;</title>')
    expect(accessible).toContain(
      '<desc>Flowchart with 2 steps &amp; 1 connection: A flows to B.</desc>',
    )
  })
})
