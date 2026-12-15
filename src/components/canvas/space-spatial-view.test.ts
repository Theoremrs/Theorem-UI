import { describe, expect, test } from 'bun:test'
import { boardRectToSlab } from './space-spatial-view'

describe('boardRectToSlab', () => {
  test('board rect maps to a slab on the z-up plane with board y flipped', () => {
    expect(boardRectToSlab({ x: 100, y: 40, w: 200, h: 80 })).toEqual({
      centerScene: [200, -80, 3],
      sizeScene: [200, 80, 6],
    })
  })

  test('a zero-size rect still yields a pickable slab', () => {
    expect(boardRectToSlab({ x: 0, y: 0, w: 0, h: 0 }).sizeScene).toEqual([1, 1, 6])
  })
})
