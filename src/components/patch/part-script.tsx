// SOURCING: the blocks' SourceEditor (CodeMirror 6 through @uiw/react-codemirror, in the
// app's CodeMirror theme), with its JavaScript highlighting: FeatureScript is written in
// the same shape.
//
// A part's script, the program the agent wrote and anyone may change. The solid follows
// the text once typing pauses; the part keeps the new script when the editor is left.
import { useEffect, useState } from 'react'
import { SourceEditor } from '@/components/blocks/source-editor'

/** How long typing pauses before the solid follows the text, ms. */
const FOLLOW_AFTER = 400

export function PartScript({
  script,
  line,
  onLive,
  onCommit,
}: {
  script: string
  /** A line to open on: where the script went wrong. */
  line: number | undefined
  onLive: (script: string | null) => void
  onCommit: (script: string) => void
}) {
  const [draft, setDraft] = useState(script)
  useEffect(() => setDraft(script), [script])
  useEffect(() => {
    if (draft === script) return
    const follow = setTimeout(() => onLive(draft), FOLLOW_AFTER)
    return () => clearTimeout(follow)
  }, [draft, onLive, script])
  return (
    <div
      data-slot="part-script"
      className="nowheel col-span-2 mt-1 max-h-80 overflow-auto rounded-sm border border-separator"
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
        if (draft !== script) onCommit(draft)
      }}
    >
      <SourceEditor value={draft} onChange={setDraft} lang="js" label="Script" revealLine={line} />
    </div>
  )
}
