// SOURCING: CDF 1.2 §8 (CDF12-R30..31, CDF12-R33, CDF12-A06) and SSX 1.0 §9 (SSX10-R22).
// Shared semantic command registry so keyboard shortcuts, UI controls, and agent/programmatic
// semantic invocations on mounted product surfaces (`shell`, `chat`, `notebook`, `graph`,
// `review`) resolve through one authoritative action owner without duplicate mutation paths.
//
// Several panes of one surface can be mounted at once (two Compare panes, a docked and a
// detached notebook). Each mount registers its own instance; a command goes to the instance
// that was focused or mounted most recently, and an unmount removes only its own instance.

import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'

export type CdfCanonicalSurfaceKey =
  | 'shell'
  | 'chat'
  | 'notebook'
  | 'graph'
  | 'review'

export type CdfCommandSource = 'keyboard' | 'ui' | 'agent'

export type CdfSurfaceCommandRegistration = {
  surfaceKey: CdfCanonicalSurfaceKey
  commandId: string
  shortcut: string
  /** The product state the command toggles, read from its owner at call time. */
  getToggleState: () => boolean
  toggle: (source: CdfCommandSource) => boolean
  setToggleState?: (next: boolean, source: CdfCommandSource) => boolean
  /**
   * Whether the registry's one window listener runs this command for `shortcut`. Off for
   * a surface that handles its own keys on its own element.
   */
  bindShortcut?: boolean
  /** Whether this instance can take the command now (for example, it is on screen). */
  isAvailable?: () => boolean
}

export type CdfSurfaceCommandAudit = {
  surfaceKey: CdfCanonicalSurfaceKey
  commandId: string
  shortcut: string
  lastSource: CdfCommandSource | null
  lastKeyboardCommandId: string | null
  lastAgentCommandId: string | null
}

type Instance = {
  registration: CdfSurfaceCommandRegistration
  /** Larger is more recent: set on mount and whenever the instance is focused. */
  activatedAt: number
}

const instances = new Set<Instance>()
const audits = new Map<CdfCanonicalSurfaceKey, CdfSurfaceCommandAudit>()
let clock = 0

/** The instance that takes a command: the most recently focused or mounted available one. */
function pick(match: (registration: CdfSurfaceCommandRegistration) => boolean) {
  let best: Instance | undefined
  for (const instance of instances) {
    if (!match(instance.registration)) continue
    if (instance.registration.isAvailable?.() === false) continue
    if (!best || instance.activatedAt > best.activatedAt) best = instance
  }
  return best
}

const byCommandId = (commandId: string) =>
  pick((r) => r.commandId === commandId)
const bySurfaceKey = (surfaceKey: CdfCanonicalSurfaceKey) =>
  pick((r) => r.surfaceKey === surfaceKey)

function auditFor(registration: CdfSurfaceCommandRegistration) {
  let audit = audits.get(registration.surfaceKey)
  if (!audit || audit.commandId !== registration.commandId) {
    audit = {
      surfaceKey: registration.surfaceKey,
      commandId: registration.commandId,
      shortcut: registration.shortcut,
      lastSource: audit?.lastSource ?? null,
      lastKeyboardCommandId: audit?.lastKeyboardCommandId ?? null,
      lastAgentCommandId: audit?.lastAgentCommandId ?? null,
    }
    audits.set(registration.surfaceKey, audit)
  }
  return audit
}

function stateOf(instance: Instance | undefined) {
  if (!instance) return null
  const { registration } = instance
  const audit = auditFor(registration)
  return {
    surfaceKey: registration.surfaceKey,
    commandId: registration.commandId,
    shortcut: registration.shortcut,
    toggleValue: registration.getToggleState(),
    lastKeyboardCommandId: audit.lastKeyboardCommandId,
    lastAgentCommandId: audit.lastAgentCommandId,
  }
}

// ---------------------------------------------------------------------------
// Keyboard: one window listener for every bound shortcut.
// ---------------------------------------------------------------------------

type ParsedShortcut = {
  code: string
  alt: boolean
  shift: boolean
  ctrl: boolean
  meta: boolean
}

