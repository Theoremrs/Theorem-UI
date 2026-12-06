// SOURCING: class-variance-authority's cx and tailwind-merge's twMerge (the upstream app's own two
// dependencies for cn). Stands in for the upstream `~/lib/utils` module in the reference harness, whose
// other exports pull the app's contracts and stores; only cn is reached by the components captured here.
import { cx } from 'class-variance-authority'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs) {
  return twMerge(cx(inputs))
}
