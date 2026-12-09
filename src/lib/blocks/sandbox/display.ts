// SOURCING: react-dom/client (React elements a block displays render into
// their own root), object-inspect (any other value shown as text), and the
// platform's ResizeObserver and MutationObserver (the frame reports its
// height, and a static copy of itself, to the page).
import inspect from 'object-inspect'
import { isValidElement } from 'react'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import type { Display } from './cell'
import { outlineOf } from './outline'
import { chromeInsetsNow, presentationNow } from './presentation'
import {
  MAX_PAGE_ATTRIBUTES,
  MAX_SNAPSHOT,
  PAGE_ATTRIBUTE,
  TRANSPARENT,
} from './protocol'
import type { PageAttributes, VisualSummary } from './protocol'

/** Shows displayed values in `container`, each in its own element. */
export function createDisplay(container: HTMLElement): Display {
  const roots: Array<Root> = []
  return {
    show(value) {
      const holder = document.createElement('div')
      holder.className = 'theorem-display'
      container.append(holder)
      if (isValidElement(value)) {
        const root = createRoot(holder)
        root.render(value as ReactNode)
        roots.push(root)
      } else if (value instanceof Node) {
        holder.append(value)
      } else {
        const pre = document.createElement('pre')
        pre.textContent =
          typeof value === 'string' ? value : inspect(value, { depth: 4 })
        holder.append(pre)
      }
    },
    clear() {
      for (const root of roots.splice(0)) root.unmount()
      container.replaceChildren()
    },
  }
}

const SNAPSHOT_DELAY_MS = 400

/**
 * The page as static HTML: its style elements and a copy of its body, with
 * form state written into attributes (it lives in properties), canvases as
 * images, no scripts, and nothing the page does not display. The page
 * sanitizes it again before showing it.
 * Pictures of canvases are most of a large copy: past MAX_SNAPSHOT they are
 * left out, blank at their size, until the rest fits: first a canvas hidden
 * from assistive technology (decoration, such as glass over a scene), then
 * the largest.
 */
export function snapshotHtml(): string {
  const copy = document.body.cloneNode(true) as HTMLElement
  const pictures: Array<{ image: HTMLImageElement; decoration: boolean }> = []
  const live = document.body.querySelectorAll('input, textarea, select, canvas')
  const copies = copy.querySelectorAll('input, textarea, select, canvas')
  live.forEach((element, index) => {
    const target = copies[index]
    if (!target) return
    if (element instanceof HTMLInputElement) {
      target.toggleAttribute('checked', element.checked)
      target.setAttribute('value', element.value)
    } else if (element instanceof HTMLTextAreaElement) {
      target.textContent = element.value
    } else if (element instanceof HTMLSelectElement) {
      for (const [i, option] of [
        ...(target as HTMLSelectElement).options,
      ].entries())
        option.toggleAttribute('selected', i === element.selectedIndex)
    } else if (element instanceof HTMLCanvasElement) {
      const image = document.createElement('img')
      const rect = element.getBoundingClientRect()
      const cssW = Math.round(rect.width) || element.clientWidth || element.width
      const cssH = Math.round(rect.height) || element.clientHeight || element.height
      image.width = cssW
      image.height = cssH
      if (element.className) image.className = element.className
      const inlineStyle = element.getAttribute('style')
      image.setAttribute(
        'style',
        `${inlineStyle ? `${inlineStyle};` : ''}width:${cssW}px;height:${cssH}px;display:block;object-fit:contain;`,
      )
      try {
        let dataUrl = element.toDataURL('image/png')
        if (dataUrl.length > Math.floor(MAX_SNAPSHOT * 0.55)) {
          const jpeg = element.toDataURL('image/jpeg', 0.84)
          if (jpeg.startsWith('data:image/jpeg') && jpeg.length < dataUrl.length) {
            dataUrl = jpeg
          }
        }
        image.src = dataUrl
      } catch {
        // A canvas that drew something it may not read back stays blank.
      }
      pictures.push({ image, decoration: element.closest('[aria-hidden="true"]') !== null })
      target.replaceWith(image)
    }
  })
  leaveOutUndisplayed(document.body, copy)
  for (const script of copy.querySelectorAll('script')) script.remove()
  const styles = [...document.querySelectorAll('style')]
    .map((style) => style.outerHTML)
    .join('')
  let html = styles + copy.innerHTML
  pictures.sort((a, b) => Number(b.decoration) - Number(a.decoration) || b.image.src.length - a.image.src.length)
  for (const { image } of pictures) {
    if (html.length <= MAX_SNAPSHOT) break
    image.removeAttribute('src')
    html = styles + copy.innerHTML
  }
  return html
}

