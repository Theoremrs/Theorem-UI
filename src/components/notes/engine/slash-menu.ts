// SOURCING: the block registration's toolbox rows (`toolboxRows`, DE2 X2b) as
// the list `/` opens, and the object lookup's own rows as the list `@` opens.
// Drawn at the app's own menu scale (the same rows the Notes shelf and text menu
// use). Plain DOM, because it belongs to the editor's block tool rather than to
// React: it opens where the caret is, inside Editor.js's own holder, and closes
// on Escape, a pick or a click elsewhere.
//
// The list is generic over what a row means: `/` carries a kind the roster
// declares, `@` carries a reference target. Both get the same positioning,
// filtering, keyboard handling and empty state, because they are the same menu.

/** One row the menu offers: what it says, and what picking it means. */
export interface FloatingMenuRow<T> {
  readonly value: T
  readonly title: string
  /** A second line of context (a class, a folder, a hit count). */
  readonly detail?: string | undefined
  readonly shortcut?: string | undefined
  /** Extra text the query narrows by, when the title alone is not the name. */
  readonly match?: string | undefined
}

/** One row `/` offers: a kind the registration lists. */
export type SlashMenuRow = FloatingMenuRow<string>

export interface FloatingMenuOptions<T> {
  readonly doc: Document
  /** What the list is for, read by a screen reader. */
  readonly label: string
  /** Shown when nothing matches, instead of an empty list. */
  readonly empty: string
  /** A row was picked, or Enter was pressed on the highlighted one. */
  readonly onChoose: (value: T) => void
  readonly onClose: () => void
}

/** How many rows the menu shows at once. */
const VISIBLE_ROWS = 8

/**
 * The menu `/` and `@` open: a filtered list at the caret.
 */
export class FloatingMenu<T> {
  private readonly doc: Document
  private readonly label: string
  private readonly empty: string
  private readonly onChoose: (value: T) => void
  private readonly onClose: () => void
  private element: HTMLElement | null = null
  private rows: FloatingMenuRow<T>[] = []
  private filtered: FloatingMenuRow<T>[] = []
  private highlighted = 0
  private notes = ''

  constructor(options: FloatingMenuOptions<T>) {
    this.doc = options.doc
    this.label = options.label
    this.empty = options.empty
    this.onChoose = options.onChoose
    this.onClose = options.onClose
  }

  get isOpen(): boolean {
    return this.element !== null
  }

  /** The rows the menu is currently offering. */
  get offered(): readonly FloatingMenuRow<T>[] {
    return this.filtered
  }

  /**
   * Show the menu with `rows`, filtered by `query`.
   *
   * `anchor` is the caret's viewport point; the menu opens under it and flips
   * above it when it would run off the bottom of the window. `notes` is shown
   * instead of rows when there is nothing to offer yet (a lookup still asking).
   */
  open(
    rows: readonly FloatingMenuRow<T>[],
    anchor: { readonly left: number; readonly top: number },
    query = '',
    notes = '',
  ): void {
    this.rows = [...rows]
    this.notes = notes
    if (this.element === null) {
      const element = this.doc.createElement('div')
      element.className = 'note-slash-menu'
      element.setAttribute('role', 'listbox')
      element.setAttribute('aria-label', this.label)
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
            (row.match ?? '').toLowerCase().includes(needle) ||
            (row.detail ?? '').toLowerCase().includes(needle),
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
    this.onChoose(row.value)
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
      empty.textContent =
        this.rows.length > 0 ? this.empty : this.notes || this.empty
      element.appendChild(empty)
      return
    }
    this.filtered.forEach((row, index) => {
      const item = this.doc.createElement('div')
      item.className = 'note-slash-menu__row'
      item.setAttribute('role', 'option')
      item.dataset.title = row.title
      item.setAttribute('aria-selected', String(index === this.highlighted))
      const title = this.doc.createElement('span')
      title.textContent = row.title
      item.appendChild(title)
      if (row.detail !== undefined) {
        const detail = this.doc.createElement('span')
        detail.className = 'note-slash-menu__detail'
        detail.textContent = row.detail
        item.appendChild(detail)
      }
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
