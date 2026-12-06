// SOURCING: none — one component drawn over its fixture cases in a fixed grid, inline styles only, so the story and the upstream reference harness (scripts/e2e/upstream-reference/capture.mjs, which imports this file) put every case at the same cell origin. Nothing of either app's theme is set here: each page's own font, colour and surface reach the component, which is what a translation-lane comparison is meant to see.
import type { ComponentType } from 'react'

export type ReferenceSheetFixture<TProps> = {
  /** The cell grid: every case sits at the left of its cell, vertically centred, `inset` from the cell's edge. */
  cell: {
    columns: number
    width: number
    height: number
    padding: number
    inset: number
    fontSize: number
    lineHeight: number
  }
  cases: readonly { name: string; props: TProps }[]
}

export function ReferenceSheet<TProps extends object>({
  fixture,
  component: Component,
}: {
  fixture: ReferenceSheetFixture<TProps>
  component: ComponentType<TProps>
}) {
  const { cell } = fixture
  return (
    <div
      data-reference-sheet=""
      style={{
        display: 'grid',
        gridTemplateColumns: `repeat(${cell.columns}, ${cell.width}px)`,
        gridAutoRows: `${cell.height}px`,
        width: 'max-content',
        padding: cell.padding,
        fontSize: cell.fontSize,
        lineHeight: cell.lineHeight,
      }}
    >
      {fixture.cases.map((c) => (
        <div
          key={c.name}
          data-reference-case={c.name}
          style={{
            display: 'flex',
            alignItems: 'center',
            paddingLeft: cell.inset,
          }}
        >
          <Component {...c.props} />
        </div>
      ))}
    </div>
  )
}