/**
 * Takes out of `copy` what `live` does not display: `hidden`, as the outline
 * reads it, or `display: none`. A copy is read without its page's styles, so a
 * fallback the App hides ("WebGL2 unavailable") would otherwise read as shown.
 * What is only invisible keeps its box, and stays. Style elements stay: they
 * style what is left. An SVG stays whole: what its defs hold has no box of its
 * own, and a gradient taken out would change it.
 */
function leaveOutUndisplayed(live: Element, copy: Element) {
  const shown = live.children
  const copied = copy.children
  // From the end, so taking one out leaves the earlier pairs aligned.
  for (let index = copied.length - 1; index >= 0; index--) {
    const element = shown[index]
    const target = copied[index]
    if (!element || !target || element.localName === 'style') continue
    if (element.hasAttribute('hidden') || getComputedStyle(element).display === 'none')
      target.remove()
    else if (element instanceof HTMLElement && element.localName !== 'canvas')
      leaveOutUndisplayed(element, target)
  }
}

function isCanvasNonBlank(canvas: HTMLCanvasElement): boolean {
  if (canvas.width <= 0 || canvas.height <= 0) return false
  try {
    const probe = document.createElement('canvas')
    const pw = 24
    const ph = 18
    probe.width = pw
    probe.height = ph
    const ctx = probe.getContext('2d', { willReadFrequently: true })
    if (!ctx) return true
    ctx.drawImage(canvas, 0, 0, pw, ph)
    const { data } = ctx.getImageData(0, 0, pw, ph)
    let firstR = -1
    let firstG = -1
    let firstB = -1
    let firstA = -1
    let varied = 0
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i]!
      const g = data[i + 1]!
      const b = data[i + 2]!
      const a = data[i + 3]!
      if (firstR < 0) {
        firstR = r
        firstG = g
        firstB = b
        firstA = a
      } else if (
        Math.abs(r - firstR) +
          Math.abs(g - firstG) +
          Math.abs(b - firstB) +
          Math.abs(a - firstA) >
        18
      ) {
        varied += 1
        if (varied >= 4) return true
      }
    }
    return false
  } catch {
    return canvas.width > 0 && canvas.height > 0
  }
}

function linearizeSrgb(channel: number): number {
  const c = channel / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

function relativeLuminance(r: number, g: number, b: number): number {
  return (
    0.2126 * linearizeSrgb(r) +
    0.7152 * linearizeSrgb(g) +
    0.0722 * linearizeSrgb(b)
  )
}

function parseRgbString(color: string): [number, number, number, number] | null {
  const match = color.match(
    /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)/i,
  )
  if (!match) return null
  return [
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
    match[4] !== undefined ? Number(match[4]) : 1,
  ]
}

/**
 * Measures the actual rendered backdrop luminance of the live artifact
 * (primary canvas pixels under the sidebar/composer edges first, falling back
 * to visible SVG backdrop rect or computed document/scenery background) so the
 * host shell adapts glass tint and ink contrast accurately for dark oceans,
 * night scenes, and bright daylight scenes alike.
 */
