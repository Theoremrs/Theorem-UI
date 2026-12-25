// SOURCING: coss ui Menu over Base UI Menu (the WAI-ARIA menu-button pattern: arrow keys, typeahead, Escape back to the button; MenuCheckboxItem for the modes, so opening the menu changes nothing until an item is chosen; MenuSub, MenuSubTrigger and MenuSubPopup over Base UI's SubmenuRoot for Connectors and Skills, which open on hover or the right arrow; Manage tools is a link to the connections settings); Skills lists Plan and then the skills Theorem serves (lib/theorem/catalog, Theorem's native skill registry), and a pick writes assistant-ui's defaultDirectiveFormatter `:skill[title]{name=id}` into the draft through the editor's insertInComposer, as a / tool pick writes `:tool[name]`, so the runtime sends its id in the turn's structured skill selection and Theorem loads it before execution; the Web, Plan and Code mode state from ./composer-tools and the connections roster from ./composer-connections, which opens anchored to this button; Connectors lists the roster's MCP servers as switches over lib/theorem/tool-selection; Code mode opens the workbench docked beside or under the conversation through the shell store (components/workbench); MenuCheckboxItem's switch variant keeps every row on one start edge; Base UI Toggle for the marks that say a mode is on
import { defaultDirectiveFormatter, useAuiState } from '@assistant-ui/react'
import { Toggle } from '@base-ui/react/toggle'
import { QueryClientContext } from '@tanstack/react-query'
import { useContext, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Theorem } from '@/lib/theorem/client'
import {
  ComposerConnections,
  connectionsServed,
  useProjectConnections,
} from '@/components/chat/composer-connections'
import { insertInComposer } from '@/components/chat/composer-editor'
import {
  useCodeMode,
  usePlanning,
  useWebSearch,
} from '@/components/chat/composer-tools'
import { Link } from '@tanstack/react-router'
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuLinkItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from '@/components/coss/menu'
import {
  Popover,
  PopoverPopup,
  PopoverTrigger,
} from '@/components/coss/popover'
import { MenuGlass } from '@/components/glass/menu-glass'
import { Icon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { useShell } from '@/components/shell/shell-state'
import {
  ACCESS_SOURCE_LABELS,
  PERMISSION_MODES,
  PERMISSION_MODE_INFO,
  WEB_MODES,
  WEB_MODE_INFO,
  revokeFullAccess,
  useAccessOverrides,
  useEffectiveAccess,
} from '@/lib/theorem/access'
import type { PermissionMode, WebMode } from '@/lib/theorem/access'
import { skillOrigin, useCatalogEntries } from '@/lib/theorem/catalog'
import type { SkillEntry } from '@/lib/theorem/catalog'
import { useConnectionTools } from '@/lib/theorem/connections'
import { useSkillInstallations } from '@/lib/theorem/skill-installations'
import {
  changeSelection,
  connectionsOn,
  reconcile,
  useToolSelections,
} from '@/lib/theorem/tool-selection'

/** The conversation's key: its durable id, or its local id before the first send. */
const useThreadKey = () =>
  useAuiState(
    (state) => state.threadListItem.remoteId ?? state.threadListItem.id,
  )

/**
 * The composer's + button, in the owner's order: Web search, Connectors (the MCP
 * servers this conversation may use, named Connectors at the owner's request,
 * 2026-11-17), Skills (Plan, then Theorem's skills),
 * Code mode, and Manage tools,
 * which opens the MCP and tool settings. The modes that are on show as marks
 * beside it, so nothing on is out of sight.
 */
export function ComposerPlus() {
  const anchor = useRef<HTMLButtonElement>(null)
  // What a chosen item does once the menu has closed, handing focus on.
  const next = useRef<(() => void) | undefined>(undefined)
  const [connections, setConnections] = useState(false)
  const [fullAccessOpen, setFullAccessOpen] = useState(false)
  const threadKey = useThreadKey()
  const projectId = useShell((state) => state.projectId)
  const queryClient = useContext(QueryClientContext)
  const cachedProjects = queryClient?.getQueryData<Theorem.Project[]>([
    'theorem',
    'projects',
  ])
  const project = cachedProjects?.find((p) => p.projectId === projectId)
  const access = useEffectiveAccess(threadKey, projectId)
  const changeAccess = useAccessOverrides((state) => state.change)
  const legacyWebOn = useWebSearch((state) => state.on)
  const effectiveWebMode: WebMode =
    access.threadOverride.webMode !== undefined
      ? access.webMode
      : legacyWebOn
        ? 'research'
        : access.webMode
  const webMenuValue =
    access.threadOverride.webMode ?? (legacyWebOn ? 'research' : 'default')
  const permissionMenuValue = access.threadOverride.permissionMode ?? 'default'
  const setWebMode = (value: string) => {
    if (value === 'default') {
      changeAccess(threadKey, { webMode: undefined })
      useWebSearch.setState({ on: false })
      return
    }
    const mode = value as WebMode
    changeAccess(threadKey, { webMode: mode })
    useWebSearch.setState({ on: mode === 'research' })
  }
  const setPermissionMode = (value: string) => {
    if (value === 'default') {
      changeAccess(threadKey, { permissionMode: undefined })
      return
    }
    changeAccess(threadKey, { permissionMode: value as PermissionMode })
  }
  const plan = usePlanning((state) => state.byThread[threadKey] === true)
  const setPlan = usePlanning((state) => state.set)
  const code = useCodeMode((state) => state.byThread[threadKey] === true)
  const setCodeMode = useCodeMode((state) => state.set)
  const tools = useConnectionTools()
  const served = connectionsServed(tools)
  const roster = tools.data ?? []
  const stored = useToolSelections((state) => state.byThread[threadKey])
  const saveSelection = useToolSelections((state) => state.set)
  // The conversation starts on its project's connections, as the roster does.
  const { base, baseKnown } = useProjectConnections()
  const selection = reconcile(roster, stored, base, baseKnown)
  const on = connectionsOn(roster, selection ?? base)
  const { skills } = useCatalogEntries()
  const installations = useSkillInstallations(
    skills.some(
      (skill) =>
        skill.source?.kind === 'import' && Boolean(skill.source.installationId),
    ),
  )
  const unavailableSkill = (
    skill: SkillEntry,
  ): { label: string; detail: string } | undefined => {
    const checking = {
      label: 'checking',
      detail: 'Checking the connections this skill can use.',
    }
    if (skill.source?.kind === 'mcp') {
      if (!baseKnown || tools.isPending) return checking
      if (on.has(skill.source.connection)) return undefined
      return {
        label: 'off',
        detail: `Turn on ${skillOrigin(skill)} in Connectors to use this skill.`,
      }
    }
    if (skill.source?.kind !== 'import' || !skill.source.installationId)
      return undefined
    if (installations.isPending) return checking
    const installationId = skill.source.installationId
    const installation = installations.data?.find(
      (item) => item.installationId === installationId,
    )
    if (installations.error || !installation)
      return {
        label: 'unavailable',
        detail: 'Open Plugins and skills to check this installation.',
      }
    if (installation.requirements.some((item) => item.status !== 'ready'))
      return {
        label: 'needs setup',
        detail:
          'Finish the package connection setup in Plugins and skills to use this skill.',
      }
    const required = Object.values(installation.connections)
    if (required.length && !baseKnown) return checking
    // Match the actual send: a stored choice, then the project default, then
    // all usable connections. A resource-only server may have no tools row.
    const effective = stored ?? base
    const off = required.filter(
      (id) => effective && !effective.connections.includes(id),
    )
    if (!off.length) return undefined
    const names = off.map(
      (id) => roster.find((group) => group.connectionId === id)?.label ?? id,
    )
    return {
      label: 'off',
      detail: `Turn on ${names.join(', ')} in Connectors to use this skill.`,
    }
  }

  const setCode = (checked: boolean) => {
    setCodeMode(threadKey, checked)
    // A coding task works beside the workbench, docked where it was last kept
    // (beside or under the conversation, so the composer stays in view); one
    // already open stays put, and turning the mode off leaves it open.
    const shell = useShell.getState()
    if (
      checked &&
      (shell.workbench === undefined || shell.workbench === 'closed')
    )
      shell.setWorkbench(shell.lastCompanion)
  }

  // Base UI decides where focus returns as the popup unmounts, after this
  // runs, so a choice stays recorded until the menu opens again: finalFocus
  // then keeps focus off the + button and the chosen item keeps it.
  const afterClose = (open: boolean) => {
    if (open) next.current = undefined
    else next.current?.()
  }

  return (
    <>
      {/* Its popups are panes of the composer's glass (glass/menu-glass). */}
      <MenuGlass surface="composer">
        <Menu onOpenChangeComplete={afterClose}>
          <MenuTrigger
            ref={anchor}
            aria-label="More options"
            className="flex size-8 items-center justify-center rounded-md text-ink-muted transition-colors duration-100 outline-none hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus data-popup-open:bg-hover data-popup-open:text-ink"
          >
            <Icon.Add className="size-4" />
          </MenuTrigger>
          <MenuPopup
            side="bottom"
            align="start"
            className="composer-menu w-46"
            // An item that opens something else hands focus to it, not back here.
            finalFocus={() => next.current === undefined}
          >
            <MenuSub>
              <MenuSubTrigger>
                <Icon.WebSearch />
                <span className="min-w-0 flex-1">Web</span>
                <span className="text-xs text-ink-muted">
                  {WEB_MODE_INFO[effectiveWebMode].label}
                </span>
              </MenuSubTrigger>
              <MenuSubPopup className="composer-menu w-60">
                <MenuGroup>
                  <MenuGroupLabel>Web access</MenuGroupLabel>
                  <MenuRadioGroup
                    value={webMenuValue}
                    onValueChange={setWebMode}
                  >
                    <MenuRadioItem value="default">
                      <span className="flex flex-col">
                        <span>
                          Default (
                          {WEB_MODE_INFO[access.inheritedWebMode].label})
                        </span>
                        <span className="text-xs text-ink-muted">
                          Inherit from project or account
                        </span>
                      </span>
                    </MenuRadioItem>
                    {WEB_MODES.map((mode) => (
                      <MenuRadioItem key={mode} value={mode}>
                        <span className="flex flex-col">
                          <span>{WEB_MODE_INFO[mode].label}</span>
                          <span className="text-xs text-ink-muted">
                            {WEB_MODE_INFO[mode].description}
                          </span>
                        </span>
                      </MenuRadioItem>
                    ))}
                  </MenuRadioGroup>
                </MenuGroup>
              </MenuSubPopup>
            </MenuSub>
            <MenuSub>
              <MenuSubTrigger>
                <Icon.Approval />
                <span className="min-w-0 flex-1">Permissions</span>
                <span className="text-xs text-ink-muted">
                  {PERMISSION_MODE_INFO[access.permissionMode].label}
                </span>
              </MenuSubTrigger>
              <MenuSubPopup className="composer-menu w-60">
                <MenuGroup>
                  <MenuGroupLabel>Permission mode</MenuGroupLabel>
                  <MenuRadioGroup
                    value={permissionMenuValue}
                    onValueChange={setPermissionMode}
                  >
                    <MenuRadioItem value="default">
                      <span className="flex flex-col">
                        <span>
                          Default (
                          {
                            PERMISSION_MODE_INFO[access.inheritedPermissionMode]
                              .label
                          }
                          )
                        </span>
                        <span className="text-xs text-ink-muted">
                          Inherit from project or account
                        </span>
                      </span>
                    </MenuRadioItem>
                    {PERMISSION_MODES.map((mode) => (
                      <MenuRadioItem key={mode} value={mode}>
                        <span className="flex flex-col">
                          <span>{PERMISSION_MODE_INFO[mode].label}</span>
                          <span className="text-xs text-ink-muted">
                            {PERMISSION_MODE_INFO[mode].description}
                          </span>
                        </span>
                      </MenuRadioItem>
                    ))}
                  </MenuRadioGroup>
                </MenuGroup>
              </MenuSubPopup>
            </MenuSub>
            <MenuSub>
              <MenuSubTrigger>
                <Icon.Plugins />
                Connectors
              </MenuSubTrigger>
              <MenuSubPopup className="composer-menu w-45">
                <MenuGroup>
                  <MenuGroupLabel>MCP servers</MenuGroupLabel>
                  {served &&
                    roster.map((group) => (
                      <MenuCheckboxItem
                        key={group.connectionId}
                        variant="switch"
                        closeOnClick={false}
                        disabled={!group.enabled}
                        checked={on.has(group.connectionId)}
                        onCheckedChange={(checked) =>
                          saveSelection(
                            threadKey,
                            changeSelection(
                              roster,
                              selection,
                              { connection: group.connectionId, on: checked },
                              base,
                            ),
                          )
                        }
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <Icon.Plugin />
                          <span className="min-w-0 break-words">
                            {group.label}
                          </span>
                        </span>
                      </MenuCheckboxItem>
                    ))}
                  {/* A roster that failed to load opens too: the roster says why and retries. */}
                  {served && (roster.length > 0 || tools.error) && (
                    <MenuItem
                      onClick={() =>
                        (next.current = () => setConnections(true))
                      }
                    >
                      <Icon.Search />
                      Choose tools
                    </MenuItem>
                  )}
                  {!(served && roster.length > 0) && (
                    <MenuLinkItem render={<Link to="/settings/connections" />}>
                      <Icon.Settings />
                      Add an MCP server
                    </MenuLinkItem>
                  )}
                </MenuGroup>
              </MenuSubPopup>
            </MenuSub>
            <MenuSub>
              <MenuSubTrigger>
                <Icon.SkillControl />
                Skills
              </MenuSubTrigger>
              <MenuSubPopup className="composer-menu max-h-80 w-45 overflow-y-auto">
                <MenuCheckboxItem
                  variant="switch"
                  checked={plan}
                  onCheckedChange={(checked) => setPlan(threadKey, checked)}
                >
                  <span className="flex items-center gap-2">
                    <Icon.Plan />
                    Plan
                  </span>
                </MenuCheckboxItem>
                {skills.length > 0 && (
                  <>
                    <MenuSeparator />
                    <MenuGroup>
                      <MenuGroupLabel>Available skills</MenuGroupLabel>
                      {skills.map((skill) => {
                        const blocked = unavailableSkill(skill)
                        return (
                          <MenuItem
                            key={skill.id}
                            disabled={Boolean(blocked)}
                            title={blocked?.detail ?? skill.description}
                            // Written once the menu has closed, so the caret lands in the draft.
                            onClick={() =>
                              (next.current = () =>
                                insertInComposer(
                                  anchor.current,
                                  `${defaultDirectiveFormatter.serialize({
                                    id: skill.id,
                                    type: 'skill',
                                    label: skill.name,
                                  })} `,
                                ))
                            }
                          >
                            <Icon.SkillControl />
                            <span className="min-w-0 flex-1 break-words">
                              {skill.name}
                            </span>
                            {skillOrigin(skill) && (
                              <span className="ms-2 shrink-0 truncate text-xs text-ink-muted">
                                {skillOrigin(skill)}
                                {blocked ? ` · ${blocked.label}` : ''}
                              </span>
                            )}
                          </MenuItem>
                        )
                      })}
                    </MenuGroup>
                  </>
                )}
                <MenuSeparator />
                <MenuLinkItem render={<Link to="/settings/plugins" />}>
                  <Icon.Settings />
                  Browse skills
                </MenuLinkItem>
              </MenuSubPopup>
            </MenuSub>
            <MenuItem
              onClick={() =>
                (next.current = () => insertInComposer(anchor.current))
              }
            >
              <Icon.CodeMode />
              Insert code block
            </MenuItem>
            <MenuCheckboxItem
              variant="switch"
              checked={code}
              onCheckedChange={setCode}
            >
              <span className="flex items-center gap-2">
                <Icon.CodeMode />
                Code mode
              </span>
            </MenuCheckboxItem>
            <MenuSeparator />
            <MenuLinkItem render={<Link to="/settings/connections" />}>
              <Icon.Settings />
              Manage tools
            </MenuLinkItem>
          </MenuPopup>
        </Menu>
      </MenuGlass>
      {effectiveWebMode === 'research' && (
        <ModeChip
          label="Research"
          chipKey="web"
          icon={<Icon.WebSearch className="size-3.5" aria-hidden />}
          off={() => setWebMode('default')}
          name="web research"
        />
      )}
      {effectiveWebMode === 'off' && (
        <ModeChip
          label="Web off"
          chipKey="web-off"
          icon={<Icon.WebSearch className="size-3.5 opacity-60" aria-hidden />}
          off={() => setWebMode('default')}
          name="web off mode"
        />
      )}
      {access.permissionMode === 'ask' &&
        access.permissionModeSource === 'conversation' && (
          <ModeChip
            label="Ask permissions"
            chipKey="permissions-ask"
            icon={<Icon.Approval className="size-3.5" aria-hidden />}
            off={() => setPermissionMode('default')}
            name="ask permissions"
          />
        )}
      {access.permissionMode === 'full_access' && (
        <Popover open={fullAccessOpen} onOpenChange={setFullAccessOpen}>
          <PopoverTrigger
            data-composer-chip="full-access"
            aria-label="Full access is active. Inspect boundary or revoke"
            className="inline-flex h-7 items-center gap-1.5 rounded-full border border-warning/45 bg-warning/15 px-2.5 text-xs font-medium text-ink transition-colors duration-100 outline-none hover:bg-warning/25 focus-visible:outline-2 focus-visible:outline-focus"
          >
            <Icon.Approval className="size-3.5 shrink-0" aria-hidden />
            <span>Full access</span>
          </PopoverTrigger>
          <PopoverPopup side="top" align="start" className="w-72">
            <div
              data-slot="full-access-boundary"
              className="flex flex-col gap-2.5 text-xs"
            >
              <div className="flex items-center gap-1.5 font-medium text-ink">
                <Icon.Approval className="size-4 shrink-0" aria-hidden />
                <span>Full access active</span>
              </div>
              <p className="text-ink-muted">
                Permits granted capabilities in this environment without
                prompting before edits or commands.
              </p>
              <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1 border-t border-separator pt-2">
                <dt className="text-ink-faint">Scope</dt>
                <dd className="text-ink">
                  {ACCESS_SOURCE_LABELS[access.permissionModeSource]}
                </dd>
                <dt className="text-ink-faint">Environment</dt>
                <dd className="truncate text-ink">
                  {project?.title
                    ? `${project.title} workspace`
                    : 'Local workspace'}
                </dd>
                <dt className="text-ink-faint">Connections</dt>
                <dd className="truncate text-ink">
                  {roster.filter((g) => on.has(g.connectionId)).length > 0
                    ? roster
                        .filter((g) => on.has(g.connectionId))
                        .map((g) => g.label)
                        .join(', ')
                    : 'None enabled'}
                </dd>
              </dl>
              <div className="flex justify-end border-t border-separator pt-2">
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => {
                    revokeFullAccess(threadKey, projectId)
                    setFullAccessOpen(false)
                  }}
                >
                  Revoke full access
                </Button>
              </div>
            </div>
          </PopoverPopup>
        </Popover>
      )}
      {plan && (
        <ModeChip
          label="Plan"
          chipKey="plan"
          icon={<Icon.Plan className="size-4" aria-hidden />}
          off={() => setPlan(threadKey, false)}
          name="planning"
          iconOnly
        />
      )}
      {code && (
        <ModeChip
          label="Code"
          chipKey="code"
          icon={<Icon.CodeMode className="size-4" aria-hidden />}
          off={() => setCode(false)}
          name="code mode"
          iconOnly
        />
      )}
      {served && (
        <ComposerConnections
          key={threadKey}
          tools={tools}
          threadKey={threadKey}
          base={base}
          baseKnown={baseKnown}
          open={connections}
          onOpenChange={setConnections}
          anchor={anchor}
        />
      )}
    </>
  )
}

/**
 * A mode that is on shows as its mark beside the + button; pressing the mark
 * turns the mode off or resets it to default.
 */
function ModeChip({
  label,
  chipKey,
  icon,
  name,
  off,
  iconOnly = false,
}: {
  label: string
  chipKey?: string
  icon: ReactNode
  name: string
  off: () => void
  iconOnly?: boolean
}) {
  return (
    <Toggle
      pressed
      onPressedChange={off}
      aria-label={`${label} is on. Turn off ${name}`}
      data-composer-chip={chipKey ?? label.toLowerCase()}
      className={
        iconOnly
          ? 'flex size-8 items-center justify-center rounded-md outline-none focus-visible:outline-2 focus-visible:outline-focus'
          : 'inline-flex h-7 items-center gap-1.5 rounded-full bg-hover/80 px-2.5 text-xs font-medium text-ink transition-colors duration-100 outline-none hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus'
      }
    >
      {icon}
      {!iconOnly && <span>{label}</span>}
    </Toggle>
  )
}
