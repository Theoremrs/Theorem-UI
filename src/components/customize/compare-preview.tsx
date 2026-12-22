// SOURCING: Side-by-Side Compare Preview (`V1-04`, `BS-005`).
// Renders Stock Review beside Candidate Draft on the exact same live authorized
// read-only SCM projection with strict zero-effect isolation (`previewMode: true`,
// `ownerEffectCount === 0`) and an inspectable Preview Isolation Journal.
import { Check, Eye, ShieldCheck, X } from 'lucide-react'
import { useMemo } from 'react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import type { CustomizeArtifactBundle } from '@/lib/customize/contracts'
import type {
  PreviewJournalEntry,
  ReviewBridgeHost,
} from '@/lib/customize/review-bridge'
import { BundleSandboxedView } from './bundle-sandbox'

export interface ComparePreviewProps {
  /** The live view. It keeps its place, mounted, whether or not comparing. */
  readonly stockView: ReactNode
  /** False passes the live view through with no comparison around it. */
  readonly active?: boolean
  readonly candidateBundle?: CustomizeArtifactBundle
  readonly candidateBridge?: ReviewBridgeHost
  /** A host-drawn candidate, in place of the framed one. */
  readonly candidateView?: ReactNode
  readonly candidateSettings: Readonly<Record<string, unknown>>
  readonly journal: readonly PreviewJournalEntry[]
  readonly projectName?: string
  readonly projectId?: string
  readonly installable: boolean
  readonly onSaveForLater: () => void
  readonly onUseHere: () => void
  readonly onUseInProject: () => void
  readonly onCancel: () => void
}

export function ComparePreview({
  stockView,
  active = true,
  candidateView,
  candidateBundle,
  candidateBridge,
  candidateSettings,
  journal,
  projectName,
  projectId,
  installable,
  onSaveForLater,
  onUseHere,
  onUseInProject,
  onCancel,
}: ComparePreviewProps) {
  const blockedCount = useMemo(
    () => journal.filter((e) => e.blocked).length,
    [journal],
  )

  return (
    <section
      data-slot={active ? 'customize-compare-preview' : undefined}
      aria-label={active ? 'Compare preview' : undefined}
      className="flex h-full min-h-0 flex-1 flex-col bg-sheet text-ink"
    >
      {active && (
        <header className="flex flex-wrap items-center gap-2 border-b border-separator bg-raised px-3 py-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-medium text-ink">
            <Eye aria-hidden="true" className="size-3.5" />
            Compare preview (read-only)
          </span>
          <span
            data-slot="preview-isolation-badge"
            className="inline-flex items-center gap-1 rounded bg-sheet px-1.5 py-0.5 font-mono text-[11px] text-ink-muted"
          >
            <ShieldCheck aria-hidden="true" className="size-3" />
            Blocked effects: {blockedCount}
          </span>
          <div className="ms-auto flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="xs"
              data-slot="preview-save-for-later"
              disabled={!installable}
              onClick={onSaveForLater}
            >
              Save for later
            </Button>
            <Button
              type="button"
              variant="outline"
              size="xs"
              data-slot="preview-use-here"
              disabled={!installable}
              onClick={onUseHere}
            >
              <Check aria-hidden="true" className="size-3" />
              Use here
            </Button>
            {projectId && (
              <Button
                type="button"
                variant="outline"
                size="xs"
                data-slot="preview-use-project"
                disabled={!installable}
                onClick={onUseInProject}
              >
                My project{projectName ? ` (${projectName})` : ''}
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="xs"
              data-slot="preview-cancel"
              onClick={onCancel}
            >
              <X aria-hidden="true" className="size-3" />
              Cancel
            </Button>
          </div>
        </header>
      )}

      {/* Requested reads & contract disclosure */}
      {active && candidateBundle && (
        <div className="flex flex-wrap items-center gap-3 border-b border-separator bg-sheet px-3 py-1 text-[11px] text-ink-muted">
          <span>
            Candidate:{' '}
            <strong className="font-mono text-ink">
              {candidateBundle.moduleId}
            </strong>
          </span>
          <span>
            Requested reads:{' '}
            <span className="font-mono">
              {candidateBundle.requestedCapabilities.join(', ') || 'none'}
            </span>
          </span>
          <span>
            Operations:{' '}
            <span className="font-mono">
              {candidateBundle.declaredOperations.join(', ')}
            </span>
          </span>
        </div>
      )}

      {/* Side-by-side split: Stock vs Candidate on same authorized read-only projection */}
      <div
        className={
          active
            ? 'grid min-h-0 flex-1 grid-cols-1 divide-y divide-separator md:grid-cols-2 md:divide-x md:divide-y-0'
            : 'flex min-h-0 flex-1 flex-col'
        }
      >
        <div
          data-slot={active ? 'compare-stock-pane' : undefined}
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          {active && (
            <div className="border-b border-separator bg-raised/50 px-2.5 py-1 text-[11px] font-medium text-ink-muted">
              Current (Original Review)
            </div>
          )}
          <div className="flex min-h-0 flex-1 flex-col overflow-auto">
            {stockView}
          </div>
        </div>

        {active && candidateBundle && candidateBridge && (
          <div
            data-slot="compare-candidate-pane"
            className="flex min-h-0 flex-col overflow-hidden"
          >
            <div className="border-b border-separator bg-raised/50 px-2.5 py-1 text-[11px] font-medium text-ink-muted">
              Candidate ({candidateBundle.moduleId}) — Isolated Preview
            </div>
            <div className="min-h-0 flex-1 overflow-auto">
              {candidateView ?? (
                <BundleSandboxedView
                  bundle={candidateBundle}
                  reviewBridge={candidateBridge}
                  settings={candidateSettings}
                  previewMode
                />
              )}
            </div>
          </div>
        )}
      </div>

      {/* Inspectable Preview Isolation Journal */}
      {active && journal.length > 0 && (
        <aside
          data-slot="preview-journal"
          aria-label="Preview isolation journal"
          className="max-h-32 shrink-0 overflow-auto border-t border-separator bg-raised/60 px-3 py-1.5 text-[11px]"
        >
          <p className="font-medium text-ink">
            Preview Isolation Journal ({journal.length})
          </p>
          <ul className="mt-1 flex flex-col gap-0.5 font-mono text-ink-muted">
            {journal.map((entry, idx) => (
              <li key={`${entry.timestamp}-${idx}`}>
                [{entry.blocked ? 'BLOCKED' : 'SIMULATED'}] {entry.action} —{' '}
                {entry.reason}
              </li>
            ))}
          </ul>
        </aside>
      )}
    </section>
  )
}
