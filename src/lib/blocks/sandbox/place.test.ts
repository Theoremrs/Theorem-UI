import { afterEach, expect, jest, spyOn, test } from 'bun:test'
import { keepPlace } from './place'
import type { PlaceView } from './protocol'

afterEach(() => {
  document.body.innerHTML = ''
})

const field = <TElement extends Element = HTMLInputElement>(selector: string) =>
  document.querySelector<TElement>(selector)!

/** One revision's document, watched as the bridge watches it. */
function revision(html: string) {
  document.body.innerHTML = html
  // Events a test dispatches are not trusted; here they stand for the person.
  return keepPlace(document, () => true)
}

function type(selector: string, value: string) {
  const element = field(selector)
  element.value = value
  element.dispatchEvent(new Event('input', { bubbles: true }))
}

/** Reads the old revision's place, then writes it into the new one. */
function patch(
  old: ReturnType<typeof keepPlace>,
  html: string,
  before?: PlaceView,
  restored?: () => void,
) {
  const place = old.read()
  const next = revision(html)
  next.remember()
  restored?.()
  next.restore(place, before)
  next.focus()
  return { place, next }
}

test('the focused field keeps its text, caret and the keyboard', () => {
  const old = revision(
    '<form><input name="who"><textarea id="note"></textarea></form>',
  )
  type('#note', 'half a sentence')
  const note = field<HTMLTextAreaElement>('#note')
  note.focus()
  note.setSelectionRange(5, 9, 'backward')

  patch(
    old,
    '<h1>v2</h1><form><textarea id="note"></textarea><input name="who"></form>',
  )

  const next = field<HTMLTextAreaElement>('#note')
  expect(next.value).toBe('half a sentence')
  expect(document.activeElement).toBe(next)
  expect([next.selectionStart, next.selectionEnd]).toEqual([5, 9])
})

test('a field is known by its id, else its name, else a label no other has', () => {
  const old = revision(
    '<form id="f"><input id="a"><input name="b"><input placeholder="third"></form>',
  )
  type('#a', 'by id')
  type('[name=b]', 'by name')
  type('[placeholder=third]', 'by place')

  patch(
    old,
    '<p></p><form id="f"><input id="a"><input name="b"><input placeholder="third"></form>',
  )

  expect(field('#a').value).toBe('by id')
  expect(field('[name=b]').value).toBe('by name')
  expect(field('[placeholder=third]').value).toBe('by place')
})

test('nothing is restored into a match that is not the only one', () => {
  const old = revision(
    '<input name="line"><input name="twin"><input name="twin">',
  )
  type('[name=line]', 'once')
  type('[name=twin]', 'which')

  // `line` is repeated in the new revision; `twin` was repeated in the old.
  patch(old, '<input name="line"><input name="line"><input name="twin">')

  for (const element of document.querySelectorAll('input'))
    expect(element.value).toBe('')
})

test('a field of another kind, or with no id, name or label, takes nothing', () => {
  const old = revision('<input id="a"><input><input>')
  type('#a', '12')
  type('input:not([id])', 'first of two')

  patch(old, '<input id="a" type="number"><input><input><input>')

  for (const element of document.querySelectorAll('input'))
    expect(element.value).toBe('')
})

test('password, file and hidden inputs are never read', () => {
  const html =
    '<input name="p" type="password"><input name="shown" type="password">' +
    '<input name="h" type="hidden" value="token"><input name="f" type="file">' +
    '<input name="c" autocomplete="cc-number"><input name="ok">'
  const old = revision(html)
  type('[name=p]', 'secret-one')
  type('[name=shown]', 'secret-two')
  field('[name=shown]').type = 'text'
  type('[name=shown]', 'secret-two!')
  field('[name=h]').dispatchEvent(new Event('change', { bubbles: true }))
  type('[name=c]', '4111')
  type('[name=ok]', 'plain')
  field('[name=p]').focus()

  const { place } = patch(
    old,
    html.replace('type="password"><input name="h"', '><input name="h"'),
  )

  expect(JSON.stringify(place)).not.toMatch(/secret|token|4111/)
  expect(place.fields.map((entry) => entry.keys[0])).toEqual([
    'name:|input:text|ok',
  ])
  expect(field('[name=p]').value).toBe('')
  expect(field('[name=shown]').value).toBe('')
  expect(document.activeElement).not.toBe(field('[name=p]'))
})

test('only what the person changed goes; a new default stays', () => {
  const old = revision('<input id="kept" value="1"><input id="mine" value="1">')
  type('#mine', '7')

  patch(old, '<input id="kept" value="5"><input id="mine" value="5">')

  expect(field('#kept').value).toBe('5')
  expect(field('#mine').value).toBe('7')
})

