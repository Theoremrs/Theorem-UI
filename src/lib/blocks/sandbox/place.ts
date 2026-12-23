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
/** How long what the new revision has not rendered yet is waited for. */
const LATE_MS = 5000

interface Found {
  element: Field
  kind: string
  keys: Array<string>
}

const tag = (element: Element) => element.tagName.toLowerCase()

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

/**
 * The fields of a document, each with what it is known by, strongest first: its
 * id; else its form, kind and name; and, only for a field with neither, its
 * place among the fields like it in its form.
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
  for (const [group, members] of unnamed)
    members.forEach((one, index) =>
      one.keys.push(
        `at:${group}|${index}/${members.length}|${labelOf(one.element)}`,
      ),
    )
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
 * `change`, with no key or submit event. A checkbox or radio is clicked, because
 * a click is how an App (React among them) learns one changed; setting
 * `checked` would show a choice the App does not hold.
 */
function write(one: Found, value: string): void {
  const { element, kind } = one
  if (kind === 'input:checkbox' || kind === 'input:radio') {
    ;(element as HTMLInputElement).click()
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
 * type, which carries nothing; undefined while there is none to match.
 */
function matching(
  entry: PlaceField,
  fields: Array<Found>,
): Found | null | undefined {
  for (const key of entry.keys) {
    const found = fields.filter((one) => one.keys.includes(key))
    if (found.length === 0) continue
    return found.length === 1 && found[0]!.kind === entry.kind ? found[0] : null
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
  // Once a password, a field stays unread: a "show password" switch makes it text.
  const secret = new WeakSet<Element>()
  const initial = new WeakMap<Element, string>()
  const written = new WeakMap<Element, string>()
  let focusing: { element: HTMLElement; entry?: PlaceField } | undefined
  let used = false
  let wantsFocus = false
  let adopted = false
  let stopWaiting = () => {}

  const noteSecret = (target: EventTarget | null) => {
    const element = target as HTMLInputElement | null
    if (element?.type === 'password') secret.add(element)
  }
  const note = (event: Event) => {
    noteSecret(event.target)
    if (!byPerson(event)) return
    changed.add(event.target as Element)
    typed.add(event.target as Element)
  }
  const engaged = (event: Event) => {
    if (byPerson(event)) used = true
  }
  document.addEventListener(
    'focusin',
    (event) => noteSecret(event.target),
    true,
  )
  document.addEventListener('input', note, true)
  document.addEventListener('change', note, true)
  document.addEventListener('pointerdown', engaged, true)
  document.addEventListener('keydown', engaged, true)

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
        if (dirty) {
          if (kind === 'input:checkbox' || kind === 'input:radio')
            entry.checked = (element as HTMLInputElement).checked
          else if (tag(element) === 'select')
            entry.selected = JSON.parse(holds(one)) as Array<string>
          else entry.value = element.value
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
     */
    restore(place: PlaceView, before?: PlaceView): void {
      stopWaiting()
      focusing = undefined
      used = false
      wantsFocus = false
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
          if (
            value !== null &&
            !(element as HTMLInputElement).readOnly &&
            untouched
          ) {
            if (current !== value) write(one, value)
            written.set(element, holds(one))
            changed.add(element)
          }
          select(element, entry.selection)
          if (entry.scroll) {
            element.scrollTop = entry.scroll.top
            element.scrollLeft = entry.scroll.left
          }
          if (!entry.focused) continue
          focusing = { element, entry }
          // Shown already: the keyboard follows a field rendered this late.
          if (late && wantsFocus && document.hasFocus()) giveFocus()
        }
        pending = waiting
        const target = focus && document.getElementById(focus.id)
        if (focus && target && tag(target) === focus.tag) {
          focus = undefined
          focusing = { element: target }
          if (late && wantsFocus && document.hasFocus()) giveFocus()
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
      if (!left()) return
      let timer: ReturnType<typeof setTimeout> | undefined
      const observer = new document.defaultView!.MutationObserver(() => {
        timer ??= setTimeout(() => {
          timer = undefined
          attempt(true)
          if (!left()) stopWaiting()
        }, 50)
      })
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['disabled'],
      })
      const deadline = setTimeout(() => stopWaiting(), LATE_MS)
      stopWaiting = () => {
        observer.disconnect()
        clearTimeout(timer)
        clearTimeout(deadline)
      }
    },

    /** Puts the keyboard where it was, unless the person has already used this document. */
    focus(): void {
      wantsFocus = true
      giveFocus()
    },
  }
}