/** `Alt+Shift+F` to the physical key and modifiers it names. */
export function parseCdfShortcut(shortcut: string): ParsedShortcut | null {
  const parts = shortcut.split('+').map((part) => part.trim())
  const key = parts.pop()
  if (!key) return null
  const mods = new Set(parts.map((part) => part.toLowerCase()))
  let code: string
  if (/^[a-z]$/i.test(key)) code = `Key${key.toUpperCase()}`
  else if (/^\d$/.test(key)) code = `Digit${key}`
  else code = key
  return {
    code,
    alt: mods.has('alt') || mods.has('option'),
    shift: mods.has('shift'),
    ctrl: mods.has('ctrl') || mods.has('control'),
    meta: mods.has('meta') || mods.has('cmd') || mods.has('command'),
  }
}

/**
 * Where typing goes: a text field, an editor or a terminal. A surface shortcut never fires
 * from there, since on macOS Option+Shift with a letter types a character.
 */
export function isEditableKeyTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as Element).closest !== 'function') return false
  const element = target as HTMLElement
  if (element.isContentEditable) return true
  return (
    element.closest(
      'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], .ProseMirror, .cm-editor, .xterm, [data-cdf-shortcut-ignore]',
    ) !== null
  )
}

/** Whether a keydown is `shortcut` and may run a surface command (not typed into a field). */
export function matchesCdfShortcut(
  event: KeyboardEvent,
  shortcut: string | ParsedShortcut,
): boolean {
  const parsed =
    typeof shortcut === 'string' ? parseCdfShortcut(shortcut) : shortcut
  if (!parsed) return false
  if (event.defaultPrevented || event.isComposing || event.repeat) return false
  if (
    event.code !== parsed.code ||
    event.altKey !== parsed.alt ||
    event.shiftKey !== parsed.shift ||
    event.ctrlKey !== parsed.ctrl ||
    event.metaKey !== parsed.meta
  )
    return false
  const origin = event.composedPath?.()[0] ?? event.target
  return !isEditableKeyTarget(origin) && !isEditableKeyTarget(event.target)
}

function onWindowKeyDown(event: KeyboardEvent) {
  const seen = new Set<string>()
  for (const { registration } of instances) {
    if (!registration.bindShortcut || seen.has(registration.commandId)) continue
    seen.add(registration.commandId)
    if (!matchesCdfShortcut(event, registration.shortcut)) continue
    const result = dispatchCdfSurfaceCommand(registration.commandId, 'keyboard')
    if (result.ok) event.preventDefault()
    return
  }
}

let listening = false

function syncKeyboard() {
  if (typeof window === 'undefined') return
  const wanted = [...instances].some((i) => i.registration.bindShortcut)
  if (wanted && !listening) window.addEventListener('keydown', onWindowKeyDown)
  if (!wanted && listening)
    window.removeEventListener('keydown', onWindowKeyDown)
  listening = wanted
}

// ---------------------------------------------------------------------------
// Development handle for the acceptance probes (vite dev only).
// ---------------------------------------------------------------------------

const testHandle = {
  list: () =>
    [...new Set([...instances].map((i) => i.registration.surfaceKey))].map(
      (key) => stateOf(bySurfaceKey(key)),
    ),
  getSurfaceState: (surfaceKey: CdfCanonicalSurfaceKey) =>
    stateOf(bySurfaceKey(surfaceKey)),
  setSurfaceToggle: (surfaceKey: CdfCanonicalSurfaceKey, value: boolean) => {
    const instance = bySurfaceKey(surfaceKey)
    if (!instance) return null
    const { registration } = instance
    if (registration.setToggleState)
      return registration.setToggleState(value, 'agent')
    if (registration.getToggleState() !== value)
      return registration.toggle('agent')
    return value
  },
  dispatchAgentCommand: (commandId: string) =>
    dispatchCdfSurfaceCommand(commandId, 'agent'),
  dispatchKeyboardCommand: (commandId: string) =>
    dispatchCdfSurfaceCommand(commandId, 'keyboard'),
}

