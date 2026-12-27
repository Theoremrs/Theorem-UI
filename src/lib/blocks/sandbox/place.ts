// SOURCING: the platform's form elements, native value setters and input,
// change and click events. The person's place in an App, carried from the
// frame a new revision replaces to the new one: the fields they changed, and
// where the keyboard was. The page relays it (lib/blocks/carried-place.ts).
// Anything drawn or held in script is the App's to carry (`theorem.handoff`).
import { MAX_PLACE, MAX_PLACE_FIELDS, MAX_PLACE_VALUE } from './protocol'
import type { PlaceField, PlaceView } from './protocol'

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
type ValueField = HTMLInputElement | HTMLTextAreaElement

/** Inputs whose value is text. Password, file and hidden inputs are never read. */
const VALUE_INPUTS = new Set(
  'color date datetime-local email month number range search tel text time url week'.split(
    ' ',
  ),
)
const PRIVATE_AUTOCOMPLETE = /password|one-time-code|\bcc-/i
/** How long `restore` waits for what is not rendered yet, when not told. */
const RESTORE_MS = 2000
const QUIET_MS = 1500
/** How recently a trusted `input` must have landed to be replayed after hold. */
const RECENT_INPUT_MS = 5000
/** Keys that navigate or modify rather than commit another unfocused field. */
const NAV_KEYS = new Set(
  'Tab Shift Control Alt Meta Escape ArrowUp ArrowDown ArrowLeft ArrowRight Home End PageUp PageDown'.split(
    ' ',
  ),
)
const FIELDS = 'input, textarea, select'
const ROWS =
  'li, tr, [role="row"], [role="listitem"], [role="option"], [data-row-id]'
/** Past these, the text around a field is about more than the field. */
const SECTIONS =
  'body, html, form, fieldset, main, section, article, dialog, [role="main"], [role="form"], [role="group"]'
const MAX_CONTEXT = 512

interface Found {
  element: Field
  kind: string
  keys: Array<string>
}

interface ReplayEntry {
  value: string
  first: string
  field: PlaceField
}

const tag = (element: Element) => element.tagName.toLowerCase()

/** Value inputs and textareas: fields whose `input` can precede `change`. */
const isValueField = (element: Element): element is ValueField =>
  tag(element) === 'textarea' ||
  (tag(element) === 'input' &&
    VALUE_INPUTS.has((element as HTMLInputElement).type))

/** Single-line value inputs where pressing Enter commits an edited value. */
const commitsOnEnter = (element: Element): element is HTMLInputElement =>
  tag(element) === 'input' &&
  VALUE_INPUTS.has((element as HTMLInputElement).type) &&
  !['range', 'color'].includes((element as HTMLInputElement).type)

/** Sets `value` via the native prototype setter so frameworks see a change. */
function setNativeValue(element: Field, value: string): void {
  const view = element.ownerDocument.defaultView!
  const proto =
    tag(element) === 'textarea'
      ? view.HTMLTextAreaElement.prototype
      : view.HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
  if (setter) setter.call(element, value)
  else element.value = value
}

function selectionOf(element: Field): PlaceField['selection'] {
  try {
    const {
      selectionStart: start,
      selectionEnd: end,
      selectionDirection,
    } = element as HTMLInputElement
    if (typeof start === 'number' && typeof end === 'number')
      return { start, end, direction: selectionDirection ?? 'none' }
  } catch {
    // Inputs such as `number` and `email` have no selection.
  }
  return undefined
}

const OTHER_EMPTY: Record<string, string> = {
  date: '2000-01-01',
  time: '00:00',
  month: '2000-01',
  week: '2000-W01',
  'datetime-local': '2000-01-01T00:00',
}

/** A valid value different from `value`, used only when `value === first`. */
function otherValue(element: ValueField, value: string): string {
  const type =
    tag(element) === 'input' ? (element as HTMLInputElement).type : ''
  if (type === 'color') return value === '#000000' ? '#000001' : '#000000'
  if (type === 'range') {
    const { min, max } = element as HTMLInputElement
    return value === (min || '0') ? max || '100' : min || '0'
  }
  return value === '' ? (OTHER_EMPTY[type] ?? '0') : ''
}

