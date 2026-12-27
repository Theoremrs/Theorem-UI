// UPSTREAM: t3code@f07f6bc789a311ef2c6eb441f0f966399f146c82 packages/shared/src/git.ts
//   (sanitizeBranchFragment, sanitizeFeatureBranchName, resolveAutoFeatureBranchName) and
//   packages/shared/src/path.ts (foldLatinDiacritics). MIT, Copyright (c) 2026 T3 Tools Inc.;
//   notice in mobile/THIRD_PARTY_NOTICES.md.
// Adapted: Effect `Array` helpers replaced by plain arrays; behavior unchanged.
//
// A suggested branch name is a convenience only. The workspace owner decides
// whether a ref can be created; the caller must pass every local ref (all pages)
// so a later-page collision is not missed.

const LATIN_FOLDS: Record<string, string> = {
  Ŀ: 'L', ŀ: 'l', ŉ: 'n', Đ: 'D', đ: 'd', Ð: 'D', ð: 'd', ß: 'ss', ẞ: 'SS', Ł: 'L', ł: 'l', Ø: 'O',
  ø: 'o', Æ: 'AE', æ: 'ae', Œ: 'OE', œ: 'oe', Þ: 'TH', þ: 'th', Ħ: 'H', ħ: 'h', ı: 'i', ĸ: 'q',
  Ŋ: 'N', ŋ: 'n', Ŧ: 'T', ŧ: 't',
}
const LATIN_FOLD_PATTERN = new RegExp(`[${Object.keys(LATIN_FOLDS).join('')}]`, 'g')

/** Folds accented Latin letters to ASCII ("tìm" -> "tim"); other scripts pass through. */
export function foldLatinDiacritics(text: string): string {
  return text
    .replace(LATIN_FOLD_PATTERN, (letter) => LATIN_FOLDS[letter] ?? letter)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
}

export function sanitizeBranchFragment(raw: string): string {
  const normalized = foldLatinDiacritics(raw)
    .trim()
    .toLowerCase()
    .replace(/['"`]/g, '')
    .replace(/^[./\s_-]+|[./\s_-]+$/g, '')
  const fragment = normalized
    .replace(/[^a-z0-9/_-]+/g, '-')
    .replace(/\/+/g, '/')
    .replace(/-+/g, '-')
    .replace(/^[./_-]+|[./_-]+$/g, '')
    .slice(0, 64)
    .replace(/[./_-]+$/g, '')
  return fragment.length > 0 ? fragment : 'update'
}

export function sanitizeFeatureBranchName(raw: string): string {
  const sanitized = sanitizeBranchFragment(raw)
  return sanitized.includes('/') ? sanitized : `feature/${sanitized}`
}

const AUTO_FEATURE_BRANCH_FALLBACK = 'feature/update'

/**
 * A free feature-branch name. Collisions are case-insensitive, and a name that
 * would sit under an existing ref's path (or above one) gets a numeric suffix.
 */
export function resolveAutoFeatureBranchName(existingBranchNames: readonly string[], preferredBranch?: string): string {
  const preferred = preferredBranch?.trim()
  const resolvedBase = sanitizeFeatureBranchName(preferred && preferred.length > 0 ? preferred : AUTO_FEATURE_BRANCH_FALLBACK)
  const existingNames = existingBranchNames.map((name) => name.toLowerCase())
  const existingRefs = new Set(existingNames)
  const parts = resolvedBase.split('/')
  let resolved = ''
  for (const [index, part] of parts.entries()) {
    const base = resolved ? `${resolved}/${part}` : part
    let candidate = base
    let suffix = 2
    while (
      existingRefs.has(candidate) ||
      (index === parts.length - 1 && existingNames.some((name) => name.startsWith(`${candidate}/`)))
    ) {
      candidate = `${base}-${suffix}`
      suffix += 1
    }
    resolved = candidate
  }
  return resolved
}
