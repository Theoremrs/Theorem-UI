// SOURCING: fflate (the archive codec: pure JavaScript, no native dependency,
// the same library three.js already resolves here), bun:test over TR-18's size
// and path rules: a package is distributable as a ZIP, and every guard a reader
// applies to a directory is applied to an archive BEFORE its bytes are
// expanded, so a hostile archive cannot be a bomb, a flood or an escape.
import { describe, expect, test } from 'bun:test'
import { zipSync } from 'fflate'
import { PACKAGE_LIMITS } from './schema'
import { unzipPackage, zipPackage } from './zip'
import { reasonOf } from '../refusal'

const text = (value: string) => new TextEncoder().encode(value)
const read = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

/** A package's files as one archive, with the writer's own path rules. */
const archiveOf = (files: Record<string, Uint8Array>) =>
  zipSync(
    Object.fromEntries(
      Object.entries(files).map(([path, bytes]) => [path, bytes]),
    ),
  )

/**
 * A ZIP whose entries DECLARE `size` uncompressed bytes, whatever they hold: a
 * lying archive is the shape a bomb takes, and a reader has to believe the
 * declaration only far enough to refuse it.
 */
function declareSizes(archive: Uint8Array, size: number): Uint8Array {
  const patched = archive.slice()
  const view = new DataView(
    patched.buffer,
    patched.byteOffset,
    patched.byteLength,
  )
  for (let at = 0; at + 30 <= patched.byteLength; at++) {
    const signature = view.getUint32(at, true)
    if (signature === 0x04034b50) view.setUint32(at + 22, size, true)
    else if (signature === 0x02014b50) view.setUint32(at + 24, size, true)
  }
  return patched
}

/** The code a refusal carries, or `read` when it was accepted. */
const verdict = (archive: Uint8Array, limits = {}) => {
  try {
    unzipPackage(archive, limits)
    return 'read'
  } catch (error) {
    return reasonOf(error).code
  }
}

describe('a package archive', () => {
  test('carries a directory of files and gives back the same bytes', () => {
    const files = new Map([
      ['theorem-package.json', text('{"schema":"theorem.artifact-package/1"}')],
      ['state/construction.json', text('{}')],
      ['assets/tone.wav', new Uint8Array([0, 1, 2, 253, 254, 255])],
    ])
    const back = unzipPackage(zipPackage(files))
    expect([...back.keys()].sort()).toEqual([...files.keys()].sort())
    for (const [path, bytes] of files)
      expect(back.get(path) && read(back.get(path)!)).toBe(read(bytes))
    expect(back.get('assets/tone.wav')).toEqual(
      new Uint8Array([0, 1, 2, 253, 254, 255]),
    )
  })

  test('is refused when an entry DECLARES more bytes than a file may hold', () => {
    const archive = declareSizes(
      archiveOf({ 'theorem-package.json': text('{}') }),
      0x7fffffff,
    )
    expect(verdict(archive)).toBe('package-limit')
    // The declaration is what refuses it: the same archive under a limit that
    // allows it is read, so the guard is the limit and not the lie.
    expect(
      verdict(archive, { fileBytes: 0x7fffffff, totalBytes: 0x7fffffff }),
    ).toBe('read')
    // And one file's own limit refuses on its own: five bytes are under the
    // total here, so only the per-file rule can be what answers.
    expect(
      verdict(archiveOf({ 'a.txt': text('12345') }), {
        fileBytes: 4,
        totalBytes: 100,
      }),
    ).toBe('package-limit')
  })

  test('is refused when its entries add up to more than a package may hold', () => {
    const archive = archiveOf({
      'a.txt': text('12345'),
      'b.txt': text('12345'),
    })
    expect(verdict(archive, { fileBytes: 8, totalBytes: 8 })).toBe(
      'package-limit',
    )
    expect(verdict(archive, { fileBytes: 8, totalBytes: 10 })).toBe('read')
  })

  test('is refused when it holds more files than a package may', () => {
    const files: Record<string, Uint8Array> = {}
    for (let index = 0; index < 4; index++) files[`f${index}.txt`] = text('x')
    expect(verdict(archiveOf(files), { files: 3 })).toBe('package-limit')
  })

  test('is refused before it is read when the archive itself is too big', () => {
    const archive = archiveOf({ 'a.txt': text('hello') })
    expect(verdict(archive, { archiveBytes: 8 })).toBe('package-limit')
  })

  test('cannot carry a path out of the package', () => {
    expect(verdict(archiveOf({ '../escape.txt': text('x') }))).toBe(
      'path-refused',
    )
    expect(verdict(archiveOf({ '/etc/passwd': text('x') }))).toBe(
      'path-refused',
    )
    expect(verdict(archiveOf({ 'state/../../escape.txt': text('x') }))).toBe(
      'path-refused',
    )
  })

  test('cannot hold two entries that are one file on a case-insensitive disk', () => {
    expect(
      verdict(
        archiveOf({ 'assets/A.png': text('one'), 'assets/a.png': text('two') }),
      ),
    ).toBe('path-collision')
  })

  test('says so when it is not an archive at all', () => {
    expect(verdict(new Uint8Array([1, 2, 3, 4]))).toBe('archive-unreadable')
  })

  test('will not write a package whose own paths or size a reader would refuse', () => {
    expect(() => zipPackage(new Map([['../escape.txt', text('x')]]))).toThrow()
    expect(() =>
      zipPackage(new Map([['a.txt', text('12345')]]), {
        ...PACKAGE_LIMITS,
        fileBytes: 2,
      }),
    ).toThrow()
  })
})
