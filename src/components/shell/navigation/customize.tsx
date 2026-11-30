// SOURCING: coss popover and switch over Base UI, the navigation catalog and its edits (lib/navigation). Every change here is a keyboard-operable button, so ordering needs no drag (SPEC-THEOREM-ADAPTIVE-SIDEBAR-1.0 D5, §4).
import { useState } from 'react'
import { Popover, PopoverPopup, PopoverTrigger } from '@/components/coss/popover'
import { Switch } from '@/components/coss/switch'
import { Icon } from '@/components/icons'
import { useNavigationCatalog } from '@/lib/navigation/registry'
import type { ModuleInstance, NavModule } from '@/lib/navigation/registry'
import { addable, configOf, edit } from '@/lib/navigation/resolve'
import { cn } from '@/lib/utils'
import { NAV_ICON_BUTTON, usePlaced } from './placed'

const SMALL =
  'flex size-7 shrink-0 items-center justify-center rounded-(--nav-radius) text-ink-muted outline-none hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus disabled:pointer-events-none disabled:opacity-40'
const TEXT_BUTTON =
  'rounded-(--nav-radius) px-2 py-1 text-start outline-none hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus disabled:pointer-events-none disabled:opacity-50'

function Row({
  instance,
  definition,
  index,
  count,
  say,
}: {
  instance: ModuleInstance
  definition: NavModule | undefined
  index: number
  count: number
  say: (message: string) => void
}) {
  const { placed, change, id } = usePlaced()
  const label = definition?.label ?? instance.label ?? 'A module'
  const placeable =
    definition &&
    (definition.scopes === '*' || definition.scopes.includes(id))
  const config = configOf(definition, instance)
  const move = (by: -1 | 1) => {
    change(edit.move(placed, instance.id, by))
    say(`${label} moved to position ${index + by + 1} of ${count}.`)
  }
  return (
    <li data-customize-row={instance.id} className="flex flex-col gap-1 py-1">
      <div className="flex items-center gap-2">
        <Switch
          aria-label={`Show ${label}`}
          checked={!instance.hidden}
          disabled={!placeable}
          onCheckedChange={(shown) => {
            change(edit.setHidden(placed, instance.id, !shown))
            say(`${label} ${shown ? 'shown' : 'hidden'}.`)
          }}
        />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {!placeable && (
          <>
            <span data-nav-meta="">Unavailable</span>
            <button
              type="button"
              className={TEXT_BUTTON}
              aria-label={`Remove ${label}`}
              onClick={() => {
                change(edit.remove(placed, instance.id))
                say(`${label} removed.`)
              }}
            >
              Remove
            </button>
          </>
        )}
        <button
          type="button"
          aria-label={`Move ${label} up`}
          disabled={index === 0}
          onClick={() => move(-1)}
          className={SMALL}
        >
          <Icon.ArrowUp className="size-3.5" />
        </button>
        <button
          type="button"
          aria-label={`Move ${label} down`}
          disabled={index === count - 1}
          onClick={() => move(1)}
          className={SMALL}
        >
          <Icon.ArrowDown className="size-3.5" />
        </button>
      </div>
      {placeable &&
        definition.options?.map((option) => (
          <div
            key={option.key}
            role="group"
            aria-label={`${label}: ${option.label}`}
            className="flex items-center gap-1 ps-11"
          >
            <span data-nav-meta="" className="me-1">
              {option.label}
            </span>
            {option.choices.map((choice) => (
              <button
                key={choice.value}
                type="button"
                aria-pressed={config[option.key] === choice.value}
                onClick={() =>
                  change(
                    edit.configure(placed, instance.id, option.key, choice.value),
                  )
                }
                className={cn(
                  TEXT_BUTTON,
                  'py-0.5 aria-pressed:bg-selected aria-pressed:text-ink',
                )}
              >
                {choice.label}
              </button>
            ))}
          </div>
        ))}
    </li>
  )
}

/**
 * The panel's customize menu: each placed module with whether it shows, its
 * place and its settings; what else may be added here; and the way back to
 * the application's own arrangement. Hiding a module changes only what this
 * panel shows; nothing it lists is deleted or stopped.
 */
export function Customize() {
  const { placed, change, restore, customized, id, label } = usePlaced()
  const modules = useNavigationCatalog((s) => s.modules)
  const [said, say] = useState('')
  const offered = addable(id, modules, placed)
  return (
    <Popover>
      <PopoverTrigger
        data-nav-action=""
        aria-label={`Customize ${label} sidebar`}
        className={NAV_ICON_BUTTON}
      >
        <Icon.Organize className="size-[18px]" />
      </PopoverTrigger>
      <PopoverPopup
        align="end"
        aria-label={`Customize ${label} sidebar`}
        data-appearance-part="popover"
        data-appearance-recipe="ui.label"
        className="w-80"
      >
        <ul aria-label="Modules" className="flex flex-col">
          {placed.map((instance, index) => (
            <Row
              key={instance.id}
              instance={instance}
              definition={modules.find((module) => module.id === instance.module)}
              index={index}
              count={placed.length}
              say={say}
            />
          ))}
        </ul>
        {offered.length > 0 && (
          <div
            role="group"
            aria-label="Add"
            className="mt-2 flex flex-col border-t border-separator pt-2"
          >
            {offered.map((module) => (
              <button
                key={module.id}
                type="button"
                className={cn(TEXT_BUTTON, 'flex items-center gap-2')}
                onClick={() => {
                  change(edit.add(placed, module.id, module.label))
                  say(`${module.label} added.`)
                }}
              >
                <Icon.Add className="size-3.5 text-ink-muted" />
                Add {module.label}
              </button>
            ))}
          </div>
        )}
        <div className="mt-2 flex border-t border-separator pt-2">
          <button
            type="button"
            className={TEXT_BUTTON}
            disabled={!customized}
            onClick={() => {
              restore()
              say(`${label} sidebar restored.`)
            }}
          >
            Restore defaults
          </button>
        </div>
        <p aria-live="polite" className="sr-only">
          {said}
        </p>
      </PopoverPopup>
    </Popover>
  )
}
