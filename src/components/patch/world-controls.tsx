// SOURCING: @xyflow/react Panel (where React Flow keeps controls over a canvas). The
// views a CAD viewport offers (plan, a three-quarter view, front, side, and the choice
// of perspective or parallel projection) as one compact row, and the line a wire being
// drawn on a tilted canvas shows while it has no end. Their keyboard equivalents are in
// world-gestures.ts (Option with T, H, F, S, P; Option with an arrow to orbit).
import { Panel } from '@xyflow/react'
import { isPlan } from '@/lib/patch/world'
import type { WorldCamera } from '@/lib/patch/world'
import type { WireDraft } from './world-gestures'

type ViewName = 'plan' | 'home' | 'front' | 'side' | 'projection'

const button =
  'inline-flex min-h-7 items-center justify-center rounded px-3.5 text-[11px] leading-4 text-ink-muted outline-none hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus aria-pressed:bg-selected aria-pressed:text-ink'

export function WorldViewControls({
  camera,
  onView,
}: {
  camera: WorldCamera
  onView: (view: ViewName) => void
}) {
  const plan = isPlan(camera)
  const front = !plan && camera.pitchDeg <= 8.5 && camera.yawDeg === 0
  const side = !plan && camera.pitchDeg <= 8.5 && camera.yawDeg === 90
  const views: Array<[ViewName, string, string, boolean]> = [
    ['plan', 'Plan', 'Plan view', plan],
    ['home', '3D', 'Three-quarter view', !plan && !front && !side],
    ['front', 'Front', 'Front view', front],
    ['side', 'Side', 'Side view', side],
  ]
  return (
    // Sits cleanly right below the top-right 36x36 shell layout button, with zero overlap
    // against SelectionToolbar (top-left), top-right shell icon, or bottom chat composer.
    <Panel
      position="top-right"
      className="max-sm:!hidden"
      style={{ marginTop: 48 }}
    >
      <div
        role="toolbar"
        aria-label="View"
        data-slot="world-view-controls"
        className="td-chrome flex items-center gap-1 rounded-md border border-separator bg-raised/95 p-1 backdrop-blur-xs"
      >
        {views.map(([name, label, full, pressed]) => (
          <button
            key={name}
            type="button"
            data-cdf-role={name === 'home' ? 'focus-indicator' : undefined}
            aria-label={full}
            aria-pressed={pressed}
            onClick={() => onView(name)}
            className={button}
          >
            {label}
          </button>
        ))}
        <span aria-hidden="true" className="h-4 w-px shrink-0 bg-separator" />
        <button
          type="button"
          data-cdf-role="primary-action"
          aria-keyshortcuts="Alt+P"
          aria-label="Parallel projection"
          aria-pressed={camera.projection === 'orthographic'}
          onClick={() => onView('projection')}
          className={button}
        >
          Ortho
        </button>
      </div>
    </Panel>
  )
}

/** A wire being drawn on a tilted canvas, from its connector to the pointer. */
export function WireDraftLine({ draft }: { draft: WireDraft }) {
  const { from, to } = draft
  const bend = Math.max(40, Math.abs(to.x - from.x) / 2)
  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-50 h-full w-full overflow-visible"
    >
      <path
        d={`M ${from.x} ${from.y} C ${from.x + bend} ${from.y}, ${to.x - bend} ${to.y}, ${to.x} ${to.y}`}
        fill="none"
        stroke="var(--td-select, currentColor)"
        strokeWidth={1.5}
      />
    </svg>
  )
}
