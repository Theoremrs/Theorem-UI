// SOURCING: the platform's form elements, native value setters and input,
// change and click events. The person's place in an App, carried from the
// frame a new revision replaces to the new one: the fields they changed, and
// where the keyboard was. The page relays it (lib/blocks/carried-place.ts).
// Anything drawn or held in script is the App's to carry (`theorem.handoff`).
import { MAX_PLACE, MAX_PLACE_FIELDS, MAX_PLACE_VALUE } from './protocol'
import type { PlaceField, PlaceView } from './protocol'

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement

/** Inputs whose value is text. Password, file and hidden inputs are never read. */
const VALUE_INPUTS = new Set([
  'color',
  'date',
  'datetime-local',
  'email',
  'month',
  'number',
  'range',
  'search',
  'tel',
  'text',
  'time',
  'url',
  'week',
])
const PRIVATE_AUTOCOMPLETE = /password|one-time-code|\bcc-/i
/** How long `restore` waits for what is not rendered yet, when not told. */
const RESTORE_MS = 2000
/** How long after a restored field's events the App may still be answering them. */
const QUIET_MS = 1500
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

const tag = (element: Element) => element.tagName.toLowerCase()

/** Value inputs and textareas: fields whose `input` can precede `change`. */
function isValueField(
  element: Element,
): element is HTMLInputElement | HTMLTextAreaElement {
  const name = tag(element)
  if (name === 'textarea') return true
  if (name !== 'input') return false
  return VALUE_INPUTS.has((element as HTMLInputElement).type)
}

/** Single-line value inputs where pressing Enter commits an edited value. */
function commitsOnEnter(element: Element): element is HTMLInputElement {
  if (tag(element) !== 'input') return false
  const type = (element as HTMLInputElement).type
  return VALUE_INPUTS.has(type) && type !== 'range' && type !== 'color'
}

