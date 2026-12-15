import { createFileRoute } from '@tanstack/react-router'

// Canonical Code mode route (SPEC-THEOREM-CODE-1.0, CODE-01, D01).
// The _chat layout renders the shell and keeps the active conversation open.
export const Route = createFileRoute('/_chat/code')({
  component: () => null,
})
