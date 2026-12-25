// SOURCING: bun:test over the required-role rule; pure, no React.
import { expect, test } from 'bun:test'
import type { ComponentData, LayoutData, PortSpec } from './contract'
import { builtin } from './registry'
import type { ModuleDefinition } from './registry'
import { removedRoles } from './required-roles'
import { CODE_TEMPLATE, MODE_PAGES } from './templates'

const port = (name: string, type: PortSpec['type'] = 'reference') => ({
  name,
  label: name,
  type,
})
const Component = () => null
const part = (type: string, id = 'one'): ComponentData => ({
  type,
  props: { id },
})
const page = (...content: ComponentData[]): LayoutData => ({
  root: { props: {} },
  content,
})
const composite = (id: string, content: ComponentData[]): ModuleDefinition => ({
  ...builtin({ id, label: id, Component }),
  implementation: {
    kind: 'composite',
    content,
    exposes: { outputs: {}, events: {}, actions: {} },
  },
})

const ROLE = 'theorem.code.review'
const modules = [
  builtin({
    id: ROLE,
    label: 'Review',
    actions: [port('show', 'item')],
    events: [port('added')],
    Component,
  }),
  builtin({
    id: 'acme.review',
    label: 'Stand-in',
    actions: [port('show', 'item'), port('more')],
    events: [port('added')],
    Component,
  }),
  builtin({
    id: 'acme.silent',
    label: 'Sends nothing',
    actions: [port('show', 'item')],
    Component,
  }),
  builtin({
    id: 'acme.mistyped',
    label: 'Sends text',
    actions: [port('show', 'item')],
    events: [port('added', 'text')],
    Component,
  }),
  builtin({ id: 'acme.portless', label: 'No ports', Component }),
  composite('acme.desk', [
    { type: 'theorem.split', props: { id: 'split', first: [part(ROLE)] } },
  ]),
]
const lookup = (type: string) => modules.find((one) => one.id === type)
const removed = (after: LayoutData, before = page(part(ROLE))) =>
  removedRoles([ROLE], before, after, lookup)

test('a required module is missed when nothing left on the page does its job', () => {
  expect(removed(page(part(ROLE, 'moved')))).toEqual([])
  expect(removed(page())).toEqual([ROLE])
  expect(removed(page(part('acme.unknown')))).toEqual([ROLE])
})

test('a stand-in takes and sends all the module did, or holds one inside', () => {
  expect(removed(page(part('acme.review')))).toEqual([])
  expect(removed(page(part('acme.desk')))).toEqual([])
  expect(removed(page(part('acme.silent')))).toEqual([ROLE])
  expect(removed(page(part('acme.mistyped')))).toEqual([ROLE])
})

test('a module without ports is replaced only by itself', () => {
  expect(
    removedRoles(
      ['acme.portless'],
      page(part('acme.portless')),
      page(part('acme.review')),
      lookup,
    ),
  ).toEqual(['acme.portless'])
})

test('a page already without a required module is not held to it', () => {
  expect(removed(page(), page(part('acme.silent')))).toEqual([])
})

test("each mode's own template has every module the mode requires", () => {
  for (const { template, required } of Object.values(MODE_PAGES)) {
    expect(required.length).toBeGreaterThan(0)
    expect(removedRoles(required, template.layout, page(), lookup)).toEqual([
      ...required,
    ])
  }
  expect(MODE_PAGES.code.template).toBe(CODE_TEMPLATE)
})
