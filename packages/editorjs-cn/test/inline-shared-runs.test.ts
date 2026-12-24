// `readRunsShared` hands out one array per element while its markup is the same: `markState` must not write to it.
import { expect, test } from 'bun:test'
import { markState, readRuns, readRunsShared } from '../src/controller/inline.ts'
import type { MarkSpec } from '../src/controller/inline.ts'

const specs: MarkSpec[] = [{ name: 'bold', label: 'Bold', tag: 'B', aliases: ['STRONG'] }]

test('a range asked about does not change what the next reader is handed', () => {
  const root = document.createElement('p')
  root.innerHTML = 'one two three <b>four</b> five'
  const before = readRunsShared(root, specs).map((run) => (run.kind === 'text' ? run.text : '[atom]'))
  expect(before).toEqual(readRuns(root, specs).map((run) => (run.kind === 'text' ? run.text : '[atom]')))
  markState(root, specs, 'bold', 4, 9) // a selection inside the first run
  const after = readRunsShared(root, specs).map((run) => (run.kind === 'text' ? run.text : '[atom]'))
  expect(after).toEqual(before)
})
test('repeated different selections do not make the shared runs grow', () => {
  const root = document.createElement('p')
  root.innerHTML = 'x'.repeat(2000)
  const count = () => readRunsShared(root, specs).length
  const one = count()
  for (let at = 1; at < 200; at += 2) markState(root, specs, 'bold', at, at + 1)
  expect(count()).toBe(one)
})
