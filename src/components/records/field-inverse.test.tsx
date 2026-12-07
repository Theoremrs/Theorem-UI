// SOURCING: bun:test mounting the field dialog of the class editor (draft mode) with React into happy-dom, over the CRM fixture's declared types (components/crm/fixture). NP-LINK-11
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../test/blocks/render'
import { FIXTURE_TYPE, fixtureTypes } from '@/components/crm/fixture'
import { FieldDialog } from './field-form'
import type { FieldSpec, SchemaFieldType } from './contract'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))
afterEach(cleanup)

test('NP-LINK-11: a relation field offers the target type’s relation fields as its inverse, and saves the chosen one', async () => {
  const types = fixtureTypes()
  const commitments = types.find(
    (t) => t.object_type_id === FIXTURE_TYPE.commitment,
  )!
  const owedBy = commitments.fields.find((f) => f.key === 'owed_by')!
  const saved: FieldSpec[] = []
  await render(
    <QueryClientProvider client={new QueryClient()}>
      <FieldDialog
        open
        onOpenChange={() => {}}
        objectType={commitments}
        model={{
          objectTypes: types,
          observedShapes: [],
          divergences: [],
          relations: [],
        }}
        field={owedBy}
        draft={{ save: (field) => saved.push(field), remove: () => {} }}
      />
    </QueryClientProvider>,
  )
  const inverse = await waitFor(() =>
    document.querySelector<HTMLSelectElement>('select[aria-label="Inverse"]'),
  )
  // People's own relation fields; the person's link to an organization.
  expect([...inverse.options].map((o) => o.value)).toEqual(['', 'organization'])
  await act(async () => {
    inverse.value = 'organization'
    inverse.dispatchEvent(new Event('change', { bubbles: true }))
  })
  const save = [...document.querySelectorAll('button')].find(
    (b) => b.textContent.trim() === 'Save',
  )!
  await act(async () => save.click())
  await waitFor(() => saved.length === 1)
  expect(
    (saved[0]!.field_type as Extract<SchemaFieldType, { kind: 'relation' }>)
      .inverse,
  ).toBe('organization')
})
