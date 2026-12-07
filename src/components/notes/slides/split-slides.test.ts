// SOURCING: none — bun:test
import { expect, test } from 'bun:test'
import { replaceSlide, splitSlides } from './split-slides'

const NOTE = [
  '---',
  'tags: [talk]',
  '---',
  '# Talk',
  '',
  'Intro line.',
  '',
  '## One',
  'First.',
  '',
  '## Two',
  '```md',
  '## not a slide',
  '---',
  '```',
  '',
  '---',
  '',
  'After the divider.',
  '',
  '## Three',
  'Last.',
  '',
].join('\n')

test('a note with three H2 sections and an intro is four slides, and frontmatter is none', () => {
  const slides = splitSlides(NOTE)
  expect(slides.map((s) => s.heading)).toEqual([
    'Talk',
    'One',
    'Two',
    undefined,
    'Three',
  ])
  expect(slides[0]!.markdown).toBe('# Talk\n\nIntro line.')
})

test('a divider splits and is not shown; fenced headings and dividers split nothing', () => {
  const slides = splitSlides(NOTE)
  expect(slides[2]!.markdown).toContain('## not a slide')
  expect(slides[3]!.markdown).toBe('After the divider.')
})

test('each slide sits where the note has it', () => {
  for (const slide of splitSlides(NOTE))
    expect(NOTE.slice(slide.from, slide.to)).toBe(slide.markdown)
})

test('replacing a slide edits the note in place and leaves the rest', () => {
  const edited = replaceSlide(NOTE, 1, '## One\nChanged.')
  expect(edited).toContain('## One\nChanged.\n\n## Two')
  expect(edited.startsWith('---\ntags: [talk]\n---\n# Talk')).toBe(true)
  expect(splitSlides(edited)).toHaveLength(5)
})

test('an empty note is no slides', () => {
  expect(splitSlides('')).toEqual([])
  expect(splitSlides('---\na: 1\n---\n')).toEqual([])
})
