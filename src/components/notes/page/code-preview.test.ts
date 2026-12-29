// The Mermaid preview beside a code block: drawn only for `mermaid`, from the renderer's SVG with anything
// that could run taken out, and only the latest draw of a box lands.
import { describe, expect, test } from 'bun:test'
import { renderMermaidSvg } from '@/components/assistant-ui/elements/mermaid-diagram'
import { mathPreview, mermaidPreview, oneStatementPerLine, svgNode } from './code-preview'

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('the Mermaid preview', () => {
  test('draws a mermaid block, clears any other language, and keeps only the latest draw', async () => {
    const pending: Array<(svg: string) => void> = []
    const preview = mermaidPreview(
      (code) => new Promise((resolve) => pending.push((svg) => resolve(svg.replace('CODE', code)))),
    )
    const box = document.createElement('div')
    preview('mermaid', 'graph TD', box)
    preview('mermaid', 'graph LR', box)
    pending[1]!('<svg xmlns="http://www.w3.org/2000/svg"><text>CODE</text></svg>')
    pending[0]!('<svg xmlns="http://www.w3.org/2000/svg"><text>CODE</text></svg>')
    await settle()
    expect(box.querySelector('text')?.textContent).toBe('graph LR')
    expect(box.hidden).toBe(false)
    preview('python', 'print(1)', box)
    expect(box.childNodes.length).toBe(0)
    expect(box.hidden).toBe(true)
  })

  test('says when a diagram cannot be drawn', async () => {
    const box = document.createElement('div')
    mermaidPreview(() => Promise.reject(new Error('Parse error on line 1')))('mermaid', 'graph ??', box)
    await settle()
    expect(box.textContent).toContain('Parse error on line 1')
  })

  test('takes out scripts, embedded HTML, handlers and javascript links', () => {
    const node = svgNode(
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" onload="x()">' +
        '<script>x()</script><foreignObject><div>html</div></foreignObject>' +
        '<a xlink:href="javascript:x()" href="javascript:x()"><rect onclick="x()" width="1"/></a>' +
        '<text>kept</text></svg>',
    )!
    expect(node.getAttribute('onload')).toBeNull()
    expect(node.querySelector('script')).toBeNull()
    expect(node.querySelector('foreignObject')).toBeNull()
    expect(node.querySelector('a')?.getAttribute('href')).toBeNull()
    expect(node.querySelector('a')?.getAttributeNS('http://www.w3.org/1999/xlink', 'href')).toBeNull()
    expect(node.querySelector('rect')?.getAttribute('onclick')).toBeNull()
    expect(node.querySelector('rect')?.getAttribute('width')).toBe('1')
    expect(node.querySelector('text')?.textContent).toBe('kept')
    expect(svgNode('<div>not svg</div>')).toBeNull()
  })

  const SVG_OPEN = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">'

  test('keeps only SVG: an element of another namespace goes, whatever its name', () => {
    const node = svgNode(
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:h="http://www.w3.org/1999/xhtml">' +
        '<h:iframe src="https://example.com/x"/><h:img src="https://example.com/t.png"/>' +
        '<h:meta http-equiv="refresh" content="0;url=https://example.com"/><h:object data="https://example.com/x"/>' +
        '<g><h:div><h:img src="https://example.com/nested.png"/></h:div><rect id="a" width="1"/></g>' +
        '<use href="#a"/></svg>',
    )!
    for (const element of node.querySelectorAll('*')) expect(element.namespaceURI).toBe('http://www.w3.org/2000/svg')
    expect(node.innerHTML).not.toContain('example.com')
    expect(node.querySelector('rect')?.getAttribute('width')).toBe('1')
    expect(node.querySelector('use')?.getAttribute('href')).toBe('#a')
  })

  test('takes out animation, which could set a javascript link after the check', () => {
    const node = svgNode(
      SVG_OPEN +
        '<a href="#n"><animate attributeName="href" values="javascript:x()"/>' +
        '<set attributeName="href" to="javascript:x()"/><animateMotion dur="1s"/>' +
        '<animateTransform attributeName="transform" type="scale"/><text>t</text></a></svg>',
    )!
    expect(node.querySelector('animate, set, animateMotion, animateTransform')).toBeNull()
    expect(node.querySelector('a')?.getAttribute('href')).toBe('#n')
    expect(node.querySelector('text')?.textContent).toBe('t')
  })

  test('keeps only links inside the diagram: a tab-split javascript link and outside references go', () => {
    const node = svgNode(
      SVG_OPEN +
        '<a href="java&#9;script:x()"><text>a</text></a>' +
        '<a xlink:href="java&#10;script:x()"><text>b</text></a>' +
        '<use id="out" href="https://example.com/x.svg#a"/><image href="https://example.com/p.png"/>' +
        '<use id="in" href="#arrowhead"/></svg>',
    )!
    const [first, second] = node.querySelectorAll('a')
    expect(first?.getAttribute('href')).toBeNull()
    expect(second?.getAttributeNS('http://www.w3.org/1999/xlink', 'href')).toBeNull()
    expect(node.querySelector('#out')?.getAttribute('href')).toBeNull()
    expect(node.querySelector('image')?.getAttribute('href')).toBeNull()
    expect(node.querySelector('#in')?.getAttribute('href')).toBe('#arrowhead')
  })

  test('fetches nothing from outside: no @import, no outside url(), and CSS it cannot read is dropped', () => {
    const node = svgNode(
      SVG_OPEN +
        "<style>@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500&amp;display=swap');\n" +
        "  text { font-family: 'Inter', system-ui, sans-serif; fill: red }\n" +
        '  .b { background: url(https://example.com/y.png) }\n  marker { fill: url(#m) }</style>' +
        '<style id="escaped">@\\69mport url(https://example.com/z.css);</style>' +
        '<rect id="styled" style="background:url(http://example.com/q.png)" fill="url(#g)"/></svg>',
    )!
    const css = node.querySelector('style')?.textContent ?? ''
    expect(css).not.toContain('@import')
    expect(css).not.toContain('googleapis')
    expect(css).not.toContain('example.com')
    expect(css).toContain("font-family: 'Inter', system-ui, sans-serif; fill: red")
    expect(css).toContain('url(#m)')
    expect(node.querySelector('#escaped')).toBeNull()
    expect(node.querySelector('#styled')?.getAttribute('style')).toBeNull()
    expect(node.querySelector('#styled')?.getAttribute('fill')).toBe('url(#g)')
  })

  // Diagram source comes from agents too. The renderer (beautiful-mermaid) has no `securityLevel`: it builds the
  // SVG as a string, with no click directives, links or HTML labels, and escapes label text. This holds it to
  // that, before and after the sanitizer.
  test('a hostile diagram from the real renderer draws nothing that can run', async () => {
    const source = [
      'graph TD',
      '  A["<img src=x onerror=alert(1)>"] --> B["<script>alert(2)</script>"]',
      '  B --> C[<a href="javascript:alert(3)">link</a>]',
      '  click A "javascript:alert(4)"',
      '  click B call alert(5)',
    ].join('\n')
    const runnable = (root: Element) => {
      expect(root.querySelector('script, img, a, foreignObject, iframe')).toBeNull()
      for (const element of [root, ...root.querySelectorAll('*')])
        for (const attribute of element.attributes) {
          expect(attribute.name.startsWith('on')).toBe(false)
          if (attribute.name.endsWith('href')) expect(attribute.value).not.toContain('javascript:')
        }
    }
    // As the renderer writes it, before any sanitizing: labels are escaped text.
    const raw = new DOMParser().parseFromString(await renderMermaidSvg(source), 'image/svg+xml').documentElement
    expect(raw.nodeName).toBe('svg')
    runnable(raw)
    expect([...raw.querySelectorAll('text')].map((text) => text.textContent)).toContain('<img src=x onerror=alert(1)>')
    // Its web font is not fetched: the style keeps its rules and the local font stack.
    expect(raw.querySelector('style')?.textContent).not.toContain('@import')
    expect(raw.querySelector('style')?.textContent).toContain('system-ui')
    // And as the page draws it.
    const box = document.createElement('div')
    mermaidPreview()('mermaid', source, box)
    for (let tries = 0; tries < 100 && box.childNodes.length === 0; tries += 1) await settle()
    expect(box.querySelector('svg')).not.toBeNull()
    expect(box.querySelector('style')?.textContent).toContain('system-ui')
    runnable(box)
  })
})

