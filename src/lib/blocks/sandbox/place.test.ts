import { afterEach, expect, spyOn, test } from 'bun:test'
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
  const realNow = Date.now
  let clock = 10_000
  Date.now = () => clock
  try {
    const old = revision('<input id="q">')
    type('#q', 'typed')
    field('#q').dispatchEvent(new Event('change', { bubbles: true }))
    // Past the 5 s recent-input window so the field is settled.
    clock += 6000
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
  } finally {
    Date.now = realNow
  }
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

const leave = (selector: string) => {
  document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
  field(selector).blur()
}

test('uncommitted text stays silent while unsaved during hold (or fires input only when settled) and commits once on blur', async () => {
  // Unsaved (< 5 s): native value only during hold, then one input after hold, one change on blur.
  const old = revision('<input id="q">')
  type('#q', 'invoice 7')
  field('#q').focus()
  const place = old.read()
  expect(place.fields[0]?.uncommitted).toBe(true)
  expect(place.fields[0]?.unsaved).toBe(true)

  const events: Array<string> = []
  let restoringAtCommit: boolean | undefined
  const next = revision('<input id="q">')
  field('#q').addEventListener('input', () =>
    events.push(`input:${field('#q').value}:${next.restoring()}`),
  )
  field('#q').addEventListener('change', () => {
    restoringAtCommit = next.restoring()
    events.push(`change:${field('#q').value}`)
  })

  await next.restore(place)
  next.focus()

  expect(field('#q').value).toBe('invoice 7')
  expect(events).toEqual([])

  leave('#q')
  field('#q').blur()

  expect(events).toEqual(['input:invoice 7:false', 'change:invoice 7'])
  expect(restoringAtCommit).toBe(false)

  // Settled uncommitted (> 5 s, no change yet): fires input only on restore, then change once on blur.
  const realNow = Date.now
  let clock = 20_000
  Date.now = () => clock
  try {
    const oldSettled = revision('<input id="q">')
    type('#q', 'older draft')
    field('#q').focus()
    clock += 6000
    const settledPlace = oldSettled.read()
    expect(settledPlace.fields[0]?.uncommitted).toBe(true)
    expect(settledPlace.fields[0]?.unsaved).toBeUndefined()

    const settledEvents: Array<string> = []
    const nextSettled = revision('<input id="q">')
    field('#q').addEventListener('input', () =>
      settledEvents.push(
        `input:${field('#q').value}:${nextSettled.restoring()}`,
      ),
    )
    field('#q').addEventListener('change', () =>
      settledEvents.push(`change:${field('#q').value}`),
    )
    await nextSettled.restore(settledPlace)
    nextSettled.focus()
    expect(settledEvents).toEqual(['input:older draft:true'])
    leave('#q')
    expect(settledEvents).toEqual([
      'input:older draft:true',
      'change:older draft',
    ])
  } finally {
    Date.now = realNow
  }
})

test('pressing Enter in a single-line input commits uncommitted text once, never in textarea, range, color, modified or IME', async () => {
  const old = revision('<input id="q">')
  type('#q', 'invoice 7')
  field('#q').focus()
  const place = old.read()

  const events: Array<string> = []
  const next = revision('<input id="q">')
  field('#q').addEventListener('change', () =>
    events.push(`q:${field('#q').value}`),
  )
  await next.restore(place)
  next.focus()

  // IME composition Enter (compositionstart, isComposing, keyCode 229) must not commit.
  field('#q').dispatchEvent(new Event('compositionstart', { bubbles: true }))
  field('#q').dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
  )
  field('#q').dispatchEvent(new Event('compositionend', { bubbles: true }))
  field('#q').dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'Enter',
      isComposing: true,
      bubbles: true,
    }),
  )
  field('#q').dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'Enter',
      keyCode: 229,
      bubbles: true,
    }),
  )
  expect(events).toEqual([])

  // Modified Enter must not commit.
  for (const mod of ['altKey', 'ctrlKey', 'metaKey', 'shiftKey'] as const) {
    field('#q').dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        [mod]: true,
        bubbles: true,
      }),
    )
  }
  expect(events).toEqual([])

  // Cancelled Enter must not commit.
  const cancelOnce = (event: KeyboardEvent) => event.preventDefault()
  field('#q').addEventListener('keydown', cancelOnce, { once: true })
  field('#q').dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    }),
  )
  expect(events).toEqual([])

  // Plain Enter in the single-line input commits immediately; a second Enter or blur does not repeat.
  field('#q').dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
  )
  expect(events).toEqual(['q:invoice 7'])
  field('#q').dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
  )
  leave('#q')
  expect(events).toEqual(['q:invoice 7'])

  // Enter in textarea, range, and color does not commit; number and date do.
  for (const [html, id, val, shouldCommit] of [
    ['<textarea id="f"></textarea>', '#f', 'line one', false],
    ['<input id="f" type="range" min="0" max="10">', '#f', '6', false],
    ['<input id="f" type="color">', '#f', '#123456', false],
    ['<input id="f" type="number">', '#f', '42', true],
    ['<input id="f" type="date">', '#f', '2026-12-27', true],
  ] as const) {
    const oldOne = revision(html)
    type(id, val)
    field(id).focus()
    const onePlace = oldOne.read()
    const got: Array<string> = []
    const nextOne = revision(html)
    field(id).addEventListener('change', () => got.push(field(id).value))
    await nextOne.restore(onePlace)
    nextOne.focus()
    field(id).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    )
    expect(got).toEqual(shouldCommit ? [val] : [])
    if (!shouldCommit) {
      leave(id)
      expect(got).toEqual([val])
    }
  }
})