test('a tick, a choice and a selection are restored with their events', () => {
  const html =
    '<input id="c" type="checkbox">' +
    '<input type="radio" name="size" value="s" checked><input type="radio" name="size" value="l">' +
    '<select id="one"><option>a</option><option>b</option></select>' +
    '<select id="many" multiple><option>x</option><option>y</option></select>'
  const old = revision(html)
  field('#c').click()
  field('[value=l]').click()
  field<HTMLSelectElement>('#one').value = 'b'
  field('#one').dispatchEvent(new Event('change', { bubbles: true }))
  for (const option of field<HTMLSelectElement>('#many').options)
    option.selected = true
  field('#many').dispatchEvent(new Event('change', { bubbles: true }))

  const events: Array<string> = []
  const place = old.read()
  const next = revision(html)
  for (const kind of ['input', 'change', 'submit', 'keydown'])
    document.body.addEventListener(kind, (event) =>
      events.push(`${(event.target as Element).id || 'size'}:${kind}`),
    )
  next.restore(place)

  expect(field('#c').checked).toBe(true)
  expect(field('[value=l]').checked).toBe(true)
  expect(field<HTMLSelectElement>('#one').value).toBe('b')
  expect(
    [...field<HTMLSelectElement>('#many').selectedOptions].map((o) => o.value),
  ).toEqual(['x', 'y'])
  expect(events.filter((name) => name.startsWith('one'))).toEqual([
    'one:input',
    'one:change',
  ])
  expect(events.some((name) => /submit|keydown/.test(name))).toBe(false)
})

test('what the App restored itself is left alone', () => {
  const html =
    '<input id="q"><input type="radio" name="r" value="1" id="r1"><input type="radio" name="r" value="2" id="r2"><input type="radio" name="r" value="3" id="r3">'
  const old = revision(html)
  type('#q', 'typed')
  field('#r2').click()

  patch(old, html, undefined, () => {
    field('#q').value = 'from the handoff'
    field('#r3').checked = true
  })

  expect(field('#q').value).toBe('from the handoff')
  expect(field('#r3').checked).toBe(true)
})

test('text typed after the handoff was taken replaces the older copy it restored', () => {
  const old = revision('<input id="q">')
  type('#q', 'abc')
  const before = old.read()
  type('#q', 'abcdef')

  patch(old, '<input id="q">', before, () => {
    field('#q').value = 'abc'
  })

  expect(field('#q').value).toBe('abcdef')
})

test('a second write carries what was typed since the first', () => {
  const old = revision('<input id="q">')
  type('#q', 'ab')
  const first = old.read()
  document.body.innerHTML = '<input id="q">'
  const next = keepPlace(document, () => false)
  next.restore(first)
  next.restore({
    fields: [{ ...first.fields[0]!, value: 'abcd' }],
  })

  expect(field('#q').value).toBe('abcd')
})

test('a later patch still carries what an earlier one restored', () => {
  const old = revision('<input id="q">')
  type('#q', 'stays')
  const { next } = patch(old, '<input id="q">')
  patch(next, '<input id="q">')

  expect(field('#q').value).toBe('stays')
})

test('a focused button keeps the keyboard by its id', () => {
  const old = revision('<button id="go">Go</button>')
  field('#go').focus()

  patch(old, '<button id="go">Go again</button>')

  expect(document.activeElement).toBe(field('#go'))
})

test('the keyboard is not moved once the person has used the new document', () => {
  const old = revision('<input id="a"><input id="b">')
  field('#a').focus()
  const place = old.read()
  const next = revision('<input id="a"><input id="b">')
  next.restore(place)
  field('#b').focus()
  field('#b').dispatchEvent(new Event('pointerdown', { bubbles: true }))
  next.focus()

  expect(document.activeElement).toBe(field('#b'))
})

/** Long enough for a late render to be noticed. */
const noticed = () => new Promise((resolve) => setTimeout(resolve, 80))

/** As the App rendering after the swap. */
const render = (html: string) => {
  document.body.insertAdjacentHTML('beforeend', html)
  return noticed()
}

test('a field rendered late is restored before the restore resolves', async () => {
  const old = revision('<input id="note">')
  type('#note', 'kept for later')
  field('#note').focus()
  field('#note').setSelectionRange(1, 4)
  const place = old.read()
  const next = revision('<p>loading</p>')

  const restored = next.restore(place)
  await render('<input id="note">')
  await restored
  next.focus()

  const note = field('#note')
  expect(note.value).toBe('kept for later')
  expect(document.activeElement).toBe(note)
  expect([note.selectionStart, note.selectionEnd]).toEqual([1, 4])
})

test('nothing is set once the time to restore is over', async () => {
  const old = revision('<input id="note"><input id="c" type="checkbox">')
  type('#note', 'too late')
  field('#c').click()
  const place = old.read()
  const next = revision('<p>loading</p>')

  await next.restore(place, undefined, 40)
  let changes = 0
  document.body.addEventListener('change', () => changes++)
  await render('<input id="note"><input id="c" type="checkbox">')

  expect(field('#note').value).toBe('')
  expect(field('#c').checked).toBe(false)
  expect(changes).toBe(0)
})

test('a late field is not written over what the person typed in it', async () => {
  const old = revision('<input id="note">')
  type('#note', 'older')

  patch(old, '')
  document.body.innerHTML = '<input id="note">'
  type('#note', 'newer')
  await noticed()

  expect(field('#note').value).toBe('newer')
})

test('after a handoff, a late field keeps what the App restored into it', async () => {
  const old = revision('<input id="restored"><input id="empty">')
  type('#restored', 'typed')
  type('#empty', 'typed too')

  // The bridge says so once the adopter has answered; restore comes after.
  const place = old.read()
  const next = revision('')
  next.adopted()
  next.restore(place)
  await render('<input id="restored" value="from handoff"><input id="empty">')

  expect(field('#restored').value).toBe('from handoff')
  expect(field('#empty').value).toBe('typed too')
})