describe('the formula preview', () => {
  const drawn = async (source: string) => {
    const box = document.createElement('div')
    mathPreview()('math', source, box)
    for (let tries = 0; tries < 100 && box.childNodes.length === 0; tries += 1) await settle()
    return box
  }

  test('draws a formula, and says why when it cannot', async () => {
    expect((await drawn('e^{i\\pi}')).querySelector('.katex-display')).not.toBeNull()
    expect((await drawn('\\frac{1}')).textContent).toContain('This formula could not be drawn')
  })

  test('a command that would link out or run draws no link', async () => {
    const box = await drawn('\\href{javascript:alert(1)}{x} \\includegraphics{https://example.com/a.png}')
    expect(box.querySelector('a, img, script')).toBeNull()
  })
})

describe('Mermaid written with semicolons', () => {
  test('is split into one statement per line, as Mermaid reads it', () => {
    expect(oneStatementPerLine('graph TD; A --> B')).toBe('graph TD\nA --> B')
    expect(oneStatementPerLine('graph TD; A-->B; B-->C;')).toBe('graph TD\nA-->B\nB-->C')
    expect(oneStatementPerLine('sequenceDiagram; Alice->>Bob: Hi; Bob-->>Alice: Hello')).toBe(
      'sequenceDiagram\nAlice->>Bob: Hi\nBob-->>Alice: Hello',
    )
  })

  test('keeps a semicolon inside a label, a quote or a comment, and leaves a diagram that has none as it is', () => {
    expect(oneStatementPerLine('graph TD; A["a; b"] --> B[c; d]; B --> C')).toBe('graph TD\nA["a; b"] --> B[c; d]\nB --> C')
    expect(oneStatementPerLine('graph TD\n%% one; two\nA --> B;')).toBe('graph TD\n%% one; two\nA --> B')
    const plain = 'flowchart LR\n  A --> B\n\n  B --> C'
    expect(oneStatementPerLine(plain)).toBe(plain)
  })

  test('is what the renderer is given', async () => {
    const seen: string[] = []
    const box = document.createElement('div')
    mermaidPreview((code) => {
      seen.push(code)
      return Promise.resolve('<svg xmlns="http://www.w3.org/2000/svg"/>')
    })('mermaid', 'graph TD; A --> B', box)
    await settle()
    expect(seen).toEqual(['graph TD\nA --> B'])
  })
})
