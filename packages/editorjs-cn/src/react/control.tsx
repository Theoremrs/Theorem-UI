import {
  forwardRef,
  useCallback,
  type ButtonHTMLAttributes,
  type MouseEvent,
  type ReactNode,
} from 'react'

import type { ActionDescriptor } from '../controller/types.ts'
import { useAction, useActions, useEditorcn } from './context.tsx'

export interface ControlButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'aria-pressed'
> {
  readonly label: string
  /** Toggles report their state; plain actions leave it undefined. */
  readonly pressed?: 'on' | 'off' | 'mixed' | undefined
  readonly unavailable?: boolean
  readonly reason?: string | undefined
  readonly shortcut?: string | undefined
  readonly icon?: ReactNode
  readonly showLabel?: boolean
}

const PRESSED = { on: 'true', off: 'false', mixed: 'mixed' } as const

/**
 * The visual control every action uses.
 *
 * A real button with an accessible name; toggles expose `aria-pressed`
 * (including `mixed`); unavailable controls use `aria-disabled` so they stay
 * reachable and can say why. Pressing does not take the editor's selection.
 */
export const ControlButton = forwardRef<HTMLButtonElement, ControlButtonProps>(
  function ControlButton(
    {
      label,
      pressed,
      unavailable = false,
      reason,
      shortcut,
      icon,
      showLabel = false,
      className,
      onMouseDown,
      onClick,
      children,
      ...props
    },
    ref,
  ) {
    const hint =
      unavailable && reason
        ? `${label} (${reason})`
        : shortcut
          ? `${label} (${displayShortcut(shortcut)})`
          : label
    return (
      <button
        ref={ref}
        type="button"
        className={['ec-control', className].filter(Boolean).join(' ')}
        aria-label={label}
        aria-pressed={pressed === undefined ? undefined : PRESSED[pressed]}
        aria-disabled={unavailable || undefined}
        title={hint}
        data-ec-control=""
        onMouseDown={(event) => {
          // Keep the editor's selection: the control acts on it.
          event.preventDefault()
          onMouseDown?.(event)
        }}
        onClick={(event: MouseEvent<HTMLButtonElement>) => {
          if (unavailable) {
            event.preventDefault()
            return
          }
          onClick?.(event)
        }}
        {...props}
      >
        {icon ?? null}
        {(showLabel || icon === undefined || icon === null) && (
          <span className="ec-control-label">{label}</span>
        )}
        {children}
      </button>
    )
  },
)

const isMac = () =>
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

export function displayShortcut(shortcut: string): string {
  return shortcut
    .replace('Mod', isMac() ? '⌘' : 'Ctrl')
    .replace('Shift', isMac() ? '⇧' : 'Shift')
    .replace('Alt', isMac() ? '⌥' : 'Alt')
    .replace('ArrowUp', '↑')
    .replace('ArrowDown', '↓')
}

export interface ActionControlProps {
  readonly action: ActionDescriptor
  readonly className?: string
  readonly showLabel?: boolean
  readonly args?: Readonly<Record<string, unknown>>
}

/** A control bound to one descriptor, executed against the current target. */
export function ActionControl({
  action,
  className,
  showLabel,
  args,
}: ActionControlProps) {
  const { controller, icons, run } = useEditorcn()
  const activate = useCallback(() => {
    void run(action, controller.getState().selection, args)
  }, [action, controller, run, args])
  return (
    <ControlButton
      label={action.label}
      pressed={action.kind === 'toggle' ? (action.pressed ?? 'off') : undefined}
      unavailable={!action.enabled}
      reason={action.disabledReason}
      shortcut={action.shortcut}
      icon={action.icon === undefined ? undefined : icons[action.icon]}
      className={className}
      showLabel={showLabel}
      data-ec-action={action.id}
      data-item-name={
        action.id.startsWith('mark:')
          ? action.id.slice('mark:'.length)
          : action.id
      }
      onClick={activate}
    />
  )
}

/**
 * Bind a named control to an action id (the donor's `createControl`).
 *
 * The control renders nothing when the surface does not offer the action, so
 * an unsupported command is omitted rather than shown and ignored.
 */
export function createControl(actionId: string, displayName?: string) {
  const Control = ({
    className,
    showLabel,
  }: {
    className?: string
    showLabel?: boolean
  }) => {
    const action = useAction(actionId)
    if (action === null) return null
    return (
      <ActionControl
        action={action}
        {...(className !== undefined && { className })}
        {...(showLabel !== undefined && { showLabel })}
      />
    )
  }
  Control.displayName = displayName ?? `Editorcn(${actionId})`
  return Control
}

export interface ActionGroupProps {
  /** Descriptor group to render, for example `mark` or `reference`. */
  readonly group: string
  readonly exclude?: readonly string[]
  readonly className?: string
  readonly label?: string
}

/**
 * Every offered action of one group, as controls.
 *
 * This is how a registered contribution appears without a component change:
 * the group renders whatever the controller describes.
 */
export function ActionGroupControls({
  group,
  exclude,
  className,
  label,
}: ActionGroupProps) {
  const filter = useCallback(
    (action: ActionDescriptor) =>
      action.group === group && !(exclude ?? []).includes(action.id),
    [group, exclude],
  )
  const actions = useActions(filter)
  if (actions.length === 0) return null
  return (
    <div
      role="group"
      aria-label={label ?? group}
      className={['ec-group', className].filter(Boolean).join(' ')}
    >
      {actions.map((action) => (
        <ActionControl key={action.id} action={action} />
      ))}
    </div>
  )
}

export const BoldControl = createControl('mark:bold', 'Editorcn.Bold')
export const ItalicControl = createControl('mark:italic', 'Editorcn.Italic')
export const UnderlineControl = createControl(
  'mark:underline',
  'Editorcn.Underline',
)
export const StrikethroughControl = createControl(
  'mark:strike',
  'Editorcn.Strikethrough',
)
export const CodeControl = createControl('mark:code', 'Editorcn.Code')
export const ClearFormattingControl = createControl(
  'mark:clear',
  'Editorcn.ClearFormatting',
)
export const UnlinkControl = createControl('link:unset', 'Editorcn.Unlink')
export const UndoControl = createControl('history:undo', 'Editorcn.Undo')
export const RedoControl = createControl('history:redo', 'Editorcn.Redo')
export const MoveUpControl = createControl('move:up', 'Editorcn.MoveUp')
export const MoveDownControl = createControl('move:down', 'Editorcn.MoveDown')
