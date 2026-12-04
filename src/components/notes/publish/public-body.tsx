// SOURCING: @tailwindcss/typography through the prose-theorem utility (styles.css) for the rendered page; the HTML is what Theorem rendered from the person's own Markdown, shown as written in a sandboxed frame that runs no scripts. lib/theorem/notes-index/publish.readerHtml decides each link: a published target is a link, an unpublished one is its text.
import { useEffect, useMemo, useRef, useState } from 'react'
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

/** The Stone tokens the page's typography reads, resolved to values the frame can use (the frame cannot inherit the app's custom properties). */
const TOKENS = [
  'ink',
  'ink-muted',
  'ink-faint',
  'link',
  'line-separator',
  'line-control',
  'surface-code',
  'font-sans',
  'font-heading',
  'font-mono',
] as const

const resolveTokens = (): Record<string, string> => {
  const style = getComputedStyle(document.documentElement)
  return Object.fromEntries(
    TOKENS.map((name) => [name, style.getPropertyValue(`--${name}`).trim()]),
  )
}

/** The tokens, again whenever the theme changes on the root element. */
function useTokens(): Record<string, string> {
  const [tokens, setTokens] = useState(resolveTokens)
  useEffect(() => {
    const watcher = new MutationObserver(() => setTokens(resolveTokens()))
    watcher.observe(document.documentElement, { attributes: true })
    return () => watcher.disconnect()
  }, [])
  return tokens
}

/**
 * The frame's document: the page's HTML under the prose typography, every link
 * opening in the top window. The frame runs no scripts, so the HTML is shown as
 * written and cannot reach the app.
 */
export function frameDocument(
  html: string,
  tokens: Record<string, string>,
): string {
  const t = (name: string, fallback: string) => tokens[name] || fallback
  const css = `
    html { color-scheme: light dark; }
    body { margin: 0; color: ${t('ink', 'inherit')}; font: 16px/1.7 ${t('font-sans', 'sans-serif')}; overflow-wrap: anywhere; }
    h1, h2, h3, h4 { font-family: ${t('font-heading', 'inherit')}; font-weight: 600; line-height: 1.25; margin: 1.6em 0 0.5em; }
    h1:first-child, h2:first-child, h3:first-child { margin-top: 0; }
    p, ul, ol, blockquote, pre, table, figure { margin: 1em 0; }
    ul, ol { padding-left: 1.5em; }
    a { color: ${t('link', 'inherit')}; text-underline-offset: 2px; }
    blockquote { margin-left: 0; padding-left: 1em; border-left: 3px solid ${t('line-separator', 'currentColor')}; color: ${t('ink-muted', 'inherit')}; }
    code, pre { font-family: ${t('font-mono', 'monospace')}; font-size: 0.9em; }
    pre { background: ${t('surface-code', 'transparent')}; padding: 0.75em 1em; border-radius: 6px; overflow-x: auto; }
    hr { border: 0; border-top: 1px solid ${t('line-separator', 'currentColor')}; margin: 2em 0; }
    table { border-collapse: collapse; }
    th, td { border: 1px solid ${t('line-separator', 'currentColor')}; padding: 0.4em 0.7em; text-align: left; }
    th { border-color: ${t('line-control', 'currentColor')}; }
    img, video { max-width: 100%; height: auto; }
    figcaption { color: ${t('ink-faint', 'inherit')}; font-size: 0.875em; }
  `
  return `<!doctype html><html><head><meta charset="utf-8"><base target="_top"><style>${css}</style></head><body>${html}</body></html>`
}

/** The sandbox: the page's links open pages and the frame runs nothing. */
export const FRAME_SANDBOX =
  'allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation'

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
  const tokens = useTokens()
  const srcDoc = useMemo(
    () => frameDocument(readerHtml(page, where), tokens),
    [page, where, tokens],
  )
  const frame = useRef<HTMLIFrameElement>(null)
  const onOpenRef = useRef(onOpen)
  useEffect(() => {
    onOpenRef.current = onOpen
  })
  const stop = useRef<() => void>(undefined)
  useEffect(() => () => stop.current?.(), [])
  // Once the frame's document is there: follow a published link inside the
  // site, and keep the frame as tall as its content.
  const attach = () => {
    stop.current?.()
    const element = frame.current
    const doc = element?.contentDocument
    if (!element || !doc) return
    const fit = () => {
      element.style.height = `${doc.documentElement.scrollHeight}px`
    }
    const follow = (event: Event) => {
      const click = event as globalThis.MouseEvent
      if (
        click.metaKey ||
        click.ctrlKey ||
        click.shiftKey ||
        click.button !== 0
      )
        return
      // A mouse event's target is an element (of the frame's realm).
      const anchor = (event.target as Element).closest('a[data-published-link]')
      if (!anchor) return
      event.preventDefault()
      onOpenRef.current(anchor.getAttribute('href') ?? '')
    }
    doc.addEventListener('click', follow)
    const watcher =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(fit)
    watcher?.observe(doc.documentElement)
    fit()
    stop.current = () => {
      doc.removeEventListener('click', follow)
      watcher?.disconnect()
    }
  }
  return (
    <article className="prose prose-theorem max-w-none">
      <h1>{page.title}</h1>
      <iframe
        ref={frame}
        title={page.title}
        sandbox={FRAME_SANDBOX}
        srcDoc={srcDoc}
        onLoad={attach}
        className="not-prose block w-full border-0"
      />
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
