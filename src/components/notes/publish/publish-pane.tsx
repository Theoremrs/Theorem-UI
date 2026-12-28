// SOURCING: ui/input, coss checkbox and switch, records/field-form's Segmented, ui/button; lib/theorem/notes-index/publish for the site routes and the vault tree. Obsidian Publish's flow (choose notes and folders, see what a publish would change, then publish exactly that) with its settings beside it.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Checkbox } from '@/components/coss/checkbox'
import { Switch } from '@/components/coss/switch'
import { Segmented } from '@/components/records/field-form'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAllowSettle } from '@/components/ui/use-allow-settle'
import { VisibleText } from '@/components/ui/visible-text'
import { describeError } from '@/lib/theorem/client'
import { visibleText } from '@/lib/theorem/visible-text'
import {
  EMPTY_SITE,
  getSite,
  notesTree,
  planPublication,
  publishPlan,
  putSite,
} from '@/lib/theorem/notes-index/publish'
import type {
  PlanPage,
  PublicationPlan,
  SiteSettings,
  TreeEntry,
} from '@/lib/theorem/notes-index/publish'

const depth = (path: string) => path.replace(/\/$/, '').split('/').length - 1
const name = (path: string) => path.replace(/\/$/, '').split('/').pop() ?? path
/** The entry a row stands for: a folder as `Folder/`, a note as its path. */
const entryOf = (row: TreeEntry) =>
  row.kind === 'directory' ? `${row.path.replace(/\/$/, '')}/` : row.path
const inside = (row: TreeEntry, entries: readonly string[]) =>
  entries.some(
    (entry) =>
      entry.endsWith('/') &&
      row.path.startsWith(entry) &&
      entry !== entryOf(row),
  )