test('a choice is made once the list has loaded it', async () => {
  const old = revision(
    '<select id="pick"><option>one</option><option>two</option></select>',
  )
  const pick = field<HTMLSelectElement>('#pick')
  pick.value = 'two'
  pick.dispatchEvent(new Event('change', { bubbles: true }))

  patch(old, '<select id="pick"></select>')
  field<HTMLSelectElement>('#pick').innerHTML =
    '<option>one</option><option>two</option>'
  await noticed()

  expect(field<HTMLSelectElement>('#pick').value).toBe('two')
})

// `revision` treats every event as the person's, so these also hold what a
// browser's trusted events from `click()` would do.
test.each(['checkbox', 'radio'])(
  'restoring a %s twice keeps what the person last chose',
  (kind) => {
    const html = `<input type="${kind}" name="r" id="a" value="a"><input type="${kind}" name="r" id="b" value="b">`
    const old = revision(html)
    field('#a').click()
    const first = old.read()
    if (kind === 'checkbox') field('#a').click()
    field('#b').click()
    const second = old.read()
    const next = revision(html)

    next.restore(first)
    expect([field('#a').checked, field('#b').checked]).toEqual([true, false])
    next.restore(second)

    expect([field('#a').checked, field('#b').checked]).toEqual([false, true])
  },
)

test('unnamed fields are not matched by position without a label', () => {
  const old = revision('<div>Width <input></div><div>Height <input></div>')
  type('input', '640')

  patch(old, '<div>Height <input></div><div>Width <input></div>')

  for (const element of document.querySelectorAll('input'))
    expect(element.value).toBe('')
})

test.each([
  [
    'a list item',
    (i: number, text: string) =>
      `<li>${text}<input type="checkbox" id="task-${i}"></li>`,
  ],
  [
    'a plain row',
    (i: number, text: string) =>
      `<div>${text} <input type="checkbox" id="task-${i}" aria-label="Done"></div>`,
  ],
  [
    'a label beside it',
    (i: number, text: string) =>
      `<div><input type="checkbox" id="task-${i}"><label for="task-${i}">${text}</label></div>`,
  ],
  [
    'a text field in a row',
    (i: number, text: string) => `<li>${text}<input id="task-${i}"></li>`,
  ],
  [
    'a numbered text field',
    (i: number, text: string) =>
      `<div><span>${text}</span><input id="task-${i}"></div>`,
  ],
])(
  'an index id in %s does not take the next row once the first is gone',
  (_, row) => {
    const old = revision(row(0, 'buy milk') + row(1, 'pay rent'))
    const first = field('#task-0')
    if (first.type === 'checkbox') first.click()
    else type('#task-0', '2 litres')

    patch(old, row(0, 'pay rent'))

    expect(field('#task-0').checked).toBe(false)
    expect(field('#task-0').value).not.toBe('2 litres')
  },
)

test('a row reworded in answer to the tick is still the same row', () => {
  const html =
    '<ul><li><input type="checkbox" id="t"> <span>buy milk</span></li></ul>'
  const old = revision(html)
  document.addEventListener('change', reword)
  function reword() {
    document.querySelector('span')!.textContent = 'buy milk (done)'
  }
  field('#t').click()
  document.removeEventListener('change', reword)

  patch(old, html)

  expect(field('#t').checked).toBe(true)
})

test('restoring a tick does not set off the row around it', () => {
  const html = '<div id="row"><input type="checkbox" id="pick"> invoice 7</div>'
  const old = revision(html)
  field('#pick').click()
  const log: Array<string> = []

  patch(old, html, undefined, () => {
    field('#row').addEventListener('click', () => log.push('row action'))
    field('#pick').addEventListener('click', () => log.push('click'))
    field('#row').addEventListener('change', () => log.push('change'))
  })

  expect(field('#pick').checked).toBe(true)
  expect(log).toEqual(['click', 'change'])
})

test('the App is answering a restore from its first field until a moment after', async () => {
  const old = revision('<input id="q">')
  type('#q', 'typed')
  field('#q').dispatchEvent(new Event('change', { bubbles: true }))
  const place = old.read()
  document.body.innerHTML = '<input id="q">'
  const next = keepPlace(document, () => false)
  let during = false
  field('#q').addEventListener('change', () => (during = next.restoring()))
  expect(next.restoring()).toBe(false)

  await next.restore(place)

  expect(during).toBe(true)
  expect(next.restoring()).toBe(true)
  next.release()
  expect(next.restoring()).toBe(false)
})

test('a restore that sets nothing holds nothing back', async () => {
  const next = revision('<input id="q">')

  await next.restore({ fields: [] })

  expect(next.restoring()).toBe(false)
})

test('the person acting ends the answer to a restore', async () => {
  const old = revision('<input id="q">')
  type('#q', 'typed')
  const place = old.read()
  const next = revision('<input id="q">')
  await next.restore(place)
  expect(next.restoring()).toBe(true)

  field('#q').dispatchEvent(new Event('pointerdown', { bubbles: true }))

  expect(next.restoring()).toBe(false)
})

