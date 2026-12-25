// UPSTREAM-ADAPTED: pingdotgg/t3code @ f07f6bc7, MIT (c) 2026 T3 Tools Inc. (mobile/THIRD_PARTY_NOTICES.md)
//   apps/mobile/src/features/settings/settings-search.ts → filterSettingsSections contract and keyword terms
// Departures (IMPORT-MANIFEST.md): the 1.7k-line multilingual palette ranker is replaced by a
// folded word-prefix match; membership only, rows stay in list order as upstream keeps them.
// T3's settings live on its own server; every Theorem setting here names its real owner.
//
// The setting-to-owner registry (spec §5.4). Each exposed setting records where it is
// configured, who reads and writes it, its value schema, how the effective value is
// chosen, what reset does, what it needs, and how the owner refuses.

export type SettingScope = 'device' | 'account' | 'project' | 'conversation' | 'workspace'

export type SettingsPage = 'account' | 'appearance' | 'responses' | 'models' | 'conversations' | 'editor' | 'computers' | 'about'

export type SettingEntry = {
  id: string
  label: string
  page: SettingsPage
  /** Where it can be configured, most specific first. */
  scopes: readonly SettingScope[]
  /** The owner and its typed methods. `device` settings live in this phone's local store. */
  owner: string
  read: string
  write: string
  schema: string
  /** How the value in force is chosen. */
  effective: string
  /** What clearing or resetting does. */
  reset: string
  /** What must exist for the row to be writable. */
  requires?: string
  /** How a refused or stale write reads. */
  conflict: string
  /** Extra words search should find it by. */
  terms?: readonly string[]
}

export const SETTINGS: readonly SettingEntry[] = [
  {
    id: 'appearance.theme',
    label: 'Appearance',
    page: 'appearance',
    scopes: ['device'],
    owner: 'device',
    read: 'ui/theme preference (local KV)',
    write: 'ui/theme setPreference',
    schema: "'system' | 'light' | 'dark'",
    effective: 'The device value; "Match the system" follows iOS.',
    reset: 'Match the system.',
    conflict: 'None; one device.',
    terms: ['theme', 'dark mode', 'light mode'],
  },
  {
    id: 'terminal.show',
    label: 'Show terminal',
    page: 'computers',
    scopes: ['device'],
    owner: 'device',
    read: 'lib/preferences useShowTerminal',
    write: 'lib/preferences setShowTerminal',
    schema: 'boolean',
    effective: 'The device value.',
    reset: 'Off.',
    conflict: 'None; one device.',
    terms: ['tmux', 'remux', 'ssh', 'computer'],
  },
  {
    id: 'responses.style',
    label: 'Response style',
    page: 'responses',
    scopes: ['conversation', 'project', 'account'],
    owner: 'chat.responseStyles',
    read: 'getSelection({threadId?, projectId?}) → {account, project, conversation, effective{style, name, source}}',
    write: 'setSelection({scope, threadId?, projectId?, style})',
    schema: 'style id | null',
    effective: 'Conversation, then project, then account, then the built-in default; the owner reports which one won.',
    reset: 'Writes null at that scope only, so the next scope shows through. The parent is never written.',
    conflict: 'No revision; idempotent by key. A refused write leaves the confirmed selection shown.',
    terms: ['tone', 'voice', 'format'],
  },
  {
    id: 'models.default',
    label: 'Default model',
    page: 'models',
    scopes: ['account'],
    owner: 'chat.preferences',
    read: 'get() → ChatPreferences{defaultModel, revision}',
    write: 'replace({...preferences, defaultModel}, If-Match revision)',
    schema: "'provider/model' | null",
    effective: 'The account value; a conversation may name its own model per send.',
    reset: 'null: the authority chooses.',
    conflict: '412 chat_preferences_changed: reload, show the server value, keep the edit unsaved.',
    terms: ['model', 'llm', 'provider'],
  },
  {
    id: 'models.decision',
    label: 'Decision model',
    page: 'models',
    scopes: ['account'],
    owner: 'chat.preferences',
    read: 'get() → decisionModel',
    write: 'replace({...preferences, decisionModel}, If-Match revision)',
    schema: "'provider/model' | null",
    effective: 'The account value.',
    reset: 'null: the authority chooses.',
    conflict: '412 chat_preferences_changed.',
  },
  ...(['effort', 'responseDetail', 'maxOutputTokens'] as const).map(
    (field): SettingEntry => ({
      id: `generation.${field}`,
      label: { effort: 'Reasoning effort', responseDetail: 'Response detail', maxOutputTokens: 'Output limit' }[field],
      page: 'conversations',
      scopes: ['conversation', 'account'],
      owner: 'chat.threads (conversation) · chat.preferences (account)',
      read: 'threads.get → thread.generation · preferences.get → generation',
      write: 'threads.update({generation}, If-Match) · preferences.replace({generation}, If-Match)',
      schema: {
        effort: "'low' | 'medium' | 'high' | 'xhigh' | 'max'",
        responseDetail: "'concise' | 'balanced' | 'thorough'",
        maxOutputTokens: 'positive integer',
      }[field],
      effective: 'Request, then conversation, then account, then the model. Theorem has no project level for these.',
      reset:
        'Removes the field from that scope\'s object (the owner stores the whole object), so the next scope shows through.',
      conflict: 'Conversation: 409 chat_revision_conflict. Account: 412 chat_preferences_changed. Either: reload, keep the edit unsaved.',
      terms: { effort: ['thinking', 'reasoning'], responseDetail: ['length', 'verbosity'], maxOutputTokens: ['tokens', 'limit'] }[field],
    }),
  ),
  {
    id: 'editor.formatOnSave',
    label: 'Format on save',
    page: 'editor',
    scopes: ['workspace'],
    owner: 'ide.settings (workspace host)',
    read: 'ide.search.query view "settings" (no typed get)',
    write: 'ide.settings.set({id, scope: user | workspace | folder, value | null})',
    schema: 'boolean | null',
    effective: 'Folder, then workspace, then user, then the default.',
    reset: 'null at that layer falls through to the next one.',
    requires: 'A live workspace. The host keeps these in memory; they do not survive a host restart.',
    conflict: 'An offline workspace is reported, never redirected to another host.',
    terms: ['editor', 'ide', 'workspace'],
  },
  {
    id: 'conversations.archived',
    label: 'Archived and recently deleted',
    page: 'conversations',
    scopes: ['account'],
    owner: 'chat.threads',
    read: 'threads.list({includeArchived, includeDeleted})',
    write: 'threads.update({archived}) · threads.restore (If-Match)',
    schema: 'thread lifecycle',
    effective: 'The owner\'s lifecycle.',
    reset: 'Restore within 30 days of deleting.',
    conflict: '409 chat_thread_run_active, 410 chat_retention_expired, 409 chat_revision_conflict.',
    terms: ['archive', 'restore', 'trash', 'deleted', 'unarchive'],
  },
]

