import { Separator } from '@base-ui/react/separator'
import { Toolbar as BaseToolbar } from '@base-ui/react/toolbar'
import {
  createContext,
  useContext,
  type ComponentPropsWithRef,
  type ReactNode,
} from 'react'

import { useEditorcn, useEditorState } from './context.tsx'

const EditorcnToolbarContext = createContext(false)

export const useInToolbar = () => useContext(EditorcnToolbarContext)

export interface ToolbarProps {
  readonly children: ReactNode
  readonly className?: string
  readonly label?: string
  /** Stick to the top of the scroll container (document profiles). */
  readonly sticky?: boolean
}

/**
 * An explicit toolbar. Optional on every profile: the composer uses only the
 * selection bubble, a page may add this where it helps.
 */
export function Toolbar({
  children,
  className,
  label,
  sticky = false,
}: ToolbarProps) {
  const { labels, variant } = useEditorcn()
  const editable = useEditorState((state) => state.editable)
  if (!editable) return null
  return (
    <ToolbarRoot
      aria-label={label ?? labels.toolbar}
      className={['ec-toolbar', className].filter(Boolean).join(' ')}
      data-variant={variant}
      data-sticky={sticky ? '' : undefined}
      data-editorcn-chrome=""
    >
      {children}
    </ToolbarRoot>
  )
}

export function ToolbarRoot({
  children,
  onKeyDown,
  ...props
}: ComponentPropsWithRef<typeof BaseToolbar.Root>) {
  return (
    <BaseToolbar.Root
      {...props}
      onKeyDown={(event) => {
        onKeyDown?.(event)
        const { currentTarget, key, target } = event
        if (
          event.defaultPrevented ||
          event.nativeEvent.isComposing ||
          (key !== 'Home' && key !== 'End') ||
          !(target instanceof HTMLButtonElement) ||
          target.closest('[role="toolbar"]') !== currentTarget
        ) return

        // Base UI handles arrow keys. Retain Home and End for existing toolbar users.
        const buttons = Array.from(
          currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled):not([hidden])'),
        ).filter((button) => button.closest('[role="toolbar"]') === currentTarget)
        event.preventDefault()
        buttons.at(key === 'Home' ? 0 : -1)?.focus()
      }}
    >
      <EditorcnToolbarContext.Provider value={true}>
        {children}
      </EditorcnToolbarContext.Provider>
    </BaseToolbar.Root>
  )
}

export function ControlsGroup({
  children,
  label,
  className,
}: {
  readonly children: ReactNode
  readonly label: string
  readonly className?: string
}) {
  const Group = useInToolbar() ? BaseToolbar.Group : 'div'
  return (
    <Group
      role="group"
      aria-label={label}
      className={['ec-group', className].filter(Boolean).join(' ')}
    >
      {children}
    </Group>
  )
}

export function ToolbarSeparator() {
  const SeparatorPrimitive = useInToolbar() ? BaseToolbar.Separator : Separator
  return <SeparatorPrimitive orientation="vertical" className="ec-separator" />
}
