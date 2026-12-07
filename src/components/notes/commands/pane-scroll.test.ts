// SOURCING: bun:test over happy-dom elements; happy-dom has no layout, so the scroller's scrollTop is the one thing read and written
import { afterEach, expect, test } from 'bun:test'
import {
  forgetScroll,
  rememberScroll,
  restoreScroll,
  scrollerOf,
} from './pane-scroll'

afterEach(() => (document.body.innerHTML = ''))

function pane(id: string) {
  document.body.innerHTML = `<div data-note-pane="${id}"><div class="outer"><div class="scroller" style="overflow-y:auto"></div></div></div>`
  return document.querySelector<HTMLElement>('.scroller')!
}

test('the pane scroller is the first element that scrolls', () => {
  const scroller = pane('note:a')
  expect(scrollerOf(document.querySelector('[data-note-pane]')!)).toBe(scroller)
})

test('scroll position is kept on leaving and restored on return', () => {
  const scroller = pane('note:a')
  scroller.scrollTop = 240
  rememberScroll('note:a')
  scroller.scrollTop = 0
  restoreScroll('note:a')
  expect(scroller.scrollTop).toBe(240)
  forgetScroll('note:a')
})

test('a pane never left has nothing to restore', () => {
  const scroller = pane('note:b')
  restoreScroll('note:b')
  expect(scroller.scrollTop).toBe(0)
})
