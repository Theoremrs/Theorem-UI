import { expect, test } from 'bun:test'
import { searchRequest } from './rustyweb'

test('search asks only the selected lanes and binds the literal input as data', () => {
  const query = '"E0308" v1.2.0-rc.1 FooBar ${notAVariable}'
  for (const [scope, mode, external, retrieve] of [
    ['saved', 'retained', 'none', ['page_lexical']],
    ['web', 'live', 'approved_general', ['live']],
    ['both', 'hybrid', 'approved_general', ['page_lexical', 'live']],
  ] as const) {
    expect(searchRequest(query, scope)).toMatchObject({
      program: {
        schema: 'rustyweb.program/3',
        query: '${query}',
        parameters: { query: 'string' },
        scope: { mode, external },
        retrieve: [...retrieve],
      },
      arguments: { query },
    })
  }
})
