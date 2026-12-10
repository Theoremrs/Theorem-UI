import { describe, expect, test } from 'bun:test'
import { showsNetworkGround } from './ground'

describe('which Spaces screens stand on the node canvas ground', () => {
  test('a canvas and the start screen do', () => {
    expect(showsNetworkGround({ patch: 'p1' })).toBe(true)
    expect(showsNetworkGround({})).toBe(true)
    expect(showsNetworkGround({ space: 'project-1' })).toBe(true)
  })

  test('a session graph and an earlier spatial board keep their own', () => {
    expect(showsNetworkGround({ view: 'node-1' })).toBe(false)
    expect(showsNetworkGround({ sessions: 'project:abc' })).toBe(false)
    expect(showsNetworkGround({ canvas: 'space-1' })).toBe(false)
  })

  test('a canvas wins over the others, as the workbench opens it first', () => {
    expect(showsNetworkGround({ patch: 'p1', view: 'node-1' })).toBe(true)
    expect(showsNetworkGround({ patch: 'p1', canvas: 'space-1' })).toBe(true)
  })

  test('a sessions value the workbench cannot read falls through to the start screen', () => {
    expect(showsNetworkGround({ sessions: 'nonsense' })).toBe(true)
  })
})
