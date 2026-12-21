// SOURCING: ui/button (the two actions), the owner's reference of 2026-12-10 (a profile:
// a mark and a name with its state, a ruled strip of three figures, rows of a small
// mark, a label and a value ruled off with dashes, then the actions) and their note of
// the same day that it is a part of the sidebar, on the sidebar's own ground, not a card
// laid on it, with small actions. Markup after the card pattern: an article labelled by
// its heading, a description list for the figures, a footer for the actions.
import { cloneElement, useId, useState } from 'react'
import type { ComponentType, ReactElement, ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** How a state reads at a glance. The words carry the meaning; the dot only repeats it. */
export type ContextTone = 'quiet' | 'live' | 'good' | 'warn' | 'bad'

export type ContextState = { label: string; tone: ContextTone }

/** One figure in the strip: a number or a short word, over what it counts. */
export type ContextFact = { label: string; value: string | number }

/** A primary action. A header has at most two. */
export type ContextAction = {
  label: string
  onAct: () => void
  /** The one to reach for first is drawn filled; the other is an outline. */
  primary?: boolean
  disabled?: boolean
  /** Said on hover, and why when it is disabled. */
  title?: string
}

type Mark = ComponentType<{ className?: string }>

/** A stable row under the figures: somewhere to go, a switch, or a plain fact. */
export type ContextLink = {
  label: string
  Mark: Mark
  /** Written at the end of the row. */
  value?: string
  title?: string
} & (
  | {
      /** Where the row goes, as the element to draw it with (a router Link). */
      render: ReactElement<{ className?: string; children?: ReactNode }>
    }
  | {
      onAct: () => void
      /** Given for a switch: whether it is on. */
      pressed?: boolean
    }
  | object
)

/**
 * What the header shows: the resource open in the view beside the sidebar. It is the
 * same for as long as that resource is open, whatever is selected inside it.
 */
export type ContextModel = {
  /** What kind of thing this is, in one word: Canvas, Thread, Project, Space. */
  kind: string
  title: string
  /** Shown for a resource with no name yet. */
  untitled?: string
  mark: ReactNode
  /** Given when the name can be changed here. */
  rename?: (title: string) => void
  state?: ContextState
  /** One or two lines about it: a summary someone or something wrote. */
  note?: string
  facts?: ReadonlyArray<ContextFact>
  actions?: ReadonlyArray<ContextAction>
  links?: ReadonlyArray<ContextLink>
}

const DOT: Record<ContextTone, string> = {
  quiet: 'bg-ink-faint',
  live: 'bg-primary animate-pulse motion-reduce:animate-none',
  good: 'bg-emerald-500',
  warn: 'bg-amber-500',
  bad: 'bg-destructive',
}

const TITLE =
  'block w-full min-w-0 truncate text-md leading-tight font-semibold text-ink'

/** The name, as a field: it reads as the title until it is clicked into. */
function TitleField({
  kind,
  title,
  untitled,
  rename,
}: Pick<ContextModel, 'kind' | 'title' | 'untitled'> & {
  rename: (title: string) => void
}) {
  // While editing, the field holds its own draft; otherwise it shows the name.
  const [draft, setDraft] = useState<string>()
  const commit = () => {
    const typed = draft?.trim()
    if (typed && typed !== title) rename(typed)
    setDraft(undefined)
  }
  return (
    <input
      data-cdf-role="body"
      aria-label={`${kind} name`}
      value={draft ?? title}
      placeholder={untitled}
      onFocus={() => setDraft(title)}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        // Enter that confirms a composed character is not the end of the name.
        if (event.nativeEvent.isComposing || event.keyCode === 229) return
        if (event.key === 'Enter') {
          event.preventDefault()
          event.currentTarget.blur()
        } else if (event.key === 'Escape') {
          event.preventDefault()
          setDraft(title)
          // The draft is put back before the blur commits it.
          const field = event.currentTarget
          setTimeout(() => field.blur())
        }
      }}
      className={cn(
        TITLE,
        '-mx-1 w-[calc(100%+0.5rem)] rounded-sm bg-transparent px-1 outline-none placeholder:text-ink-faint hover:bg-hover/70 focus-visible:bg-sheet focus-visible:ring-1 focus-visible:ring-focus',
      )}
    />
  )
}

const ROW =
  'flex min-h-8 w-full min-w-0 items-center gap-2 rounded-sm px-0.5 text-start text-xs text-ink outline-none pointer-coarse:min-h-11'
const ROW_LIVE =
  'hover:bg-hover/70 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus'

