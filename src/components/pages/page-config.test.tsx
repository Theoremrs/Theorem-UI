// SOURCING: bun:test over Puck's own Render with this app's config, as a page is used.
import { Render } from '@puckeditor/core'
import type { Config } from '@puckeditor/core'
import { afterEach, expect, test } from 'bun:test'
import { cleanup, render } from '../../../test/blocks/render'
import { prepareLayout } from '@/lib/modules/layout'
import { allModules, builtin, moduleById, registerBuiltin } from '@/lib/modules/registry'
import type { LayoutData } from '@/lib/modules/contract'
import { PageRuntimeProvider, PageScopeProvider } from './page-runtime'
import { LAYOUT_TYPES, SPLIT_TYPE, pageConfig } from './puck-config'

registerBuiltin(
  builtin({ id: 'theorem.test.typed', label: 'Typed', description: '', settings: [], Component: () => <input aria-label="typed" /> }),
)
afterEach(cleanup)

const typed = (id: string) => ({ type: 'theorem.test.typed', props: { id, v: 1 } })
const layout: LayoutData = {
  root: { props: {} },
  content: [typed('a'), { type: SPLIT_TYPE, props: { id: 'split', v: 1, first: [typed('b')], second: [] } }],
} as unknown as LayoutData

const page = (config: Config, shown = layout) => (
  <PageRuntimeProvider>
    <PageScopeProvider layout={shown}>
      <Render config={config} data={prepareLayout(shown, moduleById, (type) => LAYOUT_TYPES.has(type)) as never} metadata={{ arranging: false }} />
    </PageScopeProvider>
  </PageRuntimeProvider>
)

test('a config built again, as when a check comes back late, draws nothing on the page a second time', async () => {
  const { container, rerender } = await render(page(pageConfig(allModules(), false)))
  const fields = () => [...container.querySelectorAll<HTMLInputElement>('input[aria-label=typed]')]
  const before = fields()
  expect(before).toHaveLength(2)
  before.forEach((one, n) => (one.value = `kept ${n}`))
  await rerender(page(pageConfig(allModules(), true)))
  expect(fields().map(({ value }) => value)).toEqual(['kept 0', 'kept 1'])
  expect(fields().every((one, n) => one === before[n])).toBe(true)
})

test('a page replaced by a newer one keeps the modules both have', async () => {
  const config = pageConfig(allModules())
  const { container, rerender } = await render(page(config))
  const [, second] = container.querySelectorAll<HTMLInputElement>('input[aria-label=typed]')
  second!.value = 'kept'
  await rerender(page(pageConfig(allModules()), { ...layout, content: layout.content.slice(1) }))
  expect([...container.querySelectorAll<HTMLInputElement>('input[aria-label=typed]')].map(({ value }) => value)).toEqual(['kept'])
})
