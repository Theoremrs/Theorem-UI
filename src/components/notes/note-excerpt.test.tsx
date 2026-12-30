// A note read outside its editor: what the server's Markdown says of each block is drawn as that block.
import { afterEach, describe, expect, test } from 'bun:test'
import { cleanup, render, waitFor } from '../../../test/workspace'
import { excerptUrl, NoteExcerpt } from './note-excerpt'

afterEach(() => cleanup())

const draw = async (markdown: string, live = false) =>
  (await render(<NoteExcerpt markdown={markdown} live={live} />)).container

describe('NoteExcerpt', () => {
  test('a callout is named by its tone and holds its blocks; an ordinary quote stays one', async () => {
    const container = await draw(
      '> [!CAUTION]\n> Do not **unplug**\n>\n> - one\n\n> only a quote\n',
    )
    const callout = container.querySelector('.page-callout')!
    expect(callout.getAttribute('data-tone')).toBe('caution')
    expect(callout.querySelector('.page-callout__tone')?.textContent).toBe(
      'Caution',
    )
    expect(callout.querySelector('strong')?.textContent).toBe('unplug')
    expect(callout.querySelector('li')?.textContent).toBe('one')
    expect(callout.textContent).not.toContain('[!')
    expect(container.querySelectorAll('blockquote').length).toBe(1)
  })

  test('a toggle opens and closes by its summary', async () => {
    const container = await draw('> [!toggle]- Steps\n>\n> Inside\n')
    const toggle = container.querySelector('details')!
    expect(toggle.open).toBe(false)
    expect(toggle.querySelector('summary')?.textContent).toBe('Steps')
    expect(toggle.querySelector('p')?.textContent).toBe('Inside')
  })

  test('a formula is drawn from dollar lines and from a math fence', async () => {
    const container = await draw('$$\nx^2\n$$\n\n```math\ny^2\n```\n')
    expect(container.querySelectorAll('.katex-display').length).toBe(2)
  })

  test('a file and a bookmark are chips in a preview and cards in a live one, never a link to a bare id', async () => {
    const markdown =
      '[paper.zip](u9 "attachment")\n\n[An article](https://a.example "bookmark")\n\n[plain](https://b.example "words")\n'
    const flat = await draw(markdown)
    expect(flat.querySelector('a[href="u9"]')).toBeNull()
    expect(flat.textContent).toContain('paper.zip')
    expect(flat.querySelectorAll('a').length).toBe(1)
    cleanup()
    const live = await draw(markdown, true)
    expect(live.querySelector('a[href="u9"]')).toBeNull()
    await waitFor(() => live.textContent.includes('paper.zip'))
    expect(live.textContent).toContain('An article')
    expect(live.querySelector('p .not-prose')).toBeNull()
  })

  test('an image named by its upload is not fetched as a page beside this one', async () => {
    const container = await draw('![A cat](u1)\n')
    expect(container.querySelector('img[src="u1"]')).toBeNull()
  })

  test('an upload id the server writes with its hash scheme is read as an upload, not dropped as an unknown link scheme', async () => {
    expect(excerptUrl('chatupload_sha256:ab12cd')).toBe('chatupload_sha256:ab12cd')
    expect(excerptUrl('https://a.example/x.png')).toBe('https://a.example/x.png')
    // Any other scheme stays unread: a script address is never an image.
    expect(excerptUrl('javascript:alert(1)')).toBe('')
    expect(excerptUrl('chatupload_sha256:ab12cd/../x')).toBe('')
    // Drawn, the image is asked for (here nothing answers: a notice, never an empty gap).
    const container = await draw('![A cat](chatupload_sha256:ab12cd)\n')
    await waitFor(() => container.textContent.includes('This image is unavailable.'))
  })
})