/** Writes `value` via the prototype setter while preserving focus, selection and scroll. */
function paintValue(element: ValueField, value: string, nudge = false): void {
  const focused = element.ownerDocument.activeElement === element
  const { scrollTop, scrollLeft } = element
  const selection = focused ? selectionOf(element) : undefined
  if (nudge) {
    element.value = otherValue(element, value)
    setNativeValue(element, value)
  } else if (element.value !== value) {
    setNativeValue(element, value)
  }
  if (focused && element.ownerDocument.activeElement !== element)
    element.focus({ preventScroll: true })
  select(element, selection)
  element.scrollTop = scrollTop
  element.scrollLeft = scrollLeft
}

function kindOf(element: Field): string | null {
  if (PRIVATE_AUTOCOMPLETE.test(element.getAttribute('autocomplete') ?? ''))
    return null
  if (tag(element) === 'textarea') return 'textarea'
  if (tag(element) === 'select')
    return (element as HTMLSelectElement).multiple
      ? 'select:multiple'
      : 'select:one'
  const type = (element as HTMLInputElement).type
  return VALUE_INPUTS.has(type) || type === 'checkbox' || type === 'radio'
    ? `input:${type}`
    : null
}

const labelOf = (element: Field) =>
  (
    element.getAttribute('aria-label') ??
    element.getAttribute('placeholder') ??
    element.labels?.[0]?.textContent ??
    ''
  )
    .trim()
    .slice(0, 80)

/** The words shown in an element, leaving out what its fields hold or offer. */
function words(element: Element): string {
  const walker = element.ownerDocument.createTreeWalker(
    element,
    4 /* NodeFilter.SHOW_TEXT */,
  )
  let text = ''
  while (text.length < MAX_CONTEXT * 2 && walker.nextNode()) {
    const node = walker.currentNode
    if (!node.parentElement?.closest('select, textarea, script, style'))
      text += ` ${node.textContent}`
  }
  return text.replace(/\s+/g, ' ').trim().slice(0, MAX_CONTEXT)
}

/** The words of the nearest few elements around a field that hold no other. */
function around(element: Element): string {
  let parent = element.parentElement
  for (let level = 0; parent && level < 3; level++) {
    if (parent.matches(SECTIONS) || parent.querySelectorAll(FIELDS).length > 1)
      break
    const text = words(parent)
    if (text) return text
    parent = parent.parentElement
  }
  return ''
}

/**
 * What a field is shown with, so that an id or name which now belongs to
 * something else is told apart: for a checkbox or radio its label and its row,
 * or the words next to it; for another field its row, or, where the id or name
 * ends in a number, the words next to it.
 */
function contextOf({ element, kind }: Found): string {
  const row = element.closest(ROWS)
  if (kind === 'input:checkbox' || kind === 'input:radio') {
    const label =
      element.getAttribute('aria-label') ??
      [...(element.labels ?? [])].map(words).join(' ')
    const near = row ? words(row) : around(element)
    return label || near ? `${label}|${near}`.slice(0, MAX_CONTEXT) : ''
  }
  if (row) return words(row)
  const known = element.getAttribute('id') ?? element.getAttribute('name') ?? ''
  return /\d\]?$/.test(known) ? around(element) : ''
}

/**
 * The fields of a document, each with what it is known by, strongest first: its
 * id; else its form, kind and name; and, only for a field with neither, the
 * label that no other such field in its form shares.
 */
function fieldsOf(document: Document): Array<Found> {
  const forms = [...document.querySelectorAll('form')]
  const found: Array<Found> = []
  const unnamed = new Map<string, Array<Found>>()
  for (const element of document.querySelectorAll<Field>(
    'input, textarea, select',
  )) {
    const kind = kindOf(element)
    if (!kind) continue
    const form = element.closest('form')
    // Attributes, not properties: a field named `id` shadows `form.id`.
    const within = form
      ? (form.getAttribute('id') ??
        form.getAttribute('name') ??
        `${forms.indexOf(form)}/${forms.length}`)
      : ''
    const id = element.getAttribute('id')
    const name = element.getAttribute('name')
    const one: Found = { element, kind, keys: [] }
    if (id) one.keys.push(`id:${id}`)
    if (name) {
      const choice =
        kind === 'input:radio' || kind === 'input:checkbox'
          ? `|${(element as HTMLInputElement).value}`
          : ''
      one.keys.push(`name:${within}|${kind}|${name}${choice}`)
    }
    if (!id && !name) {
      const group = `${within}|${kind}`
      unnamed.set(group, [...(unnamed.get(group) ?? []), one])
    }
    found.push(one)
  }
  for (const [group, members] of unnamed) {
    const labels = members.map((one) => labelOf(one.element))
    members.forEach((one, index) => {
      const label = labels[index]!
      if (label && labels.indexOf(label) === labels.lastIndexOf(label))
        one.keys.push(`label:${group}|${label}`)
    })
  }
  return found
}

