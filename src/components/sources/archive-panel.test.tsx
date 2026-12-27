import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { act } from 'react'
import {
  buttonNamed,
  cleanup,
  click,
  waitFor,
} from '../../../test/blocks/render'
import {
  byLabel,
  enter,
  mountWithRouter,
  stubTheorem,
} from '../crm/memory-test-kit'
import { releaseAll } from '@/components/crm/held-state'
import { ExportArchiveSection, RestoreArchiveSection } from './archive-panel'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
const realFetch = window.fetch
const realCreate = URL.createObjectURL
const realRevoke = URL.revokeObjectURL
const realClick = HTMLAnchorElement.prototype.click

beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))
afterEach(async () => {
  releaseAll()
  await cleanup()
  window.fetch = realFetch
  URL.createObjectURL = realCreate
  URL.revokeObjectURL = realRevoke
  HTMLAnchorElement.prototype.click = realClick
})

const ArchiveSections = () => (
  <>
    <ExportArchiveSection />
    <RestoreArchiveSection />
  </>
)

const BYTES = new Uint8Array([1, 2, 3, 250, 251, 252])
const BASE64 = btoa(String.fromCharCode(...BYTES))

const manifest = {
  formatVersion: 'memory-archive.v1',
  exportedAt: '2026-12-26T00:00:00Z',
  ownerId: 'owner-1',
  includeRawPayloads: false,
  encrypted: false,
  counts: { claims: 3 },
  offlineUnreconstructableRefs: [],
  sha256: 'a'.repeat(64),
}

test('E-11: export hands the person a file made from the archive bytes', async () => {
  stubTheorem(({ url }) =>
    url.pathname.endsWith('/archive/export')
      ? { archiveBase64: BASE64, manifest }
      : undefined,
  )
  const blobs: Blob[] = []
  const saved: Array<{ href: string; download: string }> = []
  URL.createObjectURL = (blob) => {
    blobs.push(blob as Blob)
    return 'blob:archive'
  }
  URL.revokeObjectURL = () => undefined
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    saved.push({ href: this.href, download: this.download })
  }
  const { container } = await mountWithRouter(() => <ArchiveSections />)
  await click(buttonNamed(container, 'Export memory')!)
  await waitFor(() => buttonNamed(container, 'Download archive'))
  expect(container.querySelector('a[href^="data:"]')).toBeNull()
  await click(buttonNamed(container, 'Download archive')!)
  expect(saved).toHaveLength(1)
  expect(saved[0]!.href).toBe('blob:archive')
  expect(saved[0]!.download).toContain('.archive')
  expect(new Uint8Array(await blobs[0]!.arrayBuffer())).toEqual(BYTES)
})

const staged = {
  stagingId: 'stage:1',
  validIntegrity: true,
  principalRemap: { 'owner-old': 'owner-new' },
  collisions: [
    { id: 'rev:1', resolution: 'keep_newer_local' },
    { id: 'rev:2', resolution: 'keep_newer_local' },
    { id: 'rev:3', resolution: 'keep_deletion' },
  ],
  counts: { claims: 3 },
}

