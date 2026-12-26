// SOURCING: bun:test over the pure resolver and the catalog's registration.
import { afterEach, expect, test } from 'bun:test'
import {
  registerComposition,
  registerNavModule,
  useNavigationCatalog,
} from './registry'
import type { NavComposition, NavModule } from './registry'
import {
  addable,
  configOf,
  edit,
  placementOf,
  resolveComposition,
} from './resolve'

const View = () => null
const mod = (id: string, scopes: NavModule['scopes'] = '*'): NavModule => ({
  id,
  label: id,
  provider: 'test',
  role: 'objects',
  scopes,
  Component: View,
})

const chat: NavComposition = {
  id: 'threads',
  label: 'Chat',
  modules: [
    { id: 'pinned', module: 'pinned' },
    { id: 'recent', module: 'recent' },
  ],
}
const modules = [mod('pinned'), mod('recent'), mod('sessions', ['ide'])]

afterEach(() =>
  useNavigationCatalog.setState({
    providers: [],
    modules: [],
    compositions: [],
  }),
)

test('the default composition shows until the person changes it', () => {
  const resolved = resolveComposition('threads', [chat], modules, undefined)
  expect(resolved.customized).toBe(false)
  expect(resolved.instances.map((instance) => instance.module)).toEqual([
    'pinned',
    'recent',
  ])
  expect(resolved.instances.every((instance) => instance.definition)).toBe(true)
})

test('an explicit placement wins over the default', () => {
  const override = [{ id: 'recent', module: 'recent' }]
  const resolved = resolveComposition('threads', [chat], modules, override)
  expect(resolved.customized).toBe(true)
  expect(resolved.instances.map((instance) => instance.id)).toEqual(['recent'])
})

test('newly shipped default modules are appended when knownModules tracks prior defaults', () => {
  const expanded: NavComposition = {
    ...chat,
    modules: [...chat.modules, { id: 'new-section', module: 'new-section' }],
  }
  const allModules = [...modules, mod('new-section')]
  const override = [{ id: 'recent', module: 'recent' }]
  const resolved = resolveComposition(
    'threads',
    [expanded],
    allModules,
    override,
    ['pinned', 'recent'],
  )
  expect(resolved.instances.map((instance) => instance.id)).toEqual([
    'recent',
    'new-section',
  ])
})

test('an unregistered composition falls back to nothing', () => {
  const resolved = resolveComposition('nowhere', [chat], modules, undefined)
  expect(resolved.composition).toBeUndefined()
  expect(resolved.instances).toEqual([])
})

test('a module that is gone or out of scope keeps its place and says why', () => {
  const override = [
    { id: 'gone', module: 'gone' },
    { id: 'sessions', module: 'sessions' },
    { id: 'pinned', module: 'pinned' },
  ]
  const resolved = resolveComposition('threads', [chat], modules, override)
  expect(resolved.instances.map((instance) => instance.unavailable)).toEqual([
    'missing',
    'out-of-scope',
    undefined,
  ])
})

test('only modules in scope and not yet placed can be added', () => {
  expect(
    addable('threads', modules, chat.modules).map((module) => module.id),
  ).toEqual([])
  expect(addable('ide', modules, []).map((module) => module.id)).toEqual([
    'pinned',
    'recent',
    'sessions',
  ])
})

test('options fall back to their defaults', () => {
  const pinned: NavModule = {
    ...mod('pinned'),
    options: [
      {
        key: 'presentation',
        label: 'Show as',
        default: 'rows',
        choices: [
          { value: 'rows', label: 'Rows' },
          { value: 'tiles', label: 'Tiles' },
        ],
      },
    ],
  }
  expect(configOf(pinned, { id: 'pinned', module: 'pinned' })).toEqual({
    presentation: 'rows',
  })
  expect(
    configOf(pinned, {
      id: 'pinned',
      module: 'pinned',
      config: { presentation: 'tiles' },
    }),
  ).toEqual({ presentation: 'tiles' })
})

test('a module moves only to a place it offers', () => {
  const create: NavModule = {
    ...mod('create'),
    placements: ['header'],
  }
  const footer: NavModule = { ...mod('librarian'), placement: 'footer' }
  const placed = edit.place(
    [{ id: 'create', module: 'create' }],
    'create',
    'header',
  )
  expect(placementOf(create, placed[0]!)).toBe('header')
  expect(placementOf(create, { id: 'create', module: 'create' })).toBe('body')
  expect(
    placementOf(footer, { id: 'l', module: 'librarian', placement: 'header' }),
  ).toBe('footer')
  expect(
    placementOf(undefined, { id: 'gone', module: 'gone', placement: 'header' }),
  ).toBe('body')
})

test('edits move, hide, configure, add and remove by instance', () => {
  let placed = edit.move(chat.modules, 'recent', -1)
  expect(placed.map((instance) => instance.id)).toEqual(['recent', 'pinned'])
  expect(edit.move(placed, 'recent', -1)).toBe(placed)

  placed = edit.setHidden(placed, 'pinned', true)
  expect(placed[1]!.hidden).toBe(true)
  placed = edit.setHidden(placed, 'pinned', false)
  expect('hidden' in placed[1]!).toBe(false)

  placed = edit.configure(placed, 'pinned', 'presentation', 'tiles')
  expect(placed[1]!.config).toEqual({ presentation: 'tiles' })

  placed = edit.add(placed, 'pinned')
  expect(placed.at(-1)).toEqual({ id: 'pinned#2', module: 'pinned' })
  placed = edit.remove(placed, 'pinned#2')
  expect(placed).toHaveLength(2)
})

test('a contribution registers, replaces by id and removes itself', () => {
  const first = mod('pinned')
  const remove = registerNavModule(first)
  registerComposition(chat)
  expect(useNavigationCatalog.getState().modules).toEqual([first])

  const second = { ...first, label: 'Pins' }
  registerNavModule(second)
  expect(useNavigationCatalog.getState().modules).toEqual([second])

  remove()
  expect(useNavigationCatalog.getState().modules).toEqual([second])
  expect(useNavigationCatalog.getState().compositions).toEqual([chat])
})
