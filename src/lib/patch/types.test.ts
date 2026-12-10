// The golden JSON shapes, copied from the theorem-patch crate's own tests
// (tests.rs `the_serialized_shapes_are_stable`, host.rs
// `requests_and_responses_have_stable_shapes`). Each is assigned to the mirrored
// TypeScript type, so a renamed field or tag fails `tsc`, and read back through the
// fields the interface relies on, so a shape the interface misreads fails here.
import { describe, expect, test } from 'bun:test'
import type {
  Item,
  NodeRun,
  OperatorSpec,
  Patch,
  PatchEdit,
  PatchRequest,
  PatchResponse,
  PatchView,
  RunView,
  Target,
} from './types'
import { produced } from './types'

describe('wire types mirror the crate golden shapes', () => {
  test('a patch with a body wire, role and order', () => {
    const json = {
      id: 'p1',
      title: 'Demo',
      nodes: [
        { id: 'a', op: 'input', params: { items: ['hi'] } },
        { id: 'u', op: 'upper' },
      ],
      wires: [
        {
          id: 'w',
          from: { node: 'a', port: 'out' },
          to: { node: 'u' },
          role: 'prompt',
          order: 2,
        },
      ],
    } satisfies Patch
    const patch: Patch = JSON.parse(JSON.stringify(json))
    expect(patch.wires[0]!.to.port).toBeUndefined()
    expect(patch.wires[0]!.order).toBe(2)
    expect(patch.nodes[1]!.params).toBeUndefined()
  })

  test('a referenced item with meta, and an inline item', () => {
    const ref = {
      kind: 'image/png',
      body: { at: 'ref', uri: 'asset:1' },
      meta: { width: 64 },
    } satisfies Item
    const inline = {
      kind: 'text/plain',
      body: { at: 'inline', value: 'HI' },
    } satisfies Item
    const both: Array<Item> = JSON.parse(JSON.stringify([ref, inline]))
    expect(both[0]!.body.at).toBe('ref')
    expect(both[0]!.body.at === 'ref' && both[0]!.body.uri).toBe('asset:1')
    expect(both[1]!.body.at === 'inline' && both[1]!.body.value).toBe('HI')
  })

  test('edits, targets and requests', () => {
    const setParam = {
      edit: 'set_param',
      node_id: 'u',
      name: 'n',
      value: 1,
    } satisfies PatchEdit
    expect(setParam.edit).toBe('set_param')
    const node = { target: 'node', node_id: 'u' } satisfies Target
    const all = { target: 'all' } satisfies Target
    expect([node.target, all.target]).toEqual(['node', 'all'])

    const run = {
      action: 'run',
      patch_id: 'p',
      target: { target: 'node', node_id: 'm' },
      force: 'target',
    } satisfies PatchRequest
    const bareRun = { action: 'run', patch_id: 'p' } satisfies PatchRequest
    const edit = {
      action: 'edit',
      patch_id: 'p',
      edits: [{ edit: 'disconnect', wire_id: 'w' }],
      base_revision: 3,
    } satisfies PatchRequest
    const move = {
      action: 'move',
      patch_id: 'p',
      space_id: null,
    } satisfies PatchRequest
    expect([run, bareRun, edit, move].map((r) => r.action)).toEqual([
      'run',
      'run',
      'edit',
      'move',
    ])
  })

  test('a refusal and a settled run', () => {
    const refused = {
      result: 'refused',
      code: 'stale_revision',
      message: 'The patch changed',
    } satisfies PatchResponse
    expect(refused.code).toBe('stale_revision')

    const settled = {
      node_id: 'u',
      state: 'done',
      key: 'a'.repeat(64),
      outputs: {
        out: [{ kind: 'text/plain', body: { at: 'inline', value: 'HI' } }],
      },
      elapsed_ms: 0,
    } satisfies NodeRun
    const run = {
      run_id: 'r1',
      patch_id: 'p',
      done: false,
      last_seq: 2,
      events: [
        { seq: 1, node_id: 'u', phase: 'started' },
        { seq: 2, node_id: 'u', phase: 'done', settled },
      ],
    } satisfies RunView
    const parsed: RunView = JSON.parse(JSON.stringify(run))
    expect(parsed.report).toBeUndefined()
    expect(parsed.events[1]!.settled!.outputs!.out![0]!.kind).toBe('text/plain')
    expect(produced(parsed.events[1]!.settled!.state)).toBe(true)
    expect(produced('waiting')).toBe(false)
  })

  test('a view with specs, status and diagnostics, as host.rs builds it', () => {
    const input = {
      id: 'input',
      title: 'Input',
      summary:
        'Holds whatever you put in it: text, images, files, data, or a mix.',
      family: 'basics',
      version: '1',
      inputs: [],
      outputs: [{ name: 'out', kinds: [], required: false, many: true }],
      params: {
        type: 'object',
        properties: {
          items: {
            type: 'array',
            title: 'Items',
            format: 'items',
            description: 'Whatever was added: text, images, files, data.',
          },
        },
      },
      effect: 'pure',
      source: 'builtin',
    } satisfies OperatorSpec
    const view = {
      patch: { id: 'p', nodes: [{ id: 'a', op: 'input' }], wires: [] },
      revision: 1,
      specs: { input },
      status: {
        a: { freshness: 'empty' },
        m: {
          freshness: 'current',
          outputs: {
            out: [{ kind: 'text/plain', body: { at: 'inline', value: 'hi' } }],
          },
          key: 'k',
        },
      },
      diagnostics: [
        {
          level: 'problem',
          code: 'unknown_operator',
          message: 'No operator `tool:retired`',
          node_id: 'gone',
        },
      ],
    } satisfies PatchView
    const parsed: PatchView = JSON.parse(JSON.stringify(view))
    expect(parsed.specs.input!.params.properties!.items!.format).toBe('items')
    expect(parsed.status.m!.freshness).toBe('current')
    expect(parsed.diagnostics[0]!.level).toBe('problem')
  })
})
