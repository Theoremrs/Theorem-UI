// SOURCING: ui/dialog (Base UI), coss checkbox and switch, ui/button and ui/input, zustand persist for the one setting (as notes-tools keeps its closed tools), lib/theorem/notes-index/publish for the routes. Capacities' share dialog: a link per object, the objects it references listed so each can be included or trimmed.
import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { Icon } from '@/components/icons'
import { Checkbox } from '@/components/coss/checkbox'
import { Switch } from '@/components/coss/switch'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { VisibleText } from '@/components/ui/visible-text'
import { describeError } from '@/lib/theorem/client'
import { visibleText } from '@/lib/theorem/visible-text'
import {
  createShare,
  revokeShare,
  shareReferences,
  updateShare,
} from '@/lib/theorem/notes-index/publish'
import type {
  Share,
  ShareObject,
  ShareReference,
} from '@/lib/theorem/notes-index/publish'

/** Whether a new share includes what its objects link to, until the person trims it. */
export const useShareSettings = create<{
  includeReferences: boolean
  setIncludeReferences: (on: boolean) => void
}>()(
  persist(
    (set) => ({
      includeReferences: true,
      setIncludeReferences: (includeReferences) => set({ includeReferences }),
    }),
    { name: 'theorem-ui:share-settings' },
  ),
)

const absolute = (url: string) => new URL(url, window.location.origin).href

/**
 * Shares `objects` read-only. The link is made when the person asks for it;
 * what the objects reference is then listed so each can be included or trimmed.
 */
export function ShareDialog({
  objects,
  open,
  onOpenChange,
}: {
  objects: readonly ShareObject[]
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const includeByDefault = useShareSettings((s) => s.includeReferences)
  const setIncludeByDefault = useShareSettings((s) => s.setIncludeReferences)
  const [share, setShare] = useState<Share>()
  const [references, setReferences] = useState<ShareReference[]>([])
  const [included, setIncluded] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [copied, setCopied] = useState(false)
  // The share the dialog holds, for the calls that run after an await.
  const current = useRef<Share>(undefined)
  const ids = objects.map((o) => o.entryId)

  const run = useCallback(async (work: () => Promise<void>) => {
    setBusy(true)
    setError(undefined)
    try {
      await work()
    } catch (failure) {
      setError(describeError(failure))
    } finally {
      setBusy(false)
    }
  }, [])

  /** Makes the share carry exactly `next`: the first call makes it, a later one changes it and keeps its link. */
  const apply = async (next: ReadonlySet<string>) => {
    const before = current.current
    const made = before
      ? await updateShare(before.shareId, { include: [...next] })
      : await createShare(ids, [...next])
    current.current = made
    setShare(made)
    setIncluded(next)
  }

  const startShare = () =>
    run(async () => {
      await apply(new Set())
      const found = await shareReferences(current.current!.shareId)
      setReferences(found)
      if (includeByDefault && found.length)
        await apply(new Set(found.map((r) => r.entryId)))
    })

  const toggle = (entryId: string, on: boolean) =>
    run(() => {
      const next = new Set(included)
      if (on) next.add(entryId)
      else next.delete(entryId)
      return apply(next)
    })

  const revoke = () =>
    run(async () => {
      if (!current.current) return
      await revokeShare(current.current.shareId)
      current.current = undefined
      setShare(undefined)
      setReferences([])
      setIncluded(new Set())
    })

  const copy = async () => {
    if (!share) return
    await navigator.clipboard.writeText(absolute(share.url))
    setCopied(true)
  }
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1600)
    return () => clearTimeout(timer)
  }, [copied])

  const titleLabel = objects.map((o) => visibleText(o.title)).join(', ')

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-label={`Share ${titleLabel}`}>
        <DialogHeader>
          <DialogTitle className="min-w-0 break-words whitespace-pre-wrap">
            {objects.map((o, index) => (
              <Fragment key={o.entryId}>
                {index > 0 ? ', ' : null}
                <VisibleText text={o.title} />
              </Fragment>
            ))}
          </DialogTitle>
        </DialogHeader>

        {share ? (
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-2">
              <Input
                readOnly
                aria-label="Share link"
                value={absolute(share.url)}
                onFocus={(event) => event.currentTarget.select()}
              />
              <Button
                variant="outline"
                size="icon"
                aria-label={copied ? 'Copied' : 'Copy link'}
                onClick={() => void copy()}
              >
                {copied ? <Icon.Copied /> : <Icon.Copy />}
              </Button>
            </div>
            {references.length > 0 && (
              <ul
                aria-label="Linked from here"
                className="flex max-h-56 flex-col gap-1.5 overflow-y-auto"
              >
                {references.map((reference) => (
                  <li key={reference.entryId}>
                    <label className="flex items-start gap-2 text-sm">
                      <Checkbox
                        checked={included.has(reference.entryId)}
                        disabled={busy}
                        onCheckedChange={(on) =>
                          void toggle(reference.entryId, on)
                        }
                      />
                      <span className="min-w-0 break-words whitespace-pre-wrap">
                        <VisibleText text={reference.title} />
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex justify-end">
              <Button
                variant="destructive"
                disabled={busy}
                onClick={() => void revoke()}
              >
                Revoke
              </Button>
            </div>
          </div>
        ) : (
          <Button disabled={busy} onClick={() => void startShare()}>
            Create link
          </Button>
        )}

        <label className="flex items-center justify-between gap-2 text-sm">
          Include linked notes
          <Switch
            aria-label="Include linked notes in new shares"
            checked={includeByDefault}
            onCheckedChange={setIncludeByDefault}
          />
        </label>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </DialogContent>
    </Dialog>
  )
}
