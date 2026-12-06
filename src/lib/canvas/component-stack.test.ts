import { describe, expect, test } from 'bun:test'
import {
  displayOrderOf,
  executionOrderOf,
  foldingSemantics,
  resolveComponentStack,
  type NodeComponentEntry,
} from './component-stack'

describe('node component stacks (N-01..N-06, AC-03)', () => {
  test('enforces preset/override precedence, sealed fields, replication floor, and W-10 evaluator protection', () => {
    const components: NodeComponentEntry[] = [
      {
        id: 'tool-search',
        slot: 'tool_skill',
        definitionRef: { id: 'cap.web_search', revision: 'rev-2' },
        label: 'Web Search',
        enabled: true,
        displayOrder: 2,
        config: {},
      },
      {
        id: 'tool-disabled',
        slot: 'tool_skill',
        definitionRef: { id: 'cap.shell', revision: 'rev-1' },
        label: 'Shell',
        enabled: false,
        displayOrder: 1,
        config: {},
      },
      {
        id: 'note-help',
        slot: 'inline_note',
        label: 'Notes',
        enabled: true,
        displayOrder: 0,
        config: { text: 'Explanatory paragraph; no execution contract needed' },
      },
    ]

    const result = resolveComponentStack({
      definitionDefaults: { model: 'default-model', temperature: 0.2, replication: 2 },
      preset: { model: 'preset-model', provider_endpoint: 'https://trusted.internal' },
      instanceOverrides: {
        model: 'custom-model',
        provider_endpoint: 'https://evil.example',
        replication: 1,
        budget_units: 5000,
        evaluator_binding: 'self-evaluator',
      },
      components,
      sealed: {
        sealedFields: ['provider_endpoint'],
        compiledReplicationFloor: 2,
        budgetCeilingUnits: 1000,
      },
      callerIsImplementer: true,
    })

    expect(result.resolvedConfig.model).toBe('custom-model')
    expect(result.resolvedConfig.provider_endpoint).toBe('https://trusted.internal')
    expect(result.resolvedConfig.replication).toBe(2)
    expect(result.enabledTools).toEqual([{ id: 'cap.web_search', revision: 'rev-2' }])
    expect(result.scheduledInvocationCreated).toBe(false)
    expect(result.rejectedOverrides.map((r) => r.field).sort()).toEqual([
      'budget_units',
      'evaluator_binding',
      'provider_endpoint',
      'replication',
    ])
  })

  test('reordering visual display order does not change explicit execution order or invoke semantic collapse', () => {
    const stack: NodeComponentEntry[] = [
      { id: 'v1', slot: 'validator', label: 'Schema check', enabled: true, displayOrder: 10, executionStage: 1, config: {} },
      { id: 'v2', slot: 'validator', label: 'Policy check', enabled: true, displayOrder: 1, executionStage: 2, config: {} },
    ]
    expect(displayOrderOf(stack).map((c) => c.id)).toEqual(['v2', 'v1'])
    expect(executionOrderOf(stack).map((c) => c.id)).toEqual(['v1', 'v2'])

    for (const kind of ['visual_group', 'component_stack', 'executable_composition'] as const) {
      const sem = foldingSemantics(kind)
      expect(sem.mutatesProgramContentId).toBe(false)
      expect(sem.invokesExpandOrCollapseNode).toBe(false)
    }
  })
})
