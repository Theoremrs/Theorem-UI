// SOURCING: the page's own parts (ObjectPage hands in its class button, title, properties and body) arranged by Tailwind grid and the repo's existing tokens (border-separator, bg-frame, text-ink-muted); the class's `theorem.notes` extension for the setting and the page-style store for one object's own choice; after Capacities' page layouts (docs.capacities.io/reference/page-layouts: Standard, Index card, Profile, Encyclopedia). NP-TYPE-05
import type { ReactNode } from 'react'
import type { FieldSpec, ObjectType } from '@/components/records/contract'
import { displayHint } from '@/components/records/model'
import type { CoverFit, PageLayout } from '@/lib/objects/classes'
import { cn } from '@/lib/utils'

export const PAGE_LAYOUT_OPTIONS: { value: PageLayout; label: string }[] = [
  { value: 'standard', label: 'Standard' },
  { value: 'index-card', label: 'Index card' },
  { value: 'profile', label: 'Profile' },
  { value: 'encyclopedia', label: 'Encyclopedia' },
]

const COVER_KEY = /^(cover|image|photo|picture|avatar|logo|headshot|portrait)/i
const IMAGE_URL = /^(https?:\/\/|\/|blob:|data:image\/)/i
const IMAGE_FILE = /\.(png|jpe?g|gif|webp|avif|svg)(\?|#|$)/i

/**
 * The picture an object stands for: its first property that holds an image
 * address, whether a class named it so (cover, photo, avatar...) or marked a
 * link property whose value is an image file.
 */
export function coverOf(
  type: Pick<ObjectType, 'extensions' | 'fields'>,
  values: Record<string, unknown>,
): string | undefined {
  for (const field of type.fields as readonly FieldSpec[]) {
    const value = values[field.key]
    if (typeof value !== 'string' || !IMAGE_URL.test(value)) continue
    if (
      COVER_KEY.test(field.key) ||
      value.startsWith('data:image/') ||
      (displayHint(type, field.key)?.display === 'url' &&
        IMAGE_FILE.test(value))
    )
      return value
  }
  return undefined
}

function Cover({
  src,
  fit,
  className,
}: {
  src: string
  fit: CoverFit
  className: string
}) {
  return (
    <img
      src={src}
      alt=""
      data-cover-fit={fit}
      className={cn(
        'shrink-0 bg-frame',
        fit === 'fill' ? 'object-cover' : 'object-contain',
        className,
      )}
    />
  )
}

export type PageParts = {
  /** The class's button above the title. */
  crumb: ReactNode
  title: ReactNode
  properties: ReactNode
  /** Everything under the properties: tasks, actions, the page itself. */
  body: ReactNode
  cover?: string
  coverFit: CoverFit
  /** The standard page's column width class. */
  widthClass: string
}

/** A page's parts arranged as `layout` says; every layout stacks on a narrow pane. */
export function PageFrame({
  layout,
  ...parts
}: PageParts & { layout: PageLayout }) {
  const { crumb, title, properties, body, cover, coverFit, widthClass } = parts
  switch (layout) {
    case 'index-card':
      return (
        <article
          data-page-layout="index-card"
          className="mx-auto flex w-full max-w-xl flex-col px-4 pt-10 pb-24 md:px-10"
        >
          <div className="flex flex-col gap-4 rounded-xl border border-separator bg-frame/40 p-5 shadow-xs">
            <header className="flex items-start gap-3">
              <div className="flex min-w-0 flex-1 flex-col gap-3">
                {crumb}
                {title}
              </div>
              {cover && (
                <Cover
                  src={cover}
                  fit={coverFit}
                  className="size-16 rounded-md"
                />
              )}
            </header>
            {properties}
            <div
              data-card-body
              className="flex max-h-[28rem] min-h-0 flex-col gap-4 overflow-y-auto"
            >
              {body}
            </div>
          </div>
        </article>
      )
    case 'profile':
      return (
        <article
          data-page-layout="profile"
          className="mx-auto grid w-full max-w-5xl grid-cols-1 gap-8 px-4 pt-10 pb-24 md:grid-cols-[16rem_minmax(0,1fr)] md:px-10"
        >
          <aside className="flex flex-col items-start gap-5">
            {cover && (
              <Cover
                src={cover}
                fit={coverFit}
                className="size-40 rounded-full"
              />
            )}
            {properties}
          </aside>
          <div className="flex min-w-0 flex-col gap-6">
            {crumb}
            {title}
            {body}
          </div>
        </article>
      )
    case 'encyclopedia':
      return (
        <article
          data-page-layout="encyclopedia"
          className="mx-auto grid w-full max-w-6xl grid-cols-1 gap-x-10 gap-y-6 px-4 pt-10 pb-24 md:grid-cols-[18rem_minmax(0,1fr)] md:px-10"
        >
          <header className="flex flex-col gap-4 md:col-span-2">
            {crumb}
            {title}
          </header>
          <aside className="flex flex-col gap-4 text-sm">
            {cover && (
              <Cover
                src={cover}
                fit={coverFit}
                className="aspect-4/3 w-full rounded-md"
              />
            )}
            {properties}
          </aside>
          <div className="flex max-w-3xl min-w-0 flex-col gap-6">{body}</div>
        </article>
      )
    default:
      return (
        <article
          data-page-layout="standard"
          className={cn(
            'mx-auto flex flex-col gap-6 px-10 pt-10 pb-24',
            widthClass,
          )}
        >
          {crumb}
          {title}
          {properties}
          {body}
        </article>
      )
  }
}
