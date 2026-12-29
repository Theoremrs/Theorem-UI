import { expect, test } from 'bun:test'
import { compile } from 'tailwindcss'

test('shared utilities resolve rhythm at the consuming scope without resizing icons', async () => {
  const sheet = await Bun.file(
    new URL('../../cdf-spacing.css', import.meta.url),
  ).text()
  const css = await compile(
    `@theme { --spacing: 0.25rem; }\n${sheet}\n@tailwind utilities;`,
  )
  const result = css.build([
    'gap-1.5',
    'gap-4',
    'px-2',
    'p-3',
    'mt-6',
    '-mx-4',
    'size-6',
    'space-y-4',
    'pt-3.5',
  ])
  expect(result).toContain('gap: calc(var(--cdf-step) * 1.5)')
  expect(result).toContain('gap: var(--cdf-group)')
  expect(result).toContain('padding-inline: var(--cdf-related)')
  expect(result).toContain(
    'padding: calc((var(--cdf-related) + var(--cdf-group)) / 2)',
  )
  expect(result).toContain(
    'margin-top: calc((var(--cdf-group) + var(--cdf-section)) / 2)',
  )
  expect(result).toContain('margin-inline: calc(var(--cdf-group) * -1)')
  expect(result).toContain('margin-block-end: calc(var(--cdf-group) *')
  expect(result).toContain(
    'padding-top: calc((var(--cdf-related) + 3 * var(--cdf-group)) / 4)',
  )
  expect(result).toContain('width: calc(var(--spacing) * 6)')
})