function LinkRow({ link }: { link: ContextLink }) {
  const { Mark } = link
  const body = (
    <>
      <span
        aria-hidden="true"
        className="flex size-5 shrink-0 items-center justify-center rounded-sm border border-separator/80 bg-sheet/60 text-ink-muted"
      >
        <Mark className="size-3" />
      </span>
      <span className="min-w-0 flex-1 truncate">{link.label}</span>
      {link.value !== undefined && (
        <span
          data-slot="context-link-value"
          className="max-w-[50%] shrink-0 truncate text-ink-muted tabular-nums"
        >
          {link.value}
        </span>
      )}
    </>
  )
  if ('render' in link)
    return cloneElement(link.render, {
      className: cn(ROW, ROW_LIVE, link.render.props.className),
      children: body,
    })
  if ('onAct' in link)
    return (
      <button
        type="button"
        title={link.title}
        aria-pressed={link.pressed}
        onClick={link.onAct}
        className={cn(ROW, ROW_LIVE)}
      >
        {body}
      </button>
    )
  return (
    <div title={link.title} className={ROW}>
      {body}
    </div>
  )
}

/**
 * The resource open in the active view, at the head of the sidebar under its search: its mark,
 * name and state, up to three figures, a few stable rows, and at most two actions.
 */
export function ContextHeader({
  model,
  className,
}: {
  model: ContextModel
  className?: string
}) {
  const heading = useId()
  const facts = model.facts?.slice(0, 3) ?? []
  const actions = model.actions?.slice(0, 2) ?? []
  const links = model.links ?? []
  const shown = model.title || model.untitled || model.kind
  return (
    <article
      data-slot="context-header"
      data-kind={model.kind}
      aria-labelledby={model.rename ? undefined : heading}
      aria-label={model.rename ? `${model.kind}: ${shown}` : undefined}
      className={cn(
        // The sidebar's own ground: ruled off from the list under it, nothing more.
        'flex shrink-0 flex-col gap-2 border-b border-separator/70 px-3 pt-1 pb-2.5',
        className,
      )}
    >
      <header className="flex min-w-0 items-center gap-2">
        {/* The header is the thing that is open, so its mark wears its colours. */}
        <span
          aria-hidden="true"
          data-active=""
          className="flex size-9 shrink-0 items-center justify-center rounded-md border border-separator/80 bg-sheet/60"
        >
          {model.mark}
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-px">
          {model.rename ? (
            <TitleField
              kind={model.kind}
              title={model.title}
              untitled={model.untitled}
              rename={model.rename}
            />
          ) : (
            <h2 data-cdf-role="body" id={heading} title={shown} className={TITLE}>
              {shown}
            </h2>
          )}
          <p className="flex min-w-0 items-center gap-1.5 text-[11px] leading-4 text-ink-muted">
            <span className="shrink-0">{model.kind}</span>
            {model.state && (
              <span
                role="status"
                data-slot="context-state"
                data-tone={model.state.tone}
                className="inline-flex min-w-0 items-center gap-1 rounded-full border border-separator/80 px-1.5 text-[10.5px] leading-[15px] font-medium text-ink"
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'size-1.5 shrink-0 rounded-full',
                    DOT[model.state.tone],
                  )}
                />
                <span className="truncate">{model.state.label}</span>
              </span>
            )}
          </p>
        </div>
      </header>

      {model.note && (
        <p
          data-slot="context-note"
          title={model.note}
          className="line-clamp-2 text-[11.5px] leading-4 text-ink-muted"
        >
          {model.note}
        </p>
      )}

      {facts.length > 0 && (
        <dl
          className="grid divide-x divide-separator/80 rounded-md border border-separator/80"
          // Even columns, but never narrower than a label: a figure's name is not cut.
          style={{
            gridTemplateColumns: `repeat(${facts.length}, minmax(min-content, 1fr))`,
          }}
        >
          {facts.map((fact) => (
            // The figure is read first, so it is drawn first; its label names it.
            <div
              key={fact.label}
              className="flex flex-col-reverse items-center gap-px px-1 py-1.5"
            >
              <dt className="text-[10.5px] leading-[13px] whitespace-nowrap text-ink-muted">
                {fact.label}
              </dt>
              <dd className="text-[13px] leading-4 font-semibold whitespace-nowrap text-ink tabular-nums">
                {fact.value}
              </dd>
            </div>
          ))}
        </dl>
      )}

      {links.length > 0 && (
        <ul className="flex flex-col divide-y divide-dashed divide-separator/80">
          {links.map((link) => (
            <li key={link.label} className="py-px">
              <LinkRow link={link} />
            </li>
          ))}
        </ul>
      )}

      {actions.length > 0 && (
        <footer className="flex min-w-0 flex-wrap items-center gap-1.5">
          {actions.map((action) => (
            <Button
              key={action.label}
              type="button"
              variant={action.primary ? 'default' : 'outline'}
              disabled={action.disabled}
              title={action.title}
              onClick={action.onAct}
              // Small, as wide as their words: they are the header's, not the page's.
              size="xs"
              className="h-6 min-w-0 rounded-[5px] px-2 text-[11px] font-medium pointer-coarse:h-11 pointer-coarse:px-3"
            >
              <span className="truncate">{action.label}</span>
            </Button>
          ))}
        </footer>
      )}
    </article>
  )
}
