import type { ComponentType } from 'react'
import { Outlet } from '@tanstack/react-router'
import { AgentProfileDialog } from '@/components/agent/agent-profile-dialog'
import { OrganizationAgentsDialog } from '@/components/agent/organization-agents-dialog'
import { ArtifactLibraryPublication } from '@/components/artifacts/openui/publication'
import { ArtifactRuntimeHost } from '@/components/artifacts/artifact-runtime-host'
import {
  DOCUMENT_HOST_PROFILE,
  SHIPPING_SHELL,
  primarySurfaces,
} from '@/lib/blocks/primary-surface-host'
import type {
  HostProfile,
  PrimarySurfaceProps,
  PrimarySurfaces,
} from '@/lib/blocks/primary-surface-host'
import { CapabilityRecordsPublication } from '@/lib/artifacts/capabilities/publication'
import { ConversationRecipientProvider } from '@/lib/theorem/conversation-recipient'
import { PreferencesSync } from '@/lib/theorem/models'
import { TheoremRuntimeProvider } from '@/lib/theorem/runtime'
import { ChatShell } from './chat-shell'
import { CommandPalette } from './command-palette'
import { setPrimarySurfaceMeta } from './generated-primary-surface'
import { useShellMode } from './modes'
import { PrimarySurfaceShellHost } from './primary-surface-host-view'
import { useWorkbenchPlacement } from '@/components/workbench/use-workbench-placement'

// The shipping shell registers through the same contract a generated primary
// surface does, as the shell's default until another is selected.
primarySurfaces.register(SHIPPING_SHELL, ChatShell, { fallback: true })
setPrimarySurfaceMeta(SHIPPING_SHELL.package, { title: 'Theorem Shell' })

export default function SignedInChat({
  projectId,
  threadId,
  onThreadIdChange,
  registry = primarySurfaces,
  profile = DOCUMENT_HOST_PROFILE,
}: {
  projectId: string
  threadId: string | undefined
  onThreadIdChange: (id: string | undefined) => void
  /** Optional registry override for isolated composition/tests; defaults to the page registry. */
  registry?: PrimarySurfaces<ComponentType<PrimarySurfaceProps>>
  /** Optional host profile override; defaults to the document-capable shell profile. */
  profile?: HostProfile
}) {
  const mode = useShellMode()
  const { placement } = useWorkbenchPlacement()
  return (
    <TheoremRuntimeProvider
      projectId={projectId}
      threadId={threadId}
      refreshVisible={mode === 'chat' || placement !== undefined}
      onThreadIdChange={onThreadIdChange}
    >
      <ConversationRecipientProvider>
        <PrimarySurfaceShellHost
          role="shell"
          projectId={projectId}
          threadId={threadId}
          registry={registry}
          profile={profile}
        />
        {/* Owns every live artifact runtime above the answer, the dock and the
            expanded view, so moving between them never starts one again. */}
        <ArtifactRuntimeHost />
        <CommandPalette projectId={projectId} registry={registry} profile={profile} />
        {/* Mounted wherever the palette is, which opens it. */}
        <AgentProfileDialog />
        <OrganizationAgentsDialog />
        <PreferencesSync />
        <ArtifactLibraryPublication />
        <CapabilityRecordsPublication />
        <Outlet />
      </ConversationRecipientProvider>
    </TheoremRuntimeProvider>
  )
}