test('typing more into an uncommitted field and leaving fires change once, not twice', async () => {
  const old = revision('<input id="q">')
  type('#q', 'invoice 7')
  const place = old.read()

  const events: Array<string> = []
  const next = revision('<input id="q">')
  field('#q').addEventListener('change', () =>
    events.push(`change:${field('#q').value}`),
  )
  await next.restore(place)
  next.focus()

  type('#q', 'invoice 78')
  // Browser fires native change before blur when the value differs from focus.
  field('#q').dispatchEvent(new Event('change', { bubbles: true }))
  leave('#q')

  expect(events).toEqual(['change:invoice 78'])
})

test('typing more then deleting back to the restored value still commits on blur', async () => {
  const old = revision('<input id="q">')
  type('#q', 'invoice 7')
  field('#q').focus()
  const place = old.read()

  const events: Array<string> = []
  const next = revision('<input id="q">')
  field('#q').addEventListener('change', () =>
    events.push(`change:${field('#q').value}`),
  )
  await next.restore(place)
  next.focus()

  type('#q', 'invoice 78')
  type('#q', 'invoice 7')
  // Browser thinks value === value-at-focus so emits blur without native change.
  leave('#q')

  expect(events).toEqual(['change:invoice 7'])
})

test('typing more then submitting a form fires change ahead of the submit handler', async () => {
  const html = '<form id="f"><input id="q"></form>'
  const old = revision(html)
  type('#q', 'invoice 7')
  field('#q').focus()
  const place = old.read()

  const order: Array<string> = []
  const next = revision(html)
  field('#q').addEventListener('change', () =>
    order.push(`change:${field('#q').value}`),
  )
  document.querySelector('#f')!.addEventListener('submit', (e) => {
    e.preventDefault()
    order.push(`submit:${field('#q').value}`)
  })
  await next.restore(place)
  next.focus()

  type('#q', 'invoice 78')
  document
    .querySelector('#f')!
    .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  expect(order).toEqual(['change:invoice 78', 'submit:invoice 78'])
})

test('an already-committed settled field restores with change and does not commit again on blur', async () => {
  const realNow = Date.now
  let clock = 30_000
  Date.now = () => clock
  try {
    const old = revision('<input id="q">')
    type('#q', 'done')
    field('#q').dispatchEvent(new Event('change', { bubbles: true }))
    clock += 6000
    const place = old.read()
    expect(place.fields[0]?.uncommitted).toBeUndefined()
    expect(place.fields[0]?.unsaved).toBeUndefined()

    const events: Array<string> = []
    const next = revision('<input id="q">')
    field('#q').addEventListener('change', () =>
      events.push(`change:${field('#q').value}`),
    )
    await next.restore(place)
    field('#q').focus()
    leave('#q')

    expect(events).toEqual(['change:done'])
  } finally {
    Date.now = realNow
  }
})

