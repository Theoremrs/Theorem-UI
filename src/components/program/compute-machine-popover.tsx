// GPU / Compute Machine status pill & inline connect popover for the Spaces workbench.
// Uses the exact canonical `/api/chat/v1/machines` owner (`src/lib/theorem/machines.ts`)
// shared with Settings → API keys → Machines (zero parallel storage).
import { Popover } from '@base-ui/react/popover'
import { Link } from '@tanstack/react-router'
import { Cpu, ExternalLink, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Icon } from '@/components/icons'
import { Input } from '@/components/coss/input'
import { Button } from '@/components/ui/button'
import { formatDisplayLabel } from '@/lib/program/parameters'
import { describeError } from '@/lib/theorem/client'
import { useMachineMutations, useMachines } from '@/lib/theorem/machines'
import { cn } from '@/lib/utils'

function isMachineHealthy(status: string): boolean {
  const s = status.toLowerCase()
  return s === 'ready' || s === 'online' || s === 'healthy' || s === 'ok'
}

export function ComputeMachinePopover({
  variant = 'pill',
  highlightWhenEmpty = false,
}: {
  /** `sidebar` is the compact one at the sidebar's foot; its panel opens upward. */
  variant?: 'pill' | 'sidebar'
  /** Subtle attention cue when the open canvas contains 3D/spatial GPU operators. */
  highlightWhenEmpty?: boolean
}) {
  const machines = useMachines()
  const { add, remove } = useMachineMutations()
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [token, setToken] = useState('')
  const [formError, setFormError] = useState<string | null>(null)

  const list = machines.data ?? []
  const readyCount = list.filter((m) => isMachineHealthy(m.status)).length
  const primary = list[0]
  const hasMachines = list.length > 0

  async function handleAdd(event: React.FormEvent) {
    event.preventDefault()
    const trimmedUrl = url.trim()
    if (!trimmedUrl) {
      setFormError('Enter a machine URL (for example, your RunPod worker URL).')
      return
    }
    setFormError(null)
    try {
      await add.mutateAsync({
        name: name.trim() || undefined,
        url: trimmedUrl,
        token: token.trim() || undefined,
      })
      setName('')
      setUrl('')
      setToken('')
      setAdding(false)
    } catch (err) {
      setFormError(describeError(err))
    }
  }

  return (
    <Popover.Root>
      <Popover.Trigger
        render={
          variant === 'sidebar' ? (
            <button
              type="button"
              data-slot="spaces-gpu-trigger"
              aria-label={
                hasMachines
                  ? `GPU machines: ${readyCount} of ${list.length} ready`
                  : 'Connect a GPU machine'
              }
              className="flex h-6 max-w-36 min-w-0 items-center gap-1 rounded-md border border-separator/70 px-1.5 text-left text-[10px] text-ink-muted transition-colors hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-focus data-popup-open:bg-hover data-popup-open:text-ink pointer-coarse:h-11"
            />
          ) : (
            <button
              type="button"
              data-slot="workbench-gpu-pill"
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium backdrop-blur-md transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
                hasMachines
                  ? 'border-separator bg-raised/90 text-ink hover:bg-hover'
                  : highlightWhenEmpty
                    ? 'border-amber-500/50 bg-raised/90 text-ink hover:bg-hover'
                    : 'border-separator/80 bg-raised/85 text-ink-muted hover:bg-hover hover:text-ink',
              )}
            />
          )
        }
      >
        <span
          aria-hidden="true"
          className={cn(
            'shrink-0 rounded-full',
            variant === 'sidebar' ? 'size-1.5' : 'size-2',
            readyCount > 0
              ? 'bg-emerald-400'
              : hasMachines
                ? 'bg-amber-400'
                : 'bg-ink-faint/60',
          )}
        />
        <Cpu
          aria-hidden="true"
          className={cn(
            'shrink-0 text-ink-muted',
            variant === 'sidebar' ? 'size-3' : 'size-3.5',
          )}
          // In the sidebar's foot it is drawn with the line of the marks beside it.
          strokeWidth={variant === 'sidebar' ? 1.15 : undefined}
        />
        <span className="min-w-0 flex-1 truncate">
          {variant === 'sidebar'
            ? 'GPU'
            : hasMachines
              ? list.length === 1
                ? primary!.name
                : `${list.length} GPU machines`
              : 'Connect GPU'}
        </span>
        {variant === 'sidebar' && hasMachines && (
          <span className="shrink-0 text-[11px] text-ink-faint tabular-nums">
            {readyCount}/{list.length}
          </span>
        )}
      </Popover.Trigger>

      <Popover.Portal>
        <Popover.Positioner
          side={variant === 'sidebar' ? 'top' : 'bottom'}
          align="end"
          sideOffset={8}
          collisionPadding={10}
          className="z-50"
        >
          <Popover.Popup className="w-80 overflow-hidden rounded-xl border border-separator bg-raised text-ink shadow-xl">
            <div className="flex items-center justify-between gap-2 border-b border-separator px-3.5 py-2.5">
              <div className="flex items-center gap-2">
                <Cpu aria-hidden="true" className="size-4 text-ink-muted" />
                <span className="text-xs font-semibold text-ink">
                  Compute machines
                </span>
              </div>
              <Link
                to="/settings/keys"
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-ink-muted hover:bg-hover hover:text-ink"
              >
                API keys
                <ExternalLink aria-hidden="true" className="size-3" />
              </Link>
            </div>

            <div className="max-h-72 space-y-2.5 overflow-y-auto p-3 [overscroll-behavior:contain]">
              {machines.isPending && (
                <p className="text-xs text-ink-muted">Checking machines…</p>
              )}

              {machines.isError && (
                <p role="alert" className="text-xs text-destructive">
                  {describeError(machines.error)}
                </p>
              )}

              {remove.isError && (
                <p role="alert" className="text-xs text-destructive">
                  {describeError(remove.error)}
                </p>
              )}

              {!machines.isPending && list.length === 0 && !adding && (
                <div className="rounded-lg border border-dashed border-separator bg-sheet/60 p-3 text-xs text-ink-muted">
                  <p className="font-medium text-ink">
                    No GPU machine connected
                  </p>
                  <p className="mt-1 leading-relaxed">
                    Connect a RunPod or self-hosted GPU worker to run 3D rig
                    fusion and ControlNet nodes directly from Spaces.
                  </p>
                </div>
              )}

              {list.length > 0 && (
                <ul
                  className="space-y-2"
                  aria-label="Connected compute machines"
                >
                  {list.map((machine) => {
                    const healthy = isMachineHealthy(machine.status)
                    return (
                      <li
                        key={machine.id}
                        className="rounded-lg border border-separator/80 bg-sheet/70 p-2.5 text-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span
                                aria-hidden="true"
                                className={cn(
                                  'size-1.5 shrink-0 rounded-full',
                                  healthy ? 'bg-emerald-400' : 'bg-amber-400',
                                )}
                              />
                              <span className="truncate font-medium text-ink">
                                {machine.name}
                              </span>
                              <span className="shrink-0 text-[11px] text-ink-faint">
                                {formatDisplayLabel(machine.status)}
                              </span>
                            </div>
                            <p
                              className="mt-0.5 truncate font-mono text-[11px] text-ink-muted"
                              title={machine.url}
                            >
                              {machine.url}
                            </p>
                          </div>
                          <Button
                            type="button"
                            size="icon-xs"
                            variant="ghost"
                            aria-label={`Remove ${machine.name}`}
                            disabled={remove.isPending}
                            onClick={() => remove.mutate(machine.id)}
                            className="shrink-0 text-ink-faint hover:text-destructive"
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        </div>
                        {machine.capabilities.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1">
                            {machine.capabilities.map((cap) => (
                              <span
                                key={cap}
                                className="rounded border border-separator/70 bg-raised px-1.5 py-0.5 text-[10px] text-ink-muted"
                              >
                                {formatDisplayLabel(cap)}
                              </span>
                            ))}
                          </div>
                        )}
                        {machine.capabilities.length === 1 &&
                          machine.capabilities[0]?.toLowerCase() ===
                            'runpod' && (
                            <p className="mt-1.5 text-[11px] leading-snug text-ink-muted">
                              Account connected — add a spatial GPU worker URL
                              to run 3D pose &amp; ControlNet nodes.
                            </p>
                          )}
                      </li>
                    )
                  })}
                </ul>
              )}

              {adding ? (
                <form
                  onSubmit={(e) => void handleAdd(e)}
                  className="space-y-2 rounded-lg border border-separator bg-sheet/80 p-2.5 text-xs"
                >
                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-ink-muted">
                      Machine name
                    </span>
                    <Input
                      size="sm"
                      placeholder="e.g. RunPod H100"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-ink-muted">
                      Endpoint URL
                    </span>
                    <Input
                      size="sm"
                      type="url"
                      required
                      placeholder="https://…-8000.proxy.runpod.net"
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-ink-muted">
                      Bearer token (optional)
                    </span>
                    <Input
                      size="sm"
                      type="password"
                      placeholder="Sealed on server"
                      value={token}
                      onChange={(e) => setToken(e.target.value)}
                    />
                  </label>
                  {formError && (
                    <p role="alert" className="text-[11px] text-destructive">
                      {formError}
                    </p>
                  )}
                  <div className="flex items-center justify-end gap-1.5 pt-1">
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      onClick={() => {
                        setAdding(false)
                        setFormError(null)
                      }}
                    >
                      Cancel
                    </Button>
                    <Button type="submit" size="xs" disabled={add.isPending}>
                      {add.isPending ? 'Connecting…' : 'Connect'}
                    </Button>
                  </div>
                </form>
              ) : (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  className="w-full justify-center gap-1.5"
                  onClick={() => setAdding(true)}
                >
                  <Plus className="size-3.5" />
                  Add a machine
                </Button>
              )}
            </div>

            <div className="flex items-center justify-between border-t border-separator bg-sheet/40 px-3.5 py-2 text-[11px] text-ink-muted">
              <span>Probes /health for capabilities</span>
              <Popover.Close
                render={
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-ink-muted hover:bg-hover hover:text-ink"
                  />
                }
              >
                <Icon.Close className="size-3" />
                Close
              </Popover.Close>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
