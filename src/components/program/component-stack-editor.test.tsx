import { afterEach, describe, expect, test } from 'bun:test'
import { act, useState } from 'react'
import { buttonNamed, cleanup, click, render } from '../../../test/blocks/render'
import { ComponentStackEditor } from './component-stack-editor'
import type { NodeComponentEntry, PromotedParameterPort } from '@/lib/canvas/component-stack'

afterEach(() => cleanup())

function setInputValue(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

function Harness() {
  const [components, setComponents] = useState<NodeComponentEntry[]>([
    {
      id: 'param-temp',
      slot: 'parameter',
      label: 'Temperature',
      enabled: true,
      displayOrder: 0,
      config: { value: 0.2 },
    },
  ])
  const [ports, setPorts] = useState<PromotedParameterPort[]>([])

  return (
    <ComponentStackEditor
      nodeId="agent-1"
      nodeLabel="Research Agent"
      nestingKind="component_stack"
      programContentId="program:sha256:fixed"
      definitionDefaults={{ temperature: 0.5, replication: 2 }}
      instanceOverrides={{ temperature: 0.2, approved_evaluators: ['self'] }}
      components={components}
      promotedPorts={ports}
      sealedPolicy={{
        sealedFields: ['approved_evaluators'],
        compiledReplicationFloor: 2,
      }}
      graphLispSource="(program (node agent-1 (param temperature 0.2)))"
      graphLispSpans={[
        {
          nodeId: 'agent-1',
          portId: 'temperature',
          exprId: 'expr:1',
          startLine: 1,
          startCol: 10,
          endLine: 1,
          endCol: 42,
        },
      ]}
      onChangeComponents={setComponents}
      onPromoteParameter={(port) => setPorts((prev) => [...prev, port])}
      onDemotePort={(portId) => setPorts((prev) => prev.filter((p) => p.portId !== portId))}
    />
  )
}

describe('ComponentStackEditor (N-01..N-06, B-08, L-01)', () => {
  test('folds view without changing content id, attaches tools in scope, promotes parameters, and refuses sealed overrides', async () => {
    const { container } = await render(<Harness />)

    expect(container.textContent).toContain('Owner-sealed overrides refused')
    expect(container.textContent).toContain('approved_evaluators')

    // Promote parameter to port.
    await click(buttonNamed(container, 'Promote to port')!)
    expect(container.textContent).toContain('Demote port')

    // Attach tool in scope without creating scheduled invocation.
    const toolInput = container.querySelector<HTMLInputElement>('#attach-tool-agent-1')!
    await act(async () => {
      setInputValue(toolInput, 'theorem.graph.query')
    })
    await act(async () => {
      toolInput.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(container.textContent).toContain('theorem.graph.query@v1')
    expect(container.textContent).toContain('scheduledInvocationCreated=false')

    // Source-mapped Graph Lisp view displays mapped spans.
    expect(container.textContent).toContain('agent-1.temperature → L1:10')

    // Folding is presentation-only and preserves content id.
    await click(buttonNamed(container, 'Fold view')!)
    expect(container.textContent).toContain('program:sha256:fixed')
  })
})
