// SOURCING: Twenty UI's SkeletonLine over its Skeleton (packages/twenty-ui/src/components/feedback/SkeletonLine, primitives/feedback/Skeleton, MIT), ported: one 16 px line at min(40%, 160px), busy to a screen reader, pulsing unless motion is reduced; re-expressed with Tailwind's pulse in place of the shimmer keyframes.
//
// Ported from twenty-ui at commit f0215aa82385773aac1f1de9bf6d0565d2572192.
// Copyright (c) 2023-present Twenty.com, PBC. MIT License; the full text is
// in ./LICENSE-twenty.md.

export function SkeletonLine({ label }: { label: string }) {
  return (
    <div role="status" aria-busy className="w-full py-1">
      <span className="sr-only">{label}</span>
      <span
        aria-hidden
        className="block h-4 w-[min(40%,160px)] animate-pulse rounded-sm bg-selected motion-reduce:animate-none"
      />
    </div>
  )
}
