// SOURCING: SPEC §2 / M14 transport disclosure and local-only no-silent-remote-fallback guard; reuses lib/machine/machine pairing status
import { Link } from '@tanstack/react-router'
import { AlertTriangle, Cloud, HardDrive, Laptop, ShieldCheck } from 'lucide-react'
import { Badge } from '@/components/coss/badge'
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
    label: 'Paired local device',
    detail: 'Read and analyze on your paired machine without uploading bytes.',
    Icon: Laptop,
  },
  {
    mode: 'local_only',
    label: 'This computer (local only)',
    detail: 'Read folders on the computer that runs Theorem.',
    Icon: HardDrive,
  },
  {
    mode: 'hosted_opt_in',
    label: 'Opt-in hosted ingestion',
    detail: 'Upload selected material to your owner-scoped Theorem workspace.',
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
    detail: 'Store permitted bytes or revisions in your hosted workspace.',
  },
  {
    key: 'allowCrossDeviceSync',
    label: 'Allow cross-device sync',
    detail: 'Replicate permitted records to your other signed-in devices.',
  },
  {
    key: 'allowRemoteModel',
    label: 'Allow remote model use',
    detail: 'Send permitted excerpts to a configured remote model for extraction.',
  },
  {
    key: 'allowTraining',
    label: 'Allow training',
    detail: 'Permit use for model training (off by default; never implied).',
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
    <div className="flex flex-col gap-3 rounded-lg border border-separator bg-raised p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-medium text-ink">
          <ShieldCheck aria-hidden className="size-3.5 text-ink-muted" />
          Storage & processing boundary
        </span>
        <Badge variant={pairing ? 'success' : 'secondary'} size="sm">
          {pairing ? `Paired: ${pairing.url}` : 'No paired device'}
        </Badge>
      </div>

      <div className="grid gap-2 sm:grid-cols-3">
        {TRANSPORT_OPTIONS.map((option) => {
          const active = mode === option.mode
          return (
            <button
              key={option.mode}
              type="button"
              aria-pressed={active}
              onClick={() => onModeChange(option.mode)}
              className={cn(
                'flex flex-col gap-1 rounded-md border p-2.5 text-start text-xs outline-none focus-visible:outline-2 focus-visible:outline-focus',
                active
                  ? 'border-focus bg-background'
                  : 'border-separator bg-background/60 hover:bg-hover',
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

      <dl className="grid gap-1.5 rounded-md border border-separator bg-background px-3 py-2 text-xs">
        <div>
          <dt className="inline font-medium text-ink">Where bytes live: </dt>
          <dd className="inline text-ink-muted">{guard.storageDisclosure}</dd>
        </div>
        <div>
          <dt className="inline font-medium text-ink">Where analysis runs: </dt>
          <dd className="inline text-ink-muted">{guard.analysisDisclosure}</dd>
        </div>
      </dl>

      {guard.blocked && guard.reason !== 'server_storage_permission_required' && (
        <div
          role="alert"
          className="flex flex-col gap-2 rounded-md border border-separator bg-background px-3 py-2.5 text-xs"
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
              Switch to explicit hosted opt-in
            </Button>
          </div>
        </div>
      )}

      <fieldset className="flex flex-col gap-2">
        <legend className="text-xs font-medium text-ink">
          Separate explicit permissions (all off unless you check them)
        </legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {PERMISSION_FLAGS.map((flag) => (
            <div
              key={flag.key}
              className="flex items-start gap-2 rounded-md border border-separator bg-background px-2.5 py-2 text-xs"
            >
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
