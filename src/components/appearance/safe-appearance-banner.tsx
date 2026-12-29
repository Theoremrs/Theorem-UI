// SOURCING: C13-04 & V09 emergency recovery UI ("provide a startup safe appearance mode that bypasses
// custom CSS and damaged imports without deleting them... expose recovery even if the edited style
// made Settings invisible").
// Uses self-contained inline fallback styles so hostile custom CSS or broken token overrides cannot hide it.

import { useAppearance } from '@/lib/appearance'

export function SafeAppearanceBanner() {
  const safeMode = useAppearance((s) => s.safeMode)
  const committedCss = useAppearance((s) => s.committedSelection.overrides.css)
  const setSafeAppearanceMode = useAppearance((s) => s.setSafeAppearanceMode)
  const restoreLastKnownGood = useAppearance((s) => s.restoreLastKnownGood)
  const resetOverrideKey = useAppearance((s) => s.resetOverrideKey)
  const factoryReset = useAppearance((s) => s.factoryReset)

  if (!safeMode) return null

  return (
    <div
      role="region"
      aria-label="Safe appearance recovery"
      data-safe-appearance-banner=""
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        zIndex: 2147483640,
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '10px',
        padding: '8px 14px',
        backgroundColor: '#1b1f24',
        color: '#f6f8fa',
        borderBottom: '2px solid #e0703a',
        fontFamily: 'system-ui, -apple-system, sans-serif',
        fontSize: '13px',
        lineHeight: '18px',
        boxShadow: '0 4px 16px rgba(0,0,0,0.35)',
      }}
    >
      <div>
        <strong>Safe Appearance Mode active</strong> — Custom CSS, custom
        palettes, and imported profiles are temporarily bypassed without
        deleting your saved data (shortcut: <code>Ctrl+Shift+Alt+R</code>).
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
        {committedCss ? (
          <button
            type="button"
            onClick={() => {
              resetOverrideKey('css')
              setSafeAppearanceMode(false)
            }}
            style={bannerButtonStyle('#2f363d')}
          >
            Disable custom CSS &amp; resume
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => {
            restoreLastKnownGood()
            setSafeAppearanceMode(false)
          }}
          style={bannerButtonStyle('#2f363d')}
        >
          Restore last known good
        </button>
        <button
          type="button"
          onClick={() => {
            factoryReset()
          }}
          style={bannerButtonStyle('#5a1e1e')}
        >
          Reversible factory reset
        </button>
        <button
          type="button"
          onClick={() => setSafeAppearanceMode(false)}
          style={bannerButtonStyle('#e0703a', '#111315')}
        >
          Exit Safe Mode
        </button>
      </div>
    </div>
  )
}

function bannerButtonStyle(bg: string, fg = '#f6f8fa') {
  return {
    appearance: 'none' as const,
    border: '1px solid rgba(255,255,255,0.22)',
    borderRadius: '6px',
    padding: '4px 10px',
    backgroundColor: bg,
    color: fg,
    fontWeight: 600,
    fontSize: '12px',
    lineHeight: '16px',
    cursor: 'pointer',
  }
}
