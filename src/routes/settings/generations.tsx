// SOURCING: @tanstack/react-router file route over the settings frame; the section is components/generations
import { createFileRoute } from '@tanstack/react-router'
import { HarnessGenerationsSection } from '@/components/generations/harness-generations'
import { SettingsPage } from '@/components/settings/settings-frame'

export const Route = createFileRoute('/settings/generations')({
  component: GenerationsSettings,
})

function GenerationsSettings() {
  return (
    <SettingsPage
      title="Harness generations"
      description="Write instructions Theorem adds to your chat turns. Each save is kept as a numbered generation you can return to."
    >
      <HarnessGenerationsSection />
    </SettingsPage>
  )
}
