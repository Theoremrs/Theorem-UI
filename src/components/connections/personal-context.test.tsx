import { afterEach, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { buttonNamed, cleanup, render } from '../../../test/blocks/render'
import { PersonalContextSection } from './personal-context'

const clients: QueryClient[] = []

afterEach(async () => {
  await cleanup()
  clients.splice(0).forEach((client) => client.clear())
})

async function settings(
  profile: null | { revision: number; documentIds: string[] },
) {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity } },
  })
  clients.push(client)
  client.setQueryData(
    ['personal-context', 'personal'],
    profile && {
      ...profile,
      goalIds: [],
      spaceIds: [],
    },
  )
  return render(
    <QueryClientProvider client={client}>
      <PersonalContextSection />
    </QueryClientProvider>,
  )
}

test('an empty selection does not imply publishing or require a GitHub account', async () => {
  const { container } = await settings(null)
  expect(container.textContent).toContain('No notes selected.')
  expect(container.textContent).toContain('Local use is free')
  expect(buttonNamed(container, 'Save selection')).toBeDefined()
  expect(buttonNamed(container, 'Enable sync')).toBeUndefined()
  expect(buttonNamed(container, 'Sync now')).toBeUndefined()
})

test('a saved selection still requires a destination preview before enabling sync', async () => {
  const { container } = await settings({
    revision: 3,
    documentIds: ['selected-note'],
  })
  expect(container.textContent).toContain('1 note selected')
  expect(buttonNamed(container, 'Preview selection')).toBeDefined()
  expect(buttonNamed(container, 'Enable sync')).toBeUndefined()
  expect(container.textContent).toContain(
    'Stopping sync leaves existing commits and copies in place.',
  )
})