test('uncommitted text restores with input only and commits once on blur', async () => {
  const old = revision('<input id="q"><button id="other">Other</button>')
  const q1 = field('#q')
  q1.focus()
  q1.value = 'invoice 7'
  q1.dispatchEvent(new Event('input', { bubbles: true }))
  const place = old.read()
  expect(place.fields[0]?.uncommitted).toBe(true)

  const next = revision('<input id="q"><button id="other">Other</button>')
  const events: Array<string> = []
  const q2 = field('#q')
  q2.addEventListener('input', () => events.push(`input:${q2.value}`))
  q2.addEventListener('change', () => events.push(`change:${q2.value}`))

  await next.restore(place)
  next.focus()
  expect(q2.value).toBe('invoice 7')
  expect(events).toEqual(['input:invoice 7'])

  // Trusted blur commits once and ends the restore hold.
  q2.dispatchEvent(new FocusEvent('blur'))
  await Promise.resolve()
  expect(events).toEqual(['input:invoice 7', 'change:invoice 7'])
  expect(next.restoring()).toBe(false)

  // A second blur does not fire change again.
  q2.dispatchEvent(new FocusEvent('blur'))
  await Promise.resolve()
  expect(events).toEqual(['input:invoice 7', 'change:invoice 7'])
})

test('Enter commits once in a single-line input; never in textarea, range, color, modified, prevented or IME', async () => {
  const old = revision(
    '<input id="q" type="text"><textarea id="t"></textarea><input id="r" type="range" min="0" max="10"><input id="c" type="color">',
  )
  for (const [sel, val] of [
    ['#q', 'invoice 7'],
    ['#t', 'multi\nline'],
    ['#r', '5'],
    ['#c', '#ff0000'],
  ] as const) {
    const el = field(sel)
    el.value = val
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
  const place = old.read()

  const next = revision(
    '<input id="q" type="text"><textarea id="t"></textarea><input id="r" type="range" min="0" max="10"><input id="c" type="color">',
  )
  const changes: Array<string> = []
  for (const sel of ['#q', '#t', '#r', '#c']) {
    field(sel).addEventListener('change', () => changes.push(sel))
  }
  await next.restore(place)

  // Non-text-Enter controls ignore Enter.
  for (const sel of ['#t', '#r', '#c']) {
    field(sel).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    )
  }
  expect(changes).toEqual([])

  // Modified Enter and non-commit keys do nothing.
  const q = field('#q')
  for (const init of [
    { key: 'Enter', ctrlKey: true },
    { key: 'Enter', metaKey: true },
    { key: 'Enter', altKey: true },
    { key: 'Enter', shiftKey: true },
    { key: 'c', ctrlKey: true },
    { key: 'Escape' },
    { key: 'Backspace' },
  ]) {
    q.dispatchEvent(new KeyboardEvent('keydown', { ...init, bubbles: true }))
  }
  expect(changes).toEqual([])

  // Prevented Enter does nothing.
  const prevent = (e: KeyboardEvent) => e.preventDefault()
  q.addEventListener('keydown', prevent)
  q.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    }),
  )
  q.removeEventListener('keydown', prevent)
  expect(changes).toEqual([])

  // Enter during IME composition does nothing.
  q.dispatchEvent(new Event('compositionstart', { bubbles: true }))
  q.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  expect(changes).toEqual([])

  // Stuck IME composition resets on window blur so Enter commits afterwards.
  window.dispatchEvent(new Event('blur'))
  q.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  expect(changes).toEqual(['#q'])

  // Leaving after Enter does not commit a second time.
  q.dispatchEvent(new FocusEvent('blur'))
  expect(changes).toEqual(['#q'])
})

test('Tab in another field, Ctrl+C, Escape and Backspace commit nothing; form submit commits only that form once', async () => {
  const old = revision(
    '<form id="f1"><input id="a"><input id="other"></form><form id="f2"><input id="b"></form>',
  )
  field('#a').value = 'alpha'
  field('#a').dispatchEvent(new Event('input', { bubbles: true }))
  field('#b').value = 'beta'
  field('#b').dispatchEvent(new Event('input', { bubbles: true }))
  const place = old.read()

  const next = revision(
    '<form id="f1"><input id="a"><input id="other"></form><form id="f2"><input id="b"></form>',
  )
  const changes: Array<string> = []
  field('#a').addEventListener('change', () => changes.push('a'))
  field('#b').addEventListener('change', () => changes.push('b'))
  await next.restore(place)

  // Keys in another field commit nothing.
  for (const init of [
    { key: 'Tab' },
    { key: 'c', ctrlKey: true },
    { key: 'Escape' },
    { key: 'Backspace' },
  ]) {
    field('#other').dispatchEvent(
      new KeyboardEvent('keydown', { ...init, bubbles: true }),
    )
  }
  expect(changes).toEqual([])

  // Submitting form 1 commits #a ahead of submit handlers and leaves #b alone.
  const order: Array<string> = []
  field('#a').addEventListener('change', () => order.push('change:a'))
  document.getElementById('f1')!.addEventListener('submit', (e) => {
    e.preventDefault()
    order.push('submit:f1')
  })
  document
    .getElementById('f1')!
    .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  expect(changes).toEqual(['a'])
  expect(order).toEqual(['change:a', 'submit:f1'])

  // A second submit does not commit #a again.
  document
    .getElementById('f1')!
    .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  expect(changes).toEqual(['a'])
})