export function detectRenderedBackdropTone(): 'dark' | 'light' | null {
  if (typeof document === 'undefined') return null
  const vw = Math.max(1, window.innerWidth || document.documentElement.clientWidth || 1024)
  const vh = Math.max(1, window.innerHeight || document.documentElement.clientHeight || 768)

  // 1. Sample primary visible <canvas> along sidebar (left) and composer (bottom) zones.
  const canvases = [...document.querySelectorAll('canvas')].filter(
    (el) => !el.hasAttribute('hidden') && getComputedStyle(el).display !== 'none',
  )
  let primaryCanvas: HTMLCanvasElement | null = null
  let bestArea = 0
  for (const canvas of canvases) {
    const rect = canvas.getBoundingClientRect()
    const area = Math.max(0, rect.width) * Math.max(0, rect.height)
    if (area > bestArea && area >= vw * vh * 0.25) {
      bestArea = area
      primaryCanvas = canvas
    }
  }
  if (primaryCanvas && primaryCanvas.width > 0 && primaryCanvas.height > 0) {
    try {
      const probe = document.createElement('canvas')
      probe.width = 24
      probe.height = 18
      const ctx = probe.getContext('2d', { willReadFrequently: true })
      if (ctx) {
        ctx.drawImage(primaryCanvas, 0, 0, 24, 18)
        const { data } = ctx.getImageData(0, 0, 24, 18)
        // Sample left strip (under sidebar) and bottom strip (under composer) + corners.
        let lumSum = 0
        let count = 0
        for (let y = 0; y < 18; y++) {
          for (let x = 0; x < 24; x++) {
            if (x <= 4 || y >= 13 || y <= 2) {
              const idx = (y * 24 + x) * 4
              const a = data[idx + 3] ?? 0
              if (a > 24) {
                lumSum += relativeLuminance(data[idx]!, data[idx + 1]!, data[idx + 2]!)
                count += 1
              }
            }
          }
        }
        if (count >= 8) {
          const avg = lumSum / count
          if (avg < 0.26) return 'dark'
          if (avg > 0.34) return 'light'
          return avg < 0.3 ? 'dark' : 'light'
        }
      }
    } catch {
      // Cross-origin or non-readable WebGL buffer: fall through to DOM/SVG check.
    }
  }

  // 2. Fall back to full-bleed SVG background fill or element computed background.
  const candidates: Array<Element | null> = [
    document.querySelector('[data-theorem-scenery-host]'),
    document.querySelector('[data-procedural-stage]'),
    document.body,
    document.documentElement,
  ]
  for (const el of candidates) {
    if (!el) continue
    const parsed = parseRgbString(getComputedStyle(el).backgroundColor)
    if (parsed && parsed[3] > 0.2) {
      const lum = relativeLuminance(parsed[0], parsed[1], parsed[2])
      return lum < 0.3 ? 'dark' : 'light'
    }
  }

  // 3. Check first large opaque <rect> inside an SVG (common in ScenerySurface ocean/sky backdrops).
  const svgRects = document.querySelectorAll('svg rect')
  for (const rectEl of svgRects) {
    const r = rectEl.getBoundingClientRect()
    if (r.width * r.height < vw * vh * 0.25) continue
    const fill = getComputedStyle(rectEl).fill
    const parsed = parseRgbString(fill)
    if (parsed && parsed[3] > 0.2) {
      const lum = relativeLuminance(parsed[0], parsed[1], parsed[2])
      return lum < 0.3 ? 'dark' : 'light'
    }
  }

  return null
}

