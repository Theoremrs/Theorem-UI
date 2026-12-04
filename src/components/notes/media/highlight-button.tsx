// SOURCING: none. The button a selection offers, shared by the PDF viewer and the weblink reader; it is a plain button, as a floating selection toolbar needs no library.

export type PendingHighlight = { text: string; x: number; y: number }

/** The Highlight button beside a selection. Pressing it must not drop the selection first. */
export function HighlightButton({
  pending,
  onPress,
}: {
  pending: PendingHighlight
  onPress: () => void
}) {
  return (
    <button
      type="button"
      aria-label="Highlight"
      data-highlight-action=""
      className="fixed z-10 rounded-md bg-yellow-300 px-2 py-1 text-xs text-black shadow"
      style={{ left: pending.x, top: pending.y + 4 }}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onPress}
    >
      Highlight
    </button>
  )
}
