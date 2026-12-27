// SOURCING: @assistant-ui/generative-ui/react Button definition wrapped for
// presented cards only so each mounted undoable button tracks its own trusted
// click without modifying the shared library or adding a wrapper DOM element.
import {
  cloneElement,
  createContext,
  isValidElement,
  useContext,
  useRef,
} from 'react'
import type { ComponentProps } from 'react'
import type {
  GenerativeUIAction,
  GenerativeUILibrary,
} from '@assistant-ui/generative-ui/react'
import { createPressGate } from '@/lib/theorem/person-press'
import type { PressGate } from '@/lib/theorem/person-press'

export interface CardPressContextValue {
  readonly press: PressGate
  readonly allowUndo: (run: () => void) => void
}

export interface CardPressController extends CardPressContextValue {
  readonly consumeAction: () => boolean
}

export function createCardPress(): CardPressController {
  const press = createPressGate()
  let undoPermit = false
  return {
    press,
    allowUndo: (run: () => void) => {
      undoPermit = true
      try {
        run()
      } finally {
        undoPermit = false
      }
    },
    consumeAction: () => {
      if (undoPermit) {
        undoPermit = false
        return true
      }
      return press.consume()
    },
  }
}

export const CardPressContext = createContext<CardPressContextValue | null>(
  null,
)

/**
 * Wraps a generative UI library's `Button` for presented cards so each mounted
 * undoable button remembers whether the last click on that button passed the
 * card press gate, and lets only its own delayed `$dispatch` through once.
 */
export function withCardButtonGate(
  base: GenerativeUILibrary,
): GenerativeUILibrary {
  const baseButton = base.Button
  if (!baseButton) return base
  const baseRender = baseButton.render
  return {
    ...base,
    Button: {
      ...baseButton,
      render: function CardButton(props) {
        const ctx = useContext(CardPressContext)
        const trustedClick = useRef(false)
        const undoable =
          ctx !== null &&
          Boolean(props.undoable) &&
          !props.submit &&
          typeof props.$dispatch === 'function'
        const baseDispatch = props.$dispatch as
          | ((action: GenerativeUIAction) => void)
          | undefined
        const nextProps =
          undoable && baseDispatch
            ? {
                ...props,
                $dispatch: (action: GenerativeUIAction) => {
                  if (!trustedClick.current) return
                  trustedClick.current = false
                  ctx.allowUndo(() => baseDispatch(action))
                },
              }
            : props
        const element = baseRender(nextProps)
        if (
          !undoable ||
          !isValidElement<ComponentProps<'button'>>(element)
        ) {
          return element
        }
        const innerOnClick = element.props.onClick
        const innerOnKeyDown = element.props.onKeyDown
        return cloneElement(element, {
          onClick: (event) => {
            trustedClick.current = ctx.press.consume()
            innerOnClick?.(event)
          },
          onKeyDown: (event) => {
            if (event.key === 'Escape') trustedClick.current = false
            innerOnKeyDown?.(event)
          },
        })
      },
    },
  }
}
