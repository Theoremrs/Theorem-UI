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
  mountWithRouter,
  stubTheorem,
} from '../crm/memory-test-kit'
import {
  ExportArchiveSection,
  RestoreArchiveSection,
} from './archive-panel'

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
      return { restoredRevisions: 5, skippedNewerLocal: 2, preservedDeletions: 1, grantsRestored: 0 }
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
  expect(seen.some((r) => r.url.pathname.endsWith('/archive/restore'))).toBe(false)
  expect(buttonNamed(container, 'Restore archive')!.disabled).toBe(true)
  await click(container.querySelector('[aria-label^="Confirm"]')!)
  await click(buttonNamed(container, 'Restore archive')!)
  await waitFor(() => container.textContent.includes('Restored 5 revisions'))
  expect(seen.find((r) => r.url.pathname.endsWith('/archive/restore'))!.body).toMatchObject({
    stagingId: 'stage:1',
    confirmPrincipalRemap: true,
  })
  expect(container.textContent).toContain('No sharing permissions were restored')
})

test('an export leaves raw source payloads out unless the person includes them', async () => {
  const seen = stubTheorem(({ url }) =>
    url.pathname.endsWith('/archive/export')
      ? { archiveBase64: BASE64, manifest }
      : undefined,
  )
  const { container } = await mountWithRouter(() => <ArchiveSections />)
  const exports = () => seen.filter((r) => r.url.pathname.endsWith('/archive/export'))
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
