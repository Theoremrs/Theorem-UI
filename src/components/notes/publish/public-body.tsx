// SOURCING: @tailwindcss/typography through the prose-theorem utility (styles.css) for the rendered page; the HTML is what Theorem rendered from the person's own Markdown, shown as written. lib/theorem/notes-index/publish.readerHtml decides each link: a published target is a link, an unpublished one is its text.
import { useEffect, useMemo, useState } from 'react'
import type { MouseEvent } from 'react'
import { readerHtml } from '@/lib/theorem/notes-index/publish'
import type { PublicPage } from '@/lib/theorem/notes-index/publish'

/** A public page as it loads: the page, or what went wrong. */
export type Loaded =
  | { state: 'loading' }
  | { state: 'ready'; page: PublicPage }
  | { state: 'missing' }
  | { state: 'failed' }

/** Loads one public page again whenever `key` changes. */
export function usePublicPage(
  key: string,
  load: () => Promise<PublicPage>,
): Loaded {
  const [loaded, setLoaded] = useState<{ key: string; result: Loaded }>()
  useEffect(() => {
    let current = true
    load().then(
      (page) => current && setLoaded({ key, result: { state: 'ready', page } }),
      (error: { statusCode?: number }) =>
        current &&
        setLoaded({
          key,
          result: { state: error.statusCode === 404 ? 'missing' : 'failed' },
        }),
    )
    return () => {
      current = false
    }
    // `load` is a closure over `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return loaded?.key === key ? loaded.result : { state: 'loading' }
}

/** The page's title and body. `where` is the address a published link opens at; `onOpen` follows one. */
export function PublicBody({
  page,
  where,
  onOpen,
}: {
  page: PublicPage
  where: (href: string) => string
  onOpen: (address: string) => void
}) {
  const html = useMemo(() => readerHtml(page, where), [page, where])
  const follow = (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0)
      return
    const anchor = (event.target as Element).closest('a[data-published-link]')
    if (!anchor) return
    event.preventDefault()
    onOpen(anchor.getAttribute('href') ?? '')
  }
  return (
    <article className="prose prose-theorem max-w-none">
      <h1>{page.title}</h1>
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions */}
      <div onClick={follow} dangerouslySetInnerHTML={{ __html: html }} />
    </article>
  )
}

/** What shows when a public page cannot. */
export function PublicStatus({ state }: { state: Loaded['state'] }) {
  if (state === 'ready') return null
  return (
    <p className="text-sm text-muted-foreground" role="status">
      {state === 'loading'
        ? 'Loading'
        : state === 'missing'
          ? 'Nothing here'
          : 'This page could not be loaded'}
    </p>
  )
}
