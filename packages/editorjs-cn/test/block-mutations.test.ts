import { afterEach, expect, test } from 'bun:test'

import { mount, settle, type Mounted } from './mount.ts'

let mounted: Mounted | null = null
afterEach(() => {
  mounted?.dispose()
  mounted = null
})

const paragraph = (text: string) => ({ type: 'paragraph', data: { text } })

// Editor.js tells every block about every change to the page's markup, and each block asked each change whether it
// happened inside itself: a page of N blocks and a change of M nodes cost N x M `contains` calls (2.2 s for one Enter
// in a page of 3,000 blocks, 80 % of it there). A block is only told about the changes inside it.
test('a change to one block is not checked against every other block', async () => {
  mounted = await mount(Array.from({ length: 300 }, (_, index) => paragraph(`Line ${index}`)))
  const { editor, input } = mounted
  await settle()
  const original = Node.prototype.contains
  let checks = 0
  Node.prototype.contains = function (this: Node, other: Node | null) {
    checks += 1
    return original.call(this, other)
  }
  try {
    input(150).textContent = 'changed'
    await settle()
    editor.blocks.insert('paragraph', { text: 'new' }, {}, 151, false)
    await settle()
  } finally {
    Node.prototype.contains = original
  }
  // Several hundred is still the page's size; a few dozen is the edit's.
  expect(checks).toBeLessThan(150)
})

// An Enter in the page restyles every block (a depth for each): a change in each of N blocks in one batch. Each block
// is asked about its own change, not about all N.
test('a change to every block in one batch is checked once for each, not N times', async () => {
  mounted = await mount(Array.from({ length: 300 }, (_, index) => paragraph(`Line ${index}`)))
  const { editor, holder, input } = mounted
  await settle()
  const original = Node.prototype.contains
  let checks = 0
  Node.prototype.contains = function (this: Node, other: Node | null) {
    checks += 1
    return original.call(this, other)
  }
  try {
    for (const block of holder.querySelectorAll('.ce-block')) block.setAttribute('data-depth', '1')
    input(10).textContent = 'changed'
    await settle()
    expect(editor.blocks.getBlocksCount()).toBe(300)
  } finally {
    Node.prototype.contains = original
  }
  expect(checks).toBeLessThan(900)
})
