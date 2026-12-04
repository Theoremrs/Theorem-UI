import { describe, expect, test } from 'bun:test'
import {
  SUPPORTED_LANGUAGE_GRAMMARS,
  resolveLanguageGrammar,
} from './grammars'

describe('supported language grammar set (replaces theorem-grammars.ts)', () => {
  test('covers required core Theorem IDE languages without VS Code TextMate bundles', () => {
    const ids = new Set(SUPPORTED_LANGUAGE_GRAMMARS.map((g) => g.id))
    for (const required of [
      'rust',
      'typescript',
      'typescriptreact',
      'javascript',
      'nushell',
      'markdown',
      'json',
      'toml',
      'yaml',
      'shellscript',
      'python',
    ]) {
      expect(ids.has(required), required).toBe(true)
    }
  })

  test('resolves file paths to canonical language specs', () => {
    expect(resolveLanguageGrammar('src/main.rs')?.id).toBe('rust')
    expect(resolveLanguageGrammar('src/app.tsx')?.id).toBe('typescriptreact')
    expect(resolveLanguageGrammar('scripts/check.nu')?.id).toBe('nushell')
    expect(resolveLanguageGrammar('docs/SPEC.MD')?.id).toBe('markdown')
    expect(resolveLanguageGrammar('Cargo.lock')?.id).toBe('toml')
    expect(resolveLanguageGrammar('archive.bin')).toBeUndefined()
  })
})
