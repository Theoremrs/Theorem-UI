// SOURCING: getBoundingClientRect over the elements marked as overlays
// (`data-runtime-exclusion`), as the runtime host reads them.

/**
 * What the overlays take of a full-bleed stage at `area`: at its start edge, a
 * floating sidebar or drawer running down its side; at its foot, the composer.
 * `own` is the stage's own content, which clears nothing from itself.
 */
export function stageClearance(
  area: DOMRect,
  own?: Node,
): { start: number; bottom: number } {
  let start = 0
  let bottom = 0
  for (const overlay of document.querySelectorAll<HTMLElement>(
    '[data-runtime-exclusion]',
  )) {
    if (own?.contains(overlay) || overlay.closest('[inert], [hidden]')) continue
    const box = overlay.getBoundingClientRect()
    if (box.width <= 0 || box.height <= 0) continue
    if (
      box.left <= area.left + 28 &&
      box.right > area.left &&
      box.right - area.left < area.width * 0.6 &&
      box.height >= area.height * 0.45
    )
      start = Math.max(start, Math.round(box.right - area.left + 8))
    else if (
      box.top > area.top + area.height * 0.4 &&
      box.top < area.bottom &&
      box.bottom > area.bottom - 96
    )
      bottom = Math.max(bottom, Math.round(area.bottom - box.top))
  }
  return { start, bottom }
}
