// SOURCING: next-themes 0.4 (the app's one light/dark/system owner, mounted in routes/__root): its provider adopts a `storage` event for its key as the current theme without writing storage, and its setTheme writes the key. The appearance store's preview transaction (lib/appearance). CDF 1.3 C13-04: a preview is a transaction over the committed revision, so a previewed mode must not reach durable storage until Save; cancel, crash, reload and a second tab all see the committed mode.
import { useEffect, useRef } from 'react'
import { useTheme } from 'next-themes'
import { useAppearance } from '@/lib/appearance'

/** The committed light/dark/system choice (ThemeProvider's storageKey). */
export const THEME_STORAGE_KEY = 'theorem-ui-theme'

/**
 * Show a mode in this tab only: next-themes takes a storage event for its key
 * as the current theme without writing it, and a dispatched event never
 * reaches another tab.
 */
function showModeWithoutSaving(mode: string) {
  window.dispatchEvent(
    new StorageEvent('storage', { key: THEME_STORAGE_KEY, newValue: mode }),
  )
}

/**
 * Shows the preview's mode live, so every resolvedTheme reader follows it,
 * without writing it. Save writes the chosen mode; cancel, undo to the start
 * and compare show the saved one. A crash leaves the saved mode as it was.
 */
export function PreviewThemeBridge() {
  const { theme, setTheme } = useTheme()
  const tx = useAppearance((s) => s.previewTransaction)
  const committedThemeMode = useAppearance((s) => s.committedThemeMode)
  const clearCommittedThemeMode = useAppearance(
    (s) => s.clearCommittedThemeMode,
  )
  const savedRef = useRef<string | undefined>(undefined)

  const candidate = tx?.compareWithSaved ? undefined : tx?.currentSnapshot.mode

  useEffect(() => {
    if (tx) {
      savedRef.current ??= theme
      const wanted = candidate ?? savedRef.current
      if (wanted && wanted !== theme) showModeWithoutSaving(wanted)
      return
    }
    const saved = savedRef.current
    if (saved === undefined && !committedThemeMode) return
    savedRef.current = undefined
    if (committedThemeMode) {
      clearCommittedThemeMode()
      setTheme(committedThemeMode)
    } else if (saved && saved !== theme) {
      showModeWithoutSaving(saved)
    }
  }, [
    tx,
    candidate,
    committedThemeMode,
    theme,
    setTheme,
    clearCommittedThemeMode,
  ])

  return null
}