/** Whether a persistence RPC payload carries `needle` as string content. */
function carriesText(value: unknown, needle: string, depth = 0): boolean {
  if (!needle || depth > 6) return false
  if (typeof value === 'string') return value.includes(needle)
  if (Array.isArray(value))
    return value.some((item) => carriesText(item, needle, depth + 1))
  if (value && typeof value === 'object')
    return Object.values(value).some((item) =>
      carriesText(item, needle, depth + 1),
    )
  return false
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
    // The prototype's setter: a framework that tracks the value on the element
    // itself would otherwise see no change in the `input` that follows.
    const prototype =
      tag(element) === 'textarea'
        ? view.HTMLTextAreaElement.prototype
        : view.HTMLInputElement.prototype
    const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set
    if (setter) setter.call(element, value)
    else element.value = value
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
  // Value fields that had `input` without a following `change` yet.
  const uncommitted = new WeakSet<Element>()
  // Value fields edited without a persistence write sent since that edit.
  const unsaved = new Set<HTMLInputElement | HTMLTextAreaElement>()
  // Restored uncommitted fields mapped to the restored value, so a commit
  // fires `change` when the browser's own cached value matches and would not.
  const pendingCommit = new Map<
    HTMLInputElement | HTMLTextAreaElement,
    string
  >()
  // Restored value fields the old revision never persisted; kept until a
  // delayed persistence write goes out, the person acts, or the quiet ends.
  const unsavedRestored = new Set<HTMLInputElement | HTMLTextAreaElement>()
  // Once a password, a field stays unread: a "show password" switch makes it text.
  const secret = new WeakSet<Element>()
  const initial = new WeakMap<Element, string>()
  const written = new WeakMap<Element, string>()
  // What a field was shown with before the person changed it: the App may
  // reword a row in answer to the change.
  const about = new WeakMap<Element, string>()
  let focusing: { element: HTMLElement; entry?: PlaceField } | undefined
  let used = false
  let adopted = false
  let stopWaiting = () => {}
  // While `restore` sets a field, its events are its own, not the person's.
  let writing = false
  let writingSaved = false
  let heldRestore = false
  let inStandby = false
  let activeWaiters: Array<() => void> = []
  let composing = false
  let clearUnsavedRestoredScheduled = false
  let answering = false
  let quietTimer: ReturnType<typeof setTimeout> | undefined

  const clearQuiet = () => {
    answering = false
    heldRestore = false
    unsavedRestored.clear()
    if (quietTimer !== undefined) {
      clearTimeout(quietTimer)
      quietTimer = undefined
    }
  }
  const armQuiet = () => {
    if (quietTimer !== undefined) clearTimeout(quietTimer)
    answering = true
    const armedAt = Date.now()
    // Expiring by timer rather than a raw wall-clock check keeps a debounced
    // handler scheduled during `write` ahead of this expiry even if the event
    // loop stalls past `QUIET_MS`.
    quietTimer = setTimeout(() => {
      const lateness = Date.now() - armedAt - QUIET_MS
      if (lateness > 200) {
        quietTimer = setTimeout(() => {
          quietTimer = undefined
          answering = false
          heldRestore = false
          unsavedRestored.clear()
        }, 250)
        return
      }
      quietTimer = undefined
      answering = false
      heldRestore = false
      unsavedRestored.clear()
    }, QUIET_MS)
  }

  const commitPending = (element: HTMLInputElement | HTMLTextAreaElement) => {
    if (!pendingCommit.delete(element)) return
    uncommitted.delete(element)
    if (!element.isConnected || secret.has(element)) return
    // The person is committing now: release any restore hold before `change`.
    clearQuiet()
    const view = element.ownerDocument.defaultView
    if (!view) return
    element.dispatchEvent(new view.Event('change', { bubbles: true }))
  }

  const isTargetForField = (
    element: HTMLInputElement | HTMLTextAreaElement,
    target: EventTarget | null,
  ): boolean => {
    const view = document.defaultView
    if (!view || !target || !(target instanceof view.Node)) return false
    if (element === target || element.contains(target)) return true
    const label =
      target instanceof view.Element
        ? target.closest('label')
        : target.parentElement?.closest('label')
    return label?.control === element
  }

  /**
   * Commits any restored uncommitted field that does not hold focus once the
   * person acts elsewhere in the document or leaves the frame.
   *
   * Why: committing automatically on restore is wrong because an App's `change`
   * handler may submit, send, or run something before the person is done. Yet
   * when focus could not be put back into the field after the swap (the page
   * did not focus this frame, the new revision moved focus elsewhere, or the
   * person clicked away before focus arrived), the field will never get a
   * native `blur`. Keeping it pending until the person either enters and leaves
   * it, acts elsewhere in the App, or leaves the frame avoids both premature
   * commits and stranded text.
   */
  const commitUnfocusedPending = (target: EventTarget | null) => {
    if (pendingCommit.size === 0) return
    const active = document.activeElement
    for (const element of [...pendingCommit.keys()]) {
      if (!element.isConnected) {
        pendingCommit.delete(element)
        continue
      }
      if (element === active) continue
      if (isTargetForField(element, target)) continue
      commitPending(element)
    }
  }

  const noteSecret = (target: EventTarget | null) => {
    const element = target as HTMLInputElement | null
    if (element?.type === 'password') secret.add(element)
  }
  const describe = (event: Event) => {
    const element = event.target as Field | null
    // A target may be the document itself.
    if (writing || !(element instanceof document.defaultView!.Element)) return
    if (!element.matches(FIELDS) || changed.has(element)) return
    const kind = kindOf(element)
    if (kind) about.set(element, contextOf({ element, kind, keys: [] }))
  }
  const note = (event: Event) => {
    noteSecret(event.target)
    const element = event.target as Element | null
    if (
      writing ||
      !byPerson(event) ||
      !(element instanceof document.defaultView!.Element)
    )
      return
    clearQuiet()
    changed.add(element)
    typed.add(element)
    if (secret.has(element) || !isValueField(element)) return
    if (event.type === 'input') {
      uncommitted.add(element)
      unsaved.add(element)
    } else if (event.type === 'change') {
      uncommitted.delete(element)
      pendingCommit.delete(element)
    }
  }
  const engaged = (event: Event) => {
    if (writing || !byPerson(event)) return
    used = true
    clearQuiet()
    commitUnfocusedPending(event.target)
  }
  document.addEventListener(
    'focusin',
    (event) => noteSecret(event.target),
    true,
  )
  for (const type of ['focusin', 'click', 'pointerdown', 'keydown'])
    document.addEventListener(type, describe, true)
  document.addEventListener('input', note, true)
  document.addEventListener('change', note, true)
  document.addEventListener('pointerdown', engaged, true)
  document.addEventListener('keydown', engaged, true)
  document.addEventListener('compositionstart', () => (composing = true), true)
  document.addEventListener('compositionend', () => (composing = false), true)
  document.addEventListener(
    'blur',
    (event) => {
      if (writing || inStandby) return
      const element = event.target as Element | null
      if (
        !(element instanceof document.defaultView!.Element) ||
        !isValueField(element)
      )
        return
      // Ignore a startup script moving focus inside the frame before the person
      // has acted; the field stays pending for their next action instead.
      if (!used && (event as FocusEvent).relatedTarget !== null) return
      if (pendingCommit.has(element)) commitPending(element)
    },
    true,
  )
  document.addEventListener('keydown', (event: KeyboardEvent) => {
    if (
      writing ||
      inStandby ||
      event.defaultPrevented ||
      event.key !== 'Enter' ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      composing ||
      event.isComposing ||
      event.keyCode === 229 ||
      !byPerson(event)
    )
      return
    const element = event.target as Element | null
    if (
      !(element instanceof document.defaultView!.Element) ||
      !commitsOnEnter(element)
    )
      return
    const restored = pendingCommit.get(element)
    if (restored === undefined) return
    if (element.value === restored) {
      // Browser cached value matches restored value, so Enter will not fire a
      // native `change`; fire it now, ahead of any form submission.
      commitPending(element)
    } else {
      // The person edited further, so a browser that commits on Enter fires
      // native `change` in the default action (clearing `pendingCommit`). If
      // not, commit once this event turn completes.
      setTimeout(() => {
        if (pendingCommit.has(element)) commitPending(element)
      }, 0)
    }
  })
  document.defaultView?.addEventListener('blur', () => {
    if (writing || inStandby) return
    commitUnfocusedPending(null)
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
    next.element.focus({ preventScroll: true })
    if (!next.entry) return
    select(next.element, next.entry.selection)
    if (next.entry.scroll) {
      next.element.scrollTop = next.entry.scroll.top
      next.element.scrollLeft = next.entry.scroll.left
    }
  }

  return {
    /** Notes what each field holds before anything is restored into it. */
    remember: () => remember(fieldsOf(document)),

    read(): PlaceView {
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
              if (unsaved.has(element)) entry.unsaved = true
            }
          }
        }
        if (focused) {
          entry.focused = true
          const { selectionStart, selectionEnd, selectionDirection } =
            element as HTMLInputElement
          if (
            typeof selectionStart === 'number' &&
            typeof selectionEnd === 'number'
          )
            entry.selection = {
              start: selectionStart,
              end: selectionEnd,
              direction: selectionDirection ?? 'none',
            }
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
          if (
            value !== null &&
            !(element as HTMLInputElement).readOnly &&
            untouched
          ) {
            about.set(element, contextOf(one))
            if (current !== value) {
              if (wantUnsaved) unsavedRestored.add(element)
              writing = true
              writingSaved = !wantUnsaved
              try {
                write(one, value, wantUncommitted)
              } finally {
                writing = false
                writingSaved = false
                if (!wantUnsaved) heldRestore = true
                armQuiet()
              }
            }
            // A radio's value is its group's, so each of them remembers it.
            const now = holds(one)
            for (const member of group) written.set(member, now)
            changed.add(element)
            if (valueField) {
              if (wantUncommitted) {
                uncommitted.add(element)
                pendingCommit.set(element, now)
              } else {
                uncommitted.delete(element)
                pendingCommit.delete(element)
              }
              if (wantUnsaved) {
                unsaved.add(element)
                unsavedRestored.add(element)
              } else {
                const wasUnsaved = unsavedRestored.delete(element)
                unsaved.delete(element)
                if (wasUnsaved) {
                  heldRestore = true
                  armQuiet()
                }
              }
            }
          } else if (
            valueField &&
            value !== null &&
            !(element as HTMLInputElement).readOnly &&
            current === value &&
            wantUncommitted
          ) {
            // Even when the App's handoff placed the value, a script-set value
            // looks committed to the browser; track it so committing still fires.
            changed.add(element)
            uncommitted.add(element)
            pendingCommit.set(element, current)
            if (wantUnsaved) {
              unsaved.add(element)
              unsavedRestored.add(element)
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
     * ends a moment after the last one, or at once when the person acts.
     */
    restoring: (): boolean => writing || answering,

    /**
     * Whether a persistence write during a restore may go out because the old
     * revision never stored what was typed into a restored field.
     */
    allowUnsaved(params: unknown): boolean {
      if (writingSaved || unsavedRestored.size === 0) return false
      if (!heldRestore) return true
      for (const element of unsavedRestored) {
        if (!element.isConnected) continue
        const text = element.value
        if (text && carriesText(params, text)) return true
      }
      return false
    },

    /** Waits until a standby replacement is promoted, or undefined once active. */
    whenActive(): Promise<void> | undefined {
      if (!inStandby) return undefined
      return new Promise<void>((resolve) => {
        activeWaiters.push(resolve)
      })
    },

    /** Notes that a persistence write went out from this revision. */
    notedWrite(fromRestore: boolean): void {
      unsaved.clear()
      if (fromRestore && !clearUnsavedRestoredScheduled) {
        clearUnsavedRestoredScheduled = true
        queueMicrotask(() => {
          clearUnsavedRestoredScheduled = false
          unsavedRestored.clear()
        })
      }
    },

    /** Something other than the restore is now driving the App. */
    release(): void {
      clearQuiet()
    },

    /**
     * Marks a standby replacement active and, unless `give` is false or the
     * person has already used this document, puts the keyboard where it was.
     */
    focus(give = true): void {
      if (inStandby) {
        inStandby = false
        const waiters = activeWaiters
        activeWaiters = []
        for (const wake of waiters) wake()
      }
      if (give) giveFocus()
      else focusing = undefined
    },
  }
}
