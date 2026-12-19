import { Fragment } from 'react'
import { renderGenerativeUI } from '@assistant-ui/generative-ui/react'
import type { GenerativeUIAction } from '@assistant-ui/generative-ui/react'
import { styledGenerativeUILibrary } from '@/components/assistant-ui/elements/generative-ui'
import type { presentation } from '@/lib/generative/a2ui'

export function PresentTrees({
  trees,
  dispatch,
}: {
  trees: ReturnType<typeof presentation>['trees']
  dispatch: (action: GenerativeUIAction) => void
}) {
  return (
    <>
      {trees.map(({ key, tree }) => (
        <Fragment key={key}>
          {/* The part arrives once Theorem has admitted the call, so its tree is
              whole while the call waits on its receipt, and a View must mount
              to answer it. */}
          {renderGenerativeUI(tree, styledGenerativeUILibrary, {
            status: 'done',
            dispatch,
          })}
        </Fragment>
      ))}
    </>
  )
}
