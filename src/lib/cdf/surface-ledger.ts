// SOURCING: CDF 1.2 §1.1, §1.2, §12 (CDF12-R02, CDF12-R40, CDF12-A06, CDF12-A30).
// Surface census for the CDF 1.2 migration. Every migrated row names its live DOM
// surface binding, semantic role consumers, authoritative state owner, and verified
// acceptance coverage; `ide-frame` remains `compat-retained` per handoff.

export type SurfaceMigrationDisposition =
  | 'migrated'
  | 'partial'
  | 'compat-retained'
  | 'pending'

export type CdfSurfaceLedgerEntry = {
  id: string
  routeOrOverlay: string
  category: 'route' | 'overlay' | 'presentation'
  semanticRoles: readonly string[]
  componentOwner: string
  appearanceConsumer: string
  stateOwner: string
  disposition: SurfaceMigrationDisposition
  acceptanceCases: readonly string[]
  notes?: string
}

export const CDF12_SURFACE_LEDGER: readonly CdfSurfaceLedgerEntry[] = [
  {
    id: 'shell-frame',
    routeOrOverlay: '/_chat (ChatShell, Rail, SheetSplit, DockShell)',
    category: 'route',
    semanticRoles: ['canvas', 'navigation', 'ui.label', 'focus-indicator'],
    componentOwner:
      'src/components/shell/chat-shell.tsx & src/components/shell/rail.tsx',
    appearanceConsumer: 'src/appearance.css (.appearance-shell)',
    stateOwner: 'src/components/shell/shell-state.ts',
    disposition: 'migrated',
    acceptanceCases: ['CDF12-A01', 'CDF12-A03', 'CDF12-A06', 'CDF12-A23'],
    notes:
      'Consumes CDF 1.2 canvas/navigation roles, propagates scoped CDF profile into NavigationDrawer portal, and shares shell.toggle-files across keyboard and agent control.',
  },
  {
    id: 'navigation-sidebar',
    routeOrOverlay: 'ContextPanel, T3 3-band thread rows, ThreadHoverCard',
    category: 'presentation',
    semanticRoles: ['navigation', 'ui.group', 'ui.nav-title', 'metadata'],
    componentOwner: 'src/components/shell/sidebar.tsx',
    appearanceConsumer: 'src/appearance.css ([data-surface-role="navigation"])',
    stateOwner: 'src/lib/theorem/organization.ts',
    disposition: 'migrated',
    acceptanceCases: ['CDF12-A05', 'CDF12-A12', 'CDF12-A18', 'CDF12-A19'],
    notes:
      'ContextPanel consumes navigation surface role, CDF group-gap rhythm, and Semantic 1.1 calibrated 3-band thread rows.',
  },
  {
    id: 'chat-transcript-and-xanadu',
    routeOrOverlay: '/ & /c/$threadId (Thread, ResponseBlocks, XanaduWorkspace)',
    category: 'route',
    semanticRoles: [
      'assistant-reading',
      'user-message',
      'prose',
      'prose.human',
      'code',
    ],
    componentOwner:
      'src/components/chat/xanadu-workspace.tsx & response-blocks.tsx',
    appearanceConsumer: 'src/appearance.css (.appearance-conversation-track)',
    stateOwner:
      'src/lib/theorem/runtime.tsx, src/lib/theorem/xanadu.ts & spatial-placements.ts',
    disposition: 'migrated',
    acceptanceCases: [
      'CDF12-A02',
      'CDF12-A06',
      'CDF12-A10',
      'CDF12-A14',
      'SSX10-A04',
    ],
    notes:
      'Consumes CDF 1.2 prose/code recipes, bounded reading measure, shared chat.toggle-lineage-rail command, and pinned Place in 3D seed transfer.',
  },
  {
    id: 'source-collections',
    routeOrOverlay:
      'CitationSources LinkPreview Source Cards & Evidence Inspection',
    category: 'presentation',
    semanticRoles: [
      'source.site',
      'source.title',
      'source.description',
      'popover',
    ],
    componentOwner: 'src/components/chat/citation-sources.tsx',
    appearanceConsumer:
      'src/appearance.css ([data-appearance-recipe^="source."])',
    stateOwner: 'src/lib/theorem/citations.ts & src/server/link-preview.ts',
    disposition: 'partial',
    acceptanceCases: ['CDF12-A12', 'CDF12-A17'],
    notes:
      'Preserves Semantic 1.1 calibrated source.site/title/description recipes, 1–3 column pane-aware reflow, and CDF-scoped Popover evidence inspection.',
  },
  {
    id: 'bottom-composer',
    routeOrOverlay: 'Composer, ComposerFloatHost & AgentComposer',
    category: 'presentation',
    semanticRoles: [
      'composer',
      'composer.content',
      'primary-action',
      'focus-indicator',
    ],
    componentOwner:
      'src/components/shell/composer-float.tsx & src/components/canvas/agent-composer.tsx',
    appearanceConsumer:
      'src/appearance.css ([data-appearance-part="composer"])',
    stateOwner:
      'src/lib/theorem/runtime.tsx & src/components/canvas/composer-state.ts',
    disposition: 'migrated',
    acceptanceCases: [
      'CDF12-A03',
      'CDF12-A04',
      'CDF12-A05',
      'CDF12-A10',
      'SSX10-A09',
    ],
    notes:
      'Consumes composer surface role, keepClear occlusion reporting, CDF-scoped AgentComposer popover, and durable draft/attachment continuity without remount.',
  },
  {
    id: 'settings-appearance',
    routeOrOverlay: '/settings/appearance & /settings/*',
    category: 'route',
    semanticRoles: ['canvas', 'ui.section', 'ui.label', 'metadata'],
    componentOwner:
      'src/components/settings/settings-frame.tsx & src/routes/settings/appearance.tsx',
    appearanceConsumer:
      'src/appearance.css ([data-appearance-spacing-role^="settings-"])',
    stateOwner: 'src/lib/appearance.ts',
    disposition: 'migrated',
    acceptanceCases: [
      'CDF12-A03',
      'CDF12-A05',
      'CDF12-A07',
      'CDF12-A09',
      'CDF12-A24',
    ],
    notes:
      'Consumes CDF 1.2 profile selection, JSON import/export receipts, reversible preview/commit/cancel, and constructive --cdf-group-gap section rhythm.',
  },
  {
    id: 'spaces-spatial-surface',
    routeOrOverlay:
      '/spaces (the node canvas: plan view or an orbitable ground, with parts standing on it)',
    category: 'route',
    semanticRoles: [
      'canvas',
      'artifact',
      'ui.label',
      'metadata',
      'focus-indicator',
    ],
    componentOwner:
      'src/components/canvas/canvas.tsx, src/components/patch/patch-canvas.tsx, world-*.tsx, model-layer.tsx & part-stand.tsx',
    appearanceConsumer: 'src/appearance.css & src/lib/spatial-xanadu/',
    stateOwner:
      'src/lib/theorem/spaces.ts, spatial-views.ts, spatial-placements.ts & src/lib/patch/part.ts',
    disposition: 'partial',
    acceptanceCases: [
      'CDF12-A06',
      'SSX10-A01',
      'SSX10-A02',
      'SSX10-A03',
      'SSX10-A05',
      'SSX10-A06',
    ],
    notes:
      'Parts are model/x-featurescript items run on the CADrs kernel (spatial/ WebAssembly); one camera serves the node canvas and the ground (src/lib/patch/world.ts).',
  },
  {
    id: 'program-graph-canvas',
    routeOrOverlay: '/canvas (ProgramSurface & ProgramCanvas)',
    category: 'route',
    semanticRoles: ['canvas', 'ui.label', 'code', 'status'],
    componentOwner: 'src/components/program/program-surface.tsx',
    appearanceConsumer: 'src/appearance.css',
    stateOwner: 'src/lib/program/store.ts',
    disposition: 'partial',
    acceptanceCases: ['CDF12-A06', 'SSX10-A08'],
    notes:
      'Consumes canvas surface role, semantic status alerts, and CDF typography tokens on ProgramSurface and its node/run side inspector.',
  },
  {
    id: 'notes-and-notebooks',
    routeOrOverlay: '/notes (NotesView, NotesWorkspace & NotebookArtifact)',
    category: 'route',
    semanticRoles: ['canvas', 'prose', 'code', 'heading.section'],
    componentOwner:
      'src/components/notes/notes-view.tsx & src/components/notes/notes-workspace.tsx',
    appearanceConsumer: 'src/appearance.css',
    stateOwner:
      'src/lib/theorem/notes.ts & src/components/objects/object-inspector.tsx',
    disposition: 'partial',
    acceptanceCases: ['CDF12-A06', 'CDF12-A10'],
    notes:
      'Notes uses measured CDF pane allocation, scoped navigation and document rhythm, and the Automerge heading outline. Notebook artifacts still require separate verification.',
  },
  {
    id: 'artifacts-and-inspectors',
    routeOrOverlay: 'ArtifactPanel, ArtifactRuntimeHost, WorkspaceSurface',
    category: 'presentation',
    semanticRoles: ['artifact', 'chart', 'ui.label', 'code'],
    componentOwner: 'src/components/artifacts/artifact-panel.tsx',
    appearanceConsumer: 'src/appearance.css ([data-surface-role="artifact"])',
    stateOwner: 'src/components/artifacts/artifact-runtime.ts',
    disposition: 'partial',
    acceptanceCases: ['CDF12-A11', 'CDF12-A23'],
    notes:
      'Consumes artifact surface role, appearancePair foreground/surface bindings, and full-bleed WorkspaceSurface stage geometry.',
  },
  {
    id: 'diff-review-compare',
    routeOrOverlay: 'ComparePane (ReviewDockPanel)',
    category: 'presentation',
    semanticRoles: ['artifact', 'code', 'ui.label', 'primary-action'],
    componentOwner: 'src/components/review/compare-pane.tsx',
    appearanceConsumer: 'src/appearance.css',
    stateOwner: 'src/lib/theorem/reviews.ts',
    disposition: 'partial',
    acceptanceCases: ['CDF12-A01', 'CDF12-A06'],
    notes:
      'Consumes artifact surface role, CDF profile tokens, and shared review.toggle-expanded keyboard/agent command in DockShell.',
  },
  {
    id: 'terminal-hosts',
    routeOrOverlay: 'WorkbenchDock, SideTerminal, ExpressiveTerminalCard',
    category: 'presentation',
    semanticRoles: ['code', 'status', 'ui.label'],
    componentOwner: 'src/components/workbench/workbench-dock.tsx',
    appearanceConsumer: 'src/lib/workbench/terminal-appearance.ts',
    stateOwner: 'src/lib/theorem/xanadu.ts & terminal session owner',
    disposition: 'partial',
    acceptanceCases: ['CDF12-A10', 'SSX10-A04'],
    notes:
      'Consumes terminal-appearance lookProperties and keyboard-operable EdgeHandle resize without remounting live sessions. The DOM status surface role (the failed-reply error tint) is not applied to the dock.',
  },
  {
    id: 'agents-and-harnesses',
    routeOrOverlay: 'AgentProfileDialog, OrganizationAgentsDialog, IndexMode',
    category: 'overlay',
    semanticRoles: ['popover', 'ui.section', 'ui.label', 'metadata'],
    componentOwner: 'src/components/agent/organization-agents-dialog.tsx',
    appearanceConsumer: 'src/appearance.css ([data-surface-role="popover"])',
    stateOwner: 'src/lib/theorem/agent-profile.ts & organization-agents.ts',
    disposition: 'partial',
    acceptanceCases: ['CDF12-A09', 'CDF12-A30'],
    notes:
      'Mounts inside CDF-scoped DialogContent portal propagating profile identity, density, custom properties, and overscroll-contain.',
  },
  {
    id: 'command-menus-dialogs-popovers',
    routeOrOverlay:
      'CommandPalette, Dialog, AlertDialog, Sheet, Popover, Select, Menu, Tooltip, Combobox, Autocomplete, ChromeMenuPopup, NavigationDrawer',
    category: 'overlay',
    semanticRoles: ['popover', 'navigation', 'ui.label', 'focus-indicator'],
    componentOwner:
      'src/components/shell/command-palette.tsx, chrome-menu.tsx, ui/dialog.tsx & coss/*.tsx',
    appearanceConsumer: 'src/appearance.css ([data-appearance-part="popover"])',
    stateOwner: 'src/components/shell/shell-state.ts & Base UI popup state',
    disposition: 'partial',
    acceptanceCases: ['CDF12-A09', 'CDF12-A19', 'CDF12-A23'],
    notes:
      'All 14 portaled popup primitives propagate scoped CDF profile identity, density, custom properties, and overscroll-contain.',
  },
  {
    id: 'pages-and-extensions',
    routeOrOverlay: '/pages & registered theorem.module/1 surfaces',
    category: 'route',
    semanticRoles: ['canvas', 'artifact', 'ui.label'],
    componentOwner: 'src/components/pages/page-view.tsx',
    appearanceConsumer: 'src/appearance.css',
    stateOwner: 'src/lib/modules/store.ts',
    disposition: 'partial',
    acceptanceCases: ['CDF12-A07', 'CDF12-A24'],
    notes:
      'PageView and PageStatus consume canvas surface role, semantic conflict/save status grammar, and data-cdf-surface="pages-and-extensions".',
  },
  {
    id: 'ide-frame',
    routeOrOverlay: '/ide (IdeFrame / Theia host)',
    category: 'route',
    semanticRoles: ['artifact', 'code'],
    componentOwner: 'src/components/ide/ide-frame.tsx',
    appearanceConsumer: 'src/components/ide/ide-theme.ts',
    stateOwner: 'Theia workspace session owner',
    disposition: 'compat-retained',
    acceptanceCases: ['CDF12-A30'],
    notes:
      'Detached IDE/VSRustium extraction intentionally left separate per handoff.',
  },
  {
    id: 'search',
    routeOrOverlay: 'SearchDialog (workspace search)',
    category: 'overlay',
    semanticRoles: ['popover', 'ui.label', 'metadata'],
    componentOwner: 'src/components/workspace/search-dialog.tsx',
    appearanceConsumer: 'src/appearance.css ([data-surface-role="popover"])',
    stateOwner:
      'src/components/workspace/search-dialog.tsx (useWorkspaceSearch)',
    disposition: 'partial',
    acceptanceCases: ['CDF12-A03', 'CDF12-A06', 'CDF12-A19'],
    notes:
      'SearchDialog mounts inside CDF-scoped DialogContent with data-cdf-surface="search" and keyboard-navigable Base UI Combobox.',
  },
  {
    id: 'graph-controls',
    routeOrOverlay: 'Inspector GraphPanel',
    category: 'presentation',
    semanticRoles: ['canvas', 'ui.label', 'status'],
    componentOwner: 'src/components/inspector/graph-panel.tsx',
    appearanceConsumer: 'src/appearance.css (--graph-*)',
    stateOwner: 'src/components/inspector/inspector-state.ts (useGraphPrefs)',
    disposition: 'partial',
    acceptanceCases: ['CDF12-A06', 'CDF12-A16', 'CDF12-A23'],
    notes:
      'Consumes theme-reactive --graph-* tokens, canvas surface role, and accessible aria-pressed filter chips.',
  },
  {
    id: 'empty-loading-error-states',
    routeOrOverlay: 'EmptyState, Skeleton and inline error states',
    category: 'presentation',
    semanticRoles: ['body', 'status', 'metadata'],
    componentOwner:
      'src/components/assistant-ui/elements/empty-state.tsx & src/components/ui/skeleton.tsx',
    appearanceConsumer: 'src/appearance.css',
    stateOwner: 'Each surface that shows the state',
    disposition: 'partial',
    acceptanceCases: ['CDF12-A06', 'CDF12-A16'],
    notes:
      'EmptyState and Skeleton carry data-cdf-surface="empty-loading-error-states" and motion-reduce animation guards. The DOM status surface role is the failed-reply error tint, so only the failed-reply note wears it.',
  },
  {
    id: 'notifications',
    routeOrOverlay:
      'Toasts & AnchoredToasts (transient notifications and action feedback)',
    category: 'overlay',
    semanticRoles: ['status', 'ui.label'],
    componentOwner: 'src/components/coss/toast.tsx',
    appearanceConsumer: 'src/components/coss/toast.tsx (popover fill per toast index)',
    stateOwner:
      'src/components/coss/toast.tsx (toastManager / anchoredToastManager)',
    disposition: 'partial',
    acceptanceCases: ['CDF12-A06', 'CDF12-A16'],
    notes:
      'Inventoried Toasts & AnchoredToasts portals in src/components/coss/toast.tsx with CDF profile scope propagation; their own popover look is kept.',
  },
  // Newly discovered CDF 1.3 surfaces added beyond the 20 baseline entries (C13-12, V15):
  {
    id: 'code-terminal-ide',
    routeOrOverlay: '/code (TerminalIdeSurface & CodeSearchEverywhere)',
    category: 'route',
    semanticRoles: ['canvas', 'code', 'ui.label', 'popover'],
    componentOwner:
      'src/components/code/terminal-ide-surface.tsx & search-everywhere.tsx',
    appearanceConsumer:
      'src/lib/workbench/terminal-appearance.ts & src/appearance.css',
    stateOwner: 'src/components/code/code-page-context.tsx & terminal session owner',
    disposition: 'partial',
    acceptanceCases: ['V10', 'V15'],
    notes:
      'Native WASM TerminalIdeSurface consumes resolved terminal lookProperties, Paper Mono code metrics, and CDF-scoped CodeSearchEverywhere dialog without restarting terminal sessions on theme edits.',
  },
  {
    id: 'vault-knowledge-graph',
    routeOrOverlay: '/vault (VaultWorkspace & cosmos.gl graph)',
    category: 'route',
    semanticRoles: ['canvas', 'ui.label', 'metadata'],
    componentOwner: 'src/components/vault/vault-workspace.tsx',
    appearanceConsumer: 'src/styles.css (--graph-active, bg-sheet)',
    stateOwner: 'src/lib/theorem/notes.ts',
    disposition: 'partial',
    acceptanceCases: ['V10', 'V15'],
    notes:
      'Vault sheet inherits resolved palette, --graph-active accent, and main UI typography while remaining mounted across mode switches.',
  },
  {
    id: 'projects-home',
    routeOrOverlay: '/projects/$projectId (ProjectHome)',
    category: 'route',
    semanticRoles: ['canvas', 'heading.section', 'ui.label', 'metadata'],
    componentOwner: 'src/components/projects/project-home.tsx',
    appearanceConsumer: 'src/appearance.css',
    stateOwner: 'src/lib/theorem/organization.ts',
    disposition: 'partial',
    acceptanceCases: ['V10', 'V15'],
    notes:
      'Project workspace overview consumes resolved section heading, UI label, and metadata typography tokens.',
  },
  {
    id: 'editorcn-block-editor',
    routeOrOverlay: '/pages/$pageId & packages/editorjs-cn (Editorcn, BubbleMenu)',
    category: 'presentation',
    semanticRoles: ['canvas', 'notes.body', 'ui.menu', 'popover'],
    componentOwner:
      'packages/editorjs-cn/src/editor.tsx, bubble-menu.tsx & src/lib/pages/editorcn-owner.ts',
    appearanceConsumer:
      'packages/editorjs-cn/src/style.css (--editorcn-* bound by src/lib/appearance.ts)',
    stateOwner: 'src/lib/pages/editorcn-owner.ts (Loro/Automerge page owner)',
    disposition: 'partial',
    acceptanceCases: ['V02', 'V10', 'V15'],
    notes:
      'Editorcn consumes live --editorcn-surface, --editorcn-foreground, --editorcn-accent, --editorcn-ring, and --editorcn-font tokens without remounting Editor.js on appearance changes.',
  },
  {
    id: 'customize-inspector-and-recovery',
    routeOrOverlay:
      'CustomizeInspectorHost, PropertyInspectPanel, TargetBoundaryHighlight & SafeAppearanceBanner',
    category: 'overlay',
    semanticRoles: ['canvas', 'popover', 'ui.label', 'metadata', 'focus-indicator'],
    componentOwner:
      'src/components/appearance/customize-inspector.tsx, property-inspect-panel.tsx & safe-appearance-banner.tsx',
    appearanceConsumer: 'src/appearance.css & inline Safe Mode fallback styles',
    stateOwner:
      'src/lib/appearance.ts (settings) & src/components/appearance/customize-store.ts (transient UI target)',
    disposition: 'migrated',
    acceptanceCases: ['V01', 'V08', 'V09', 'V11', 'V15'],
    notes:
      'Shares AppearanceEditorControls with Settings -> Appearance, docks outer-right when >= minMainCssPx remains, switches to temporary sheet at 320px, and exposes unstyled Safe Appearance recovery.',
  },
  {
    id: 'auth-and-published-sites',
    routeOrOverlay:
      '/login, /auth/*, /s/$shareId/$entryId, /site/$slug/$, /story/$id & /app-host',
    category: 'route',
    semanticRoles: ['canvas', 'prose', 'ui.label', 'primary-action'],
    componentOwner:
      'src/routes/login.tsx, s.$shareId.$entryId.tsx, site.$slug.$.tsx & app-host.tsx',
    appearanceConsumer: 'src/styles.css & appearanceScript early paint',
    stateOwner: 'Auth session & independent artifact/site owners',
    disposition: 'compat-retained',
    acceptanceCases: ['V15', 'V17'],
    notes:
      'Auth routes consume root palette/typography tokens; published sites and standalone app-host iframes preserve their independently authored themes per C13-12.',
  },
] as const

export const CDF13_SURFACE_LEDGER = CDF12_SURFACE_LEDGER

export function summarizeSurfaceLedger(
  entries: readonly CdfSurfaceLedgerEntry[] = CDF12_SURFACE_LEDGER,
) {
  const counts = {
    total: entries.length,
    migrated: 0,
    partial: 0,
    compatRetained: 0,
    pending: 0,
  }
  for (const entry of entries) {
    if (entry.disposition === 'migrated') counts.migrated += 1
    else if (entry.disposition === 'partial') counts.partial += 1
    else if (entry.disposition === 'compat-retained') counts.compatRetained += 1
    else counts.pending += 1
  }
  return counts
}
