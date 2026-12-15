// SOURCING: the real Settings, Appearance route component and the app's own
// stylesheet, served by Vite; only the page around them is this fixture's.
// Probes paint each palette token and the popover part, so the driver reads
// what the browser resolved through palettes.css and appearance.css.
import { createRoot } from 'react-dom/client'
import { AppearanceSettings } from '@/routes/settings/appearance'
import '@/styles.css'

/** Every token a Platinum projection carries (theorem-design-language's web gate). */
const TOKENS = [
  'action-container',
  'action-ink',
  'attention-ink',
  'error-container',
  'error-ink',
  'error-solid',
  'focus',
  'ink',
  'ink-muted',
  'insight-container',
  'insight-ink',
  'line-control',
  'line-separator',
  'ochre-container',
  'ochre-ink',
  'on-error',
  'on-redwood',
  'popover',
  'redwood',
  'redwood-hover',
  'redwood-ink',
  'redwood-pressed',
  'series-1',
  'series-2',
  'series-3',
  'series-4',
  'series-5',
  'surface-artifact',
  'surface-composer',
  'surface-hover',
  'surface-neutral',
  'surface-selected',
  'surface-sidebar',
  'surface-user-message',
  'teal-container',
  'teal-ink',
]

function Probes() {
  return (
    <section aria-label="Probes" style={{ display: 'flex', flexWrap: 'wrap' }}>
      <div
        data-probe="ground"
        style={{
          width: 96,
          height: 48,
          backgroundColor: 'var(--surface-neutral)',
        }}
      />
      <div
        data-probe="popover"
        data-appearance-part="popover"
        style={{ width: 96, height: 48 }}
      />
      {TOKENS.map((token) => (
        <div
          key={token}
          data-token={token}
          style={{ width: 8, height: 8, backgroundColor: `var(--${token})` }}
        />
      ))}
    </section>
  )
}

createRoot(document.getElementById('root')!).render(
  <main
    style={{
      background: 'var(--surface-neutral)',
      color: 'var(--ink)',
      padding: 24,
    }}
  >
    <Probes />
    <AppearanceSettings />
  </main>,
)
