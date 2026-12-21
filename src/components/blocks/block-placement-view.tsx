// SOURCING: Mounted React view for a first-class `BlockPlacementRecord` bound
// to a live `BlockInstanceRecord` (`BS-012`, `BS-014`).
// Two placements (`P_I1`, `P_I2`) mounting the same `instanceId` (`I`) subscribe
// to the single shared instance, stay synchronously in agreement on settings
// and invoked results, invoke `I`'s owner exactly once per event, and remain
// completely isolated from any independent instance (`J`). Removing/unmounting
// one placement detaches only its own subscriptions without touching `I`.
import { useEffect, useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import type { BlockReuseCatalog, InvocationReceipt } from '@/lib/blocks/reuse/catalog'
import type {
  BlockDefinitionRevision,
  BlockInstanceRecord,
  BlockPlacementRecord,
} from '@/lib/blocks/reuse/types'

export interface BlockPlacementViewProps {
  readonly catalog: BlockReuseCatalog
  readonly placementId: string
  /** Optional live input payload passed when an exposed operation button (e.g. `refresh`) is invoked. */
  readonly operationInput?: unknown
  /** Optional renderer for a filled optional slot child (`filledSlots[slotId]`). */
  readonly renderSlotChild?: (
    slotId: string,
    childInstanceId: string,
  ) => React.ReactNode
  /** Optional callback fired whenever an invocation completes through this placement. */
  readonly onInvocation?: (receipt: InvocationReceipt) => void
}

interface PlacementSnapshot {
  readonly placement: BlockPlacementRecord | undefined
  readonly instance: BlockInstanceRecord | undefined
  readonly revision: BlockDefinitionRevision | undefined
  readonly effectiveSettings: Record<string, unknown>
}

function readSnapshot(
  catalog: BlockReuseCatalog,
  placementId: string,
): PlacementSnapshot {
  const placement = catalog.getPlacement(placementId)
  if (!placement) {
    return {
      placement: undefined,
      instance: undefined,
      revision: undefined,
      effectiveSettings: {},
    }
  }
  const instance = catalog.getInstance(placement.instanceId)
  if (!instance) {
    return {
      placement,
      instance: undefined,
      revision: undefined,
      effectiveSettings: {},
    }
  }
  const revision = catalog.resolveEffectiveRevision(instance)
  const effectiveSettings = catalog.getEffectiveSettings(instance.instanceId)
  return { placement, instance, revision, effectiveSettings }
}

export function BlockPlacementView({
  catalog,
  placementId,
  operationInput,
  renderSlotChild,
  onInvocation,
}: BlockPlacementViewProps) {
  const controlPrefix = useId()
  const [snap, setSnap] = useState<PlacementSnapshot>(() =>
    readSnapshot(catalog, placementId),
  )
  const [busyOp, setBusyOp] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const refresh = () => {
      setSnap(readSnapshot(catalog, placementId))
    }
    refresh()
    const unsubPlacement = catalog.subscribePlacement(placementId, refresh)
    return () => {
      unsubPlacement()
    }
  }, [catalog, placementId])

  if (!snap.placement || !snap.instance || !snap.revision) {
    return (
      <section
        data-slot="block-placement-missing"
        data-placement-id={placementId}
        className="rounded border border-separator bg-sheet p-3 text-xs text-ink-muted"
      >
        Placement <code className="font-mono">{placementId}</code> is no longer mounted.
      </section>
    )
  }

  const { placement, instance, revision, effectiveSettings } = snap
  if (placement.hidden) return null

  const stateObj =
    instance.stateSnapshot && typeof instance.stateSnapshot === 'object'
      ? (instance.stateSnapshot as Record<string, unknown>)
      : {}

  const handleSettingChange = (name: string, value: unknown) => {
    setError(null)
    try {
      catalog.setInstanceSettings(instance.instanceId, { [name]: value })
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const handleInvoke = async (operationName: string) => {
    setBusyOp(operationName)
    setError(null)
    try {
      const receipt = await catalog.invokeInstanceOperation(
        instance.instanceId,
        operationName,
        operationInput,
        { placementId: placement.placementId },
      )
      onInvocation?.(receipt)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyOp(null)
    }
  }

  const remappedIds = Object.values(instance.memberInstances).map(
    (m) => m.remappedId,
  )

  return (
    <section
      data-slot="block-placement-view"
      data-placement-id={placement.placementId}
      data-instance-id={instance.instanceId}
      data-parent-id={placement.parentId}
      data-slot-id={placement.slotId}
      data-definition-id={revision.definitionId}
      data-revision-id={revision.revisionId}
      aria-label={`Block placement ${placement.placementId} for instance ${instance.instanceId}`}
      className="flex flex-col gap-2 rounded-md border border-separator bg-sheet p-3 text-xs text-ink"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-separator pb-1.5">
        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
          <span data-slot="placement-badge" className="rounded bg-raised px-1.5 py-0.5">
            {placement.placementId} ({placement.parentId}/{placement.slotId})
          </span>
          <span data-slot="instance-badge" className="rounded bg-accent px-1.5 py-0.5">
            {instance.instanceId} · {revision.definitionId}@{revision.revisionId}
          </span>
        </div>
        <span data-slot="invocation-count" className="font-mono text-[11px] text-ink-muted">
          invocations: {instance.invocationCount}
        </span>
      </header>

      {/* Typed settings controls bound to shared BlockInstanceRecord */}
      {revision.settingsSchema.length > 0 && (
        <div
          data-slot="placement-settings"
          className="flex flex-wrap items-center gap-2"
        >
          {revision.settingsSchema.map((spec) => {
            const inputId = `${controlPrefix}-${placement.placementId}-${spec.name}`
            const value = effectiveSettings[spec.name] ?? spec.default ?? ''
            if (spec.kind === 'boolean') {
              return (
                <label
                  key={spec.name}
                  htmlFor={inputId}
                  className="flex items-center gap-1 text-[11px]"
                >
                  <input
                    id={inputId}
                    data-setting-name={spec.name}
                    type="checkbox"
                    checked={Boolean(value)}
                    onChange={(e) =>
                      handleSettingChange(spec.name, e.target.checked)
                    }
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
                  value={String(value ?? '')}
                  onChange={(e) =>
                    handleSettingChange(
                      spec.name,
                      spec.kind === 'number'
                        ? Number(e.target.value)
                        : e.target.value,
                    )
                  }
                  className="h-6 w-32 rounded border border-separator bg-raised px-1.5 text-[11px] text-ink outline-none focus-visible:outline-2 focus-visible:outline-focus"
                />
              </label>
            )
          })}
        </div>
      )}

      {/* Exposed block operations */}
      {revision.operations.length > 0 && (
        <div data-slot="placement-operations" className="flex flex-wrap gap-1.5">
          {revision.operations.map((op) => (
            <Button
              key={op.name}
              type="button"
              variant="outline"
              size="xs"
              disabled={busyOp !== null}
              data-operation-name={op.name}
              onClick={() => void handleInvoke(op.name)}
            >
              {busyOp === op.name ? `${op.name}…` : op.name}
            </Button>
          ))}
        </div>
      )}

      {/* Live state output */}
      <div
        data-slot="placement-output"
        className="rounded border border-separator bg-raised/50 p-2 font-mono text-[11px]"
      >
        {stateObj.lastOutput !== undefined && stateObj.lastOutput !== null
          ? JSON.stringify(stateObj.lastOutput)
          : 'No output yet'}
      </div>

      {/* Remapped member identities */}
      {remappedIds.length > 0 && (
        <div
          data-slot="placement-members"
          className="font-mono text-[10px] text-ink-muted"
        >
          members: {remappedIds.join(', ')}
        </div>
      )}

      {/* Filled optional slots */}
      {revision.slotsSchema.length > 0 && (
        <div data-slot="placement-slots" className="flex flex-col gap-1">
          {revision.slotsSchema.map((slot) => {
            const filled = instance.filledSlots[slot.slotId]
            if (!filled) return null
            return (
              <div
                key={slot.slotId}
                data-slot="placement-filled-slot"
                data-filled-slot-id={slot.slotId}
                data-child-instance-id={filled.childInstanceId}
                className="rounded border border-separator bg-raised px-2 py-1 text-[11px]"
              >
                {renderSlotChild
                  ? renderSlotChild(slot.slotId, filled.childInstanceId)
                  : `slot:${slot.slotId} -> ${filled.childInstanceId}`}
              </div>
            )
          })}
        </div>
      )}

      {error && (
        <p role="alert" data-slot="placement-error" className="text-error-ink">
          {error}
        </p>
      )}
    </section>
  )
}