test('typing more and leaving fires change once; deleting back to restored value still commits on blur', async () => {
  const old = revision('<input id="q">')
  field('#q').value = 'invoice 7'
  field('#q').dispatchEvent(new Event('input', { bubbles: true }))
  const place = old.read()

  // Case 1: browser fires change after typing more; blur must not duplicate it.
  const next1 = revision('<input id="q">')
  const q1 = field('#q')
  let count1 = 0
  q1.addEventListener('change', () => count1++)
  await next1.restore(place)
  q1.value = 'invoice 78'
  q1.dispatchEvent(new Event('input', { bubbles: true }))
  q1.dispatchEvent(new Event('change', { bubbles: true }))
  q1.dispatchEvent(new FocusEvent('blur'))
  expect(count1).toBe(1)

  // Case 2: typing more then deleting back to restored value still commits on blur.
  const next2 = revision('<input id="q">')
  const q2 = field('#q')
  let count2 = 0
  q2.addEventListener('change', () => count2++)
  await next2.restore(place)
  q2.value = 'invoice 78'
  q2.dispatchEvent(new Event('input', { bubbles: true }))
  q2.value = 'invoice 7'
  q2.dispatchEvent(new Event('input', { bubbles: true }))
  q2.dispatchEvent(new FocusEvent('blur'))
  await Promise.resolve()
  expect(count2).toBe(1)
})

test('untrusted blur, keydown, submit and compositionstart are ignored', async () => {
  const old = revision('<form id="f"><input id="q"></form>')
  field('#q').value = 'invoice 7'
  field('#q').dispatchEvent(new Event('input', { bubbles: true }))
  const place = old.read()

  document.body.innerHTML = '<form id="f"><input id="q"></form>'
  const next = keepPlace(document, () => false)
  let changes = 0
  const q = field('#q')
  q.addEventListener('change', () => changes++)
  await next.restore(place)

  q.dispatchEvent(new FocusEvent('blur'))
  q.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  document
    .getElementById('f')!
    .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  q.dispatchEvent(new Event('compositionstart', { bubbles: true }))
  expect(changes).toBe(0)
})

test('unfocused uncommitted field when App steals focus stays uncommitted until touched', async () => {
  const old = revision('<input id="q"><button id="other">Other</button>')
  const q1 = field('#q')
  q1.focus()
  q1.value = 'invoice 7'
  q1.dispatchEvent(new Event('input', { bubbles: true }))
  const place = old.read()

  const next = revision('<input id="q"><button id="other">Other</button>')
  const q2 = field('#q')
  const other = document.getElementById('other') as HTMLButtonElement
  let changes = 0
  q2.addEventListener('change', () => changes++)
  q2.addEventListener('focus', () => other.focus(), { once: true })

  await next.restore(place)
  next.focus()
  expect(document.activeElement).toBe(other)
  // Focus-steal blur during giveFocus must not prematurely commit.
  expect(changes).toBe(0)

  // Clicking elsewhere without touching #q leaves #q uncommitted (documented limit).
  other.dispatchEvent(new Event('pointerdown', { bubbles: true }))
  other.click()
  expect(changes).toBe(0)

  // Touching #q and blurring commits it once.
  q2.focus()
  q2.dispatchEvent(new FocusEvent('blur'))
  expect(changes).toBe(1)
})

test('uncommitted mark survives two quick swaps and already-committed fields do not re-commit', async () => {
  const v1 = revision('<input id="u"><input id="c">')
  field('#u').value = 'draft'
  field('#u').dispatchEvent(new Event('input', { bubbles: true }))
  type('#c', 'done')
  field('#c').dispatchEvent(new Event('change', { bubbles: true }))
  const p1 = v1.read()
  expect(p1.fields.find((f) => f.keys.includes('id:u'))?.uncommitted).toBe(true)
  expect(
    p1.fields.find((f) => f.keys.includes('id:c'))?.uncommitted,
  ).toBeUndefined()

  const v2 = revision('<input id="u"><input id="c">')
  await v2.restore(p1)
  const p2 = v2.read()
  expect(p2.fields.find((f) => f.keys.includes('id:u'))?.uncommitted).toBe(true)
  expect(
    p2.fields.find((f) => f.keys.includes('id:c'))?.uncommitted,
  ).toBeUndefined()

  const v3 = revision('<input id="u"><input id="c">')
  const changes: Array<string> = []
  field('#u').addEventListener('change', () => changes.push('u'))
  field('#c').addEventListener('change', () => changes.push('c'))
  await v3.restore(p2)
  expect(changes).toEqual(['c'])
  field('#c').dispatchEvent(new FocusEvent('blur'))
  field('#u').dispatchEvent(new FocusEvent('blur'))
  await Promise.resolve()
  expect(changes).toEqual(['c', 'u'])
})

