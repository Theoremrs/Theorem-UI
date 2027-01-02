import { expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { programKeys } from '@/lib/program/api'
import { Route as canvas } from '@/routes/_chat/canvas'
import { Route as spaces } from '@/routes/_chat/spaces'
import { SavedProgram } from './saved-program'

test('legacy canvas links retain the program ID through both route validators', () => {
  const fromCanvas = canvas.options.validateSearch
  const inSpaces = spaces.options.validateSearch
  if (typeof fromCanvas !== 'function' || typeof inSpaces !== 'function')
    throw new Error('Missing route search validator')
  const legacy = fromCanvas({
    program: 'graph:42',
    mode: 'edit',
  })
  expect(inSpaces(legacy)).toEqual({
    program: 'graph:42',
  })
  expect(fromCanvas({ program: ['invalid'] })).toEqual({})
  expect(inSpaces({ program: '' })).toEqual({})
})

test('the saved graph shows the original nodes and connections without an editor', () => {
  const client = new QueryClient()
  client.setQueryData(programKeys.load('graph:42'), {
    node_id: 'graph:42',
    program: {
      name: 'Weekly totals',
      nodes: [
        { id: 'a', block_id: 'source' },
        { id: 'b', block_id: 'sum' },
      ],
      edges: [
        {
          id: 'ab',
          from_node: 'a',
          from_port: 'rows',
          to_node: 'b',
          to_port: 'input',
        },
      ],
    },
  })
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <SavedProgram nodeId="graph:42" />
    </QueryClientProvider>,
  )
  expect(html).toContain('Weekly totals')
  expect(html).toContain('Read only')
  expect(html).toContain('a.rows → b.input')
  expect(html).toContain('Saved definition and layout')
  expect(html).toContain('Open in editor')
  expect(html).toContain('/spaces?mediaGraph=graph%3A42')
  expect(html).not.toContain('contenteditable="true"')
})
