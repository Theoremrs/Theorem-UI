// SOURCING: trusted out-of-guest Host Customize Status & Recovery Bar (V1-02, V1-17, V1-18, BS-011).
// Always mounted OUTSIDE any guest iframe and OUTSIDE the guest ErrorBoundary so
// keyboard navigation, screen-reader live announcements, settings edits, and
// emergency recovery (`Use original`, `Inherit`, `Undo`, `Recover session`) keep
// working even when the guest throws, hangs, boot-loops, or storage fails.
import {
  Blocks,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Undo2,
} from 'lucide-react'
import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import type {
  BundleSettingSpec,
  ResolutionResult,
} from '@/lib/customize/contracts'
import { describeWinningRule } from '@/lib/customize/contracts'
import { cn } from '@/lib/utils'

export interface CustomizeHostBarProps {
  readonly roleId: string
  readonly instanceId: string
  readonly projectName?: string
  readonly resolution?: ResolutionResult | null
  readonly activeModuleId: string
  readonly isCustomized: boolean
  readonly sessionRecoveryActive: boolean
  readonly hasUndoDelta: boolean
  readonly pendingSwap: boolean
  readonly deferredReason?: string | null
  readonly statusMessage?: string | null
  readonly settingsSchema?: readonly BundleSettingSpec[]
  readonly settingsValues?: Readonly<Record<string, unknown>>
  readonly onOpenCustomize: () => void
  readonly onUseOriginal: () => void
  readonly onInherit: () => void
  readonly onUndo: () => void
  readonly onRecoverSession: () => void
  readonly onExitRecovery?: () => void
  readonly onSettingChange?: (name: string, value: unknown) => void
  readonly onExtractAsBlock?: () => void
}

