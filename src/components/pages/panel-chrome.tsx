// SOURCING: framework-level panel tab metadata & visibility context shared by
// layout containers (theorem.tabs) and placed modules (Editor, Review, Files,
// Terminal, Diagnostics, Notes) so any module can publish its live tab title
// (e.g. actual open filename + modified indicator), request tab activation when
// targeted by a connection or reveal, and know whether it is currently visible.
import { createContext, useContext, useEffect } from 'react'

export interface PanelTabMeta {
  /** Dynamic tab label (for example, the active filename `app.ts` instead of generic "Editor"). */
  label?: string
  /** Unsaved/dirty indicator displayed alongside the tab label. */
  modified?: boolean
  /** Read-only badge (for historical snapshots). */
  readOnly?: boolean
}

export interface PanelSlotHandle {
  /** Publish dynamic metadata for this panel's tab. */
  reportTab: (meta: PanelTabMeta) => void
  /** Bring this panel's tab to the front (no-op if already visible in split view). */
  activateTab: () => void
  /** Whether this panel slot is currently visible on screen. */
  visible: boolean
}

const NOOP_SLOT: PanelSlotHandle = {
  reportTab: () => {},
  activateTab: () => {},
  visible: true,
}

export const PanelSlotContext = createContext<PanelSlotHandle>(NOOP_SLOT)

export function usePanelSlot(): PanelSlotHandle {
  return useContext(PanelSlotContext)
}

/** Publishes dynamic tab metadata from a placed module to its enclosing tab container. */
export function useReportPanelTab(meta: PanelTabMeta): void {
  const { reportTab } = usePanelSlot()
  const { label, modified, readOnly } = meta
  useEffect(() => {
    reportTab({ label, modified, readOnly })
  }, [reportTab, label, modified, readOnly])
}
