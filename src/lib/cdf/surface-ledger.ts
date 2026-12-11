// SOURCING: CDF 1.2 §1.1, §1.2, §12 (CDF12-R02, CDF12-R40, CDF12-A06, CDF12-A30).
// Complete interface-wide surface census tracking every in-scope Theorem-UI route,
// overlay family, and registered presentation so unmigrated surfaces remain visible
// in the denominator rather than disappearing behind exemplar counts.

export type SurfaceMigrationDisposition =
  | 'migrated'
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
    componentOwner: 'src/components/shell/chat-shell.tsx',
    appearanceConsumer: 'src/appearance.css (.appearance-shell)',
    stateOwner: 'src/components/shell/shell-state.ts',
    disposition: 'migrated',
    acceptanceCases: ['CDF12-A01', 'CDF12-A03', 'CDF12-A06', 'CDF12-A23'],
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
  },
  {
    id: 'chat-transcript-and-xanadu',
    routeOrOverlay: '/ & /c/$threadId (Thread, ResponseBlocks, XanaduWorkspace)',
    category: 'route',
    semanticRoles: ['assistant-reading', 'user-message', 'prose', 'prose.human', 'code'],
    componentOwner: 'src/components/chat/xanadu-workspace.tsx',
    appearanceConsumer: 'src/appearance.css (.appearance-conversation-track)',
    stateOwner: 'src/lib/theorem/runtime.tsx & src/lib/theorem/xanadu.ts',
    disposition: 'migrated',
    acceptanceCases: ['CDF12-A02', 'CDF12-A06', 'CDF12-A10', 'CDF12-A14', 'SSX10-A04'],
  },
  {
    id: 'source-collections',
    routeOrOverlay: 'LinkPreview Source Cards & Evidence Inspection',
    category: 'presentation',
    semanticRoles: ['source.site', 'source.title', 'source.description', 'popover'],
    componentOwner: 'src/components/chat/theorem-parts.tsx',
    appearanceConsumer: 'src/appearance.css ([data-appearance-recipe^="source."])',
    stateOwner: 'src/server/link-preview.ts',
    disposition: 'migrated',
    acceptanceCases: ['CDF12-A12', 'CDF12-A17'],
  },
  {
    id: 'bottom-composer',
    routeOrOverlay: 'Composer & ComposerFloatHost',
    category: 'presentation',
    semanticRoles: ['composer', 'composer.content', 'primary-action', 'focus-indicator'],
    componentOwner: 'src/components/shell/composer-float.tsx',
    appearanceConsumer: 'src/appearance.css ([data-appearance-part="composer"])',
    stateOwner: 'src/lib/theorem/runtime.tsx',
    disposition: 'migrated',
    acceptanceCases: ['CDF12-A03', 'CDF12-A04', 'CDF12-A05', 'CDF12-A10', 'SSX10-A09'],
  },
  {
    id: 'settings-appearance',
    routeOrOverlay: '/settings/appearance & /settings/*',
    category: 'route',
    semanticRoles: ['canvas', 'ui.section', 'ui.label', 'metadata'],
    componentOwner: 'src/routes/settings/appearance.tsx',
    appearanceConsumer: 'src/appearance.css ([data-appearance-spacing-role^="settings-"])',
    stateOwner: 'src/lib/appearance.ts',
    disposition: 'migrated',
    acceptanceCases: ['CDF12-A03', 'CDF12-A05', 'CDF12-A07', 'CDF12-A09', 'CDF12-A24'],
  },
  {
    id: 'spaces-spatial-surface',
    routeOrOverlay: '/spaces (Canvas + Orbitable SpatialViewport + Frameless CAD)',
    category: 'route',
    semanticRoles: ['canvas', 'artifact', 'ui.label', 'metadata', 'focus-indicator'],
    componentOwner: 'src/components/canvas/canvas.tsx & spatial-viewport.tsx',
    appearanceConsumer: 'src/appearance.css & src/lib/spatial-xanadu/',
    stateOwner: 'src/lib/theorem/spaces.ts & src/lib/spatial-xanadu/cad-domain.ts',
    disposition: 'migrated',
    acceptanceCases: ['CDF12-A06', 'SSX10-A01', 'SSX10-A02', 'SSX10-A03', 'SSX10-A05', 'SSX10-A06'],
  },
  {
    id: 'program-graph-canvas',
    routeOrOverlay: '/canvas (ProgramSurface & ProgramCanvas)',
    category: 'route',
    semanticRoles: ['canvas', 'ui.label', 'code', 'status'],
    componentOwner: 'src/components/program/program-surface.tsx',
    appearanceConsumer: 'src/appearance.css',
    stateOwner: 'src/lib/program/store.ts',
    disposition: 'migrated',
    acceptanceCases: ['CDF12-A06', 'SSX10-A08'],
  },
  {
    id: 'notes-and-notebooks',
    routeOrOverlay: '/notes & NotebookArtifact',
    category: 'route',
    semanticRoles: ['canvas', 'prose', 'code', 'heading.section'],
    componentOwner: 'src/components/notes/notes-view.tsx & src/components/artifacts/notebook-artifact.tsx',
    appearanceConsumer: 'src/appearance.css',
    stateOwner: 'src/lib/theorem/notes.ts',
    disposition: 'migrated',
    acceptanceCases: ['CDF12-A06', 'CDF12-A10'],
  },
  {
    id: 'artifacts-and-inspectors',
    routeOrOverlay: 'ArtifactPanel, ArtifactRuntimeHost, WorkspaceSurface',
    category: 'presentation',
    semanticRoles: ['artifact', 'chart', 'ui.label', 'code'],
    componentOwner: 'src/components/artifacts/artifact-panel.tsx',
    appearanceConsumer: 'src/appearance.css ([data-surface-role="artifact"])',
    stateOwner: 'src/components/artifacts/artifact-runtime.ts',
    disposition: 'migrated',
    acceptanceCases: ['CDF12-A11', 'CDF12-A23'],
  },
  {
    id: 'diff-review-compare',
    routeOrOverlay: 'ComparePane (ReviewDockPanel)',
    category: 'presentation',
    semanticRoles: ['artifact', 'code', 'ui.label', 'primary-action'],
    componentOwner: 'src/components/review/compare-pane.tsx',
    appearanceConsumer: 'src/appearance.css',
    stateOwner: 'src/lib/theorem/reviews.ts',
    disposition: 'migrated',
    acceptanceCases: ['CDF12-A01', 'CDF12-A06'],
  },
  {
    id: 'terminal-hosts',
    routeOrOverlay: 'WorkbenchDock, SideTerminal, ExpressiveTerminalCard',
    category: 'presentation',
    semanticRoles: ['code', 'status', 'ui.label'],
    componentOwner: 'src/components/workbench/workbench-dock.tsx',
    appearanceConsumer: 'src/lib/workbench/terminal-appearance.ts',
    stateOwner: 'src/lib/theorem/xanadu.ts & terminal session owner',
    disposition: 'compat-retained',
    acceptanceCases: ['CDF12-A10', 'SSX10-A04'],
    notes: 'Preserves dedicated terminal font/cell metric owner per CDF12-R13 §5.1.',
  },
  {
    id: 'agents-and-harnesses',
    routeOrOverlay: 'AgentProfileDialog, OrganizationAgentsDialog, IndexMode',
    category: 'overlay',
    semanticRoles: ['popover', 'ui.section', 'ui.label', 'metadata'],
    componentOwner: 'src/components/agent/organization-agents-dialog.tsx',
    appearanceConsumer: 'src/appearance.css ([data-surface-role="popover"])',
    stateOwner: 'src/lib/theorem/agent-profile.ts',
    disposition: 'compat-retained',
    acceptanceCases: ['CDF12-A09', 'CDF12-A30'],
    notes: 'Consumes shared profile/popover tokens; full page-specific workflow follow-on per handoff.',
  },
  {
    id: 'command-menus-dialogs-popovers',
    routeOrOverlay: 'CommandPalette, ContextActionsMenu, ChromeMenuPopup, NavigationDrawer',
    category: 'overlay',
    semanticRoles: ['popover', 'navigation', 'ui.label', 'focus-indicator'],
    componentOwner: 'src/components/shell/command-palette.tsx & chrome-menu.tsx',
    appearanceConsumer: 'src/appearance.css ([data-appearance-part="popover"])',
    stateOwner: 'src/components/shell/shell-state.ts',
    disposition: 'migrated',
    acceptanceCases: ['CDF12-A09', 'CDF12-A19', 'CDF12-A23'],
  },
  {
    id: 'pages-and-extensions',
    routeOrOverlay: '/pages & registered theorem.module/1 surfaces',
    category: 'route',
    semanticRoles: ['canvas', 'artifact', 'ui.label'],
    componentOwner: 'src/components/pages/page-view.tsx',
    appearanceConsumer: 'src/appearance.css',
    stateOwner: 'src/lib/modules/store.ts',
    disposition: 'compat-retained',
    acceptanceCases: ['CDF12-A07', 'CDF12-A24'],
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
    notes: 'Detached IDE/VSRustium extraction intentionally left separate per handoff.',
  },
] as const

export function summarizeSurfaceLedger(
  entries: readonly CdfSurfaceLedgerEntry[] = CDF12_SURFACE_LEDGER,
) {
  const counts = {
    total: entries.length,
    migrated: 0,
    compatRetained: 0,
    pending: 0,
  }
  for (const entry of entries) {
    if (entry.disposition === 'migrated') counts.migrated += 1
    else if (entry.disposition === 'compat-retained') counts.compatRetained += 1
    else counts.pending += 1
  }
  return counts
}
