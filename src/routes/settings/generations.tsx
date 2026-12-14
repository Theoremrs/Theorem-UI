import { createFileRoute } from '@tanstack/react-router'
import { GenerationsSettings } from '@/components/generations/generations-settings'

export const Route = createFileRoute('/settings/generations')({
  component: GenerationsSettings,
})
