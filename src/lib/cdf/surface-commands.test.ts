import { afterEach, describe, expect, test } from 'bun:test'
import {
  dispatchCdfSurfaceCommand,
  getCdfSurfaceCommandAudit,
  isEditableKeyTarget,
  matchesCdfShortcut,
  registerCdfSurfaceCommand,
} from './surface-commands'
import type { CdfSurfaceCommandHandle } from './surface-commands'

const handles: CdfSurfaceCommandHandle[] = []
afterEach(() => {
  for (const handle of handles.splice(0)) handle.unregister()
  document.body.innerHTML = ''
})

/** A pane whose toggle lives in an owner it reads back from. */
function pane(commandId = 'review.toggle-expanded', bindShortcut = true) {
  const owner = { value: false, toggles: 0 }
  const handle = registerCdfSurfaceCommand({
    surfaceKey: 'review',
    commandId,
    shortcut: 'Alt+Shift+E',
    bindShortcut,
    getToggleState: () => owner.value,
    toggle: () => {
      owner.toggles += 1
      owner.value = !owner.value
      return owner.value
    },
  })
  handles.push(handle)
  return { owner, handle }
}

function press(target: EventTarget, init: KeyboardEventInit) {
  const event = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    ...init,
  })
  target.dispatchEvent(event)
  return event
}

const altShiftE = { code: 'KeyE', key: '´', altKey: true, shiftKey: true }

describe('CDF surface command registry', () => {
  test('two mounted panes: only the most recent one toggles, once', () => {
    const first = pane()
    const second = pane()
    dispatchCdfSurfaceCommand('review.toggle-expanded', 'agent')
    expect(first.owner.toggles).toBe(0)
    expect(second.owner.toggles).toBe(1)

    first.handle.activate()
    dispatchCdfSurfaceCommand('review.toggle-expanded', 'agent')
    expect(first.owner.toggles).toBe(1)
    expect(second.owner.toggles).toBe(1)
  })

  test('unmounting one pane leaves the other its command', () => {
    const first = pane()
    const second = pane()
    second.handle.unregister()
    const result = dispatchCdfSurfaceCommand('review.toggle-expanded', 'agent')
    expect(result.ok).toBe(true)
    expect(first.owner.toggles).toBe(1)
    first.handle.unregister()
    expect(dispatchCdfSurfaceCommand('review.toggle-expanded').ok).toBe(false)
  })

  test('the reported state is the owner state, not a flip of its own', () => {
    const { owner } = pane()
    owner.value = true
    expect(getCdfSurfaceCommandAudit('review')?.toggleValue).toBe(true)
    owner.value = false
    expect(getCdfSurfaceCommandAudit('review')?.toggleValue).toBe(false)
  })

  test('the shortcut runs by physical key and only outside text fields', () => {
    const { owner } = pane()
    const outside = press(document.body, altShiftE)
    expect(owner.toggles).toBe(1)
    expect(outside.defaultPrevented).toBe(true)

    for (const markup of [
      '<textarea></textarea>',
      '<input />',
      '<select></select>',
      '<div contenteditable="true"><p>text</p></div>',
      '<div class="ProseMirror"><p>text</p></div>',
    ]) {
      document.body.innerHTML = markup
      const field = document.body.querySelector('p') ?? document.body.firstElementChild!
      const typed = press(field, altShiftE)
      expect(typed.defaultPrevented).toBe(false)
    }
    expect(owner.toggles).toBe(1)
  })

  test('a key that is not the shortcut, or nothing to run, is left alone', () => {
    const wrongModifiers = press(document.body, { ...altShiftE, metaKey: true })
    expect(wrongModifiers.defaultPrevented).toBe(false)

    const { owner } = pane('review.toggle-expanded', false)
    const unbound = press(document.body, altShiftE)
    expect(unbound.defaultPrevented).toBe(false)
    expect(owner.toggles).toBe(0)
  })

  test('the editable guard', () => {
    document.body.innerHTML =
      '<button id="b"></button><div role="textbox"><span id="t"></span></div>'
    expect(isEditableKeyTarget(document.getElementById('b'))).toBe(false)
    expect(isEditableKeyTarget(document.getElementById('t'))).toBe(true)
    expect(isEditableKeyTarget(null)).toBe(false)
    const event = new KeyboardEvent('keydown', altShiftE)
    expect(matchesCdfShortcut(event, 'Alt+Shift+E')).toBe(true)
    expect(matchesCdfShortcut(event, 'Alt+Shift+F')).toBe(false)
  })
})
