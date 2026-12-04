import { describe, expect, test } from 'bun:test'
import { createCallHierarchyPort } from './call-hierarchy'

describe('createCallHierarchyPort (replaces theorem-call-hierarchy.ts)', () => {
  test('refuses cleanly when host does not advertise navigation.hierarchy', async () => {
    const port = createCallHierarchyPort({
      workspaceId: 'ws-1',
      csrfToken: () => 'csrf',
      offers: async () => false,
    })
    const res = await port.query({
      resource_id: 'src/lib.rs',
      line: 10,
      character: 4,
    })
    expect(res.outcome).toBe('refused')
    if (res.outcome === 'refused') {
      expect(res.code).toBe('navigation_hierarchy_unavailable')
    }
  })

  test('queries navigation.hierarchy and normalizes nested call nodes', async () => {
    let seenPath = ''
    let seenBody: Record<string, unknown> = {}
    const port = createCallHierarchyPort({
      workspaceId: 'ws-rust',
      csrfToken: () => 'csrf',
      offers: async (op) => op === 'navigation.hierarchy',
      invoke: async (path, body) => {
        seenPath = path
        seenBody = body
        return {
          nodes: [
            {
              name: 'handle_save',
              detail: 'services.rs',
              uri: 'file:///ws/src/services.rs',
              children: [
                {
                  name: 'commit_revision',
                  uri: 'file:///ws/src/documents.rs',
                  children: [],
                },
              ],
            },
          ],
          reason: 'lsp call hierarchy',
        } as never
      },
    })
    const res = await port.query(
      {
        resource_id: 'src/services.rs',
        line: 42,
        character: 8,
        kind: 'call',
        direction: 'outgoing',
      },
      'req-ch-1',
    )
    expect(seenPath).toBe(
      '/api/environment/v1/workspaces/ws-rust/operations/navigation.hierarchy',
    )
    expect(seenBody).toEqual({
      resource_id: 'src/services.rs',
      position: { line: 42, character: 8 },
      kind: 'call',
      direction: 'outgoing',
    })
    expect(res.outcome).toBe('accepted')
    if (res.outcome === 'accepted') {
      expect(res.value.nodes).toHaveLength(1)
      expect(res.value.nodes[0]?.name).toBe('handle_save')
      expect(res.value.nodes[0]?.children[0]?.name).toBe('commit_revision')
    }
  })
})
