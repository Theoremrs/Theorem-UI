// SOURCING: lib/appearance (the application's terminal record, `overrides.terminal`, kept with the rest of the appearance); components/terminal/live-terminal-theme (the page's terminal, which the record's theme is generated over); the shared TerminalAppearanceEditor; the settings frame. The application level of a terminal's look (SPEC-THEOREM-IMMERSIVE-AGENT-WORKSPACE-1.0 §5.4): a workspace and a pane may go over it from the workbench.
import { useMemo } from 'react'
import {
  ResetAll,
  TerminalAppearanceEditor,
} from '@/components/terminal/terminal-appearance-editor'
import { useTerminalTheme } from '@/components/terminal/live-terminal-theme'
import {
  SettingsBox,
  SettingsSection,
} from '@/components/settings/settings-frame'
import { useAppearance } from '@/lib/appearance'
import { isEmptyOverride } from '@/lib/workbench/terminal-appearance'

const NONE: [] = []

/** How every terminal looks before a workspace or a pane says otherwise. */
export function TerminalAppearanceSettings() {
  const roles = useTerminalTheme((state) => state.roles)
  const value = useAppearance((state) => state.overrides.terminal) ?? {}
  const setOverrides = useAppearance((state) => state.setOverrides)
  const editor = useTerminalTheme((state) => state.editor)
  const page = useMemo(() => ({ roles, editor }), [roles, editor])
  const write = (next: typeof value) =>
    setOverrides({ terminal: isEmptyOverride(next) ? undefined : next })
  return (
    <SettingsSection
      title="Terminal"
      description="A theme, cursor and type for every terminal. Choose a theme or keep the palette above, then make it yours; a workspace or a single pane can be restyled from the Workspace (right-click a tab)."
      action={
        <ResetAll disabled={isEmptyOverride(value)} onPress={() => write({})} />
      }
    >
      <SettingsBox>
        <div className="p-3" data-settings-terminal="">
          <TerminalAppearanceEditor
            value={value}
            page={page}
            below={NONE}
            inheritedLook={{}}
            fields="all"
            onChange={write}
          />
        </div>
      </SettingsBox>
    </SettingsSection>
  )
}
