// SOURCING: the captured block registration (`blocks-registration.json`) read through the page package's
// `pageCapabilities` and `checkNewAttrs`/`checkAttrs`, which refuse any field a kind does not declare editable.
//
// What the page can store for an image's width and a file's page. On main an image was drawn at the width
// `![[img.png|300]]` named (and dragged to resize), and `![[paper.pdf#page=3]]` opened that page, because the
// Markdown held them. A page holds only the fields the server declares, so this fails the day it declares one:
// that is the cue to bring the resize handle and the page back (a mounted test, keyboard accessible).
import { describe, expect, test } from 'bun:test'
import { checkAttrs, checkNewAttrs, pageCapabilities, PageEditError } from '@theorem/automerge-editorjs'
import type { RegistrationLike } from '@theorem/automerge-editorjs'
import registrationJson from './blocks-registration.json'

const capabilities = pageCapabilities(registrationJson as unknown as RegistrationLike)
const fieldsOf = (kind: string) => (capabilities.kinds.get(kind)?.fields ?? []).map((field) => `${field.name}:${field.class}`)

describe('what the registration lets an image, a file and an embed hold', () => {
  test('an image has its upload and caption, no width', () => {
    expect(fieldsOf('image')).toEqual(['upload_id:editable', 'caption:editable'])
  })

  test('an attachment and an embed have no page to open at', () => {
    expect(fieldsOf('attachment')).toEqual([
      'upload_id:editable',
      'name:editable',
      'size:derived',
      'mime:derived',
    ])
    expect(fieldsOf('embed')).toEqual(['url:editable', 'provider:derived'])
  })

  test('a width or a page is refused, never stored as an attribute the server did not declare', () => {
    const refused = (run: () => void) => {
      try {
        run()
      } catch (error) {
        return error instanceof PageEditError ? error.code : 'other'
      }
      return 'accepted'
    }
    expect(refused(() => checkNewAttrs(capabilities, 'image', { upload_id: 'u', width: 300 }))).toBe('field_not_editable')
    expect(refused(() => checkAttrs(capabilities, 'image', 'image', { width: 300 }))).toBe('field_not_editable')
    expect(refused(() => checkAttrs(capabilities, 'attachment', 'attachment', { page: 3 }))).toBe('field_not_editable')
    expect(refused(() => checkAttrs(capabilities, 'embed', 'embed', { page: 3 }))).toBe('field_not_editable')
  })
})
