// SOURCING: components/settings/canvas-section (what adding to a canvas saves), the settings frame
import { createFileRoute } from '@tanstack/react-router'
import { CanvasSection, StudioSection } from '@/components/settings/canvas-section'
import { SettingsPage } from '@/components/settings/settings-frame'

export const Route = createFileRoute('/settings/canvas')({
  component: CanvasSettings,
})

function CanvasSettings() {
  return (
    <SettingsPage
      title="Canvas"
      description="How canvases in Spaces treat the things you put on them."
    >
      <CanvasSection />
      <StudioSection />
    </SettingsPage>
  )
}