export function CustomizeHostBar({
  roleId,
  instanceId,
  projectName,
  resolution,
  activeModuleId,
  isCustomized,
  sessionRecoveryActive,
  hasUndoDelta,
  pendingSwap,
  deferredReason,
  statusMessage,
  settingsSchema = [],
  settingsValues = {},
  onOpenCustomize,
  onUseOriginal,
  onInherit,
  onUndo,
  onRecoverSession,
  onExitRecovery,
  onSettingChange,
  onExtractAsBlock,
}: CustomizeHostBarProps) {
  const [recoveryOpen, setRecoveryOpen] = useState(false)
  const [whyOpen, setWhyOpen] = useState(false)
  const barId = useId()

  const winningSummary = sessionRecoveryActive
    ? 'Session recovery active — showing shipped original'
    : resolution
      ? describeWinningRule(resolution.winningRule, projectName)
      : 'Shipped default (original)'

  return (
    <div
      data-slot="customize-host-bar"
      data-role-id={roleId}
      data-instance-id={instanceId}
      data-active-module-id={activeModuleId}
      role="region"
      aria-label={`Customize and recovery controls for ${instanceId}`}
      className="@container/custbar flex shrink-0 flex-wrap items-center gap-1.5 border-b border-separator bg-raised/70 px-2 py-1 text-xs text-ink-muted"
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <span
          data-slot="customize-provider-badge"
          className={cn(
            'inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[11px]',
            sessionRecoveryActive
              ? 'bg-ochre-container text-ochre-ink'
              : isCustomized
                ? 'bg-accent text-ink'
                : 'bg-sheet text-ink-muted',
          )}
        >
          {sessionRecoveryActive ? 'Recovered: original' : activeModuleId}
        </span>

        <button
          type="button"
          data-slot="customize-why-toggle"
          aria-expanded={whyOpen}
          aria-controls={`${barId}-why`}
          onClick={() => setWhyOpen((v) => !v)}
          className="rounded px-1.5 py-0.5 text-[11px] text-ink-muted underline-offset-2 hover:bg-hover hover:text-ink hover:underline focus-visible:outline-2 focus-visible:outline-focus"
        >
          Why this version
        </button>

        {pendingSwap && (
          <span
            role="status"
            aria-live="polite"
            data-slot="customize-swap-pending"
            className="rounded bg-ochre-container px-1.5 py-0.5 text-[11px] text-ochre-ink"
          >
            {deferredReason
              ? `Update queued (${deferredReason})`
              : 'Preparing update…'}
          </span>
        )}
      </div>

      {/* Auto-generated typed settings controls from manifest.settings (no model call) */}
      {isCustomized &&
        !sessionRecoveryActive &&
        settingsSchema.length > 0 &&
        onSettingChange && (
          <div
            data-slot="customize-inline-settings"
            className="flex flex-wrap items-center gap-1.5"
          >
            {settingsSchema.map((spec) => {
              const inputId = `${barId}-setting-${spec.name}`
              const currentValue =
                settingsValues[spec.name] ?? spec.default ?? ''
              if (spec.kind === 'boolean') {
                return (
                  <label
                    key={spec.name}
                    htmlFor={inputId}
                    className="flex items-center gap-1 text-[11px] text-ink"
                  >
                    <input
                      id={inputId}
                      type="checkbox"
                      checked={Boolean(currentValue)}
                      onChange={(e) =>
                        onSettingChange(spec.name, e.target.checked)
                      }
                      className="focus-visible:outline-2 focus-visible:outline-focus"
                    />
                    {spec.label}
                  </label>
                )
              }
              return (
                <label
                  key={spec.name}
                  htmlFor={inputId}
                  className="flex items-center gap-1 text-[11px] text-ink-muted"
                >
                  <span>{spec.label}</span>
                  <input
                    id={inputId}
                    data-setting-name={spec.name}
                    type={spec.kind === 'number' ? 'number' : 'text'}
                    value={String(currentValue ?? '')}
                    onChange={(e) =>
                      onSettingChange(
                        spec.name,
                        spec.kind === 'number'
                          ? Number(e.target.value)
                          : e.target.value,
                      )
                    }
                    className="h-6 w-28 rounded border border-separator bg-sheet px-1.5 text-[11px] text-ink outline-none focus-visible:outline-2 focus-visible:outline-focus"
                  />
                </label>
              )
            })}
          </div>
        )}

      <div className="ms-auto flex flex-wrap items-center gap-1">
        {isCustomized && !sessionRecoveryActive && onExtractAsBlock && (
          <Button
            type="button"
            variant="outline"
            size="xs"
            data-slot="customize-extract-block-btn"
            aria-label="Extract as block"
            onClick={onExtractAsBlock}
            className="focus-visible:outline-2 focus-visible:outline-focus"
          >
            <Blocks aria-hidden="true" className="size-3" />
            Extract as block
          </Button>
        )}

        <Button
          type="button"
          variant="outline"
          size="xs"
          data-slot="customize-this-view-btn"
          aria-label="Customize this view"
          onClick={onOpenCustomize}
          className="focus-visible:outline-2 focus-visible:outline-focus"
        >
          <Sparkles aria-hidden="true" className="size-3" />
          Customize this view
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="xs"
          data-slot="customize-recovery-toggle"
          aria-expanded={recoveryOpen}
          aria-controls={`${barId}-recovery`}
          onClick={() => setRecoveryOpen((v) => !v)}
          className="focus-visible:outline-2 focus-visible:outline-focus"
        >
          <ShieldAlert aria-hidden="true" className="size-3" />
          Recovery
        </Button>
      </div>

      {/* Always-reachable keyboard Recovery panel outside guest iframe (V1-17, BS-011) */}
      {(recoveryOpen || sessionRecoveryActive) && (
        <div
          id={`${barId}-recovery`}
          data-slot="customize-recovery-actions"
          role="group"
          aria-label="Host recovery actions"
          className="flex w-full flex-wrap items-center gap-1 border-t border-separator/70 pt-1"
        >
          <Button
            type="button"
            variant="outline"
            size="xs"
            data-slot="recovery-use-original"
            onClick={onUseOriginal}
          >
            <RotateCcw aria-hidden="true" className="size-3" />
            Use original
          </Button>
          <Button
            type="button"
            variant="outline"
            size="xs"
            data-slot="recovery-inherit"
            onClick={onInherit}
          >
            <SlidersHorizontal aria-hidden="true" className="size-3" />
            Inherit
          </Button>
          <Button
            type="button"
            variant="outline"
            size="xs"
            data-slot="recovery-undo"
            disabled={!hasUndoDelta}
            onClick={onUndo}
          >
            <Undo2 aria-hidden="true" className="size-3" />
            Undo
          </Button>
          {!sessionRecoveryActive ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              data-slot="recovery-recover-session"
              onClick={onRecoverSession}
            >
              <ShieldAlert aria-hidden="true" className="size-3" />
              Recover session
            </Button>
          ) : (
            onExitRecovery && (
              <Button
                type="button"
                variant="outline"
                size="xs"
                data-slot="recovery-exit-session"
                onClick={onExitRecovery}
              >
                Resume customized view
              </Button>
            )
          )}
        </div>
      )}

      {whyOpen && (
        <div
          id={`${barId}-why`}
          data-slot="customize-why-panel"
          role="region"
          aria-label="Why this version"
          className="w-full rounded border border-separator bg-sheet px-2 py-1.5 text-[11px] text-ink"
        >
          <p className="font-medium">{winningSummary}</p>
          {resolution?.desired && (
            <p className="text-ink-muted">
              Desired: {resolution.desired.variant}@
              {resolution.desired.revision}
            </p>
          )}
          <p className="text-ink-muted">
            Effective: {activeModuleId} (
            {resolution?.effective.artifactDigest ?? 'shipped'})
          </p>
          {resolution && resolution.fallbacks.length > 0 && (
            <p className="text-ochre-ink">
              Fallbacks: {resolution.fallbacks.map((f) => f.kind).join(', ')}
            </p>
          )}
        </div>
      )}

      {/* Accessible live status region (motion-reduce safe) */}
      {statusMessage && (
        <p
          role="status"
          aria-live="polite"
          data-slot="customize-status-message"
          className="w-full text-[11px] text-ink-muted"
        >
          {statusMessage}
        </p>
      )}
    </div>
  )
}
