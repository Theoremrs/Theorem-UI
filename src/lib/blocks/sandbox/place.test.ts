import { afterEach, expect, test } from 'bun:test'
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

test('a field is known by its id, else its name, else its place in the form', () => {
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

test('a field of another kind, or a missing position, takes nothing', () => {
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

test('a field rendered after the swap still gets the text and the keyboard', async () => {
  const old = revision('<input id="note">')
  type('#note', 'kept for later')
  field('#note').focus()
  field('#note').setSelectionRange(1, 4)

  patch(old, '<p>loading</p>')
  await render('<input id="note">')

  const next = field('#note')
  expect(next.value).toBe('kept for later')
  expect(document.activeElement).toBe(next)
  expect([next.selectionStart, next.selectionEnd]).toEqual([1, 4])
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