test('unfocused uncommitted text stays pending on window blur and navigation keys, and commits when acting elsewhere', async () => {
  const html =
    '<label for="q">Query</label><input id="q"><button id="other" type="button">Other</button>'
  const old = revision(html)
  type('#q', 'invoice 7')
  field('#q').focus()
  const place = old.read()

  // Case A: focus was not given to the frame (`focus(false)`).
  const eventsA: Array<string> = []
  const nextA = revision(html)
  field('#q').addEventListener('change', () =>
    eventsA.push(`change:${field('#q').value}`),
  )
  await nextA.restore(place, undefined, undefined, true)
  nextA.focus(false)
  expect(document.activeElement).not.toBe(field('#q'))
  expect(eventsA).toEqual([])

  // Window blur and navigation/modifier keys (including Shift+Tab back toward #q) must not commit.
  window.dispatchEvent(new Event('blur'))
  for (const key of [
    'Tab',
    'Shift',
    'Control',
    'Alt',
    'Meta',
    'Escape',
    'ArrowLeft',
    'ArrowUp',
  ]) {
    field('#other').dispatchEvent(
      new KeyboardEvent('keydown', {
        key,
        shiftKey: key === 'Tab',
        bubbles: true,
      }),
    )
  }
  expect(eventsA).toEqual([])

  // Clicking the field's label enters the field rather than committing away.
  document
    .querySelector('label')!
    .dispatchEvent(new Event('pointerdown', { bubbles: true }))
  expect(eventsA).toEqual([])

  // Clicking another control commits the unfocused field once.
  field('#other').dispatchEvent(new Event('pointerdown', { bubbles: true }))
  field('#other').dispatchEvent(new Event('pointerdown', { bubbles: true }))
  expect(eventsA).toEqual(['change:invoice 7'])

  // Case B: a startup script calls blur() (with or without relatedTarget) before the person acts.
  const eventsB: Array<string> = []
  const nextB = revision(html)
  field('#q').addEventListener('change', () =>
    eventsB.push(`change:${field('#q').value}`),
  )
  await nextB.restore(place)
  nextB.focus(true)
  field('#q').dispatchEvent(new FocusEvent('blur', { relatedTarget: null }))
  field('#other').focus()
  field('#q').dispatchEvent(
    new FocusEvent('blur', { relatedTarget: field('#other') }),
  )
  window.dispatchEvent(new Event('blur'))
  expect(eventsB).toEqual([])
})

test('untrusted blur, window blur, and compositionstart are ignored and keep the restore hold intact', async () => {
  const old = revision('<input id="q">')
  type('#q', 'invoice 7')
  field('#q').focus()
  const place = old.read()

  const trusted = <T extends Event>(event: T) =>
    Object.assign(event, { __trusted: true })
  document.body.innerHTML = '<input id="q">'
  const next = keepPlace(
    document,
    (event) => (event as { __trusted?: boolean }).__trusted === true,
  )
  const changes: Array<string> = []
  field('#q').addEventListener('change', () => changes.push(field('#q').value))

  await next.restore(place)
  next.focus(true)
  expect(next.restoring()).toBe(true)

  // Before person acts: untrusted blur/window-blur/compositionstart do not drop hold or commit.
  field('#q').dispatchEvent(new FocusEvent('blur', { relatedTarget: null }))
  window.dispatchEvent(new Event('blur'))
  field('#q').dispatchEvent(new Event('compositionstart', { bubbles: true }))
  expect(changes).toEqual([])
  expect(next.restoring()).toBe(true)

  // After person clicks inside #q (`used` is now true): untrusted blur STILL does not commit,
  // and an untrusted compositionstart does NOT block a subsequent trusted Enter from committing.
  field('#q').dispatchEvent(
    trusted(new Event('pointerdown', { bubbles: true })),
  )
  field('#q').dispatchEvent(new FocusEvent('blur', { relatedTarget: null }))
  expect(changes).toEqual([])
  field('#q').dispatchEvent(new Event('compositionstart', { bubbles: true }))
  field('#q').dispatchEvent(
    trusted(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })),
  )
  expect(changes).toEqual(['invoice 7'])
})