export const settingById = (id: string) => SETTINGS.find((entry) => entry.id === id)

// --- effective values -------------------------------------------------------

export type GenerationField = 'effort' | 'responseDetail' | 'maxOutputTokens'
export type GenerationValues = Partial<Record<GenerationField, string | number | bigint | null>>
export type EffectiveSource = 'conversation' | 'account' | 'model'

/** Which value applies, and from where, for one generation field. `null` and absent both mean "not chosen here". */
export function effectiveGeneration(
  field: GenerationField,
  conversation: GenerationValues | undefined,
  account: GenerationValues | undefined,
): { value: string | number | bigint | null; source: EffectiveSource } {
  const conversationValue = conversation?.[field]
  if (conversationValue !== undefined && conversationValue !== null) return { value: conversationValue, source: 'conversation' }
  const accountValue = account?.[field]
  if (accountValue !== undefined && accountValue !== null) return { value: accountValue, source: 'account' }
  return { value: null, source: 'model' }
}

/**
 * The object to write when one field changes at one scope. Clearing removes the
 * key, because the owner stores the whole object; every other field is kept.
 */
export function nextGeneration(current: GenerationValues | undefined, field: GenerationField, value: string | number | null): GenerationValues {
  const next: GenerationValues = { ...(current ?? {}) }
  if (value === null) delete next[field]
  else next[field] = value
  return next
}

/** An edit that has not been confirmed stays distinguishable from the confirmed value. */
export type SettingValueState<T> =
  | { kind: 'confirmed'; value: T }
  | { kind: 'saving'; confirmed: T; pending: T }
  | { kind: 'unsaved'; confirmed: T; pending: T; reason: string }

export function settingValueLabel<T>(state: SettingValueState<T>, format: (value: T) => string): string {
  switch (state.kind) {
    case 'confirmed':
      return format(state.value)
    case 'saving':
      return `${format(state.pending)} (saving…)`
    case 'unsaved':
      return `${format(state.pending)} (not saved: ${state.reason}) · saved value ${format(state.confirmed)}`
  }
}

// --- search -----------------------------------------------------------------

export type SettingsSearchRow = { readonly id: string; readonly label: string; readonly terms?: readonly string[] }
export type SettingsSearchSection<Row extends SettingsSearchRow> = { readonly title?: string; readonly rows: readonly Row[] }

const fold = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[‘’]/g, "'")

const words = (text: string) => fold(text).split(/[^\p{L}\p{N}']+/u).filter(Boolean)

/** Every query word must start a word somewhere in the row's label, section or terms. */
function matches(queryWords: string[], fields: readonly string[]): boolean {
  const fieldWords = fields.flatMap(words)
  return queryWords.every((query) => fieldWords.some((word) => word.startsWith(query)))
}

/**
 * Keeps the rows whose label, section, or page contents match `query`, in list
 * order, and drops sections left empty (upstream contract).
 */
export function filterSettingsSections<Row extends SettingsSearchRow, Section extends SettingsSearchSection<Row>>(
  sections: readonly Section[],
  query: string,
  termsById: ReadonlyMap<string, readonly string[]> = new Map(),
): Section[] {
  const queryWords = words(query)
  return sections.flatMap((section) => {
    const kept = queryWords.length
      ? section.rows.filter((row) =>
          matches(queryWords, [row.label, ...(section.title ? [section.title] : []), ...(row.terms ?? []), ...(termsById.get(row.id) ?? [])]),
        )
      : section.rows
    return kept.length ? [{ ...section, rows: kept }] : []
  })
}
