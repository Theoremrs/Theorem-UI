import assert from 'node:assert/strict'
import { closeSync, mkdirSync, openSync, realpathSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'

export const cursorText = 'Refactor the Rust parser lifetime in cursor_wal_fixture.rs.'
export const cursorSession = 'm14-cursor-wal-session'
const composerKey = `composerData:${cursorSession}`
const bubbleKey = `bubbleId:${cursorSession}:b1`

/** The paired node's disposable HOME owns this writer until the checks finish. */
export function openCursorWal(fixture) {
  const home = join(realpathSync(fixture), 'local-home')
  assert.equal(realpathSync(home), home, 'the fixture home must not be a symlink')
  const path = join(home, 'Library/Application Support/Cursor/User/globalStorage/state.vscdb')
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  assert.equal(realpathSync(dirname(path)), dirname(path), 'the Cursor fixture path must stay in this home')
  // Never edit a pre-existing editor database, even inside the fixture home.
  closeSync(openSync(path, 'wx', 0o600))
  const writer = new DatabaseSync(path)
  try {
    assert.equal(writer.prepare('PRAGMA journal_mode = WAL').get().journal_mode, 'wal')
    writer.exec('PRAGMA wal_autocheckpoint = 0; CREATE TABLE cursorDiskKV (key TEXT PRIMARY KEY, value TEXT);')
    assert.equal(writer.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get().busy, 0)

    const insert = writer.prepare('INSERT INTO cursorDiskKV VALUES (?, ?)')
    writer.exec('BEGIN IMMEDIATE')
    insert.run(composerKey, JSON.stringify({
      composerId: cursorSession,
      cwd: '/made-up/workshop',
      fullConversationHeadersOnly: [{ bubbleId: 'b1', type: 1 }],
    }))
    insert.run(bubbleKey, JSON.stringify({
      bubbleId: 'b1',
      type: 1,
      text: cursorText,
      createdAt: '2026-11-23T10:00:00Z',
    }))
    writer.exec('COMMIT')
  } catch (error) {
    writer.close()
    throw error
  }

  function countRows(location) {
    const reader = new DatabaseSync(location, { readOnly: true })
    try {
      return reader.prepare('SELECT COUNT(*) AS count FROM cursorDiskKV WHERE key IN (?, ?)')
        .get(composerKey, bubbleKey).count
    } finally {
      reader.close()
    }
  }

  return {
    path,
    assertOnlyInWal() {
      assert(statSync(`${path}-wal`).size > 32, 'the writer must retain committed WAL frames')
      assert.equal(countRows(path), 2, 'the live SQLite view must see both committed fixture rows')
      assert.equal(countRows(`${pathToFileURL(path).href}?immutable=1`), 0,
        'the immutable main file must contain neither fixture row')
    },
    close: () => writer.close(),
  }
}