test('stuck IME composition resets on blur and hidden visibility so Enter still commits', async () => {
  const old = revision('<input id="q">')
  type('#q', 'invoice 7')
  field('#q').focus()
  const place = old.read()

  const events: Array<string> = []
  const next = revision('<input id="q">')
  field('#q').addEventListener('change', () => events.push(field('#q').value))
  await next.restore(place)
  next.focus(true)

  // Interrupted composition on blur (before person acted, so blur itself does not commit).
  field('#q').dispatchEvent(new Event('compositionstart', { bubbles: true }))
  field('#q').dispatchEvent(new FocusEvent('blur', { relatedTarget: null }))
  // Next composition interrupted by visibilitychange (hidden).
  field('#q').dispatchEvent(new Event('compositionstart', { bubbles: true }))
  Object.defineProperty(document, 'hidden', { value: true, configurable: true })
  document.dispatchEvent(new Event('visibilitychange'))
  Object.defineProperty(document, 'hidden', {
    value: false,
    configurable: true,
  })

  // Enter now commits cleanly.
  field('#q').dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
  )
  expect(events).toEqual(['invoice 7'])
})

test('the uncommitted and unsaved marks survive two quick swaps both before and after replay', async () => {
  const v1 = revision('<input id="q">')
  type('#q', 'invoice 7')
  field('#q').focus()
  const place1 = v1.read()

  // Swap before replay: unsaved carries via toReplay.
  const v2 = revision('<input id="q">')
  await v2.restore(place1, undefined, undefined, true)
  v2.focus(true)
  const place2 = v2.read()
  expect(place2.fields[0]?.uncommitted).toBe(true)
  expect(place2.fields[0]?.unsaved).toBe(true)

  // Swap after replay: replay refreshes lastInput so a quick swap still carries unsaved.
  v2.release()
  const place2AfterReplay = v2.read()
  expect(place2AfterReplay.fields[0]?.unsaved).toBe(true)

  const events: Array<string> = []
  const v3 = revision('<input id="q">')
  field('#q').addEventListener('change', () =>
    events.push(`change:${field('#q').value}`),
  )
  await v3.restore(place2)
  v3.focus()
  expect(events).toEqual([])
  leave('#q')
  expect(events).toEqual(['change:invoice 7'])
})

test('unsaved is set only when input landed within 5 seconds of reading', () => {
  const realNow = Date.now
  let clock = 10_000
  Date.now = () => clock
  try {
    const old = revision('<input id="q">')
    type('#q', 'invoice 7')
    clock += 4999
    expect(old.read().fields[0]?.unsaved).toBe(true)
    clock += 1
    expect(old.read().fields[0]?.unsaved).toBeUndefined()
  } finally {
    Date.now = realNow
  }
})

test('handoff sets pendingCommit on round 1 and clears stale marks on round 2 when v1 committed in between', async () => {
  const old = revision('<input id="q">')
  type('#q', 'invoice 7')
  field('#q').focus()
  const round1 = old.read()

  // Round 1 only, with handoff already placing 'invoice 7': blur commits once.
  const onlyRound1 = revision('<input id="q">')
  onlyRound1.remember()
  field('#q').value = 'invoice 7'
  onlyRound1.adopted()
  const round1Events: Array<string> = []
  field('#q').addEventListener('change', () => round1Events.push('change'))
  await onlyRound1.restore(round1, undefined, undefined, true)
  onlyRound1.focus(true)
  leave('#q')
  expect(round1Events).toEqual(['change'])

  // v1 commits before round 2 (and more than 5 s later).
  const realNow = Date.now
  Date.now = () => realNow() + 6000
  let round2: ReturnType<typeof old.read>
  try {
    field('#q').dispatchEvent(new Event('change', { bubbles: true }))
    round2 = old.read()
  } finally {
    Date.now = realNow
  }
  expect(round2.fields[0]?.uncommitted).toBeUndefined()
  expect(round2.fields[0]?.unsaved).toBeUndefined()

  // v2's handoff already filled #q with 'invoice 7': round 2 clears stale pendingCommit and toReplay.
  const next = revision('<input id="q">')
  next.remember()
  field('#q').value = 'invoice 7'
  next.adopted()
  const events: Array<string> = []
  field('#q').addEventListener('input', () => events.push('input'))
  field('#q').addEventListener('change', () => events.push('change'))

  await next.restore(round1, undefined, undefined, true)
  await next.restore(round2, undefined, undefined, true)
  next.focus(true)
  next.release()
  leave('#q')
  expect(events).toEqual([])
})

