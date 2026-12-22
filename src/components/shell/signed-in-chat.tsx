import { Outlet, useParams } from '@tanstack/react-router'
import { Suspense, lazy } from 'react'
import { AgentProfileDialog } from '@/components/agent/agent-profile-dialog'
import { OrganizationAgentsDialog } from '@/components/agent/organization-agents-dialog'
import { ArtifactLibraryPublication } from '@/components/artifacts/openui/publication'
import { ArtifactDraftStage } from '@/components/artifacts/artifact-draft-stage'
import { ArtifactRuntimeHost } from '@/components/artifacts/artifact-runtime-host'
import { ConversationRecipientProvider } from '@/lib/theorem/conversation-recipient'
import { CapabilityRecordsPublication } from '@/lib/artifacts/capabilities/publication'
import { PreferencesSync } from '@/lib/theorem/models'
import { TheoremRuntimeProvider } from '@/lib/theorem/runtime'
import { ChatShell } from './chat-shell'
import { CommandPalette } from './command-palette'
import { useShellMode } from './modes'
import { DailyHost } from '@/components/notes/daily/daily-host'
import { UrlChoice } from '@/components/notes/media/url-choice'
import { QueryPickerHost } from '@/components/notes/queries/query-block'
import { useWorkbenchPlacement } from '@/components/workbench/use-workbench-placement'

// The acceptance probes' handle on live owners. Development builds only: a
// production bundle neither loads the module nor publishes the global.
const SpatialRuntimeBridge = import.meta.env.DEV
  ? lazy(async () => ({
      default: (await import('@/lib/theorem/spatial-runtime-bridge'))
        .SpatialRuntimeBridge,
    }))
  : () => null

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
  // A project's home stands in for the conversation (modes.tsx).
  const { projectId: projectHome } = useParams({ strict: false })
  const { placement } = useWorkbenchPlacement()
  return (
    <TheoremRuntimeProvider
      projectId={projectId}
      threadId={threadId}
      refreshVisible={mode === 'chat' || placement !== undefined}
      onThreadIdChange={onThreadIdChange}
    >
      <ConversationRecipientProvider>
        <Suspense fallback={null}>
          <SpatialRuntimeBridge projectId={projectId} threadId={threadId} />
        </Suspense>
        <ChatShell projectId={projectId} threadId={threadId} />
        {/* Owns every live artifact runtime above the answer, the dock and the
            expanded view, so moving between them never starts one again. */}
        <ArtifactRuntimeHost />
        {/* What an App being written looks like before there is one to run. */}
        <ArtifactDraftStage
          conversationShown={mode === 'chat' && projectHome === undefined}
        />
        <CommandPalette />
        {/* Mounted wherever the palette is, which opens it. */}
        <AgentProfileDialog />
        <OrganizationAgentsDialog />
        <DailyHost />
        {/* One of each for every editor: a pasted link's choice and the query picker. */}
        <UrlChoice />
        <QueryPickerHost />
        <PreferencesSync />
        <ArtifactLibraryPublication />
        <CapabilityRecordsPublication />
        <Outlet />
      </ConversationRecipientProvider>
    </TheoremRuntimeProvider>
  )
}
