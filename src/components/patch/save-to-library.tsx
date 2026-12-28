// SOURCING: lucide-react (Bookmark), lib/patch/assets.setInLibrary. Adding a file to a
// canvas does not save it. This is the one place a person saves it, or takes it back out.
import { Bookmark } from 'lucide-react'
import { useState } from 'react'
import {
  isStoredAsset,
  setInLibrary,
  useSavedAssets,
} from '@/lib/patch/assets'
import type { Item } from '@/lib/patch/types'
import { cn } from '@/lib/utils'

export function SaveToLibrary({ item }: { item: Item }) {
  const uri = item.body.at === 'ref' ? item.body.uri : ''
  const saved = useSavedAssets((state) => state.saved[uri] === true)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string>()
  if (!isStoredAsset(uri)) return null
  const label = problem
    ? problem
    : saved
      ? 'Saved to your library. Click to take it out.'
      : 'Save to your library'
  return (
    <button
      type="button"
      aria-label={saved ? 'Take out of your library' : 'Save to your library'}
      aria-pressed={saved}
      title={label}
      disabled={busy}
      onClick={() => {
        setBusy(true)
        setProblem(undefined)
        setInLibrary(uri, !saved)
          .catch((error: unknown) =>
            setProblem(
              error instanceof Error ? error.message : 'Could not save this',
            ),
          )
          .finally(() => setBusy(false))
      }}
      className={cn(
        'nodrag absolute start-1 top-1 z-10 size-5 items-center justify-center rounded border border-separator bg-raised/90 text-ink-muted hover:text-ink focus-visible:flex',
        saved || problem ? 'flex' : 'hidden group-hover/item:flex',
        problem && 'text-destructive',
      )}
    >
      <Bookmark
        aria-hidden="true"
        className="size-3"
        fill={saved ? 'currentColor' : 'none'}
      />
    </button>
  )
}