function PlanList({ label, pages }: { label: string; pages: PlanPage[] }) {
  if (!pages.length) return null
  return (
    <section aria-label={label}>
      <h3 className="text-xs font-medium text-muted-foreground">
        {label} ({pages.length})
      </h3>
      <ul className="mt-1 flex flex-col gap-0.5 text-sm">
        {pages.map((page) => (
          <li
            key={page.path}
            className="min-w-0 break-words whitespace-pre-wrap"
          >
            <VisibleText text={page.title} />
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Stable fingerprint for a publication plan so the confirm wait restarts if the plan changes. */
export function publicationPlanFingerprint(
  plan: PublicationPlan | undefined,
): string {
  return plan
    ? JSON.stringify([plan.planId, plan.added, plan.changed, plan.removed])
    : ''
}

export function PublishPane({
  tree: loadTree = notesTree,
}: {
  /** Where the vault's folders and notes come from; the vault by default. */
  tree?: () => Promise<TreeEntry[]>
}) {
  const [saved, setSaved] = useState<SiteSettings>()
  const [site, setSite] = useState<SiteSettings>(EMPTY_SITE)
  const [tree, setTree] = useState<TreeEntry[]>([])
  const [plan, setPlan] = useState<PublicationPlan>()
  const [planSite, setPlanSite] = useState<{ slug: string; title: string }>()
  const [busy, setBusy] = useState(false)
  const [published, setPublished] = useState<{ slug: string; title: string }>()
  const [stalePlanNotice, setStalePlanNotice] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [reloadCount, setReloadCount] = useState(0)
  const [error, setError] = useState<string>()
  const editSeq = useRef(0)
  const saveSeq = useRef(0)
  const pendingEdits = useRef<Partial<SiteSettings>>({})
  const planOpen = useRef(false)
  const loadFailedRef = useRef(false)

  const setPlanState = (
    nextPlan: PublicationPlan | undefined,
    nextSite?: { slug: string; title: string },
  ) => {
    planOpen.current = nextPlan !== undefined
    setPlan(nextPlan)
    setPlanSite(nextPlan ? nextSite : undefined)
  }

  const applySaved = (next: SiteSettings, snapshot: Partial<SiteSettings>) => {
    saveSeq.current += 1
    setSaved(next)
    const remaining: Partial<SiteSettings> = {}
    for (const [k, v] of Object.entries(pendingEdits.current)) {
      const key = k as keyof SiteSettings
      if (!(key in snapshot) || !Object.is(v, snapshot[key])) {
        ;(remaining as Record<string, unknown>)[key] = v
      }
    }
    pendingEdits.current = remaining
    setSite(
      Object.keys(remaining).length > 0 ? { ...next, ...remaining } : next,
    )
  }

  useEffect(() => {
    let current = true
    const loadSaveSeq = saveSeq.current
    Promise.all([getSite(), loadTree()]).then(
      ([settings, rows]) => {
        if (!current) return
        if (loadFailedRef.current) {
          loadFailedRef.current = false
          setLoadFailed(false)
          setError(undefined)
        }
        setTree(rows)
        if (saveSeq.current !== loadSaveSeq) return
        editSeq.current += 1
        setSaved(settings)
        setSite(
          Object.keys(pendingEdits.current).length > 0
            ? { ...settings, ...pendingEdits.current }
            : settings,
        )
        if (planOpen.current) {
          setPlanState(undefined)
          setStalePlanNotice(true)
        }
      },
      (failure) => {
        if (!current) return
        loadFailedRef.current = true
        setLoadFailed(true)
        setError(describeError(failure))
      },
    )
    return () => {
      current = false
    }
  }, [loadTree, reloadCount])

  const dirty =
    saved !== undefined && JSON.stringify(site) !== JSON.stringify(saved)
  const notes = useMemo(() => tree.filter((r) => r.kind === 'file'), [tree])
  const edit = (change: Partial<SiteSettings>) => {
    editSeq.current += 1
    pendingEdits.current = { ...pendingEdits.current, ...change }
    setSite((s) => ({ ...s, ...change }))
    setPlanState(undefined)
    setPublished(undefined)
    setStalePlanNotice(false)
  }
  const toggle = (row: TreeEntry, on: boolean) => {
    const entry = entryOf(row)
    edit({
      entries: on
        ? [...site.entries, entry]
        : site.entries.filter((e) => e !== entry),
    })
  }

  const run = async (work: () => Promise<void>) => {
    setBusy(true)
    loadFailedRef.current = false
    setLoadFailed(false)
    setError(undefined)
    try {
      await work()
    } catch (failure) {
      setError(describeError(failure))
    } finally {
      setBusy(false)
    }
  }
  const save = () =>
    run(async () => {
      if (saved === undefined) return
      const snapshot = { ...pendingEdits.current }
      const next = await putSite(site)
      applySaved(next, snapshot)
    })
  /** Shows what publishing would change; nothing is published yet. */
  const review = () =>
    run(async () => {
      if (saved === undefined) return
      setStalePlanNotice(false)
      const startedSeq = editSeq.current
      let reviewedSite = site
      if (dirty) {
        const snapshot = { ...pendingEdits.current }
        const next = await putSite(site)
        applySaved(next, snapshot)
        if (editSeq.current !== startedSeq) {
          setPlanState(undefined)
          setStalePlanNotice(true)
          return
        }
        reviewedSite = next
      } else {
        const latest = await getSite()
        saveSeq.current += 1
        setSaved(latest)
        if (editSeq.current !== startedSeq) {
          setPlanState(undefined)
          setStalePlanNotice(true)
          return
        }
        pendingEdits.current = {}
        setSite(latest)
        reviewedSite = latest
      }
      const nextPlan = await planPublication()
      if (editSeq.current !== startedSeq) {
        setPlanState(undefined)
        setStalePlanNotice(true)
        return
      }
      setPlanState(nextPlan, {
        slug: reviewedSite.slug,
        title: reviewedSite.title,
      })
    })
  const publish = () =>
    run(async () => {
      if (!plan || !planSite) return
      const target = planSite
      await publishPlan(plan.planId)
      setPlanState(undefined)
      setPublished(target)
    })

  const changes = plan
    ? plan.added.length + plan.changed.length + plan.removed.length
    : 0
  const planFingerprint = publicationPlanFingerprint(plan)
  const { allowButtonProps } = useAllowSettle(
    Boolean(plan) && changes > 0 && !busy,
    planFingerprint,
  )
  const { onClick: guardPublishClick, ...guardPublishRest } = allowButtonProps(
    () => {},
    busy || changes === 0,
  )

  return (
    <div className="flex flex-col gap-4 p-3 text-sm">
      <div className="flex flex-col gap-2">
        <Input
          aria-label="Site title"
          placeholder="Title"
          value={site.title}
          onChange={(e) => edit({ title: e.target.value })}
        />
        <Input
          aria-label="Site slug"
          placeholder="slug"
          value={site.slug}
          onChange={(e) => edit({ slug: e.target.value })}
        />
        <select
          aria-label="Home note"
          className="h-8 rounded-lg border border-input bg-transparent px-2 text-sm"
          value={site.home}
          onChange={(e) => edit({ home: e.target.value })}
        >
          <option value="">Home note</option>
          {notes.map((row) => (
            <option key={row.path} value={row.path}>
              {visibleText(row.path)}
            </option>
          ))}
        </select>
      </div>

      <ul
        aria-label="Published folders and notes"
        className="flex max-h-64 flex-col gap-1 overflow-y-auto"
      >
        {tree.map((row) => {
          const covered = inside(row, site.entries)
          return (
            <li key={row.path} style={{ paddingLeft: depth(row.path) * 16 }}>
              <label className="flex items-start gap-2">
                <Checkbox
                  checked={covered || site.entries.includes(entryOf(row))}
                  disabled={covered}
                  onCheckedChange={(on) => toggle(row, on)}
                />
                <span className="min-w-0 break-words whitespace-pre-wrap">
                  <VisibleText text={name(row.path)} />
                </span>
              </label>
            </li>
          )
        })}
      </ul>

      <Segmented
        label="Navigation"
        value={site.navigation}
        options={[
          { value: 'folders', label: 'Folders' },
          { value: 'explicit', label: 'Explicit' },
        ]}
        onChange={(navigation) => edit({ navigation })}
      />
      <label className="flex items-center justify-between">
        Search
        <Switch
          aria-label="Search"
          checked={site.search}
          onCheckedChange={(search) => edit({ search })}
        />
      </label>
      <label className="flex items-center justify-between">
        Graph
        <Switch
          aria-label="Graph"
          checked={site.graph}
          onCheckedChange={(graph) => edit({ graph })}
        />
      </label>

      {plan && (
        <div aria-label="Publication plan" className="flex flex-col gap-3">
          <PlanList label="Added" pages={plan.added} />
          <PlanList label="Changed" pages={plan.changed} />
          <PlanList label="Removed" pages={plan.removed} />
          {changes === 0 && <p>Nothing has changed</p>}
        </div>
      )}
      {published && published.slug && (
        <a
          className="break-words text-link underline"
          href={`/site/${published.slug}`}
        >
          <VisibleText text={published.title || published.slug} />
        </a>
      )}
      {stalePlanNotice && (
        <p role="status" className="text-xs text-muted-foreground">
          Settings changed while preparing this review. Press Publish again to
          review the latest settings.
        </p>
      )}
      {error && (
        <div role="alert" className="flex items-center gap-2 text-destructive">
          <p className="min-w-0 flex-1 break-words">{error}</p>
          {loadFailed && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                loadFailedRef.current = false
                setLoadFailed(false)
                setError(undefined)
                setReloadCount((count) => count + 1)
              }}
            >
              Try again
            </Button>
          )}
        </div>
      )}

      <div className="flex gap-2">
        <Button
          variant="outline"
          disabled={busy || !dirty}
          onClick={() => void save()}
        >
          Save
        </Button>
        {plan ? (
          <>
            <Button
              {...guardPublishRest}
              onClick={(event) => {
                guardPublishClick(event)
                if (!event.defaultPrevented) void publish()
              }}
            >
              Publish {changes} {changes === 1 ? 'page' : 'pages'}
            </Button>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => setPlanState(undefined)}
            >
              Cancel
            </Button>
          </>
        ) : (
          <Button
            disabled={
              busy ||
              saved === undefined ||
              !site.slug ||
              site.entries.length === 0
            }
            onClick={() => void review()}
          >
            Publish
          </Button>
        )}
      </div>
    </div>
  )
}