test('a debounced answer stays held when the clock jumps past the quiet window before its timer runs', async () => {
  let now = 10_000
  const clock = spyOn(Date, 'now').mockImplementation(() => now)
  const old = revision('<input id="q">')
  type('#q', 'invoice 7')
  field('#q').dispatchEvent(new Event('change', { bubbles: true }))
  const place = old.read()
  document.body.innerHTML = '<input id="q">'
  const next = keepPlace(document, () => false)
  try {
    let heldWhenDebouncedRan: boolean | undefined
    const debounced = new Promise<void>((resolve) => {
      field('#q').addEventListener('change', () => {
        setTimeout(() => {
          heldWhenDebouncedRan = next.restoring()
          resolve()
        }, 25)
      })
    })

    await next.restore(place)
    // Simulate wall-clock jumping past the 3000ms quiet window while stalled.
    now += 4_000
    await debounced

    expect(heldWhenDebouncedRan).toBe(true)
    expect(next.restoring()).toBe(true)
  } finally {
    next.release()
    clock.mockRestore()
  }
})

test('an innerHTML-redrawing App keeps settled fields across standby, hold, timer and per-input redraws', async () => {
  const makeApp = () => {
    const state = { a: '', b: '', saved: '' }
    const draw = () => {
      document.body.innerHTML = `<p>${state.saved}</p><input id="a" value="${state.a}"><input id="b" value="${state.b}">`
    }
    const onInput = (e: Event) => {
      const t = e.target as HTMLInputElement
      if (t.id === 'a' || t.id === 'b') state[t.id] = t.value
    }
    document.addEventListener('input', onInput)
    draw()
    return {
      state,
      draw,
      stop: () => document.removeEventListener('input', onInput),
    }
  }
  const typeIn = (id: string, v: string) => {
    const e = document.getElementById(id) as HTMLInputElement
    e.value = v
    e.dispatchEvent(new Event('input', { bubbles: true }))
  }
  const run = async (
    when: 'never' | 'standby' | 'hold' | 'timer',
    redrawOnInput = false,
  ) => {
    const one = makeApp()
    const old = keepPlace(document, () => true)
    typeIn('a', 'invoice 7')
    typeIn('b', 'second')
    const place = old.read()
    one.stop()

    const two = makeApp()
    const next = keepPlace(document, () => true)
    if (redrawOnInput) document.addEventListener('input', two.draw)
    next.remember()
    await next.restore(place)
    if (when === 'standby') two.draw()
    next.focus()
    if (when === 'hold') two.draw()
    if (when === 'timer') {
      await new Promise((r) => setTimeout(r, 30))
      two.draw()
    }
    const dom = ['a', 'b'].map(
      (id) => (document.getElementById(id) as HTMLInputElement).value,
    )
    two.stop()
    document.removeEventListener('input', two.draw)
    return { dom, state: [two.state.a, two.state.b] }
  }

  const want = { dom: ['invoice 7', 'second'], state: ['invoice 7', 'second'] }
  expect(await run('never')).toEqual(want)
  expect(await run('standby')).toEqual(want)
  expect(await run('hold')).toEqual(want)
  expect(await run('timer')).toEqual(want)
  expect(await run('never', true)).toEqual(want)
})

test('innerHTML-redrawing restore keeps pendingCommit, uncommitted, changed, selection and scroll on all fields', async () => {
  const v1 = revision('<input id="a"><input id="b">')
  const a1 = field('#a')
  a1.value = 'alpha'
  a1.focus()
  a1.setSelectionRange(1, 4)
  a1.scrollLeft = 12
  a1.dispatchEvent(new Event('input', { bubbles: true }))
  const b1 = field('#b')
  b1.value = 'beta'
  b1.dispatchEvent(new Event('input', { bubbles: true }))
  const place1 = v1.read()

  const state = { a: '', b: '' }
  const changes: Array<string> = []
  const draw = () => {
    document.body.innerHTML = `<input id="a" value="${state.a}"><input id="b" value="${state.b}">`
  }
  const onInput = (e: Event) => {
    const t = e.target as HTMLInputElement
    if (t.id === 'a' || t.id === 'b') {
      state[t.id] = t.value
      draw()
    }
  }
  const onChange = (e: Event) => {
    const t = e.target as HTMLInputElement
    changes.push(`${t.id}:${t.value}`)
  }
  document.addEventListener('input', onInput)
  document.addEventListener('change', onChange)
  draw()
  const v2 = keepPlace(document, () => true)
  try {
    await v2.restore(place1)

    expect(field('#a').value).toBe('alpha')
    expect(field('#b').value).toBe('beta')
    expect(field('#a').selectionStart).toBe(1)
    expect(field('#a').selectionEnd).toBe(4)
    expect(field('#a').scrollLeft).toBe(12)

    // Both #a and #b still carry forward on read() before blur.
    const place2 = v2.read()
    expect(
      place2.fields.map((f) => [f.keys[0], f.value, f.uncommitted]),
    ).toEqual([
      ['id:a', 'alpha', true],
      ['id:b', 'beta', true],
    ])

    // Blurring both live nodes commits both #a and #b exactly once.
    field('#a').dispatchEvent(new FocusEvent('blur'))
    field('#b').dispatchEvent(new FocusEvent('blur'))
    await Promise.resolve()
    expect(changes).toEqual(['a:alpha', 'b:beta'])
  } finally {
    document.removeEventListener('input', onInput)
    document.removeEventListener('change', onChange)
  }
})

