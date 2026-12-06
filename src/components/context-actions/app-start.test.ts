import { expect, test } from 'bun:test'
import { useBlockRegistry } from '@/components/notes/blocks/registry'
import './context-menu'

test('the Query block is in the block registry once the shell is loaded (NP-QUERY-05, NP-QUERY-06)', () => {
  const block = useBlockRegistry.getState().blocks.get('theorem.query')
  expect(block?.label).toBe('Query')
  expect(block?.embed?.kind).toBe('query')
})