type HandleWindow = { __theoremCdfSurfaceCommands?: typeof testHandle }

function syncWindowHandle() {
  if (typeof window === 'undefined' || !import.meta.env?.DEV) return
  const target = window as unknown as HandleWindow
  if (instances.size) target.__theoremCdfSurfaceCommands = testHandle
  else delete target.__theoremCdfSurfaceCommands
}

// ---------------------------------------------------------------------------
// Registry API
// ---------------------------------------------------------------------------

export type CdfSurfaceCommandHandle = {
  /** Make this instance the one commands go to (call on focus). */
  activate: () => void
  unregister: () => void
}

export function registerCdfSurfaceCommand(
  registration: CdfSurfaceCommandRegistration,
): CdfSurfaceCommandHandle {
  const instance: Instance = { registration, activatedAt: ++clock }
  instances.add(instance)
  auditFor(registration)
  syncKeyboard()
  syncWindowHandle()
  return {
    activate: () => {
      if (instances.has(instance)) instance.activatedAt = ++clock
    },
    unregister: () => {
      if (!instances.delete(instance)) return
      syncKeyboard()
      syncWindowHandle()
    },
  }
}

export function dispatchCdfSurfaceCommand(
  commandId: string,
  source: CdfCommandSource = 'agent',
): { ok: boolean; commandId: string; toggleValue: boolean | null } {
  const instance = byCommandId(commandId)
  if (!instance) return { ok: false, commandId, toggleValue: null }
  const audit = auditFor(instance.registration)
  audit.lastSource = source
  if (source === 'keyboard') audit.lastKeyboardCommandId = commandId
  else if (source === 'agent') audit.lastAgentCommandId = commandId
  const toggleValue = instance.registration.toggle(source)
  return { ok: true, commandId, toggleValue }
}

export function getCdfSurfaceCommandAudit(
  surfaceKey: CdfCanonicalSurfaceKey,
): (CdfSurfaceCommandAudit & { toggleValue: boolean }) | null {
  const instance = bySurfaceKey(surfaceKey)
  if (!instance) return null
  return {
    ...auditFor(instance.registration),
    toggleValue: instance.registration.getToggleState(),
  }
}

/**
 * Registers this mount's instance of a surface command for as long as it is mounted.
 * `getToggleValue` reads the owner's live state (a store's `getState`); without it the
 * value from the latest render is used. With `scopeRef`, focusing inside the element makes
 * this instance the one commands go to.
 */
export function useRegisterCdfSurfaceCommand(params: {
  surfaceKey: CdfCanonicalSurfaceKey
  commandId: string
  shortcut: string
  toggleValue: boolean
  onSetToggle: (next: boolean) => void
  getToggleValue?: () => boolean
  bindShortcut?: boolean
  isAvailable?: () => boolean
  scopeRef?: RefObject<HTMLElement | null>
  enabled?: boolean
}) {
  const latest = useRef(params)
  useEffect(() => {
    latest.current = params
  })
  const { surfaceKey, commandId, shortcut, bindShortcut, scopeRef } = params
  const enabled = params.enabled ?? true

  useEffect(() => {
    if (!enabled) return
    const read = () =>
      latest.current.getToggleValue?.() ?? latest.current.toggleValue
    const set = (next: boolean) => {
      latest.current.onSetToggle(next)
      return read()
    }
    const handle = registerCdfSurfaceCommand({
      surfaceKey,
      commandId,
      shortcut,
      bindShortcut,
      getToggleState: read,
      toggle: () => set(!read()),
      setToggleState: (next) => set(next),
      isAvailable: () => latest.current.isAvailable?.() ?? true,
    })
    const scope = scopeRef?.current
    scope?.addEventListener('focusin', handle.activate)
    scope?.addEventListener('pointerdown', handle.activate)
    return () => {
      scope?.removeEventListener('focusin', handle.activate)
      scope?.removeEventListener('pointerdown', handle.activate)
      handle.unregister()
    }
  }, [enabled, surfaceKey, commandId, shortcut, bindShortcut, scopeRef])
}