test('blur fired synchronously right before innerHTML detaches a focused node does not commit or end restoring()', async () => {
  const v1 = revision('<input id="a">')
  field('#a').value = 'invoice 7'
  field('#a').dispatchEvent(new Event('input', { bubbles: true }))
  const place = v1.read()

  const v2 = revision('<input id="a">')
  await v2.restore(place)
  v2.focus()
  const doomed = field('#a')
  let changes = 0
  doomed.addEventListener('change', () => changes++)
  expect(v2.restoring()).toBe(true)

  // Chromium fires a synchronous trusted blur while isConnected is still true, right before innerHTML unlinks the node.
  doomed.dispatchEvent(new FocusEvent('blur'))
  document.body.innerHTML = '<input id="a" value="invoice 7">'
  expect(doomed.isConnected).toBe(false)
  await Promise.resolve()
  expect(changes).toBe(0)
  expect(v2.restoring()).toBe(true)
})

test('late redraw during restore does not clobber caret, focus or commit when the person already typed in a field or its radio group', async () => {
  const v1 = revision(
    '<input id="a"><input type="radio" name="size" value="s"><input type="radio" name="size" value="m"><input id="b">',
  )
  field('#a').value = 'alpha'
  field('#a').focus()
  field('#a').setSelectionRange(0, 5)
  field('#a').dispatchEvent(new Event('input', { bubbles: true }))
  const s1 = field<HTMLInputElement>('input[value="s"]')
  s1.checked = true
  s1.dispatchEvent(new Event('change', { bubbles: true }))
  field('#b').value = 'beta'
  field('#b').dispatchEvent(new Event('input', { bubbles: true }))
  const place1 = v1.read()

  const state = { a: '', size: '', b: '' }
  const changes: Array<string> = []
  const draw = (withB: boolean) => {
    document.body.innerHTML =
      `<input id="a" value="${state.a}">` +
      `<input type="radio" name="size" value="s"${state.size === 's' ? ' checked' : ''}>` +
      `<input type="radio" name="size" value="m"${state.size === 'm' ? ' checked' : ''}>` +
      (withB ? `<input id="b" value="${state.b}">` : '')
  }
  const onInput = (e: Event) => {
    const t = e.target as HTMLInputElement
    if (t.id === 'a') state.a = t.value
    if (t.id === 'b') {
      state.b = t.value
      draw(true)
    }
  }
  const onChange = (e: Event) => {
    const t = e.target as HTMLInputElement
    if (t.name === 'size' && t.checked) state.size = t.value
    changes.push(`${t.id || t.value}:${t.value}`)
  }
  document.addEventListener('input', onInput)
  document.addEventListener('change', onChange)
  draw(false)
  const v2 = keepPlace(document, () => true)
  try {
    const restoring = v2.restore(place1, undefined, 500)
    // Person types in #a and switches radio group from "s" to "m" before #b mounts.
    const a1 = field('#a')
    a1.value = 'alpha-new'
    a1.focus()
    a1.setSelectionRange(9, 9)
    a1.dispatchEvent(new Event('input', { bubbles: true }))
    const m1 = field<HTMLInputElement>('input[value="m"]')
    m1.checked = true
    m1.dispatchEvent(new Event('change', { bubbles: true }))
    changes.length = 0

    // Late #b arrives and triggers innerHTML redraw replacing #a and both radios.
    const bEl = document.createElement('input')
    bEl.id = 'b'
    document.body.appendChild(bEl)
    await restoring

    // #a's caret was NOT clobbered back to (0, 5), and neither #a nor the radio group was re-bound.
    const a2 = field('#a')
    expect([a2.selectionStart, a2.selectionEnd]).not.toEqual([0, 5])
    a2.dispatchEvent(new FocusEvent('blur'))
    field('#b').dispatchEvent(new FocusEvent('blur'))
    await Promise.resolve()
    expect(changes).toEqual(['b:beta'])
    // focus() must not clobber #a's caret either.
    v2.focus()
    expect([field('#a').selectionStart, field('#a').selectionEnd]).not.toEqual([
      0, 5,
    ])
    // Radio group kept the person's "m" choice and was not marked changed from restore.
    expect(field<HTMLInputElement>('input[value="m"]').checked).toBe(true)
    expect(
      v2.read().fields.find((f) => f.keys[0] === 'name:|input:radio|size|s'),
    ).toBeUndefined()
  } finally {
    document.removeEventListener('input', onInput)
    document.removeEventListener('change', onChange)
  }
})

test('leaving a restored field outside the page: inline-edit unmount during quiet window still commits, and after quiet window change precedes blur', async () => {
  const v1 = revision('<input id="q">')
  field('#q').value = 'invoice 7'
  field('#q').focus()
  field('#q').dispatchEvent(new Event('input', { bubbles: true }))
  const place = v1.read()

  // Case 1: during the 3 s quiet window, focus leaves the page (hasFocus() === false)
  // and the App's onBlur unmounts the inline-edit input -> change still fires.
  const v2a = revision('<div id="wrap"><input id="q"></div>')
  const qA = field('#q')
  const changesA: Array<string> = []
  qA.addEventListener('change', () => changesA.push(qA.value))
  qA.addEventListener('blur', () => {
    document.getElementById('wrap')!.innerHTML = '<span>invoice 7</span>'
  })
  await v2a.restore(place)
  v2a.focus()
  const hasFocus = spyOn(document, 'hasFocus').mockReturnValue(false)
  try {
    qA.dispatchEvent(new FocusEvent('blur'))
    await Promise.resolve()
    expect(changesA).toEqual(['invoice 7'])
  } finally {
    hasFocus.mockRestore()
  }

  // Case 2: once the 3 s quiet window has ended (still !used), blur commits synchronously
  // so change runs BEFORE the App's own blur handler.
  jest.useFakeTimers()
  try {
    const v2b = revision('<input id="q">')
    const order: Array<string> = []
    field('#q').addEventListener('change', () => order.push('change'))
    field('#q').addEventListener('blur', () => order.push('blur'))
    await v2b.restore(place)
    v2b.focus()
    jest.advanceTimersByTime(3500)
    field('#q').dispatchEvent(new FocusEvent('blur'))
    expect(order).toEqual(['change', 'blur'])
  } finally {
    jest.useRealTimers()
  }
})

