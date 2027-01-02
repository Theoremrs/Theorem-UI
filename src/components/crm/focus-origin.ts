// SOURCING: none — the DOM's own focus: what opened a panel is remembered by a stable key (data-focus-key, else the control's name), never by the element, which a redraw replaces
import { useEffect, useState } from 'react'
import type { RefObject } from 'react'

/** By panel item, the key of what opened it. */
const origins = new Map<string, string>()

const HEADING = '[data-crm-region="page-header"] :is(h1, h2)'
/** In a row: the record's cell, else its first control that is not its mark. */
const INSIDE = [
  '[data-record]',
  'button:not([role="checkbox"])',
  'a[href]',
  '[tabindex]:not([role="checkbox"]):not(span)',
]

const lost = () => {
  const active = document.activeElement
  return !active || active === document.body || !active.isConnected
}

function focusedKey(): string | undefined {
  if (lost()) return
  const active = document.activeElement!
  // A panel's way out opens nothing; it has focus when one replaces another.
  if (active.matches('[data-index-close]')) return
  return (
    active.closest('[data-focus-key]')?.getAttribute('data-focus-key') ??
    active.getAttribute('aria-label') ??
    undefined
  )
}

/** Not behind something that covers it, or put away. */
const shown = (node: Element) => !node.closest('[inert], [hidden]')

/** What the key names now; a row stands for the control that opens it. */
function find(key: string): HTMLElement | undefined {
  const match = [
    ...document.querySelectorAll<HTMLElement>('[data-focus-key], [aria-label]'),
  ].find(
    (node) =>
      (node.dataset.focusKey === key ||
        node.getAttribute('aria-label') === key) &&
      shown(node),
  )
  if (!match || match.matches('button, a, input')) return match
  const opens = INSIDE.map((selector) =>
    match.querySelector<HTMLElement>(selector),
  ).find(Boolean)
  return opens ?? match
}

/** A heading takes the focus when what had it is gone. */
function heading(root: ParentNode, selector: string) {
  const node = root.querySelector<HTMLElement>(selector)
  if (node && !node.hasAttribute('tabindex')) node.tabIndex = -1
  return node
}

/** The person has put the keyboard somewhere else since. */
function movedOn(from: Element | null, ours: Element | undefined) {
  const active = document.activeElement
  return (
    Boolean(active?.isConnected) &&
    ![from, ours, document.body].includes(active)
  )
}

/**
 * Focuses a control that may not be drawn or shown yet, and stays with it for a
 * moment, as a redraw may replace it; it stops once the person has moved on.
 */
export function focusWhenShown(
  target: () => HTMLElement | null | undefined,
  from: Element | null,
  otherwise?: () => HTMLElement | null,
  tries = 10,
  ours?: Element,
) {
  // They went somewhere since: nothing is taken from them.
  if (movedOn(from, ours)) return
  const node = target()
  node?.focus()
  const took = node && document.activeElement === node ? node : undefined
  if (tries > 0)
    setTimeout(
      () => focusWhenShown(target, from, otherwise, tries - 1, took ?? ours),
      50,
    )
  else if (!took) otherwise?.()?.focus()
}

/**
 * Closing a panel returns the keyboard to what opened it, found again by its
 * key; the view's heading stands in when it is gone for good.
 */
export function useReturnFocus(
  item: string,
  panel: RefObject<HTMLElement | null>,
) {
  // Read while rendering: a preview this panel replaces is still there. A
  // panel drawn again, with nothing focused, keeps what first opened it.
  useState(() => {
    const key = focusedKey()
    // A panel drawn again, at another width, opens with the keyboard inside the
    // one it replaces; what first opened it is outside any panel and is kept.
    const inPanel = origins.has(item) && document.activeElement?.closest('aside')
    if (key && !inPanel) origins.set(item, key)
  })
  useEffect(() => {
    const node = panel.current!
    // The dock takes a panel out of the page a moment after React is done
    // with it; one that stays was only drawn again.
    const giveBack = (tries: number) => {
      if (node.isConnected && shown(node) && node.getClientRects().length) {
        if (tries > 0) setTimeout(() => giveBack(tries - 1), 50)
        return
      }
      if (!lost() && !node.contains(document.activeElement)) return
      const key = origins.get(item)
      focusWhenShown(
        () => (key ? find(key) : heading(document, HEADING)),
        document.activeElement,
        () => heading(document, HEADING),
      )
    }
    return () => queueMicrotask(() => giveBack(10))
  }, [item, panel])
}

/** When a retry button that has the focus goes, the heading takes it. */
export function useKeepFocus(root: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const node = root.current
    if (!node) return
    let held: Element | null = node.contains(document.activeElement)
      ? document.activeElement
      : null
    const note = (event: Event) => (held = event.target as Element)
    node.addEventListener('focusin', note)
    const observer = new MutationObserver(() => {
      if (!held?.matches('[data-retry]') || held.isConnected || !lost()) return
      held = null
      // The thing's own heading, else the way out.
      const next =
        heading(node, 'h1, h2') ?? heading(node, '[data-index-close]')
      next?.focus()
    })
    observer.observe(node, { childList: true, subtree: true })
    return () => {
      observer.disconnect()
      node.removeEventListener('focusin', note)
    }
  }, [root])
}
