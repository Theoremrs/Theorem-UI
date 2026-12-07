// SOURCING: the workspace's own appearance tokens (`palettes.css` and
// `appearance.css`: `--surface-neutral`, `--ink`, `--redwood`, …) and the SDK's
// accessible projection. Nothing here invents a palette: a reference
// construction is drawn in the workspace's material, so it looks like the rest
// of Theorem and follows the person's palette and light/dark choice.
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Construction } from '@/lib/blocks/sdk/construction'
import { announcements, projectSemantics } from '@/lib/blocks/sdk/semantics'
import type { AccessibilityProjection } from '@/lib/blocks/sdk/semantics'

/** The colours a reference construction is drawn in. */
export interface SceneTokens {
  /** The page under everything: the scene's own ground. */
  background: string
  /** A panel or a dock's surface. */
  surface: string
  ink: string
  muted: string
  accent: string
  /** A second accent, for a thing that is not the model (a wire, a guide). */
  quiet: string
  line: string
  mono: string
}

const fallback: SceneTokens = {
  background: '#1d1b18',
  surface: '#262320',
  ink: '#ece7dd',
  muted: '#a39c92',
  accent: '#dd7a5c',
  quiet: '#6f9c8f',
  line: '#3d3832',
  mono: 'ui-monospace, Menlo, monospace',
}

/** The tokens as the page wrote them, read once per mount. */
export function readSceneTokens(
  root: HTMLElement = document.documentElement,
): SceneTokens {
  const style = getComputedStyle(root)
  const token = (name: string, otherwise: string) =>
    style.getPropertyValue(name).trim() || otherwise
  return {
    background: token('--surface-neutral', fallback.background),
    surface: token('--surface-raised', fallback.surface),
    ink: token('--ink', fallback.ink),
    muted: token('--ink-muted', fallback.muted),
    accent: token('--redwood', fallback.accent),
    quiet: token('--teal', fallback.quiet),
    line: token('--line-separator', fallback.line),
    mono: token('--font-mono', fallback.mono),
  }
}

/** The page's colours, re-read when the person changes them. */
export function useSceneTokens(): SceneTokens {
  const [tokens, setTokens] = useState<SceneTokens>(() =>
    typeof document === 'undefined' ? fallback : readSceneTokens(),
  )
  useEffect(() => {
    const again = () => setTokens(readSceneTokens())
    // The appearance lives on the document's own attributes, so a change of
    // palette or material is an attribute change, not a stylesheet reload.
    const observer = new MutationObserver(again)
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-palette', 'data-material', 'data-theme', 'class'],
    })
    const media = matchMedia('(prefers-color-scheme: dark)')
    media.addEventListener('change', again)
    return () => {
      observer.disconnect()
      media.removeEventListener('change', again)
    }
  }, [])
  return tokens
}

/** Whether the person asked the page not to move (TR-22). */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false)
  useEffect(() => {
    const media = matchMedia('(prefers-reduced-motion: reduce)')
    const read = () => setReduced(media.matches)
    read()
    media.addEventListener('change', read)
    return () => media.removeEventListener('change', read)
  }, [])
  return reduced
}

/**
 * The scene as a person who cannot see it is told about it: the projection
 * `semantics.ts` derives, taken again whenever the scene changes, and the one
 * line the last edit is announced with. The scene's words are never written
 * here — they are the definitions' own, projected.
 */
export function useProjection(
  construction: Construction,
  label: string,
): {
  projection: AccessibilityProjection
  announcement: string
  revision: number
} {
  const [revision, setRevision] = useState(0)
  const [announcement, setAnnouncement] = useState('')
  const reduced = useReducedMotion()
  const last = useRef<AccessibilityProjection | null>(null)
  useEffect(
    () => construction.subscribe(() => setRevision((held) => held + 1)),
    [construction],
  )
  const projection = useMemo(() => {
    // `revision` is what says the scene moved; the projection is taken again
    // from the construction, never patched here.
    void revision
    return projectSemantics(construction, { label, reduceMotion: reduced })
  }, [construction, label, reduced, revision])
  useEffect(() => {
    const said = last.current ? announcements(last.current, projection) : []
    if (said.length > 0) setAnnouncement(said.map((one) => one.text).join('. '))
    last.current = projection
  }, [projection])
  return { projection, announcement, revision }
}
