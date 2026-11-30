// SOURCING: bun:test mounting the record page and the class editor in the CRM's router harness, as notes-objects.test.tsx does, over the in-memory register fixture (components/crm/fixture) whose Person class is given a photo property and a page layout; synthetic records only. NP-TYPE-05
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from 'bun:test'
import {
  buttonNamed,
  cleanup,
  click,
  waitFor,
} from '../../../../test/blocks/render'
import {
  createFixtureServer,
  fixtureFetch,
  FIXTURE_TYPE,
} from '@/components/crm/fixture'
import { mountAt } from '@/components/crm/test-harness'
import { usePageStyles } from '@/components/notes/page-style'
import { StyleTab } from '@/components/notes/notes-shelf'
import type { PageLayout } from '@/lib/objects/classes'
import { withNotesExtension } from '@/lib/objects/classes'
import { ClassEditor } from '../class-editor'
import { ObjectPage } from '../object-page'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))

const NOOR = 'record:Person/person:noor'
const PHOTO = 'https://example.com/noor.jpg'

let server: ReturnType<typeof createFixtureServer>
const realFetch = window.fetch
beforeEach(() => {
  server = createFixtureServer()
  window.fetch = fixtureFetch(server)
  usePageStyles.setState({ styles: {} })
})
afterEach(async () => {
  await cleanup()
  window.fetch = realFetch
})

/** Sets Person's layout and gives Noor a photo. */
function seed(pageLayout?: PageLayout, coverFit?: 'fill' | 'full') {
  const person = server.state.types.find((t) => t.name_singular === 'Person')!
  person.fields.push({
    key: 'photo',
    label: 'Photo',
    field_type: { kind: 'text' },
    required: false,
    system: false,
  })
  person.extensions = withNotesExtension(person, { pageLayout, coverFit })
  server.state.nodes.find((n) => n.id === 'person:noor')!.properties.photo =
    PHOTO
}

const open = async () => {
  const view = await mountAt('/', () => <ObjectPage objectRef={NOOR} />)
  await waitFor(() => view.container.querySelector('[data-page-layout]'))
  return view.container
}

describe('a page layout', () => {
  test('standard is the page as it was: one column, no card', async () => {
    seed()
    const view = await open()
    const article = view.querySelector('[data-page-layout]')!
    expect(article.getAttribute('data-page-layout')).toBe('standard')
    expect(article.className).toContain('max-w-3xl')
    expect(view.querySelector('[data-card-body]')).toBeNull()
    expect(view.querySelector('img')).toBeNull()
  })

  test('index card is a bounded card with a small cover and folded properties', async () => {
    seed('index-card')
    const view = await open()
    expect(view.querySelector('article')!.className).toContain('max-w-xl')
    expect(view.querySelector('[data-card-body]')!.className).toContain(
      'max-h-[28rem]',
    )
    expect(view.querySelector('[data-card-body]')!.className).toContain(
      'overflow-y-auto',
    )
    const img = view.querySelector('img')!
    expect(img.getAttribute('src')).toBe(PHOTO)
    expect(img.className).toContain('size-16')
    const toggle = await waitFor(() =>
      view.querySelector('[aria-label="Show properties"]'),
    )
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    await click(toggle)
    expect(
      view
        .querySelector('[aria-label="Hide properties"]')
        ?.getAttribute('aria-expanded'),
    ).toBe('true')
  })

  test('profile puts a circular image and the properties in a left column', async () => {
    seed('profile')
    const view = await open()
    const article = view.querySelector('article')!
    expect(article.className).toContain('md:grid-cols-[16rem_minmax(0,1fr)]')
    expect(article.className).toContain('grid-cols-1')
    const aside = article.querySelector('aside')!
    expect(aside.querySelector('img')!.className).toContain('rounded-full')
    expect(aside.querySelector('[aria-label="Properties"]')).not.toBeNull()
    expect(aside.querySelector('textarea')).toBeNull()
    expect(article.querySelector('textarea')).not.toBeNull()
  })

  test('encyclopedia keeps properties left and the body beside it at reading width', async () => {
    seed('encyclopedia')
    const view = await open()
    const article = view.querySelector('article')!
    expect(article.className).toContain('md:grid-cols-[18rem_minmax(0,1fr)]')
    expect(
      article.querySelector('aside [aria-label="Properties"]'),
    ).not.toBeNull()
    expect(article.lastElementChild!.className).toContain('max-w-3xl')
  })

  test('a class that shows whole covers does not crop them', async () => {
    seed('profile', 'full')
    const view = await open()
    const img = view.querySelector('img')!
    expect(img.getAttribute('data-cover-fit')).toBe('full')
    expect(img.className).toContain('object-contain')
  })

  test("one object's own choice wins over its class's", async () => {
    seed('profile')
    usePageStyles.getState().set(NOOR, { pageLayout: 'encyclopedia' })
    const view = await open()
    expect(
      view
        .querySelector('[data-page-layout]')!
        .getAttribute('data-page-layout'),
    ).toBe('encyclopedia')
  })

  test('the style pane sets and clears that choice', async () => {
    seed('profile')
    const view = await mountAt('/', () => <StyleTab documentId={NOOR} />)
    await click(await waitFor(() => buttonNamed(view.container, 'Index card')))
    expect(usePageStyles.getState().styles[NOOR]?.pageLayout).toBe('index-card')
    await click(buttonNamed(view.container, 'Class')!)
    expect(usePageStyles.getState().styles[NOOR]?.pageLayout).toBeUndefined()
  })
})

describe('the class editor', () => {
  test('saves the page layout', async () => {
    const view = await mountAt('/', () => (
      <ClassEditor classKey={FIXTURE_TYPE.person} />
    ))
    await waitFor(() => buttonNamed(view.container, 'Encyclopedia'))
    await click(buttonNamed(view.container, 'Encyclopedia')!)
    await click(buttonNamed(view.container, 'Save object type')!)
    await waitFor(() => server.state.declares.length === 1)
    const input = server.state.declares[0] as {
      extensions: Record<string, { pageLayout?: string }>
    }
    expect(input.extensions['theorem.notes']?.pageLayout).toBe('encyclopedia')
  })

  test('each layout is its own button, and the caption over them presses none', async () => {
    const view = await mountAt('/', () => (
      <ClassEditor classKey={FIXTURE_TYPE.person} />
    ))
    const group = await waitFor(() =>
      view.container.querySelector('[aria-label="Page layout"]'),
    )
    // Inside a <label>, the first option would take the caption as its name.
    for (const option of group!.querySelectorAll('button'))
      expect(option.closest('label')).toBeNull()
    await click(buttonNamed(group!, 'Encyclopedia')!)
    const caption = [...view.container.querySelectorAll('span')].find(
      (span) => span.textContent === 'Page layout',
    )!
    await click(caption)
    expect(
      buttonNamed(group!, 'Encyclopedia')!.getAttribute('aria-pressed'),
    ).toBe('true')
  })
})