test('input on a page of 2,000 fields does not query the document', () => {
  document.body.innerHTML = Array.from(
    { length: 2000 },
    (_, i) => `<input aria-label="cell-${i}">`,
  ).join('')
  const v1 = keepPlace(document, () => true)
  const first = document.querySelector('input')!
  const qsa = spyOn(document, 'querySelectorAll')
  try {
    for (let k = 0; k < 5; k++) {
      first.value = `v${k}`
      first.dispatchEvent(new Event('input', { bubbles: true }))
    }
    expect(qsa).not.toHaveBeenCalled()
  } finally {
    qsa.mockRestore()
  }
  expect(v1.read().fields).toHaveLength(1)
})

test('an innerHTML redraw after restore() finishes drops restored marks while keeping the value the App drew', async () => {
  const v1 = revision('<input id="a"><input id="b">')
  field('#a').value = 'alpha'
  field('#a').dispatchEvent(new Event('input', { bubbles: true }))
  field('#b').value = 'beta'
  field('#b').dispatchEvent(new Event('input', { bubbles: true }))
  const place1 = v1.read()

  const state = { a: '', b: '' }
  const changes: Array<string> = []
  const draw = () => {
    document.body.innerHTML = `<input id="a" value="${state.a}"><input id="b" value="${state.b}">`
  }
  const onInput = (e: Event) => {
    const t = e.target as HTMLInputElement
    if (t.id === 'a' || t.id === 'b') state[t.id] = t.value
  }
  const onChange = (e: Event) => {
    changes.push((e.target as HTMLInputElement).id)
  }
  document.addEventListener('input', onInput)
  document.addEventListener('change', onChange)
  draw()
  const v2 = keepPlace(document, () => true)
  try {
    await v2.restore(place1)
    // Post-restore innerHTML redraw replaces the DOM nodes after restore() has resolved.
    draw()
    expect(field('#a').value).toBe('alpha')
    expect(field('#b').value).toBe('beta')
    expect(v2.read().fields).toEqual([])
    field('#a').dispatchEvent(new FocusEvent('blur'))
    field('#b').dispatchEvent(new FocusEvent('blur'))
    await Promise.resolve()
    expect(changes).toEqual([])
  } finally {
    document.removeEventListener('input', onInput)
    document.removeEventListener('change', onChange)
  }
})

test('trusted element blur clears IME composing; untrusted compositionend does not', async () => {
  const v1 = revision('<input id="q"><input id="other">')
  field('#q').value = 'nihon'
  field('#q').dispatchEvent(new Event('input', { bubbles: true }))
  const place = v1.read()

  document.body.innerHTML = '<input id="q"><input id="other">'
  let trusted = true
  const v2 = keepPlace(document, () => trusted)
  const changes: Array<string> = []
  field('#q').addEventListener('change', () => changes.push(field('#q').value))
  await v2.restore(place)

  // Start trusted IME in #other; untrusted compositionend must not clear composing.
  field('#other').dispatchEvent(
    new Event('compositionstart', { bubbles: true }),
  )
  trusted = false
  field('#other').dispatchEvent(new Event('compositionend', { bubbles: true }))
  trusted = true
  field('#q').dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
  )
  expect(changes).toEqual([])

  // Trusted blur of #other clears composing so Enter in #q commits once.
  field('#other').dispatchEvent(
    new FocusEvent('blur', { relatedTarget: field('#q') }),
  )
  field('#q').dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
  )
  expect(changes).toEqual(['nihon'])
})

test('armQuiet adds a 250 ms settle tick when the quiet timer fires more than 200 ms late after a stall', async () => {
  jest.useFakeTimers()
  let now = 10_000
  const dateNow = spyOn(Date, 'now').mockImplementation(() => now)
  try {
    const v1 = revision('<input id="q">')
    type('#q', 'saved')
    field('#q').dispatchEvent(new Event('change', { bubbles: true }))
    const place = v1.read()

    const v2 = revision('<input id="q">')
    await v2.restore(place)
    expect(v2.restoring()).toBe(true)

    // Wall clock jumps 3500 ms (> 200 ms late) before the 3000 ms timer callback runs.
    now += 3500
    jest.advanceTimersByTime(3000)
    expect(v2.restoring()).toBe(true)
    jest.advanceTimersByTime(249)
    expect(v2.restoring()).toBe(true)
    jest.advanceTimersByTime(1)
    expect(v2.restoring()).toBe(false)
  } finally {
    dateNow.mockRestore()
    jest.useRealTimers()
  }
})
