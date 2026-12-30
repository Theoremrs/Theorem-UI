// Which addresses a link may be drawn with and followed to: the one rule every surface asks.
import { describe, expect, test } from 'bun:test'
import { safeHref, toHtml } from '../src/index.ts'
import { fromElement } from '../src/html.ts'

describe('safeHref', () => {
  test('the web, mail, phone and the app’s own addresses are allowed as written', () => {
    for (const address of [
      'https://example.com/a?b=1#c',
      'http://example.com',
      'HTTPS://EXAMPLE.COM',
      'mailto:a@b.co',
      'tel:+15551234567',
      '/notes/abc#heading',
      '/notes?target=x:y',
      '#section',
      '?q=a:b',
      'page',
      'folder/page:one',
      '../up',
      '//cdn.example.com/x',
    ]) {
      expect(safeHref(address)).toBe(address)
    }
  })

  test('another scheme is refused however it is spelled', () => {
    for (const address of [
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      ' javascript:alert(1)',
      'java\nscript:alert(1)',
      'java\tscript:alert(1)',
      'java\r\nscript:alert(1)',
      '\u0001javascript:alert(1)',
      '\u0000javascript:alert(1)',
      'jav ascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'DATA:text/html;base64,PHNjcmlwdD4=',
      'vbscript:msgbox(1)',
      'file:///etc/passwd',
      'blob:https://example.com/x',
      'ftp://example.com',
      'x-custom:thing',
      'localhost:3000/a',
    ]) {
      expect(safeHref(address)).toBeNull()
    }
  })

  test('nothing and what is not text are refused', () => {
    for (const value of ['', '   ', null, undefined, 3, {}, true]) expect(safeHref(value)).toBeNull()
  })
})

describe('a link drawn in the page', () => {
  const draw = (address: string) => {
    const root = document.createElement('div')
    root.innerHTML = toHtml('click here', [{ name: 'link', value: address, start: 0, end: 5 }])
    return root
  }

  test('a safe address is a real link', () => {
    const anchor = draw('https://example.com').querySelector('a')
    expect(anchor?.getAttribute('href')).toBe('https://example.com')
    expect(anchor?.hasAttribute('data-blocked-href')).toBe(false)
  })

  test('an unsafe address is text: no href, the address kept beside it, the same mark when read back', () => {
    for (const address of ['javascript:alert(1)', 'java\nscript:alert(1)', 'data:text/html,x', 'vbscript:x']) {
      const root = draw(address)
      const anchor = root.querySelector('a')
      expect(anchor?.hasAttribute('href')).toBe(false)
      expect(anchor?.getAttribute('data-blocked-href')).toBe(address)
      expect(anchor?.getAttribute('title')).toBe(address)
      expect(root.textContent).toBe('click here')
      expect(fromElement(root)).toEqual({
        text: 'click here',
        marks: [{ name: 'link', value: address, start: 0, end: 5 }],
      })
    }
  })
})
