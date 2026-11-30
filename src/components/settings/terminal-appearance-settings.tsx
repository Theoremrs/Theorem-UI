// SOURCING: lib/appearance (the application's terminal record, `overrides.terminal`, kept with the rest of the appearance); components/terminal/live-terminal-theme and terminal-ladder (the palette the theme gives terminals, which the record goes over); the shared TerminalAppearanceEditor; the settings frame. The application level of a terminal's look (SPEC-THEOREM-IMMERSIVE-AGENT-WORKSPACE-1.0 §5.4): a workspace and a pane may go over it from the workbench.
import { useMemo } from 'react'
import {
  ResetAll,
  TerminalAppearanceEditor,
} from '@/components/terminal/terminal-appearance-editor'
import { useTerminalTheme } from '@/components/terminal/live-terminal-theme'
import { ladderPalette } from '@/components/terminal/terminal-ladder'
import {
  SettingsBox,
  SettingsSection,
} from '@/components/settings/settings-frame'
import { useAppearance } from '@/lib/appearance'
import { isEmptyOverride } from '@/lib/workbench/terminal-appearance'

/** How every terminal looks before a workspace or a pane says otherwise. */
export function TerminalAppearanceSettings() {
  const roles = useTerminalTheme((state) => state.roles)
  const value = useAppearance((state) => state.overrides.terminal) ?? {}
  const setOverrides = useAppearance((state) => state.setOverrides)
  const inherited = useMemo(() => ladderPalette(roles), [roles])
  const write = (next: typeof value) =>
    setOverrides({ terminal: isEmptyOverride(next) ? undefined : next })
  return (
    <SettingsSection
      title="Terminal"
      description="Colours, cursor and type for every terminal. They start from the palette above; a workspace or a single pane can be restyled from the Workspace (right-click a tab)."
      action={
        <ResetAll disabled={isEmptyOverride(value)} onPress={() => write({})} />
      }
    >
      <SettingsBox>
        <div className="p-3" data-settings-terminal="">
          <TerminalAppearanceEditor
            value={value}
            inherited={inherited}
            inheritedLook={{}}
            fields="all"
            onChange={write}
          />
        </div>
      </SettingsBox>
    </SettingsSection>
  )
}