/** The radios a radio excludes: the same name in the same form. */
const radiosWith = (radio: HTMLInputElement) =>
  [
    ...radio.ownerDocument.querySelectorAll<HTMLInputElement>(
      'input[type="radio"]',
    ),
  ].filter(
    (other) =>
      other === radio ||
      (radio.name !== '' &&
        other.name === radio.name &&
        other.closest('form') === radio.closest('form')),
  )

/** What a field holds now, as one comparable string; a radio's is its group's choice. */
function holds({ element, kind }: Found): string {
  if (kind === 'input:checkbox')
    return String((element as HTMLInputElement).checked)
  if (kind === 'input:radio')
    return (
      radiosWith(element as HTMLInputElement).find((radio) => radio.checked)
        ?.value ?? ''
    )
  if (tag(element) === 'select')
    return JSON.stringify(
      [...(element as HTMLSelectElement).options]
        .filter((option) => option.selected)
        .map((option) => option.value),
    )
  return element.value
}

/** What the same field would hold after `entry`; null when `entry` sets nothing. */
function wanted({ element, kind }: Found, entry: PlaceField): string | null {
  if (!entry.changed) return null
  if (kind === 'input:checkbox') return String(entry.checked === true)
  if (kind === 'input:radio')
    return entry.checked ? (element as HTMLInputElement).value : null
  if (tag(element) === 'select') {
    const chosen = entry.selected ?? []
    const offered = [...(element as HTMLSelectElement).options]
    // A choice the new revision no longer offers is not carried.
    return chosen.every((value) =>
      offered.some((option) => option.value === value),
    )
      ? JSON.stringify(
          offered
            .filter((option) => chosen.includes(option.value))
            .map((option) => option.value),
        )
      : null
  }
  return entry.value ?? null
}

/**
 * Sets a field the way the person would have: the value, then `input` and
 * (when already committed) `change`, with no key or submit event. A checkbox
 * or radio is clicked, because a click is how React learns one changed;
 * setting `checked` would show a choice the App does not hold. React hears it
 * at its root, so there the click travels on. Elsewhere it stops at the field,
 * so that a row's own click action is not set off; `input` and `change` still
 * travel.
 */
function write(one: Found, value: string, uncommitted = false): void {
  const { element, kind } = one
  if (kind === 'input:checkbox' || kind === 'input:radio') {
    const react = Object.keys(element).some((key) => key.startsWith('__react'))
    const stop = (event: Event) => event.stopPropagation()
    if (!react) element.addEventListener('click', stop)
    try {
      ;(element as HTMLInputElement).click()
    } finally {
      element.removeEventListener('click', stop)
    }
    return
  }
  const view = element.ownerDocument.defaultView!
  if (tag(element) === 'select') {
    const chosen = JSON.parse(value) as Array<string>
    for (const option of (element as HTMLSelectElement).options)
      option.selected = chosen.includes(option.value)
  } else {
    setNativeValue(element, value)
  }
  element.dispatchEvent(new view.Event('input', { bubbles: true }))
  if (!uncommitted)
    element.dispatchEvent(new view.Event('change', { bubbles: true }))
}

/**
 * Whether a field holds nothing anyone chose: empty, unticked, or a list still
 * on its first or default option.
 */
function blank({ element, kind }: Found, current: string): boolean {
  if (kind === 'input:checkbox') return current === 'false'
  if (tag(element) !== 'select') return current === ''
  return [...(element as HTMLSelectElement).options].every(
    (option, index) =>
      // `selected` as an attribute is what `defaultSelected` reads.
      option.selected === option.hasAttribute('selected') ||
      (option.selected && index === 0),
  )
}

/**
 * The one field `entry` names; null when the match is repeated or of another
 * type, which carries nothing; undefined while there is none to match, or the
 * one with its id or name is shown with other words.
 */