test('a late-rendered uncommitted field and a removed field behave cleanly', async () => {
  const old = revision('<input id="q">')
  type('#q', 'late draft')
  const place = old.read()

  // Removed field: resolves with no error and clicking does nothing.
  const gone = revision('<button id="ok">OK</button>')
  await gone.restore(place, undefined, 40)
  field('#ok').dispatchEvent(new Event('pointerdown', { bubbles: true }))

  // Late-rendered field: attach delegated change listener BEFORE restore() so
  // any premature change during restore is caught.
  const events: Array<string> = []
  const late = revision('<p>loading</p>')
  document.body.addEventListener('change', (e) => {
    const target = e.target as HTMLInputElement
    events.push(`change:${target.value}`)
  })
  const restoring = late.restore(place)
  await render('<input id="q">')
  await restoring
  expect(field('#q').value).toBe('late draft')
  expect(events).toEqual([])
  field('#q').focus()
  leave('#q')
  expect(events).toEqual(['change:late draft'])
})

test('contenteditable input does not throw or register as an uncommitted form field', async () => {
  const old = revision('<div id="ed" contenteditable="true"></div>')
  const ed = field<HTMLDivElement>('#ed')
  ed.textContent = 'hello'
  ed.dispatchEvent(new Event('input', { bubbles: true }))
  const place = old.read()
  expect(place.fields).toEqual([])
})

test('during the hold, deliberate App changes drop the mark, replaced elements are never touched, and typing or reading recovers a cleared value', async () => {
  const old = revision('<input id="q">')
  type('#q', 'invoice 7')
  field('#q').focus()
  const place = old.read()

  // 1. Deliberate App value (neither first '' nor carried 'invoice 7') is kept and drops the mark.
  const next1 = revision('<input id="q">')
  const events1: Array<string> = []
  field('#q').addEventListener('input', () => events1.push(field('#q').value))
  await next1.restore(place, undefined, undefined, true)
  next1.focus(true)
  field('#q').value = 'server-override'
  next1.release()
  expect(field('#q').value).toBe('server-override')
  expect(events1).toEqual([])
  expect(
    next1.read().fields.find((f) => f.keys.includes('id:q'))?.unsaved,
  ).toBeUndefined()

  // 2. Replaced DOM element holding a deliberate App value wins and drops the mark.
  const next2 = revision('<input id="q">')
  await next2.restore(place, undefined, undefined, true)
  next2.focus(true)
  const replacement = document.createElement('input')
  replacement.id = 'q'
  replacement.value = 'fresh-node'
  const events2: Array<string> = []
  replacement.addEventListener('input', () => events2.push(replacement.value))
  field('#q').replaceWith(replacement)
  next2.release()
  expect(replacement.value).toBe('fresh-node')
  expect(events2).toEqual([])

  // 3. Swap during the hold still carries the text and marks even if a re-render just cleared the DOM.
  const next3 = revision('<input id="q">')
  await next3.restore(place, undefined, undefined, true)
  next3.focus(true)
  field('#q').value = ''
  const midHoldPlace = next3.read()
  expect(midHoldPlace.fields[0]?.value).toBe('invoice 7')
  expect(midHoldPlace.fields[0]?.unsaved).toBe(true)
  expect(midHoldPlace.fields[0]?.uncommitted).toBe(true)
  next3.release()

  // 4. Typing during the hold after a re-render cleared DOM replays carried text before keydown bubbles, and a direct input skips replay so typed text wins.
  const next4 = revision('<input id="q">')
  const events4: Array<string> = []
  field('#q').addEventListener('input', () => events4.push(field('#q').value))
  await next4.restore(place, undefined, undefined, true)
  next4.focus(true)
  field('#q').value = ''
  field('#q').dispatchEvent(
    new KeyboardEvent('keydown', { key: '8', bubbles: true }),
  )
  expect(field('#q').value).toBe('invoice 7')
  expect(events4).toEqual(['invoice 7'])
  type('#q', 'invoice 78')
  expect(events4).toEqual(['invoice 7', 'invoice 78'])
})

test('a debounced answer stays held when the clock jumps past the quiet window before its timer runs', async () => {
  let now = 10_000
  const clock = spyOn(Date, 'now').mockImplementation(() => now)
  const old = revision('<input id="q">')
  type('#q', 'invoice 7')
  field('#q').dispatchEvent(new Event('change', { bubbles: true }))
  // Past the 5 s recent-input window so the settled field fires `change` on restore.
  now += 6_000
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
    // Simulate wall-clock jumping past the 1500ms quiet window while stalled.
    now += 2_000
    await debounced

    expect(heldWhenDebouncedRan).toBe(true)
    expect(next.restoring()).toBe(true)
  } finally {
    next.release()
    clock.mockRestore()
  }
})

