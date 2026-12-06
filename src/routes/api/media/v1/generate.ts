// SOURCING: none — TanStack Start server route for authenticated, durable paid image generation.
import { createFileRoute } from '@tanstack/react-router'
import {
  handleImageGeneration,
  handleImageGenerationStatus,
} from '@/server/image-generation'

export const Route = createFileRoute('/api/media/v1/generate')({
  server: {
    handlers: {
      GET: ({ request }) => handleImageGenerationStatus(request),
      POST: ({ request }) => handleImageGeneration(request),
    },
  },
})