function matching(
  entry: PlaceField,
  fields: Array<Found>,
): Found | null | undefined {
  for (const key of entry.keys) {
    const found = fields.filter((one) => one.keys.includes(key))
    if (found.length === 0) continue
    const one = found[0]!
    if (found.length > 1 || one.kind !== entry.kind) return null
    return entry.text && entry.text !== contextOf(one) ? undefined : one
  }
  return undefined
}

function select(element: Element, selection: PlaceField['selection']): void {
  if (!selection) return
  try {
    ;(element as HTMLInputElement).setSelectionRange(
      selection.start,
      selection.end,
      selection.direction,
    )
  } catch {
    // Inputs such as `number` and `email` have no selection to set.
  }
}

/**
 * Watches one document from before its App's scripts run, so what the person
 * changed is known from what the App set itself.
 */
export function keepPlace(
  document: Document,
  byPerson: (event: Event) => boolean = (event) => event.isTrusted,
) {
  const changed = new WeakSet<Element>()
  // Changed by the person in this document, so nothing is carried over it.
  const typed = new WeakSet<Element>()
  const uncommitted = new WeakSet<Element>()
  const lastInput = new WeakMap<Element, number>()
  const pendingCommit = new Map<ValueField, string>()
  const toReplay = new Map<ValueField, ReplayEntry>()
  // Once a password, a field stays unread: a "show password" switch makes it text.
  const secret = new WeakSet<Element>()
  const initial = new WeakMap<Element, string>()
  const written = new WeakMap<Element, string>()
  const about = new WeakMap<Element, string>()
  let focusing: { element: HTMLElement; entry?: PlaceField } | undefined
  let canFocus = false
  let used = false
  let adopted = false
  let stopWaiting = () => {}
  // While `restore` or `replayInput` sets a field, its events are not the person's.
  let writing = false
  let replaying = false
  let inStandby = false
  let composing = false
  let answering = false
  let quietTimer: ReturnType<typeof setTimeout> | undefined
  let rafId: number | undefined

  const own = () => writing || replaying
  const asElement = (target: EventTarget | null): Element | null => {
    const view = document.defaultView
    return view && target instanceof view.Element ? target : null
  }

  const stopPaint = () => {
    if (rafId !== undefined) {
      document.defaultView?.cancelAnimationFrame(rafId)
      rafId = undefined
    }
  }

  const dropMarks = (element: ValueField) => {
    toReplay.delete(element)
    pendingCommit.delete(element)
    uncommitted.delete(element)
    changed.delete(element)
  }

  const focusField = (element: HTMLElement, entry?: PlaceField) => {
    element.focus({ preventScroll: true })
    if (!entry) return
    select(element, entry.selection)
    if (entry.scroll) {
      element.scrollTop = entry.scroll.top
      element.scrollLeft = entry.scroll.left
    }
  }

  /**
   * Resolves an `unsaved` entry to its live element (re-matching if an App
   * redraw replaced the old node), paints carried text while untouched, and
   * moves marks and focus/selection/scroll (while `!used`) with it.
   */
  const syncReplay = (
    element: ValueField,
    info: ReplayEntry,
    keepInMap: boolean,
    seen?: Set<Element>,
  ): ValueField | null => {
    if (secret.has(element) || typed.has(element)) {
      toReplay.delete(element)
      return null
    }
    if (element.isConnected) {
      if (document.activeElement === element) {
        info.field.focused = true
        info.field.selection = selectionOf(element) ?? info.field.selection
        if (element.scrollTop || element.scrollLeft)
          info.field.scroll = {
            top: element.scrollTop,
            left: element.scrollLeft,
          }
      }
      if (element.value === info.first && info.value !== info.first)
        paintValue(element, info.value)
      else if (element.value !== info.value) {
        dropMarks(element)
        return null
      }
      return element
    }
    const match = matching(info.field, fieldsOf(document))
    if (!match) return null
    const next = match.element
    if (
      !isValueField(next) ||
      next.disabled ||
      next.readOnly ||
      toReplay.has(next) ||
      seen?.has(next)
    )
      return null
    const now = next.value
    if (
      secret.has(next) ||
      typed.has(next) ||
      (now !== info.first && !blank(match, now))
    ) {
      dropMarks(element)
      return null
    }
    if (now !== info.value) paintValue(next, info.value)
    changed.delete(element)
    changed.add(next)
    written.set(next, info.value)
    initial.set(next, info.first)
    about.set(next, about.get(element) ?? contextOf(match))
    if (uncommitted.delete(element)) uncommitted.add(next)
    const pending = pendingCommit.get(element)
    if (pending !== undefined && pendingCommit.delete(element))
      pendingCommit.set(next, pending)
    const at = lastInput.get(element)
    if (at !== undefined) lastInput.set(next, at)
    if (keepInMap && toReplay.delete(element)) toReplay.set(next, info)
    if (focusing?.element === element)
      focusing = { element: next, entry: focusing.entry }
    if (!used && canFocus && info.field.focused && focusing?.element !== next)
      focusField(next, info.field)
    return next
  }

  /** Keeps carried `unsaved` text visible across controlled re-renders or DOM redraws during hold. */
  const keepPainted = () => {
    if (!answering || toReplay.size === 0) return
    for (const [element, info] of [...toReplay]) syncReplay(element, info, true)
  }

  const schedulePaint = () => {
    const view = document.defaultView
    if (inStandby || !answering || toReplay.size === 0 || rafId !== undefined)
      return
    if (!view || typeof view.requestAnimationFrame !== 'function') return
    rafId = view.requestAnimationFrame(() => {
      rafId = undefined
      if (inStandby || !answering || toReplay.size === 0) return
      keepPainted()
      schedulePaint()
    })
  }

  // Limits: for up to ~1.5 s after an update, UI the App computes from an
  // `unsaved` field (a counter, a disabled button) can lag until the hold ends;
  // an App that debounces longer than 5 s is not marked `unsaved`.
  const replayUnsaved = () => {
    if (inStandby || toReplay.size === 0) return
    const view = document.defaultView
    const fields = [...toReplay]
    toReplay.clear()
    const seen = new Set<Element>()
    for (const [element, info] of fields) {
      const target = syncReplay(element, info, false, seen)
      if (!target) continue
      seen.add(target)
      lastInput.set(target, Date.now())
      replaying = true
      try {
        paintValue(target, info.value, info.value === info.first)
        if (view)
          target.dispatchEvent(new view.Event('input', { bubbles: true }))
      } finally {
        replaying = false
      }
    }
  }

  const endHold = () => {
    if (inStandby) return
    stopPaint()
    answering = false
    if (quietTimer !== undefined) {
      clearTimeout(quietTimer)
      quietTimer = undefined
    }
    replayUnsaved()
  }

  const armQuiet = () => {
    if (quietTimer !== undefined) clearTimeout(quietTimer)
    quietTimer = undefined
    answering = true
    if (inStandby) return
    const armedAt = Date.now()
    // Timer-based expiry keeps debounced restore handlers ahead of expiry even
    // if the event loop stalls past `QUIET_MS`.
    quietTimer = setTimeout(() => {
      if (Date.now() - armedAt - QUIET_MS > 200) {
        quietTimer = setTimeout(() => endHold(), 250)
        return
      }
      endHold()
    }, QUIET_MS)
  }

  const commitPending = (element: ValueField) => {
    if (!pendingCommit.delete(element)) return
    uncommitted.delete(element)
    if (!element.isConnected || secret.has(element)) return
    endHold()
    const view = element.ownerDocument.defaultView
    if (view) element.dispatchEvent(new view.Event('change', { bubbles: true }))
  }

  const isTargetForField = (
    element: ValueField,
    target: EventTarget | null,
  ): boolean => {
    const view = document.defaultView
    if (!view || !target || !(target instanceof view.Node)) return false
    if (element === target || element.contains(target)) return true
    const node = target instanceof view.Element ? target : target.parentElement
    return node?.closest('label')?.control === element
  }

  /**
   * Commits restored uncommitted fields that do not hold focus once the person
   * acts elsewhere in the App (never on window blur or navigation keys).
   * Committing on restore would trigger `change` side effects early, while
   * waiting only for `blur` would strand text if focus could not return.
   */
  const commitUnfocusedPending = (target: EventTarget | null) => {
    const active = document.activeElement
    for (const element of [...pendingCommit.keys()]) {
      if (!element.isConnected) pendingCommit.delete(element)
      else if (element !== active && !isTargetForField(element, target))
        commitPending(element)
    }
  }

  const noteSecret = (target: EventTarget | null) => {
    if ((target as HTMLInputElement | null)?.type === 'password')
      secret.add(target as Element)
  }
  const describe = (event: Event) => {
    const element = asElement(event.target) as Field | null
    if (own() || !element || !element.matches(FIELDS) || changed.has(element))
      return
    const kind = kindOf(element)
    if (kind) about.set(element, contextOf({ element, kind, keys: [] }))
  }
  const note = (event: Event) => {
    noteSecret(event.target)
    const element = asElement(event.target)
    if (own() || !element || !byPerson(event)) return
    changed.add(element)
    typed.add(element)
    if (!secret.has(element) && isValueField(element)) {
      toReplay.delete(element)
      if (event.type === 'input') {
        uncommitted.add(element)
        lastInput.set(element, Date.now())
      } else if (event.type === 'change') {
        uncommitted.delete(element)
        pendingCommit.delete(element)
      }
    }
    endHold()
  }
  const engaged = (event: Event) => {
    if (own() || !byPerson(event)) return
    const keyEvent = event.type === 'keydown' ? (event as KeyboardEvent) : null
    // Replay before App listeners re-render; on keydown keep `!used` during
    // replay so a window-capture redraw still restores focus and selection.
    if (keyEvent) endHold()
    used = true
    if (!keyEvent) endHold()
    if (!keyEvent || !NAV_KEYS.has(keyEvent.key))
      commitUnfocusedPending(event.target)
  }
  const onComposition = (active: boolean) => (event: Event) => {
    if (byPerson(event)) composing = active
  }
  document.addEventListener('focusin', (e) => noteSecret(e.target), true)
  for (const type of ['focusin', 'click', 'pointerdown', 'keydown'])
    document.addEventListener(type, describe, true)
  for (const type of ['input', 'change'])
    document.addEventListener(type, note, true)
  for (const type of ['pointerdown', 'keydown'])
    document.addEventListener(type, engaged, true)
  document.addEventListener('compositionstart', onComposition(true), true)
  document.addEventListener('compositionend', onComposition(false), true)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) composing = false
  })
  document.defaultView?.addEventListener('blur', onComposition(false))
  document.addEventListener(
    'blur',
    (event) => {
      if (own() || inStandby || !byPerson(event)) return
      composing = false
      const element = asElement(event.target)
      // Never commit on a blur before the person has acted in this frame.
      if (used && element && isValueField(element)) commitPending(element)
    },
    true,
  )
  document.addEventListener(
    'submit',
    (event) => {
      if (own() || inStandby) return
      const form = asElement(event.target)
      if (!form) return
      for (const element of [...pendingCommit.keys()])
        if (form.contains(element)) commitPending(element)
    },
    true,
  )
  document.addEventListener('keydown', (event: KeyboardEvent) => {
    const modified =
      event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
    const ime = composing || event.isComposing || event.keyCode === 229
    if (
      own() ||
      inStandby ||
      event.defaultPrevented ||
      event.key !== 'Enter' ||
      modified ||
      ime ||
      !byPerson(event)
    )
      return
    const element = asElement(event.target)
    if (!element || !commitsOnEnter(element)) return
    const restored = pendingCommit.get(element)
    if (restored === undefined) return
    if (element.value === restored) commitPending(element)
    else setTimeout(() => commitPending(element), 0)
  })

  const remember = (fields: Array<Found>) => {
    for (const one of fields)
      if (!initial.has(one.element)) initial.set(one.element, holds(one))
  }

  /** Puts the keyboard where it was, unless the person has used this document. */
  const giveFocus = () => {
    const next = focusing
    focusing = undefined
    if (!next || used || !next.element.isConnected) return
    focusField(next.element, next.entry)
  }

  return {
    /** Notes what each field holds before anything is restored into it. */
    remember: () => remember(fieldsOf(document)),

    read(): PlaceView {
      keepPainted()
      const now = Date.now()
      const all = fieldsOf(document)
      const times = new Map<string, number>()
      for (const one of all)
        for (const key of one.keys) times.set(key, (times.get(key) ?? 0) + 1)
      const active = document.activeElement as HTMLElement | null
      const fields: Array<PlaceField> = []
      let size = 0
      for (const one of all) {
        const { element, kind } = one
        const focused = element === active
        const dirty = changed.has(element)
        if ((!dirty && !focused) || secret.has(element)) continue
        // Only what names one field here; a repeated name is carried nowhere.
        const keys = one.keys.filter((key) => times.get(key) === 1)
        if (keys.length === 0 || element.value.length > MAX_PLACE_VALUE)
          continue
        const entry: PlaceField = { keys, kind, changed: dirty }
        const text = about.get(element) ?? contextOf(one)
        if (text) entry.text = text
        if (dirty) {
          if (kind === 'input:checkbox' || kind === 'input:radio')
            entry.checked = (element as HTMLInputElement).checked
          else if (tag(element) === 'select')
            entry.selected = JSON.parse(holds(one)) as Array<string>
          else {
            entry.value = element.value
            if (isValueField(element)) {
              if (uncommitted.has(element)) entry.uncommitted = true
              const at = lastInput.get(element)
              if (
                toReplay.has(element) ||
                (at !== undefined && now - at < RECENT_INPUT_MS)
              )
                entry.unsaved = true
            }
          }
        }
        if (focused) {
          entry.focused = true
          const selection = selectionOf(element)
          if (selection) entry.selection = selection
        }
        if (element.scrollTop || element.scrollLeft)
          entry.scroll = { top: element.scrollTop, left: element.scrollLeft }
        size += JSON.stringify(entry).length
        if (size > MAX_PLACE || fields.length >= MAX_PLACE_FIELDS) break
        fields.push(entry)
      }
      const place: PlaceView = { fields }
      // A focused button or link: by its id, and only when it has one.
      const id = active?.getAttribute('id')
      if (active && id && !all.some((one) => one.element === active))
        if (!['input', 'textarea', 'select'].includes(tag(active)))
          place.focus = { id, tag: tag(active) }
      const page = document.scrollingElement
      if (page && (page.scrollTop || page.scrollLeft))
        place.scroll = { top: page.scrollTop, left: page.scrollLeft }
      return place
    },

    /** The App has restored its own state, so a field it renders later may hold it. */
    adopted(): void {
      adopted = true
    },

    /**
     * Writes `place` into this document. A field the App has set since it was
     * remembered (its handoff, say) keeps what the App set, unless that is what
     * the old frame held at `before`, when the handoff was taken. What is not
     * rendered yet is waited for, and never written over the person's typing.
     * Resolves once all of it is placed, or after `within` ms; no field is set
     * after that.
     */
    restore(
      place: PlaceView,
      before?: PlaceView,
      within = RESTORE_MS,
      standby = false,
    ): Promise<void> {
      stopWaiting()
      focusing = undefined
      used = false
      canFocus = !standby
      if (standby) inStandby = true
      let pending = place.fields
      let focus = place.focus
      let scroll = place.scroll
      const taken = new Set<Element>()

      const attempt = (late: boolean) => {
        const fields = fieldsOf(document)
        remember(fields)
        const earlier = new Map<Element, Set<string>>()
        for (const entry of before?.fields ?? []) {
          const one = matching(entry, fields)
          const value = one ? wanted(one, entry) : null
          if (!one || value === null) continue
          const group =
            one.kind === 'input:radio'
              ? radiosWith(one.element as HTMLInputElement)
              : [one.element]
          for (const element of group)
            earlier.set(element, (earlier.get(element) ?? new Set()).add(value))
        }
        const found = pending.map((entry) => ({
          entry,
          one: matching(entry, fields),
        }))
        const waiting: Array<PlaceField> = []
        for (const { entry, one } of found) {
          if (one === undefined) waiting.push(entry)
          if (!one) continue
          const { element } = one
          // Two entries on one field would be a guess.
          if (found.filter((other) => other.one === one).length > 1) continue
          if (taken.has(element) || secret.has(element)) continue
          const value = wanted(one, entry)
          // Disabled, or a list without the choice yet: it may still be loading.
          if (
            element.disabled ||
            (value === null && entry.changed && tag(element) === 'select')
          ) {
            waiting.push(entry)
            continue
          }
          taken.add(element)
          const group =
            one.kind === 'input:radio'
              ? radiosWith(element as HTMLInputElement)
              : [element]
          if (group.some((member) => typed.has(member))) continue
          const current = holds(one)
          const untouched =
            current === written.get(element) ||
            earlier.get(element)?.has(current) ||
            (late && blank(one, current)) ||
            (current === initial.get(element) && !(late && adopted))
          const valueField = isValueField(element)
          const wantUncommitted = valueField && entry.uncommitted === true
          const wantUnsaved = valueField && entry.unsaved === true
          const syncMarks = (heldValue: string, first: string) => {
            if (!valueField) return
            if (wantUncommitted) {
              uncommitted.add(element)
              pendingCommit.set(element, heldValue)
            } else {
              uncommitted.delete(element)
              pendingCommit.delete(element)
            }
            if (wantUnsaved) {
              toReplay.set(element, {
                value: heldValue,
                first,
                field: { ...entry },
              })
              if (!answering) armQuiet()
              schedulePaint()
            } else {
              toReplay.delete(element)
            }
          }
          if (value !== null && !(element as HTMLInputElement).readOnly) {
            const first = initial.get(element) ?? current
            if (untouched) {
              about.set(element, contextOf(one))
              if (wantUnsaved) {
                if (current !== value) {
                  writing = true
                  try {
                    setNativeValue(element, value)
                  } finally {
                    writing = false
                  }
                }
              } else if (current !== value) {
                writing = true
                try {
                  write(one, value, wantUncommitted)
                } finally {
                  writing = false
                  armQuiet()
                }
              }
              // A radio's value is its group's, so each of them remembers it.
              const now = holds(one)
              for (const member of group) written.set(member, now)
              changed.add(element)
              syncMarks(now, first)
            } else if (valueField && current === value) {
              // Sync marks even when the App's handoff placed the value.
              changed.add(element)
              syncMarks(current, first)
            }
          }
          select(element, entry.selection)
          if (entry.scroll) {
            element.scrollTop = entry.scroll.top
            element.scrollLeft = entry.scroll.left
          }
          if (entry.focused) focusing = { element, entry }
        }
        pending = waiting
        const target = focus && document.getElementById(focus.id)
        if (focus && target && tag(target) === focus.tag) {
          focus = undefined
          focusing = { element: target }
        }
        const page = document.scrollingElement
        if (scroll && page && !page.scrollTop && !page.scrollLeft && !used) {
          page.scrollTop = scroll.top
          page.scrollLeft = scroll.left
          // A page not tall enough yet does not move.
          if (page.scrollTop || page.scrollLeft) scroll = undefined
        } else scroll = undefined
      }

      const left = () => pending.length > 0 || Boolean(focus) || Boolean(scroll)
      attempt(false)
      if (!left()) return Promise.resolve()
      return new Promise((resolve) => {
        let timer: ReturnType<typeof setTimeout> | undefined
        // A page that cannot scroll yet holds nothing back: only fields and
        // the keyboard are waited for.
        const placed = () => {
          if (pending.length === 0 && !focus) resolve()
        }
        const observer = new document.defaultView!.MutationObserver(() => {
          timer ??= setTimeout(() => {
            timer = undefined
            attempt(true)
            placed()
            if (!left()) stopWaiting()
          }, 50)
        })
        observer.observe(document.documentElement, {
          childList: true,
          subtree: true,
          characterData: true,
          attributes: true,
          attributeFilter: ['disabled'],
        })
        const deadline = setTimeout(() => stopWaiting(), within)
        stopWaiting = () => {
          observer.disconnect()
          clearTimeout(timer)
          clearTimeout(deadline)
          resolve()
        }
        placed()
      })
    },

    /**
     * Whether what the App does now may be its answer to a restored field. It
     * ends a moment after the last one on the active frame, or when the person
     * acts.
     */
    restoring: (): boolean => writing || answering,

    /** Something other than the restore is now driving the active App. */
    release(): void {
      endHold()
    },

    /**
     * Marks a standby replacement active, starts the post-restore quiet timer
     * if a hold is active, and puts the keyboard where it was unless `give` is
     * false or the person has already used this document.
     */
    focus(give = true): void {
      canFocus = give
      if (!give) focusing = undefined
      if (inStandby) {
        inStandby = false
        keepPainted()
        if (answering) {
          armQuiet()
          schedulePaint()
        } else if (toReplay.size > 0) {
          replayUnsaved()
        }
      }
      if (give) giveFocus()
      else focusing = undefined
    },
  }
}