test('an innerHTML-redrawing App keeps both unsaved fields across standby, hold, and per-input redraws', async () => {
  const mount = () => {
    const state = { a: '', b: '' }
    const draw = () => {
      document.body.innerHTML = `<input id="a" value="${state.a}"><input id="b" value="${state.b}">`
    }
    const onInput = (event: Event) => {
      const target = event.target as HTMLInputElement
      if (target.id === 'a' || target.id === 'b')
        state[target.id] = target.value
    }
    document.addEventListener('input', onInput)
    draw()
    return {
      state,
      draw,
      stop: () => document.removeEventListener('input', onInput),
    }
  }

  for (const mode of ['none', 'standby', 'hold', 'onInput'] as const) {
    const oldApp = mount()
    const old = keepPlace(document, () => true)
    type('#a', 'invoice 7')
    type('#b', 'second')
    const place = old.read()
    oldApp.stop()

    const nextApp = mount()
    const next = keepPlace(document, () => true)
    if (mode === 'onInput') document.addEventListener('input', nextApp.draw)
    try {
      next.remember()
      await next.restore(place, undefined, 200, true)
      if (mode === 'standby') nextApp.draw()
      next.focus(true)
      if (mode === 'hold') nextApp.draw()
      next.release()
      expect([field('#a').value, field('#b').value]).toEqual([
        'invoice 7',
        'second',
      ])
      expect([nextApp.state.a, nextApp.state.b]).toEqual([
        'invoice 7',
        'second',
      ])
    } finally {
      nextApp.stop()
      document.removeEventListener('input', nextApp.draw)
    }
  }
})

test('a redraw on the same keydown that ends the hold keeps carried text, App state, focus, and selection', async () => {
  for (const phase of ['windowCapture', 'documentBubble'] as const) {
    const old = revision('<input id="a" value=""><input id="b" value="">')
    type('#a', 'invoice 7')
    type('#b', 'second')
    field('#a').focus()
    field('#a').setSelectionRange(2, 7, 'forward')
    const place = old.read()

    const state = { a: '', b: '' }
    const draw = () => {
      document.body.innerHTML = `<input id="a" value="${state.a}"><input id="b" value="${state.b}">`
    }
    const onInput = (event: Event) => {
      const target = event.target as HTMLInputElement
      if (target.id === 'a' || target.id === 'b')
        state[target.id] = target.value
    }
    document.addEventListener('input', onInput)
    draw()
    const next = keepPlace(document, () => true)
    const onKey = () => draw()
    if (phase === 'windowCapture')
      window.addEventListener('keydown', onKey, true)
    else document.addEventListener('keydown', onKey)
    try {
      next.remember()
      await next.restore(place, undefined, 200, true)
      next.focus(true)
      field('#a').dispatchEvent(
        new KeyboardEvent('keydown', { key: 'x', bubbles: true }),
      )
      expect([field('#a').value, field('#b').value]).toEqual([
        'invoice 7',
        'second',
      ])
      expect([state.a, state.b]).toEqual(['invoice 7', 'second'])
      if (phase === 'windowCapture') {
        expect(document.activeElement).toBe(field('#a'))
        expect([field('#a').selectionStart, field('#a').selectionEnd]).toEqual([
          2, 7,
        ])
      }
    } finally {
      document.removeEventListener('input', onInput)
      window.removeEventListener('keydown', onKey, true)
      document.removeEventListener('keydown', onKey)
    }
  }
})

