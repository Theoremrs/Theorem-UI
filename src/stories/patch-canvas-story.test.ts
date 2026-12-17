import { describe, expect, test } from 'bun:test'
import { nodeLook } from '@/components/patch/node-state'
import { seedPatchStory } from './patch-canvas-story'

describe('patch canvas story seed', () => {
  test('shows a made picture, a fan-in in wire order, a stale node and a waiting node', async () => {
    const store = await seedPatchStory(0)
    try {
      const state = store.getState()
      const view = state.view!
      expect(view.status.picture!.freshness).toBe('current')
      expect(view.status.picture!.outputs!.out![0]!.kind).toBe('image/svg+xml')

      const merged = view.status.together!.outputs!.out!.map(
        (item) => item.body.at === 'inline' && item.body.value,
      )
      expect(merged).toEqual(['fog', 'gulls', { mood: 'calm', hour: 19 }])

      expect(view.status.caption!.freshness).toBe('stale')
      expect(view.status.caption!.outputs!.out).toHaveLength(1)

      const look = (nodeId: string) =>
        nodeLook({
          nodeId,
          patch: view.patch,
          status: view.status[nodeId],
          lastRun: state.lastRun[nodeId],
          running: nodeId in state.running,
          titleOf: (id) => id,
        })
      expect(look('caption').mark).toBe('stale')
      expect(look('lonely')).toMatchObject({
        mark: 'waiting',
        message: 'Needs a text',
      })
      expect(look('picture').mark).toBe('done')
      expect(state.lastRun.lonely!.unused).toEqual([
        {
          wire_id: 'w-odd',
          kind: 'image/svg+xml',
          count: 1,
          reason: 'nothing here takes image',
        },
      ])
    } finally {
      store.getState().dispose()
    }
  })
})
