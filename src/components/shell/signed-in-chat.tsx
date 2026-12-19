import { Outlet } from '@tanstack/react-router'
import { Suspense, lazy, useEffect, useState } from 'react'
import {
  AgentProfileDialog,
  useAgentProfileDialog,
} from '@/components/agent/agent-profile-dialog'
import { useOrganizationAgentsDialog } from '@/components/agent/agents-dialog-store'
const ArtifactRuntimeHost = lazy(() =>
  import('@/components/artifacts/artifact-runtime-host').then((module) => ({
    default: module.ArtifactRuntimeHost,
  })),
)
import { useArtifactRuntimes } from '@/components/artifacts/artifact-runtime'
import { useArtifactView } from '@/components/artifacts/artifact-view'
import { ConversationRecipientProvider } from '@/lib/theorem/conversation-recipient'
import { PreferencesSync } from '@/lib/theorem/models'
import { TheoremRuntimeProvider } from '@/lib/theorem/runtime'
import { ChatShell } from './chat-shell'
import { useCommandPalette } from './command-palette-store'
import { useShellMode } from './modes'
import { useWorkbenchPlacement } from '@/components/workbench/use-workbench-placement'

const CommandPalette = lazy(() =>
  import('./command-palette').then((module) => ({
    default: module.CommandPalette,
  })),
)

const OrganizationAgentsDialog = lazy(() =>
  import('@/components/agent/organization-agents-dialog').then((module) => ({
    default: module.OrganizationAgentsDialog,
  })),
)

const DailyHost = lazy(() =>
  import('@/components/notes/daily/daily-host').then((module) => ({
    default: module.DailyHost,
  })),
)

const UrlChoice = lazy(() =>
  import('@/components/notes/media/url-choice').then((module) => ({
    default: module.UrlChoice,
  })),
)

const QueryPickerHost = lazy(() =>
  import('@/components/notes/queries/query-block').then((module) => ({
    default: module.QueryPickerHost,
  })),
)

const ArtifactLibraryPublication = lazy(() =>
  import('@/components/artifacts/openui/publication').then((module) => ({
    default: module.ArtifactLibraryPublication,
  })),
)

const CapabilityRecordsPublication = lazy(() =>
  import('@/lib/artifacts/capabilities/publication').then((module) => ({
    default: module.CapabilityRecordsPublication,
  })),
)

export default function SignedInChat({
  projectId,
  threadId,
  onThreadIdChange,
}: {
  projectId: string
  threadId: string | undefined
  onThreadIdChange: (id: string | undefined) => void
}) {
  const mode = useShellMode()
  const { placement } = useWorkbenchPlacement()
  const profileOpen = useAgentProfileDialog((s) => s.open)
  const orgAgentsOpen = useOrganizationAgentsDialog((s) => s.open)
  const paletteOpen = useCommandPalette((s) => s.open)
  const hasActiveArtifacts = useArtifactRuntimes(
    (s) =>
      Object.keys(s.views).length > 0 ||
      Object.keys(s.runtimes).length > 0 ||
      s.expanded !== undefined,
  )
  const hasDockedArtifacts = useArtifactView(
    (s) => Object.keys(s.views).length > 0,
  )
  const nonChatMode = mode !== 'chat'
  const [idleHostsMounted, setIdleHostsMounted] = useState(nonChatMode)
  const [artifactHostMounted, setArtifactHostMounted] = useState(
    nonChatMode || hasActiveArtifacts || hasDockedArtifacts,
  )
  const [paletteMounted, setPaletteMounted] = useState(paletteOpen)
  if (paletteOpen && !paletteMounted) setPaletteMounted(true)
  if (nonChatMode && !idleHostsMounted) setIdleHostsMounted(true)
  if (
    (nonChatMode || hasActiveArtifacts || hasDockedArtifacts) &&
    !artifactHostMounted
  )
    setArtifactHostMounted(true)

  // Editor hosts, notes shortcuts and record publication mount once the
  // composer has settled (RW02 B05), not on the startup critical path.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setArtifactHostMounted(true)
      setIdleHostsMounted(true)
    }, 2500)
    return () => window.clearTimeout(timer)
  }, [])

  useEffect(() => {
    if (paletteMounted) return
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setPaletteMounted(true)
        useCommandPalette.getState().setOpen(true)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [paletteMounted])

  return (
    <TheoremRuntimeProvider
      projectId={projectId}
      threadId={threadId}
      refreshVisible={mode === 'chat' || placement !== undefined}
      onThreadIdChange={onThreadIdChange}
    >
      <ConversationRecipientProvider>
        <ChatShell projectId={projectId} threadId={threadId} />
        {/* Owns every live artifact runtime above the answer, the dock and the
            expanded view, so moving between them never starts one again. */}
        {artifactHostMounted && (
          <Suspense fallback={null}>
            <ArtifactRuntimeHost />
          </Suspense>
        )}
        {paletteMounted && (
          <Suspense fallback={null}>
            <CommandPalette />
          </Suspense>
        )}
        {/* Mounted wherever the palette is, which opens it. */}
        {(profileOpen || idleHostsMounted) && <AgentProfileDialog />}
        {(orgAgentsOpen || idleHostsMounted) && (
          <Suspense fallback={null}>
            <OrganizationAgentsDialog />
          </Suspense>
        )}
        {idleHostsMounted && (
          <Suspense fallback={null}>
            <DailyHost />
            {/* One of each for every editor: a pasted link's choice and the query picker. */}
            <UrlChoice />
            <QueryPickerHost />
            <ArtifactLibraryPublication />
            <CapabilityRecordsPublication />
          </Suspense>
        )}
        <PreferencesSync />
        <Outlet />
      </ConversationRecipientProvider>
    </TheoremRuntimeProvider>
  )
}
