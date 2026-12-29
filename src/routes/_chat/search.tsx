import { createFileRoute } from '@tanstack/react-router'

// The signed-in layout renders the search surface in the shell's active dock.
export const Route = createFileRoute('/_chat/search')({
  component: () => null,
})