function collectVisualSummary(capturedCanvasCount: number): VisualSummary {
  const vw = Math.max(1, window.innerWidth || document.documentElement.clientWidth || 1024)
  const vh = Math.max(1, window.innerHeight || document.documentElement.clientHeight || 768)
  const viewportArea = vw * vh
  const canvases = [...document.querySelectorAll('canvas')].filter(
    (el) => !el.hasAttribute('hidden') && getComputedStyle(el).display !== 'none',
  )
  let nonBlankCanvasCount = 0
  let maxSurfaceArea = 0
  for (const canvas of canvases) {
    const rect = canvas.getBoundingClientRect()
    const area = Math.max(0, rect.width) * Math.max(0, rect.height)
    if (area > maxSurfaceArea) maxSurfaceArea = area
    if (isCanvasNonBlank(canvas)) nonBlankCanvasCount += 1
  }
  const svgs = [...document.querySelectorAll('svg')].filter(
    (el) => !el.hasAttribute('hidden') && getComputedStyle(el).display !== 'none',
  )
  for (const svg of svgs) {
    const rect = svg.getBoundingClientRect()
    const area = Math.max(0, rect.width) * Math.max(0, rect.height)
    if (area > maxSurfaceArea) maxSurfaceArea = area
  }
  const canvasCoverageRatio = Number(Math.min(1, maxSurfaceArea / viewportArea).toFixed(3))

  const hasProcedural =
    document.querySelector('[data-procedural-stage], [data-artifact-dock]') !== null
  const hasScenery =
    document.querySelector(
      '[data-theorem-scenery-host], [data-scenery-surface], .scenery-display, [class*="scenery"]',
    ) !== null ||
    svgs.some((s) => s.getAttribute('class')?.includes('scenery') || (s.querySelector('g') !== null && canvases.length > 0))
  const surfaceKind: VisualSummary['surfaceKind'] = hasProcedural
    ? 'procedural-playcanvas'
    : hasScenery
      ? 'scenery'
      : canvases.length > 0
        ? 'canvas-2d'
        : svgs.length > 0
          ? 'svg'
          : 'dom'

  // Detect overlapping visible text annotations (SVG <text> and small label nodes).
  const boxes: Array<{ label: string; rect: DOMRect }> = []
  const textNodes = document.querySelectorAll('svg text, [data-label], [role="status"], figcaption, button')
  for (const el of textNodes) {
    if (boxes.length >= 60) break
    const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim()
    if (!text) continue
    const style = getComputedStyle(el)
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue
    const rect = el.getBoundingClientRect()
    if (rect.width < 4 || rect.height < 4) continue
    boxes.push({ label: text.slice(0, 32), rect })
  }
  let textOverlapCount = 0
  const overlappingLabels: Array<string> = []
  for (let i = 0; i < boxes.length; i++) {
    const a = boxes[i]!.rect
    for (let j = i + 1; j < boxes.length; j++) {
      const b = boxes[j]!.rect
      const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left)
      const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
      if (ox > 4 && oy > 4) {
        const minArea = Math.min(a.width * a.height, b.width * b.height)
        if (ox * oy > minArea * 0.22) {
          textOverlapCount += 1
          if (overlappingLabels.length < 6) {
            overlappingLabels.push(`${boxes[i]!.label} <> ${boxes[j]!.label}`)
          }
        }
      }
    }
  }

  // Detect authored overlays/labels occluded by host chrome (sidebar/composer/top pill).
  const exclusions = presentationNow()?.exclusions ?? []
  const insets = chromeInsetsNow()
  const chromeOccludedLabels: Array<string> = []
  let chromeOccludedCount = 0
  if (exclusions.length > 0) {
    for (const item of boxes) {
      const r = item.rect
      const area = Math.max(1, r.width * r.height)
      for (const ex of exclusions) {
        if (ex.width <= 0 || ex.height <= 0) continue
        const ox = Math.min(r.right, ex.x + ex.width) - Math.max(r.left, ex.x)
        const oy = Math.min(r.bottom, ex.y + ex.height) - Math.max(r.top, ex.y)
        if (ox > 4 && oy > 4 && ox * oy > area * 0.2) {
          chromeOccludedCount += 1
          if (chromeOccludedLabels.length < 6) {
            chromeOccludedLabels.push(item.label)
          }
          break
        }
      }
    }
  }

  const backdropTone = detectRenderedBackdropTone() ?? undefined

  const warnings: Array<string> = []
  if (canvases.length > 0 && nonBlankCanvasCount === 0) {
    warnings.push('All visible <canvas> elements appear uniform/blank — verify WebGL/2D draw loop ran.')
  }
  if ((canvases.length > 0 || svgs.length > 0) && canvasCoverageRatio < 0.35) {
    warnings.push(
      `Primary visual fills only ${Math.round(canvasCoverageRatio * 100)}% of the viewport — fit the subject to fill the stage cleanly.`,
    )
  }
  if (textOverlapCount > 0) {
    warnings.push(
      `${textOverlapCount} overlapping text/label pair(s) detected (${overlappingLabels.slice(0, 3).join('; ')}) — separate or progressively disclose annotations.`,
    )
  }
  if (chromeOccludedCount > 0) {
    warnings.push(
      `${chromeOccludedCount} authored label/control(s) are occluded by host chrome (${chromeOccludedLabels.slice(0, 3).join('; ')}) — offset overlays with CSS var(--theorem-chrome-left/${insets.left}px, --theorem-chrome-top/${insets.top}px, --theorem-chrome-bottom/${insets.bottom}px) or surface.clearRect.`,
    )
  }

  return {
    viewport: { width: vw, height: vh },
    surfaceKind,
    canvasCount: canvases.length,
    nonBlankCanvasCount,
    canvasCoverageRatio,
    textOverlapCount,
    overlappingLabels,
    chromeOccludedCount,
    chromeOccludedLabels,
    ...(backdropTone && { backdropTone }),
    chromeInsets: {
      top: insets.top,
      right: insets.right,
      bottom: insets.bottom,
      left: insets.left,
    },
    framebufferCaptured: capturedCanvasCount > 0,
    warnings,
  }
}

/**
 * The page as it is now: a snapshot and its outline, or null when the copy is
 * too large to send. The outline is read from the live page, which knows what
 * a copy cannot: what is hidden, what a field holds, what is checked.
 */
