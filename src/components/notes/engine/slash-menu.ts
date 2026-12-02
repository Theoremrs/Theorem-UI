// SOURCING: the block registration's toolbox rows (`toolboxRows`, DE2 X2b) as
// the list `/` opens, drawn at the app's own menu scale (the same rows the Notes
// shelf and text menu use). Plain DOM, because it belongs to the editor's block
// tool rather than to React: it opens where the caret is, inside Editor.js's own
// holder, and closes on Escape, a pick or a click elsewhere.
//
// The rows are whatever the roster declares, in roster order: a kind registered
// after this build shipped appears here without a code change.

/** One row `/` offers: a kind the registration lists. */
export interface SlashMenuRow {
  readonly kind: string
  readonly title: string
  readonly shortcut?: string | undefined
}

export interface SlashMenuOptions {
  readonly doc: Document
  /** A row was picked, or Enter was pressed on the highlighted one. */
  readonly onChoose: (kind: string) => void
  readonly onClose: () => void
}

/** How many rows the menu shows at once. */
const VISIBLE_ROWS = 8

/**
 * The `/` menu: the roster's insertable kinds, filtered by what was typed after
 * the slash.
 */
export class SlashMenu {
  private readonly doc: Document
  private readonly onChoose: (kind: string) => void
  private readonly onClose: () => void
  private element: HTMLElement | null = null
  private rows: SlashMenuRow[] = []
  private filtered: SlashMenuRow[] = []
  private highlighted = 0

  constructor(options: SlashMenuOptions) {
    this.doc = options.doc
    this.onChoose = options.onChoose
    this.onClose = options.onClose
  }

  get isOpen(): boolean {
    return this.element !== null
  }

  /** The kinds the menu is currently offering. */
  get offered(): readonly SlashMenuRow[] {
    return this.filtered
  }

  /**
   * Show the menu with the roster's rows, filtered by `query`.
   *
   * `anchor` is the caret's viewport point; the menu opens under it and flips
   * above it when it would run off the bottom of the window.
   */
  open(
    rows: readonly SlashMenuRow[],
    anchor: { readonly left: number; readonly top: number },
    query = '',
  ): void {
    this.rows = [...rows]
    if (this.element === null) {
      const element = this.doc.createElement('div')
      element.className = 'note-slash-menu'
      element.setAttribute('role', 'listbox')
      element.setAttribute('aria-label', 'Insert a block')
      element.dataset.noteSlashMenu = ''
      // The editor must not lose the caret to the menu.
      element.addEventListener('mousedown', (event) => event.preventDefault())
      this.doc.body.appendChild(element)
      this.element = element
    }
    this.filter(query)
    const height = Math.min(this.filtered.length, VISIBLE_ROWS) * 30 + 8
    const below = anchor.top + height + 8 < window.innerHeight
    this.element.style.left = `${Math.max(8, anchor.left)}px`
    this.element.style.top = `${Math.max(8, below ? anchor.top + 4 : anchor.top - height - 4)}px`
  }

  /** Narrow the rows to `query`; an empty query offers every row. */
  filter(query: string): void {
    const needle = query.trim().toLowerCase()
    this.filtered = needle
      ? this.rows.filter(
          (row) =>
            row.title.toLowerCase().includes(needle) ||
            row.kind.toLowerCase().includes(needle),
        )
      : [...this.rows]
    this.highlighted = 0
    this.draw()
  }

  /** Move the highlight by `delta` rows, wrapping. */
  move(delta: number): void {
    if (this.filtered.length === 0) return
    const count = this.filtered.length
    this.highlighted = (this.highlighted + delta + count) % count
    this.draw()
  }

  /** Pick the highlighted row. */
  choose(): void {
    const row = this.filtered[this.highlighted]
    if (row === undefined) return
    this.close()
    this.onChoose(row.kind)
  }

  /**
   * Handle a key the menu owns. False for keys it does not, so the editor keeps
   * its own (typing narrows the menu instead).
   */
  handleKey(event: KeyboardEvent): boolean {
    if (this.element === null) return false
    switch (event.key) {
      case 'ArrowDown':
        this.move(1)
        return true
      case 'ArrowUp':
        this.move(-1)
        return true
      case 'Enter':
      case 'Tab':
        this.choose()
        return true
      case 'Escape':
        this.close()
        return true
      default:
        return false
    }
  }

  close(): void {
    if (this.element === null) return
    this.element.remove()
    this.element = null
    this.onClose()
  }

  private draw(): void {
    const element = this.element
    if (element === null) return
    element.replaceChildren()
    if (this.filtered.length === 0) {
      const empty = this.doc.createElement('p')
      empty.className = 'note-slash-menu__empty'
      empty.textContent = 'No block by that name'
      element.appendChild(empty)
      return
    }
    this.filtered.forEach((row, index) => {
      const item = this.doc.createElement('div')
      item.className = 'note-slash-menu__row'
      item.setAttribute('role', 'option')
      item.dataset.kind = row.kind
      item.setAttribute('aria-selected', String(index === this.highlighted))
      const title = this.doc.createElement('span')
      title.textContent = row.title
      item.appendChild(title)
      if (row.shortcut !== undefined) {
        const shortcut = this.doc.createElement('kbd')
        shortcut.textContent = row.shortcut
        item.appendChild(shortcut)
      }
      item.addEventListener('mousedown', (event) => event.preventDefault())
      item.addEventListener('click', () => {
        this.highlighted = index
        this.choose()
      })
      element.appendChild(item)
    })
  }
}
