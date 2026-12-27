// SOURCING: @tanstack/react-router file route for the release status page under Observe
import { createFileRoute } from '@tanstack/react-router'
import { ReleasesPage } from '@/components/settings/releases/releases-page'

export const Route = createFileRoute('/settings/observe/releases')({
  component: ReleasesPage,
})
