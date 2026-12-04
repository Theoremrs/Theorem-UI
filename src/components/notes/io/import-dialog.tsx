// SOURCING: ui/dialog (Base UI Dialog), ui/button, coss segmented-control for the source, the foreign-import routes in lib/theorem/notes-index/io
import { Upload } from 'lucide-react'
import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { describeError } from '@/lib/theorem/client'
import {
  useApplyImport,
  usePlanImport,
  useUndoImport,
} from '@/lib/theorem/notes-index/io'
import type {
  ForeignPreset,
  ImportPlan,
  ImportReceipt,
} from '@/lib/theorem/notes-index/io'

const SOURCES: Array<{ preset: ForeignPreset; label: string }> = [
  { preset: 'obsidian', label: 'Obsidian vault' },
  { preset: 'capacities', label: 'Capacities export' },
]

const COUNTS: Array<[keyof ImportPlan['summary'], string]> = [
  ['notes', 'Notes'],
  ['folders', 'Folders'],
  ['attachments', 'Attachments'],
  ['canvases', 'Canvases'],
  ['bases', 'Bases'],
  ['properties', 'Properties'],
  ['unresolvedLinks', 'Unresolved links'],
]

/** The Import entry: pick a zip, review the plan, apply it, and undo it by its tag. */
export function ImportDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [preset, setPreset] = useState<ForeignPreset>('obsidian')
  const [plan, setPlan] = useState<ImportPlan>()
  const [receipt, setReceipt] = useState<ImportReceipt>()
  const [undone, setUndone] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const planning = usePlanImport()
  const applying = useApplyImport()
  const undoing = useUndoImport()
  const error = planning.error ?? applying.error ?? undoing.error
  const close = (next: boolean) => {
    onOpenChange(next)
    if (!next) {
      setPlan(undefined)
      setReceipt(undefined)
      setUndone(false)
      planning.reset()
      applying.reset()
      undoing.reset()
    }
  }
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Import</DialogTitle>
        </DialogHeader>
        {!plan && (
          <div className="flex flex-col gap-3">
            <div
              role="radiogroup"
              aria-label="Import from"
              className="flex gap-2"
            >
              {SOURCES.map((source) => (
                <Button
                  key={source.preset}
                  role="radio"
                  aria-checked={preset === source.preset}
                  variant={preset === source.preset ? 'secondary' : 'outline'}
                  size="sm"
                  onClick={() => setPreset(source.preset)}
                >
                  {source.label}
                </Button>
              ))}
            </div>
            <input
              ref={file}
              type="file"
              accept=".zip,application/zip"
              aria-label="Zip archive"
              className="sr-only"
              onChange={(event) => {
                const archive = event.target.files?.[0]
                if (archive)
                  planning.mutate({ archive, preset }, { onSuccess: setPlan })
              }}
            />
            <Button
              variant="outline"
              disabled={planning.isPending}
              onClick={() => file.current?.click()}
            >
              <Upload aria-hidden="true" />
              Choose zip
            </Button>
          </div>
        )}
        {plan && !receipt && (
          <div className="flex flex-col gap-3">
            <dl
              aria-label="Import plan"
              className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-1 text-sm"
            >
              {COUNTS.map(([key, label]) => (
                <div key={key} className="contents">
                  <dt className="text-ink-muted">{label}</dt>
                  <dd className="text-end tabular-nums">{plan.summary[key]}</dd>
                </div>
              ))}
            </dl>
            {plan.warnings.length > 0 && (
              <ul aria-label="Warnings" className="flex flex-col gap-1 text-xs">
                {plan.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        {receipt && (
          <p className="text-sm" role="status">
            {undone ? 'Import undone.' : 'Imported'}{' '}
            <code className="rounded bg-muted px-1">{receipt.tag}</code>
          </p>
        )}
        {error && (
          <p role="alert" className="text-xs text-error-ink">
            {describeError(error, 'document')}
          </p>
        )}
        <DialogFooter>
          {plan && !receipt && (
            <Button
              disabled={applying.isPending}
              onClick={() =>
                applying.mutate(plan.planId, { onSuccess: setReceipt })
              }
            >
              {applying.isPending ? 'Importing' : 'Import'}
            </Button>
          )}
          {receipt && !undone && (
            <Button
              variant="outline"
              disabled={undoing.isPending}
              onClick={() =>
                undoing.mutate(receipt.importId, {
                  onSuccess: () => setUndone(true),
                })
              }
            >
              Undo
            </Button>
          )}
          <Button variant="ghost" onClick={() => close(false)}>
            {receipt ? 'Done' : 'Cancel'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