export function lookNow(): {
  html: string
  outline: string
  page: PageAttributes
  visual: VisualSummary
} | null {
  const html = snapshotHtml()
  if (html.length > MAX_SNAPSHOT) return null
  const capturedCanvasCount = (html.match(/<img\b[^>]*src="data:image\/(?:png|jpeg);base64,/g) ?? []).length
  return {
    html,
    outline: outlineOf(document.body),
    page: pageAttributes(),
    visual: collectVisualSummary(capturedCanvasCount),
  }
}

function carried(element: Element): Record<string, string> {
  const attributes: Record<string, string> = {}
  for (const { name, value } of element.attributes)
    if (PAGE_ATTRIBUTE.test(name)) attributes[name] = value
  return attributes
}

/**
 * What the root and the body carry that CSS reads. Left empty when it is more
 * than a page takes, so the copy is still sent.
 */
export function pageAttributes(): PageAttributes {
  const painted = (element: Element) => {
    const colour = getComputedStyle(element).backgroundColor
    return colour && !TRANSPARENT.test(colour) ? colour : undefined
  }
  const background = painted(document.documentElement)
    ? undefined
    : painted(document.body)
  const page: PageAttributes = {
    root: carried(document.documentElement),
    body: carried(document.body),
    ...(background ? { background } : {}),
  }
  return JSON.stringify(page).length > MAX_PAGE_ATTRIBUTES
    ? { root: {}, body: {} }
    : page
}

/**
 * Calls `report` with a snapshot of the page once it settles after a change,
 * for the page to show where a live frame would cost too much (a canvas card
 * far out).
 */
export function observeSnapshots(
  report: (html: string, outline: string) => void,
): void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const take = () => {
    const seen = lookNow()
    if (seen) report(seen.html, seen.outline)
  }
  const schedule = () => {
    clearTimeout(timer)
    timer = setTimeout(take, SNAPSHOT_DELAY_MS)
  }
  new MutationObserver(schedule).observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  })
  document.addEventListener('input', schedule, true)
  document.addEventListener('change', schedule, true)
  schedule()
}

/**
 * Calls `report` with the document's height whenever it changes. The page's
 * box height keeps fractions, where scrollHeight rounds 186.4px down to 186
 * and the frame would scroll for the rest. scrollHeight never reads less than
 * the frame either, so a page that got shorter would keep its old height; it
 * counts only when the page overflows its box.
 *
 * A page laid out by its viewport (100vh, or height: 100% down from the root)
 * has no height of its own, and `fills` says so: the page then gives it one.
 * Such a page either has a box exactly the frame it loaded in, whether its
 * content fits that box or overflows it (a 100vh grid whose side column needs
 * more than the first frame squeezes the rest of the grid to nothing), or
 * outgrows every frame it is given (62vh + 38vh under a caption, in a body
 * with margins, is always the caption and the margins taller), so it is known
 * by growing when nothing but its frame changed. Its root and body do not
 * resize as its content arrives, so content changes are measured too.
 *
 * A page that fills its frame goes on being measured: laid out by its
 * viewport, its box is any frame the host gives it, so resizing the frame
 * changes nothing it reports. A page whose box is any other height only
 * happened to fit its first frame, and goes back to its content height.
 */
export function observeHeight(
  report: (height: number, fills?: boolean) => void,
): void {
  let last = -1
  let outgrew = 0
  let following = true
  let filling = false
  const initial = window.innerHeight
  const measure = (resized = false) => {
    if (!following) return
    const root = document.documentElement
    const box = root.getBoundingClientRect().height
    const overflows = root.scrollHeight > window.innerHeight
    const height = Math.ceil(overflows ? root.scrollHeight : box)
    // Its box is its frame: laid out by the viewport, not by its content.
    const framed = Math.round(box) === window.innerHeight
    if (filling) {
      if (framed) return
      filling = false
      report((last = height))
      return
    }
    if (framed && overflows && window.innerHeight === initial) {
      filling = true
      report((last = height), true)
      return
    }
    if (resized && window.innerHeight === last) {
      // Twice taller than a frame just sized to it: it follows its frame.
      outgrew = height > last ? outgrew + 1 : 0
      if (outgrew >= 2) {
        following = false
        report(last, true)
        return
      }
    }
    if (height !== last) report((last = height))
  }
  let queued = false
  const changed = () => {
    if (queued) return
    queued = true
    requestAnimationFrame(() => {
      queued = false
      measure()
    })
  }
  const observer = new ResizeObserver(() => measure())
  observer.observe(document.documentElement)
  new MutationObserver(changed).observe(document.documentElement, {
    subtree: true,
    childList: true,
  })
  window.addEventListener('resize', () => measure(true))
  const settled = () => {
    if (document.body) observer.observe(document.body)
    measure()
    // Loaded and exactly as tall as the frame it started in: it fills it.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (following && !filling && window.innerHeight === initial && last === initial) {
          filling = true
          report(last, true)
        }
      }),
    )
  }
  if (document.readyState === 'complete') settled()
  else window.addEventListener('load', settled, { once: true })
  measure()
}

/**
 * Marks the cell a selection names, and only that one, so the highlight shows
 * what the page will refer to. A selection outside every cell marks none.
 */
export function markSelectedCell(cell: Element | null | undefined): void {
  for (const marked of document.querySelectorAll(
    '[data-cell-id][data-selected]',
  ))
    if (marked !== cell) marked.removeAttribute('data-selected')
  cell?.setAttribute('data-selected', '')
}
