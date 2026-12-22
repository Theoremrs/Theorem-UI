// The terminal emulator's stand-in, for this page only: the real PanelSurface mounts a WebAssembly terminal over
// the desktop host. What a running edamame prints is what the script drives it with (`window.__screens`), drawn
// as text in the terminal's own colours, so the panel around it is the real one.
import { useEffect, useState } from 'react'

export function PanelSurface({
  label,
  initialStateJson,
}: {
  label: string
  initialStateJson: string
}) {
  const { session } = JSON.parse(initialStateJson) as { session: string }
  const [text, setText] = useState('')
  useEffect(() => {
    const read = () =>
      setText(
        (window as unknown as { __screens?: Record<string, string> })
          .__screens?.[session] ?? '',
      )
    read()
    const timer = setInterval(read, 100)
    return () => clearInterval(timer)
  }, [session])
  return (
    <pre
      aria-label={label}
      data-fake-terminal={session}
      className="h-full min-h-0 overflow-auto p-3 font-mono text-xs whitespace-pre-wrap text-ink"
    >
      {text}
    </pre>
  )
}
