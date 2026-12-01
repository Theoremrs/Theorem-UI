// SOURCING: the context-actions registry (registerContextAction, as notes/io/export-actions installs Export as Markdown), lib/theorem/canvas-wire for the two JSON Canvas routes, lucide icons the Notes export already uses
import { Download, Upload } from 'lucide-react'
import { registerContextAction } from '@/components/context-actions/context-actions'
import { Button } from '@/components/ui/button'
import { describeError } from '@/lib/theorem/client'
import { exportJsonCanvas, importJsonCanvas } from '@/lib/theorem/canvas-wire'
import { useCanvasView } from './canvas-view'

const fileName = (title: string) => `${title.trim() || 'Canvas'}.canvas`

/** Downloads the board as a `.canvas` file, exactly as the server wrote it. */
export async function downloadJsonCanvas(spaceId: string, title: string) {
  const text = await exportJsonCanvas(spaceId)
  const url = URL.createObjectURL(
    new Blob([text], { type: 'application/json' }),
  )
  const link = document.createElement('a')
  link.href = url
  link.download = fileName(title)
  document.body.append(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

/** Takes a `.canvas` file, imports it as a new board and opens that board. */
export async function importJsonCanvasFile(file: File) {
  const title = file.name.replace(/\.canvas$/i, '') || 'Canvas'
  const spaceId = await importJsonCanvas(await file.text(), title)
  useCanvasView.getState().enter({ spaceId, title })
}

/** Asks for a file and imports it. */
export function pickAndImportJsonCanvas(onError: (message: string) => void) {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = '.canvas,application/json'
  input.onchange = () => {
    const file = input.files?.[0]
    if (file) importJsonCanvasFile(file).catch((e) => onError(describeError(e)))
  }
  input.click()
}

/** The two actions in the board's own toolbar. */
export function JsonCanvasButtons({
  spaceId,
  title,
  onError,
}: {
  spaceId: string
  title: string
  onError: (message: string) => void
}) {
  return (
    <>
      <Button
        variant="ghost"
        size="xs"
        onClick={() =>
          downloadJsonCanvas(spaceId, title).catch((e) =>
            onError(describeError(e)),
          )
        }
      >
        <Download aria-hidden="true" />
        Export as JSON Canvas
      </Button>
      <Button
        variant="ghost"
        size="xs"
        onClick={() => pickAndImportJsonCanvas(onError)}
      >
        <Upload aria-hidden="true" />
        Import JSON Canvas
      </Button>
    </>
  )
}

const onCanvasItself = (origin: string, sources: readonly unknown[]) =>
  origin === 'canvas' && sources.length === 0

/** Right-click on the board: Export as JSON Canvas and Import JSON Canvas. */
export const installJsonCanvasActions = () => {
  const alert = (notice: string) => useCanvasView.setState({ notice })
  const uninstall = [
    registerContextAction({
      id: 'canvas.export-json-canvas',
      group: 'edit',
      label: 'Export as JSON Canvas',
      icon: Download,
      order: 91,
      applies: (t) =>
        onCanvasItself(t.origin, t.sources) &&
        !!useCanvasView.getState().spaceId,
      run: async () => {
        const { spaceId, title } = useCanvasView.getState()
        if (spaceId)
          await downloadJsonCanvas(spaceId, title ?? '').catch((e) =>
            alert(describeError(e)),
          )
      },
    }),
    registerContextAction({
      id: 'canvas.import-json-canvas',
      group: 'edit',
      label: 'Import JSON Canvas',
      icon: Upload,
      order: 92,
      applies: (t) => onCanvasItself(t.origin, t.sources),
      run: () => pickAndImportJsonCanvas(alert),
    }),
  ]
  return () => uninstall.forEach((u) => u())
}