test('E-11: restore picks a file, previews the remap and collisions, and restores only after a separate confirmation', async () => {
  const seen = stubTheorem(({ url }) => {
    if (url.pathname.endsWith('/archive/preview')) return staged
    if (url.pathname.endsWith('/archive/restore'))
      return {
        restoredRevisions: 5,
        skippedNewerLocal: 2,
        preservedDeletions: 1,
        grantsRestored: 0,
      }
    return undefined
  })
  const { container } = await mountWithRouter(() => <ArchiveSections />)
  expect(byLabel(container, 'Target owner ID')).toBeNull()
  const input = byLabel(container, 'Archive file')!
  expect(input.type).toBe('file')
  expect(buttonNamed(container, 'Preview restore')!.disabled).toBe(true)

  const file = new File([BYTES], 'memory.archive')
  await act(async () => {
    Object.defineProperty(input, 'files', { value: [file], configurable: true })
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await waitFor(() => !buttonNamed(container, 'Preview restore')!.disabled)
  await click(buttonNamed(container, 'Preview restore')!)
  await waitFor(() => container.textContent.includes('Integrity verified'))

  const preview = seen.find((r) => r.url.pathname.endsWith('/archive/preview'))!
  expect(preview.body).toEqual({ archiveBase64: BASE64 })
  expect(container.textContent).not.toContain('stage:1')
  expect(container.textContent).toContain('2 items')
  expect(container.textContent).toContain('stay as they are now')

  // Nothing is restored until it is confirmed.
  expect(seen.some((r) => r.url.pathname.endsWith('/archive/restore'))).toBe(
    false,
  )
  expect(buttonNamed(container, 'Restore archive')!.disabled).toBe(true)
  await click(container.querySelector('[aria-label^="Confirm"]')!)
  await click(buttonNamed(container, 'Restore archive')!)
  await waitFor(() => container.textContent.includes('Restored 5 revisions'))
  expect(
    seen.find((r) => r.url.pathname.endsWith('/archive/restore'))!.body,
  ).toMatchObject({
    stagingId: 'stage:1',
    confirmPrincipalRemap: true,
  })
  expect(container.textContent).toContain(
    'No sharing permissions were restored',
  )
})

test('an export leaves raw source payloads out unless the person includes them', async () => {
  const seen = stubTheorem(({ url }) =>
    url.pathname.endsWith('/archive/export')
      ? { archiveBase64: BASE64, manifest }
      : undefined,
  )
  const { container } = await mountWithRouter(() => <ArchiveSections />)
  const exports = () =>
    seen.filter((r) => r.url.pathname.endsWith('/archive/export'))
  await click(buttonNamed(container, 'Export memory')!)
  await waitFor(() => exports().length === 1)
  expect(exports()[0]!.body!.includeRawPayloads).toBe(false)
  const words = [...container.querySelectorAll('label')].find((label) =>
    label.textContent.includes('Include raw source payloads'),
  )!
  const include = words.querySelector('[role="checkbox"]')!
  await click(words)
  await waitFor(() => include.getAttribute('aria-checked') === 'true')
  await click(buttonNamed(container, 'Export memory')!)
  await waitFor(() => exports().length === 2)
  expect(exports()[1]!.body!.includeRawPayloads).toBe(true)
})

test('A4: a changed choice takes the ready file away, and the file says what it holds', async () => {
  stubTheorem(({ url, body }) =>
    url.pathname.endsWith('/archive/export')
      ? {
          archiveBase64: BASE64,
          manifest: {
            ...manifest,
            includeRawPayloads: body!.includeRawPayloads,
            encrypted: Boolean(body!.passphrase),
          },
        }
      : undefined,
  )
  const saved: string[] = []
  URL.createObjectURL = () => 'blob:archive'
  URL.revokeObjectURL = () => undefined
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    saved.push(this.download)
  }
  const { container } = await mountWithRouter(() => <ExportArchiveSection />)
  const exportNow = async () => {
    await click(buttonNamed(container, 'Export memory')!)
    await waitFor(() => buttonNamed(container, 'Download archive'))
  }
  await exportNow()
  expect(container.textContent).toContain('Unencrypted')
  expect(container.textContent).toContain('References only')
  await click(buttonNamed(container, 'Download archive')!)
  expect(saved[0]).toBe(
    'theorem-memory-archive.v1-references-unencrypted.archive',
  )

  await enter(
    byLabel(container, 'Export encryption passphrase')!,
    'correct horse',
  )
  expect(buttonNamed(container, 'Download archive')).toBeUndefined()
  await exportNow()
  expect(container.textContent).toContain('Encrypted')
  await click(
    [...container.querySelectorAll('label')].find((label) =>
      label.textContent.includes('Include raw'),
    )!,
  )
  await waitFor(() => !buttonNamed(container, 'Download archive'))
})

test('A12: a restore shows which account and how much comes in, and is retired once done', async () => {
  stubTheorem(({ url }) => {
    if (url.pathname.endsWith('/archive/preview')) return staged
    if (url.pathname.endsWith('/archive/restore'))
      return {
        restoredRevisions: 1,
        skippedNewerLocal: 0,
        preservedDeletions: 1,
        grantsRestored: 0,
      }
    return undefined
  })
  const { container } = await mountWithRouter(() => <RestoreArchiveSection />)
  const input = byLabel(container, 'Archive file')!
  await act(async () => {
    Object.defineProperty(input, 'files', {
      value: [new File([BYTES], 'm.archive')],
      configurable: true,
    })
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await waitFor(() => !buttonNamed(container, 'Preview restore')!.disabled)
  await click(buttonNamed(container, 'Preview restore')!)
  await waitFor(() => container.textContent.includes('Integrity verified'))
  // With no names from the server, it says how many, never their keys.
  expect(container.textContent).toContain('1 account in the file becomes yours')
  expect(container.textContent).not.toContain('owner-old')
  expect(container.textContent).toContain('3 claims')

  await click(container.querySelector('[aria-label^="Confirm"]')!)
  await click(buttonNamed(container, 'Restore archive')!)
  await waitFor(() => container.textContent.includes('Restored 1 revision ·'))
  expect(container.textContent).toContain('kept 1 deletion.')
  expect(buttonNamed(container, 'Restore archive')).toBeUndefined()
})

async function choose(container: HTMLElement, file: File) {
  const input = byLabel(container, 'Archive file')!
  await act(async () => {
    Object.defineProperty(input, 'files', { value: [file], configurable: true })
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  // An empty file has nothing to preview.
  if (file.size)
    await waitFor(() => !buttonNamed(container, 'Preview restore')!.disabled)
}

/** A preview route that answers only when the test says so, oldest first. */
function heldPreviews() {
  const waiting: Array<(value: object) => void> = []
  const seen = stubTheorem(({ url }) =>
    url.pathname.endsWith('/archive/preview')
      ? new Promise<object>((resolve) => waiting.push(resolve))
      : undefined,
  )
  return { seen, waiting }
}

const settle = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)))

test('a preview that answers after another file was chosen is ignored', async () => {
  const { waiting } = heldPreviews()
  const { container } = await mountWithRouter(() => <ArchiveSections />)
  await choose(container, new File([BYTES], 'first.archive'))
  await click(buttonNamed(container, 'Preview restore')!)
  await waitFor(() => waiting.length === 1)
  await choose(container, new File([], 'different-empty.archive'))
  waiting[0]!(staged)
  await settle()

  expect(container.textContent).toContain('different-empty.archive')
  expect(container.textContent).not.toContain('Integrity verified')
  expect(buttonNamed(container, 'Restore archive')).toBeUndefined()
})

test('a second file can be previewed while the first is still being checked, and only its answer shows', async () => {
  const { waiting } = heldPreviews()
  const { container } = await mountWithRouter(() => <ArchiveSections />)
  await choose(container, new File([BYTES], 'first.archive'))
  await click(buttonNamed(container, 'Preview restore')!)
  await waitFor(() => waiting.length === 1)
  await choose(container, new File([BYTES], 'second.archive'))
  await click(buttonNamed(container, 'Preview restore')!)
  await waitFor(() => waiting.length === 2)
  waiting[1]!({ ...staged, counts: { claims: 9 } })
  await waitFor(() => container.textContent.includes('9 claims'))
  waiting[0]!(staged)
  await settle()
  expect(container.textContent).toContain('9 claims')
  expect(container.textContent).not.toContain('3 claims')
})

test('a ready archive and a checked one survive the layout changing under them', async () => {
  stubTheorem(({ url }) =>
    url.pathname.endsWith('/archive/export')
      ? { archiveBase64: BASE64, manifest }
      : url.pathname.endsWith('/archive/preview')
        ? staged
        : undefined,
  )
  const wide = await mountWithRouter(() => <ArchiveSections />)
  await click(buttonNamed(wide.container, 'Export memory')!)
  await waitFor(() => buttonNamed(wide.container, 'Download archive'))
  await choose(wide.container, new File([BYTES], 'memory.archive'))
  await click(buttonNamed(wide.container, 'Preview restore')!)
  await waitFor(() => wide.container.textContent.includes('Integrity verified'))
  await click(wide.container.querySelector('[aria-label^="Confirm"]')!)
  // A change of width draws the panel again from nothing.
  await cleanup()
  const narrow = await mountWithRouter(() => <ArchiveSections />)
  expect(buttonNamed(narrow.container, 'Download archive')).toBeDefined()
  expect(narrow.container.textContent).toContain('memory.archive')
  expect(narrow.container.textContent).toContain('Integrity verified')
  expect(buttonNamed(narrow.container, 'Restore archive')!.disabled).toBe(false)
})

test('the restore check calls each account by the name the server gives it', async () => {
  stubTheorem(({ url }) =>
    url.pathname.endsWith('/archive/preview')
      ? {
          ...staged,
          principalRemap: { 'identity:b73a': 'identity:b73a', 'identity:c1': 'identity:b73a' },
          accounts: [
            { id: 'identity:b73a', label: 'Avery Quinn', counts: { claims: 3, exclusions: 0 } },
            { id: 'identity:c1', label: 'Another account', counts: { claims: 1 } },
          ],
        }
      : undefined,
  )
  const { container } = await mountWithRouter(() => <ArchiveSections />)
  await choose(container, new File([BYTES], 'memory.archive'))
  await click(buttonNamed(container, 'Preview restore')!)
  await waitFor(() => container.textContent.includes('Integrity verified'))
  expect(container.textContent).toContain('Avery Quinn: 3 claims')
  expect(container.textContent).toContain('Another account: 1 claim')
  expect(container.textContent).not.toContain('identity:')
  expect(container.textContent).not.toContain('0 exclusions')
})

test('an export this server could not take back says so, with its limit', async () => {
  stubTheorem(({ url }) =>
    url.pathname.endsWith('/archive/export')
      ? { archiveBase64: BASE64, manifest, restorableHere: false, limitBytes: 64 * 1024 * 1024 }
      : undefined,
  )
  const { container } = await mountWithRouter(() => <ArchiveSections />)
  await click(buttonNamed(container, 'Export memory')!)
  await waitFor(() => buttonNamed(container, 'Download archive'))
  expect(container.textContent).toContain('larger than the 67.1 MB this server takes back')
})

test('changing the passphrase drops the preview and its confirmation', async () => {
  stubTheorem(({ url }) =>
    url.pathname.endsWith('/archive/preview') ? staged : undefined,
  )
  const { container } = await mountWithRouter(() => <ArchiveSections />)
  await choose(container, new File([BYTES], 'memory.archive'))
  await click(buttonNamed(container, 'Preview restore')!)
  await waitFor(() => container.textContent.includes('Integrity verified'))
  await click(container.querySelector('[aria-label^="Confirm"]')!)

  const passphrase = byLabel(container, 'Restore passphrase')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(passphrase, 'x')
    passphrase.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(container.textContent).not.toContain('Integrity verified')
  expect(buttonNamed(container, 'Restore archive')).toBeUndefined()
})

test('an archive over the limit says what the limit is', async () => {
  stubTheorem(({ url }) =>
    url.pathname.endsWith('/archive/preview')
      ? Response.json(
          {
            title: 'Archive too large',
            code: 'archive_too_large',
            limitBytes: 64_000_000,
          },
          { status: 413 },
        )
      : undefined,
  )
  const { container } = await mountWithRouter(() => <ArchiveSections />)
  await choose(container, new File([BYTES], 'memory.archive'))
  await click(buttonNamed(container, 'Preview restore')!)
  await waitFor(() => container.querySelector('[role="alert"]'))
  expect(container.textContent).toContain(
    'This archive is larger than the 64 MB this server takes.',
  )
})

test('a file that takes long to read does not replace the one chosen after it', async () => {
  const seen = stubTheorem(({ url }) =>
    url.pathname.endsWith('/archive/preview') ? staged : undefined,
  )
  const { container } = await mountWithRouter(() => <ArchiveSections />)
  let finish!: () => void
  const slow = new File([BYTES], 'old.archive')
  slow.arrayBuffer = () =>
    new Promise((resolve) => (finish = () => resolve(new Uint8Array([9, 9]).buffer)))
  const input = byLabel(container, 'Archive file')!
  await act(async () => {
    Object.defineProperty(input, 'files', { value: [slow], configurable: true })
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await choose(container, new File([BYTES], 'new.archive'))
  await act(async () => finish())
  await click(buttonNamed(container, 'Preview restore')!)
  await waitFor(() => container.textContent.includes('Integrity verified'))
  expect(container.textContent).toContain('new.archive')
  expect(seen.find((r) => r.url.pathname.endsWith('/archive/preview'))!.body).toEqual({
    archiveBase64: BASE64,
  })
})

test('a file that is not an archive is said plainly, with the server\'s words kept aside', async () => {
  stubTheorem(({ url }) =>
    url.pathname.endsWith('/archive/preview')
      ? Response.json(
          { title: 'Invalid archive', code: 'invalid_archive_preview', detail: 'invalid Zip archive: Could not find EOCD' },
          { status: 400 },
        )
      : undefined,
  )
  const { container } = await mountWithRouter(() => <ArchiveSections />)
  await choose(container, new File([BYTES], 'notes.txt'))
  await click(buttonNamed(container, 'Preview restore')!)
  const alert = await waitFor(() => container.querySelector('[role="alert"]'))
  expect(alert.textContent).toContain('could not be opened as a Theorem archive')
  expect(alert.textContent).not.toContain('EOCD')
  expect(container.querySelector('details')!.textContent).toContain('EOCD')
})
