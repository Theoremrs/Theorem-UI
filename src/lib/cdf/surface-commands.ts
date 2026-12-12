// SOURCING: CDF 1.2 §8 (CDF12-R30..31, CDF12-R33, CDF12-A06) and SSX 1.0 §9 (SSX10-R22).
// Shared semantic command registry so keyboard shortcuts, UI controls, and agent/programmatic
// semantic invocations on mounted product surfaces (`shell`, `chat`, `notebook`, `graph`,
// `review`) resolve through one authoritative action owner without duplicate mutation paths.

import { useEffect, useRef } from 'react'

export type CdfCanonicalSurfaceKey =
  | 'shell'
  | 'chat'
  | 'notebook'
  | 'graph'
  | 'review'

export type CdfSurfaceCommandRegistration = {
  surfaceKey: CdfCanonicalSurfaceKey
  commandId: string
  shortcut: string
  getToggleState: () => boolean
  toggle: (source: 'keyboard' | 'ui' | 'agent') => boolean
  setToggleState?: (next: boolean, source: 'keyboard' | 'ui' | 'agent') => boolean
}

export type CdfSurfaceCommandAudit = {
  surfaceKey: CdfCanonicalSurfaceKey
  commandId: string
  shortcut: string
  lastSource: 'keyboard' | 'ui' | 'agent' | null
  lastKeyboardCommandId: string | null
  lastAgentCommandId: string | null
}

type InternalCommandEntry = {
  registration: CdfSurfaceCommandRegistration
  audit: CdfSurfaceCommandAudit
}

const byCommandId = new Map<string, InternalCommandEntry>()
const bySurfaceKey = new Map<CdfCanonicalSurfaceKey, InternalCommandEntry>()

function syncWindowHandle() {
  if (typeof window === 'undefined') return
  const api = {
    list: () =>
      [...bySurfaceKey.values()].map((entry) => ({
        surfaceKey: entry.registration.surfaceKey,
        commandId: entry.registration.commandId,
        shortcut: entry.registration.shortcut,
        toggleValue: entry.registration.getToggleState(),
        lastKeyboardCommandId: entry.audit.lastKeyboardCommandId,
        lastAgentCommandId: entry.audit.lastAgentCommandId,
      })),
    getSurfaceState: (surfaceKey: CdfCanonicalSurfaceKey) => {
      const entry = bySurfaceKey.get(surfaceKey)
      if (!entry) return null
      return {
        surfaceKey: entry.registration.surfaceKey,
        commandId: entry.registration.commandId,
        shortcut: entry.registration.shortcut,
        toggleValue: entry.registration.getToggleState(),
        lastKeyboardCommandId: entry.audit.lastKeyboardCommandId,
        lastAgentCommandId: entry.audit.lastAgentCommandId,
      }
    },
    setSurfaceToggle: (surfaceKey: CdfCanonicalSurfaceKey, value: boolean) => {
      const entry = bySurfaceKey.get(surfaceKey)
      if (!entry) return null
      if (entry.registration.setToggleState) {
        return entry.registration.setToggleState(value, 'agent')
      }
      if (entry.registration.getToggleState() !== value) {
        return entry.registration.toggle('agent')
      }
      return value
    },
    dispatchAgentCommand: (commandId: string) =>
      dispatchCdfSurfaceCommand(commandId, 'agent'),
    dispatchKeyboardCommand: (commandId: string) =>
      dispatchCdfSurfaceCommand(commandId, 'keyboard'),
  }
  ;(
    window as unknown as { __theoremCdfSurfaceCommands?: typeof api }
  ).__theoremCdfSurfaceCommands = api
}

export function registerCdfSurfaceCommand(
  registration: CdfSurfaceCommandRegistration,
): () => void {
  const existingAudit = bySurfaceKey.get(registration.surfaceKey)?.audit
  const entry: InternalCommandEntry = {
    registration,
    audit: {
      surfaceKey: registration.surfaceKey,
      commandId: registration.commandId,
      shortcut: registration.shortcut,
      lastSource: existingAudit?.lastSource ?? null,
      lastKeyboardCommandId: existingAudit?.lastKeyboardCommandId ?? null,
      lastAgentCommandId: existingAudit?.lastAgentCommandId ?? null,
    },
  }
  byCommandId.set(registration.commandId, entry)
  bySurfaceKey.set(registration.surfaceKey, entry)
  syncWindowHandle()
  return () => {
    if (byCommandId.get(registration.commandId) === entry) {
      byCommandId.delete(registration.commandId)
    }
    if (bySurfaceKey.get(registration.surfaceKey) === entry) {
      bySurfaceKey.delete(registration.surfaceKey)
    }
    syncWindowHandle()
  }
}

export function dispatchCdfSurfaceCommand(
  commandId: string,
  source: 'keyboard' | 'ui' | 'agent' = 'agent',
): { ok: boolean; commandId: string; toggleValue: boolean | null } {
  const entry = byCommandId.get(commandId)
  if (!entry) {
    return { ok: false, commandId, toggleValue: null }
  }
  entry.audit.lastSource = source
  if (source === 'keyboard') {
    entry.audit.lastKeyboardCommandId = commandId
  } else if (source === 'agent') {
    entry.audit.lastAgentCommandId = commandId
  }
  const next = entry.registration.toggle(source)
  syncWindowHandle()
  return {
    ok: true,
    commandId,
    toggleValue: next,
  }
}

export function getCdfSurfaceCommandAudit(
  surfaceKey: CdfCanonicalSurfaceKey,
): (CdfSurfaceCommandAudit & { toggleValue: boolean }) | null {
  const entry = bySurfaceKey.get(surfaceKey)
  if (!entry) return null
  return {
    ...entry.audit,
    toggleValue: entry.registration.getToggleState(),
  }
}

export function useRegisterCdfSurfaceCommand(params: {
  surfaceKey: CdfCanonicalSurfaceKey
  commandId: string
  shortcut: string
  toggleValue: boolean
  onSetToggle: (next: boolean) => void
}) {
  const stateRef = useRef(params)
  stateRef.current = params

  useEffect(() => {
    return registerCdfSurfaceCommand({
      surfaceKey: params.surfaceKey,
      commandId: params.commandId,
      shortcut: params.shortcut,
      getToggleState: () => stateRef.current.toggleValue,
      toggle: () => {
        const next = !stateRef.current.toggleValue
        stateRef.current.onSetToggle(next)
        stateRef.current = { ...stateRef.current, toggleValue: next }
        return next
      },
      setToggleState: (next) => {
        stateRef.current.onSetToggle(next)
        stateRef.current = { ...stateRef.current, toggleValue: next }
        return next
      },
    })
  }, [params.surfaceKey, params.commandId, params.shortcut])
}
