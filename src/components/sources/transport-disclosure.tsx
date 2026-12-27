// SOURCING: SPEC §2 / M14 transport disclosure and local-only no-silent-remote-fallback guard; reuses lib/machine/machine pairing status
import { Link } from '@tanstack/react-router'
import {
  AlertTriangle,
  Cloud,
  HardDrive,
  Laptop,
  ShieldCheck,
} from 'lucide-react'
import { Tag } from '@/components/crm/twenty/tag'
import { Checkbox } from '@/components/coss/checkbox'
import { Button } from '@/components/ui/button'
import type { ProcessingMode, SourceGrants } from '@/lib/theorem/memory'
import type { MachinePairing } from '@/lib/machine/machine'
import { cn } from '@/lib/utils'
import type { TransportGuardResult } from './model'

const TRANSPORT_OPTIONS: ReadonlyArray<{
  mode: ProcessingMode
  label: string
  detail: string
  Icon: typeof Laptop
}> = [
  {
    mode: 'paired_device',
    label: 'Paired computer',
    detail: 'Read on your paired computer. Nothing is uploaded.',
    Icon: Laptop,
  },
  {
    mode: 'local_only',
    label: 'Save on this computer',
    detail: 'Read folders on the computer that runs Theorem.',
    Icon: HardDrive,
  },
  {
    mode: 'hosted_opt_in',
    label: 'Upload to my workspace',
    detail: 'Upload what you pick to your workspace on the server.',
    Icon: Cloud,
  },
]

const PERMISSION_FLAGS: ReadonlyArray<{
  key: keyof Pick<
    SourceGrants,
    | 'allowServerStorage'
    | 'allowCrossDeviceSync'
    | 'allowRemoteModel'
    | 'allowTraining'
  >
  label: string
  detail: string
}> = [
  {
    key: 'allowServerStorage',
    label: 'Allow server storage',
    detail: 'Keep what you pick in your workspace on the server.',
  },
  {
    key: 'allowCrossDeviceSync',
    label: 'Allow cross-device sync',
    detail: 'Copy records to your other signed-in devices.',
  },
  {
    key: 'allowRemoteModel',
    label: 'Allow remote model use',
    detail:
      'Send excerpts to a model outside this server. Without this, this history is only used with a model on this computer, and chats on a cloud model will not see it.',
  },
  {
    key: 'allowTraining',
    label: 'Allow training',
    detail: 'Let it be used to train models.',
  },
]

export function TransportDisclosure({
  mode,
  onModeChange,
  pairing,
  grants,
  onGrantsChange,
  guard,
  onWaitForLocal,
}: {
  mode: ProcessingMode
  onModeChange: (mode: ProcessingMode) => void
  pairing: MachinePairing | undefined
  grants: SourceGrants
  onGrantsChange: (next: SourceGrants) => void
  guard: TransportGuardResult
  onWaitForLocal: () => void
}) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-medium text-ink">
          <ShieldCheck aria-hidden className="size-3.5 text-ink-muted" />
          Where should Theorem read these files?
        </span>
        <Tag tone={pairing ? 'teal' : 'neutral'}>
          {pairing ? `Paired: ${pairing.url}` : 'No paired device'}
        </Tag>
      </div>

      <div className="flex flex-col gap-1">
        {/* A paired computer is a choice only once there is one. */}
        {TRANSPORT_OPTIONS.filter(
          (option) => option.mode !== 'paired_device' || pairing,
        ).map((option) => {
          const active = mode === option.mode
          return (
            <button
              key={option.mode}
              type="button"
              aria-pressed={active}
              onClick={() => onModeChange(option.mode)}
              className={cn(
                'flex flex-col rounded-md px-2 py-1.5 text-start text-xs outline-none focus-visible:outline-2 focus-visible:outline-focus',
                active ? 'bg-selected' : 'hover:bg-hover',
              )}
            >
              <span className="flex items-center gap-1.5 font-medium text-ink">
                <option.Icon aria-hidden className="size-3.5 text-ink-muted" />
                {option.label}
              </span>
              <span className="leading-4 text-ink-muted">{option.detail}</span>
            </button>
          )
        })}
      </div>

      <dl className="flex flex-col gap-1 border-t border-separator pt-2 text-xs">
        <div>
          <dt className="inline font-medium text-ink">Kept: </dt>
          <dd className="inline text-ink-muted">{guard.storageDisclosure}</dd>
        </div>
        <div>
          <dt className="inline font-medium text-ink">Read by: </dt>
          <dd className="inline text-ink-muted">{guard.analysisDisclosure}</dd>
        </div>
      </dl>

      {guard.blocked &&
        guard.reason !== 'server_storage_permission_required' && (
          <div
            role="alert"
            className="flex flex-col gap-2 border-t border-separator pt-2 text-xs"
          >
            <p className="flex items-center gap-1.5 font-medium text-ochre-ink">
              <AlertTriangle aria-hidden className="size-3.5 shrink-0" />
              {guard.reason === 'paired_device_required'
                ? 'No local device is paired yet.'
                : 'This Theorem runs on a hosted server, so it cannot read files on your computer. Nothing is sent anywhere unless you choose to upload it.'}
            </p>
            <div className="flex flex-wrap gap-2">
              <Link
                to="/settings/connections"
                className="inline-flex h-7 items-center rounded-md border border-separator px-2.5 text-xs font-medium text-ink hover:bg-hover"
              >
                Pair a local device
              </Link>
              <Button size="xs" variant="outline" onClick={onWaitForLocal}>
                Wait for local processor
              </Button>
              <Button
                size="xs"
                variant="outline"
                onClick={() => onModeChange('hosted_opt_in')}
              >
                Upload to my workspace
              </Button>
            </div>
          </div>
        )}

      <fieldset className="flex flex-col gap-2">
        <legend className="text-xs font-medium text-ink">
          Also allow (all off unless you tick them)
        </legend>
        <div className="flex flex-col gap-1.5">
          {PERMISSION_FLAGS.map((flag) => (
            <div key={flag.key} className="flex items-start gap-2 text-xs">
              <Checkbox
                aria-label={flag.label}
                checked={grants[flag.key]}
                onCheckedChange={(checked) =>
                  onGrantsChange({ ...grants, [flag.key]: checked === true })
                }
              />
              <span className="flex flex-col gap-0.5">
                <span className="font-medium text-ink">{flag.label}</span>
                <span className="text-ink-muted">{flag.detail}</span>
              </span>
            </div>
          ))}
        </div>
      </fieldset>
    </div>
  )
}