test('a redrawn unsaved field keeps focus, selection, scroll, and uncommitted blur commit without stealing focus on focus(false)', async () => {
  const old = revision('<input id="a">')
  type('#a', 'invoice 7')
  const oldA = field('#a')
  oldA.focus()
  oldA.setSelectionRange(2, 7, 'forward')
  oldA.scrollLeft = 14
  const place = old.read()

  // Redrawn during standby and again during hold: keeps focus, selection, scroll, and commits once on blur.
  const next = revision('<input id="a">')
  await next.restore(place, undefined, 200, true)
  document.body.innerHTML = '<input id="a">'
  next.focus(true)
  expect(field('#a').value).toBe('invoice 7')
  expect(document.activeElement).toBe(field('#a'))
  expect([field('#a').selectionStart, field('#a').selectionEnd]).toEqual([2, 7])
  expect(field('#a').scrollLeft).toBe(14)

  // Redraw again during hold, then end hold: focus/selection/scroll and blur-commit mark survive.
  document.body.innerHTML = '<input id="a">'
  const changes: Array<string> = []
  field('#a').addEventListener('change', () => changes.push(field('#a').value))
  next.release()
  expect(field('#a').value).toBe('invoice 7')
  expect(document.activeElement).toBe(field('#a'))
  expect([field('#a').selectionStart, field('#a').selectionEnd]).toEqual([2, 7])
  expect(field('#a').scrollLeft).toBe(14)
  expect(changes).toEqual([])
  leave('#a')
  expect(changes).toEqual(['invoice 7'])

  // With focus(false), redrawing restores text without stealing keyboard focus.
  const unfocused = revision('<input id="a"><button id="other">Other</button>')
  await unfocused.restore(place, undefined, 200, true)
  document.body.innerHTML = '<input id="a"><button id="other">Other</button>'
  field('#other').focus()
  unfocused.focus(false)
  expect(field('#a').value).toBe('invoice 7')
  expect(document.activeElement).toBe(field('#other'))
  unfocused.release()
  expect(document.activeElement).toBe(field('#other'))
})

test('redraws refuse duplicate names, deliberate App values, private fields, person edits, and post-hold redraws', async () => {
  const old = revision('<form><input name="q"></form>')
  type('[name=q]', 'invoice 7')
  const place = old.read()

  // 1. Same name appears twice after redraw: nothing written to either input.
  const dup = revision('<form><input name="q"></form>')
  await dup.restore(place, undefined, 200, true)
  dup.focus(true)
  document.body.innerHTML = '<form><input name="q"><input name="q"></form>'
  const dupEvents: Array<string> = []
  document.addEventListener('input', (e) =>
    dupEvents.push((e.target as HTMLInputElement).value),
  )
  dup.release()
  const inputs = [...document.querySelectorAll<HTMLInputElement>('input')]
  expect(inputs.map((el) => el.value)).toEqual(['', ''])
  expect(dupEvents).toEqual([])

  // 2. App redraws with a deliberate third value: App value wins and entry drops.
  const deliberate = revision('<form><input name="q"></form>')
  await deliberate.restore(place, undefined, 200, true)
  deliberate.focus(true)
  document.body.innerHTML = '<form><input name="q" value="from-app"></form>'
  const delibEvents: Array<string> = []
  field('[name=q]').addEventListener('input', () =>
    delibEvents.push(field('[name=q]').value),
  )
  deliberate.release()
  expect(field('[name=q]').value).toBe('from-app')
  expect(delibEvents).toEqual([])

  // 3. App redraws field as password: never written.
  const pw = revision('<form><input name="q"></form>')
  await pw.restore(place, undefined, 200, true)
  pw.focus(true)
  document.body.innerHTML = '<form><input name="q" type="password"></form>'
  pw.release()
  expect(field('[name=q]').value).toBe('')

  // 4. Temporary absence during hold waits until match returns, and redraws AFTER hold ends are ignored.
  const temp = revision('<form><input name="q"></form>')
  await temp.restore(place, undefined, 200, true)
  temp.focus(true)
  document.body.innerHTML = '<p>loading</p>'
  temp.read()
  document.body.innerHTML = '<form><input name="q"></form>'
  temp.release()
  expect(field('[name=q]').value).toBe('invoice 7')
  // Now hold has ended: another innerHTML redraw must NOT be touched.
  document.body.innerHTML = '<form><input name="q"></form>'
  temp.read()
  expect(field('[name=q]').value).toBe('')

  // 5. Person edits the redrawn field (including clearing it to blank) before hold ends: person's text wins.
  const edited = revision('<form><input name="q"></form>')
  await edited.restore(place, undefined, 200, true)
  edited.focus(true)
  document.body.innerHTML = '<form><input name="q"></form>'
  type('[name=q]', '')
  expect(field('[name=q]').value).toBe('')
  const edited2 = revision('<form><input name="q"></form>')
  await edited2.restore(place, undefined, 200, true)
  edited2.focus(true)
  document.body.innerHTML = '<form><input name="q"></form>'
  type('[name=q]', 'typed-new')
  expect(field('[name=q]').value).toBe('typed-new')
})
