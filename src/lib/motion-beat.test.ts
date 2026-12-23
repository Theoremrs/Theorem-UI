// SOURCING: ./motion (`installBeat`), run in the test DOM.
import { afterEach, describe, expect, test } from 'bun:test'
import { installBeat } from './motion'

let off: (() => void) | null = null
afterEach(() => {
  off?.()
  off = null
  document.body.innerHTML = ''
})

/** A node whose animation starts, and how many times anything asked it for its running animations. */
function started(style: string, animationName: string) {
  const node = document.createElement('div')
  node.setAttribute('style', style)
  document.body.appendChild(node)
  let asked = 0
  node.getAnimations = (() => {
    asked += 1
    return []
  }) as typeof node.getAnimations
  const event = Object.assign(new Event('animationstart', { bubbles: true }), { animationName })
  node.dispatchEvent(event)
  return () => asked
}

describe('the beat of looping animations', () => {
  test('an animation that runs once is not looked up: a page of a thousand fading blocks would ask a thousand times', () => {
    off = installBeat(document)
    const asked = started('animation-name: fade-in; animation-iteration-count: 1', 'fade-in')
    expect(asked()).toBe(0)
  })

  test('a looping animation is looked up, to be phased with the others', () => {
    off = installBeat(document)
    const asked = started('animation-name: spin; animation-iteration-count: infinite', 'spin')
    expect(asked()).toBe(1)
  })
})
