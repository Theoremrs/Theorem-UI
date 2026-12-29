import { afterEach, expect, test } from 'bun:test'
import { memoryWorkspace } from '../../../test/blocks/memory-workspace'
import { cleanup, render } from '../../../test/blocks/render'
import { TrustGate } from './trust-gate'

afterEach(cleanup)

test('TrustGate spells out hidden characters in the folder name', async () => {
  const base = memoryWorkspace({}, { trusted: false })
  const client = {
    ...base,
    workspace: { ...base.workspace, name: 'Untrusted\u202EFolder' },
  }
  const { container } = await render(<TrustGate client={client} />)
  const gate = container.querySelector('[data-slot="trust-gate"]')!
  expect(gate.textContent).toContain('Untrusted⟨U+202E⟩Folder')
  expect(gate.textContent).not.toContain('\u202E')
})
