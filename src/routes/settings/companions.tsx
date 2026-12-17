// SOURCING: lib/figures (Theo and Kit), lib/workbench/presence-preference (how Theo moves in the immersive workspace), lib/speech/narrate (narrating replies as they stream), lib/speech/dictation (server dictation status), coss ui Switch, Badge and SegmentedControl (through the appearance page's Choice), the settings frame
import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { Badge } from '@/components/coss/badge'
import { SegmentedControl } from '@/components/coss/segmented-control'
import { Switch } from '@/components/coss/switch'
import { FaceMark } from '@/components/face/face-mark'
import { Icon } from '@/components/icons'
import {
  SettingsBox,
  SettingsPage,
  SettingsRow,
  SettingsSection,
} from '@/components/settings/settings-frame'
import { VISORS, useFigures } from '@/lib/figures'
import type { PresenceMode } from '@/lib/workbench/presence'
import {
  presenceModeOf,
  usePresencePreference,
} from '@/lib/workbench/presence-preference'
import { useNarration } from '@/lib/speech/narrate'
import {
  agentName,
  useOrganizationAgents,
} from '@/lib/theorem/organization-agents'
import type { RepresentationKind } from '@/lib/theorem/agent-profile'
import { Choice } from './appearance'

export const Route = createFileRoute('/settings/companions')({
  component: CompanionsSettings,
})

function CompanionsSettings() {
  const figures = useFigures()
  const narrating = useNarration((state) => state.live)
  const setNarrating = useNarration((state) => state.setLive)
  return (
    <SettingsPage title="Theo and Kit">
      <SettingsSection title="Theo">
        <SettingsBox>
          <SettingsRow
            Mark={FaceMark}
            title="Show Theo"
            description="Double-tap Theo to send it home."
          >
            <Switch
              aria-label="Theo"
              checked={figures.theo}
              onCheckedChange={figures.setTheo}
            />
          </SettingsRow>
          <SettingsRow
            Mark={Icon.ReadAloud}
            title="Narrate replies as they arrive"
          >
            <Switch
              aria-label="Narrate replies as they arrive"
              checked={narrating}
              onCheckedChange={setNarrating}
            />
          </SettingsRow>
          <SettingsRow Mark={FaceMark} title="Visor">
            <SegmentedControl size="sm" aria-label="Theo’s visor">
              {VISORS.map(({ value, label }) => (
                <Choice
                  key={value}
                  label={label}
                  pressed={figures.visor === value}
                  onPress={() => figures.setVisor(value)}
                />
              ))}
            </SegmentedControl>
          </SettingsRow>
          <WorkspacePresence />
        </SettingsBox>
      </SettingsSection>
      <OtherAgentsPresence />
      <DictationVoice />
      <SettingsSection title="Kit">
        <SettingsBox>
          <SettingsRow Mark={Icon.Sparkle} title="Show Kit">
            <Switch
              aria-label="Kit"
              checked={figures.kit}
              onCheckedChange={figures.setKit}
            />
          </SettingsRow>
        </SettingsBox>
      </SettingsSection>
    </SettingsPage>
  )
}

const PRESENCE_CHOICES: ReadonlyArray<{ value: PresenceMode; label: string }> =
  [
    { value: 'free', label: 'Moves' },
    { value: 'still', label: 'Still' },
    { value: 'hidden', label: 'Hidden' },
  ]

/** How Theo is in the full-screen workspace (SPEC-THEOREM-IMMERSIVE-AGENT-WORKSPACE-1.0 §6.3). */
function WorkspacePresence() {
  const mode = usePresencePreference((state) =>
    presenceModeOf(state.modes, 'theo'),
  )
  const setMode = usePresencePreference((state) => state.setMode)
  return (
    <SettingsRow
      Mark={FaceMark}
      title="In the workspace"
      description="Clicks pass through to the terminal underneath."
    >
      <SegmentedControl size="sm" aria-label="Theo in the workspace">
        {PRESENCE_CHOICES.map(({ value, label }) => (
          <Choice
            key={value}
            label={label}
            pressed={mode === value}
            onPress={() => setMode('theo', value)}
          />
        ))}
      </SegmentedControl>
    </SettingsRow>
  )
}

/** How each representation kind is drawn beside the panes it speaks in. */
const KIND_WORDS: Record<RepresentationKind, string> = {
  theo: 'a mark (Theo’s face is Theo’s alone)',
  character: 'its character’s picture',
  terminal: 'a terminal glyph',
  mark: 'a mark with its initial',
}

/**
 * The organization's other agents, each with its own mode, shown only where
 * this Theorem serves more than one (SPEC-THEOREM-IMMERSIVE-AGENT-WORKSPACE-1.0 §6.2).
 */
function OtherAgentsPresence() {
  const roster = useOrganizationAgents().data
  const modes = usePresencePreference((state) => state.modes)
  const setMode = usePresencePreference((state) => state.setMode)
  if (!roster?.served || !roster.multipleAgents) return null
  const others = roster.agents.filter((agent) => !agent.primary)
  if (!others.length) return null
  return (
    <SettingsSection title="Other agents in the workspace">
      <SettingsBox>
        {others.map((agent) => {
          const name = agentName(agent)
          const kind = agent.profile?.representation.kind ?? 'mark'
          const mode = presenceModeOf(modes, agent.agent_id)
          return (
            <SettingsRow
              key={agent.agent_id}
              Mark={Icon.Conversation}
              title={name}
              description={`While a pane’s conversation is addressed to ${name}, it is shown there as ${KIND_WORDS[kind]}, with what its run is doing when Theorem reports it.`}
            >
              <SegmentedControl size="sm" aria-label={`${name} in the workspace`}>
                {PRESENCE_CHOICES.map(({ value, label }) => (
                  <Choice
                    key={value}
                    label={label}
                    pressed={mode === value}
                    onPress={() => setMode(agent.agent_id, value)}
                  />
                ))}
              </SegmentedControl>
            </SettingsRow>
          )
        })}
      </SettingsBox>
    </SettingsSection>
  )
}

/**
 * Dictation is a product service: the browser captures the microphone and
 * shows a live waveform, and Theorem's server transcribes the utterance on
 * OpenRouter with the deployment's own key. Nothing to install, no key to
 * bring. Where the server does not serve it, dictation falls back to the
 * browser's own recognition.
 */
function DictationVoice() {
  const [status, setStatus] = useState<{
    served: boolean
    execution_provider?: string | null
  }>()

  useEffect(() => {
    fetch('/api/chat/v1/dictation/status', { headers: { Accept: 'application/json' } })
      .then((response) => (response.ok ? response.json() : { served: false }))
      .then(setStatus)
      .catch(() => setStatus({ served: false }))
  }, [])

  const served = status?.served === true

  return (
    <SettingsSection
      title="Dictation voice"
      description="Falls back to browser speech recognition when Theorem's speech service is unreachable."
    >
      <SettingsBox>
        <SettingsRow
          Mark={Icon.Microphone}
          title="Theorem speech service"
          description={
            !status ? (
              <Badge variant="outline">Checking…</Badge>
            ) : served ? (
              <Badge variant="success">Ready{status.execution_provider ? ` · ${status.execution_provider}` : ''}</Badge>
            ) : (
              <Badge variant="outline">Using browser recognition</Badge>
            )
          }
        />
      </SettingsBox>
    </SettingsSection>
  )
}
