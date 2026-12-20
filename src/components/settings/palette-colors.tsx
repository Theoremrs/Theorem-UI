// SOURCING: lib/appearance (the custom palette schema, its recipe and contrast pairs), lib/appearance-policy (the color roles and palettes), scripts/palettes (paletteTokens, generatePalette and recipeStart: a built-in palette's tokens and a made one's, placed by the same rules), the shadcn Slider, coss ui Input and Collapsible, the settings frame. The palette is made, not picked colour by colour: start from a built-in, move the few inputs the generator places every colour by, and pin a single colour only under Advanced.
import { ChevronRight, RotateCcw } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Slider } from '@/components/ui/slider'
import { Input } from '@/components/coss/input'
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from '@/components/coss/collapsible'
import {
  SettingsBox,
  SettingsRow,
  SettingsSection,
} from '@/components/settings/settings-frame'
import {
  EDITABLE_COLOR_ROLES,
  useAppearanceSettings,
  appearanceOverridesSchema,
} from '@/lib/appearance'
import type { ResolvedAppearance } from '@/lib/appearance'
import { COLOR_ROLES, PALETTES } from '@/lib/appearance-policy'
import {
  generatePalette,
  paletteTokens,
  recipeStart,
} from '../../../scripts/palettes'
import type { PaletteRecipe } from '../../../scripts/palettes'

type Mode = 'light' | 'dark'
type Colors = Record<string, string>

const TOKENS = [...new Set(Object.values(COLOR_ROLES))]
/** A palette's colours as the custom-palette contract keeps them: its roles' tokens. */
const pick = (colors: Colors): Colors =>
  Object.fromEntries(
    TOKENS.flatMap((token) => (colors[token] ? [[token, colors[token]]] : [])),
  )

/** The active palette's full token set in one mode: a custom palette being
 *  edited, or the built-in the person is looking at, as the page paints it. */
function seedColors(mode: Mode, appearance: ResolvedAppearance): Colors {
  // Saved custom colours seed the editors only while the custom palette is
  // the active one; choosing a built-in shows that built-in's colours, not a
  // stale custom theme kept in overrides.
  const custom =
    appearance.palette === 'custom'
      ? appearance.customPalette?.[mode]
      : undefined
  const builtin = paletteTokens(
    appearance.palette !== 'custom' ? appearance.palette : 'github-sharp',
    appearance.preset === 'calm',
  )
  const tokens = builtin?.[mode] ?? {}
  return Object.fromEntries(
    TOKENS.map((token) => [
      token,
      custom?.[token] ??
        tokens[token] ??
        (mode === 'light' ? '#ffffff' : '#000000'),
    ]),
  )
}

/** The token an editable row paints. The raised surface is the popover
 *  token in the custom-palette contract (COLOR_ROLES), so that row edits
 *  `popover`; every other row edits its own name. */
const rowToken = (token: string) =>
  token === 'surface-raised' ? 'popover' : token

/**
 * The palette's colors, one row per role, in both display modes: Advanced.
 * Edits are held locally until Apply, which validates the whole palette
 * against the registered contrast pairs (lib/appearance), the same gate an
 * imported appearance passes, and then selects it as the custom palette. A
 * colour that differs from what the recipe makes is kept as a pin, so moving
 * a control afterwards keeps it.
 */
function PaletteRoleColors({ recipe }: { recipe: PaletteRecipe | undefined }) {
  const { appearance, overrides, setOverrides, previewSelection } =
    useAppearanceSettings()
  const paletteKey = JSON.stringify([
    appearance.preset,
    appearance.palette,
    appearance.palette === 'custom' ? appearance.customPalette : null,
  ])
  const [draft, setDraft] = useState<{
    paletteKey: string
    colors: Record<Mode, Colors>
  }>()
  const [message, setMessage] = useState('')
  const [invalid, setInvalid] = useState(false)
  const colors = useMemo(
    () =>
      draft?.paletteKey === paletteKey
        ? draft.colors
        : {
            light: seedColors('light', appearance),
            dark: seedColors('dark', appearance),
          },
    [draft, paletteKey, appearance],
  )
  // Only palette/expression changes discard a draft. Density, scale, and
  // materials can change while these same colors are still being edited.
  if (draft && draft.paletteKey !== paletteKey) {
    setDraft(undefined)
    setMessage('')
    setInvalid(false)
  }
  /** What a row shows: its own token, or the popover token for the raised
   *  surface (the custom-palette contract names it `popover`). */
  const shown = (mode: Mode, token: string) =>
    colors[mode][rowToken(token)] ?? ''
  const edit = (mode: Mode, token: string, value: string) => {
    const key = rowToken(token)
    setDraft({
      paletteKey,
      colors: { ...colors, [mode]: { ...colors[mode], [key]: value } },
    })
    setMessage('')
    setInvalid(false)
  }
  const apply = () => {
    const made = recipe
      ? generatePalette(
          { ...recipe, pins: undefined },
          appearance.preset === 'calm',
        )
      : undefined
    const pinsOf = (mode: Mode) =>
      Object.fromEntries(
        Object.entries(colors[mode]).filter(
          ([token, value]) => made?.[mode][token] !== value,
        ),
      )
    const parsed = appearanceOverridesSchema.safeParse({
      palette: 'custom',
      customPalette: {
        name: overrides.customPalette?.name ?? 'Custom palette',
        light: colors.light,
        dark: colors.dark,
        ...(recipe && {
          recipe: {
            ...recipe,
            pins: { light: pinsOf('light'), dark: pinsOf('dark') },
          },
        }),
      },
    })
    if (!parsed.success) {
      setInvalid(true)
      setMessage(
        [...new Set(parsed.error.issues.map((issue) => issue.message))].join(
          ' ',
        ),
      )
      return
    }
    if (!setOverrides(parsed.data)) {
      setInvalid(true)
      setMessage('Custom palette could not be saved.')
      return
    }
    setDraft(undefined)
    setInvalid(false)
    setMessage(
      previewSelection
        ? 'Custom palette preview updated.'
        : 'Custom palette applied.',
    )
  }
  const reset = () => {
    if (
      appearance.palette === 'custom' &&
      !setOverrides({ palette: 'github-sharp', customPalette: undefined })
    ) {
      setInvalid(true)
      setMessage('Custom palette could not be reset.')
      return
    }
    setDraft(undefined)
    setMessage('')
    setInvalid(false)
  }
  return (
    <div className="flex flex-col gap-2" data-palette-role-colors="">
      <div className="flex items-center justify-between gap-2">
        <p data-appearance-recipe="metadata" className="text-ink-muted">
          Set any colour by hand, in both display modes. A colour set here is
          kept when you move the controls above. Contrast is checked before
          anything is painted.
        </p>
        <div className="flex shrink-0 gap-2">
          <Button size="sm" onClick={apply}>
            Apply colors
          </Button>
          <Button size="sm" variant="outline" onClick={reset}>
            Reset
          </Button>
        </div>
      </div>
      <SettingsBox>
        {EDITABLE_COLOR_ROLES.map(({ token, label, hint }) => (
          <SettingsRow key={token} title={label} description={hint}>
            <div className="flex items-center gap-2">
              {(['light', 'dark'] as const).map((mode) => (
                <label key={mode} className="flex items-center gap-1.5">
                  <input
                    type="color"
                    aria-label={`${label} color picker, ${mode}`}
                    className="size-6 shrink-0 cursor-pointer rounded-sm border border-separator bg-transparent p-0"
                    value={
                      /^#[0-9a-f]{6}$/i.test(shown(mode, token))
                        ? shown(mode, token)
                        : '#000000'
                    }
                    onChange={(event) =>
                      edit(mode, token, event.currentTarget.value)
                    }
                  />
                  <Input
                    size="sm"
                    className="w-24 font-mono"
                    aria-label={`${label}, ${mode}`}
                    spellCheck={false}
                    value={shown(mode, token)}
                    onChange={(event) =>
                      edit(mode, token, event.currentTarget.value)
                    }
                  />
                </label>
              ))}
            </div>
          </SettingsRow>
        ))}
      </SettingsBox>
      {message && (
        <p
          role={invalid ? 'alert' : 'status'}
          data-appearance-recipe="metadata"
          className={invalid ? 'text-error-ink' : 'text-ink-muted'}
        >
          {message}
        </p>
      )}
    </div>
  )
}

type Control = {
  key: Exclude<keyof PaletteRecipe, 'base' | 'pins'>
  title: string
  description: string
  min: number
  max: number
  step: number
  /** A hue control draws the hues it moves through beside it. */
  hue?: boolean
}

const percent = (v: number) => `${Math.round(v * 100)}%`
const show = (control: Control, v: number) =>
  control.hue ? `${Math.round(v)}°` : percent(v)

const NEUTRALS: Control[] = [
  { key: 'hue', title: 'Neutral hue', description: 'The one hue every surface, ink and line is tinted with.', min: 0, max: 359, step: 1, hue: true },
  { key: 'tint', title: 'Tint', description: 'How much of that hue the greys carry, from none to strongly tinted.', min: 0, max: 3, step: 0.05 },
  { key: 'depth', title: 'Depth', description: 'How far sidebars, cards and raised surfaces step from the canvas.', min: 0.4, max: 2, step: 0.05 },
  { key: 'contrast', title: 'Contrast', description: 'How strongly text and lines stand from the canvas. Readable pairs are always kept.', min: 0.85, max: 1.3, step: 0.01 },
] // prettier-ignore

const ACCENTS: Control[] = [
  { key: 'accent', title: 'Accent hue', description: 'Buttons, links, selection and the focus ring.', min: 0, max: 359, step: 1, hue: true },
  { key: 'colour', title: 'Colourfulness', description: 'How vivid every accent, state and chart colour is.', min: 0.4, max: 1.5, step: 0.05 },
] // prettier-ignore

const FAMILIES: Control[] = [
  { key: 'success', title: 'Success', description: 'Done, passed, added.', min: 0, max: 359, step: 1, hue: true },
  { key: 'warning', title: 'Warning', description: 'Needs a look; not yet wrong.', min: 0, max: 359, step: 1, hue: true },
  { key: 'error', title: 'Error', description: 'Failed, removed, destructive.', min: 0, max: 359, step: 1, hue: true },
  { key: 'action', title: 'Action', description: 'An action available now or a decision pending.', min: 0, max: 359, step: 1, hue: true },
  { key: 'insight', title: 'Insight', description: 'Something learned.', min: 0, max: 359, step: 1, hue: true },
] // prettier-ignore

const HUES = `linear-gradient(to right, ${Array.from({ length: 13 }, (_, i) => `oklch(0.68 0.13 ${i * 30})`).join(', ')})`

/** A few lines of the page in one mode's colours, for seeing a palette before and while it changes. */
function PalettePreview({ colors, mode }: { colors: Colors; mode: Mode }) {
  const c = (token: string) => colors[token]
  return (
    <div
      aria-hidden="true"
      data-palette-preview={mode}
      className="flex min-w-0 flex-1 flex-col gap-2 rounded-md border p-3 text-sm"
      style={{
        background: c('surface-neutral'),
        color: c('ink'),
        borderColor: c('line-separator'),
      }}
    >
      <div className="flex items-center gap-2">
        <span
          className="rounded-sm px-2 py-0.5"
          style={{ background: c('redwood'), color: c('on-redwood') }}
        >
          Accept
        </span>
        <span style={{ color: c('redwood-ink') }}>A link</span>
        <span className="ml-auto" style={{ color: c('ink-muted') }}>
          {mode === 'light' ? 'Light' : 'Dark'}
        </span>
      </div>
      <div
        className="rounded-sm px-2 py-1"
        style={{
          background: c('surface-raised'),
          border: `1px solid ${c('line-separator')}`,
        }}
      >
        A card on the canvas, with{' '}
        <span style={{ color: c('ink-muted') }}>quieter text</span>
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        <span style={{ color: c('teal-ink') }}>✓ passed</span>
        <span style={{ color: c('ochre-ink') }}>! check</span>
        <span style={{ color: c('error-ink') }}>✗ failed</span>
        <span style={{ color: c('action-ink') }}>action</span>
        <span style={{ color: c('insight-ink') }}>insight</span>
        <span className="ml-auto flex items-center gap-1">
          {[1, 2, 3, 4, 5].map((n) => (
            <span
              key={n}
              className="size-2 rounded-full"
              style={{ background: c(`series-${n}`) }}
            />
          ))}
        </span>
      </div>
    </div>
  )
}

/**
 * Settings > Appearance > Palette: the palette made from a built-in by a few
 * controls (scripts/palettes.ts generatePalette), applied as the person's own
 * palette as they move. Every colour is placed by the same rules as the
 * built-ins, so the hierarchy and every registered contrast pair hold.
 */
export function PaletteColors() {
  const { appearance, overrides, setOverrides } = useAppearanceSettings()
  const [message, setMessage] = useState('')
  const calm = appearance.preset === 'calm'
  const saved =
    appearance.palette === 'custom' ? overrides.customPalette : undefined
  // A built-in starts a recipe of its own; a palette made here carries its
  // recipe; one set colour by colour before recipes has none.
  const recipe: PaletteRecipe | undefined =
    saved?.recipe ??
    (appearance.palette !== 'custom' ? { base: appearance.palette } : undefined)
  const start = recipeStart(recipe?.base ?? 'github-sharp')
  const baseLabel =
    PALETTES.find(({ value }) => value === recipe?.base)?.label ??
    'GitHub Sharp'
  const shown = useMemo(
    () =>
      appearance.palette === 'custom' && appearance.customPalette
        ? {
            light: appearance.customPalette.light,
            dark: appearance.customPalette.dark,
          }
        : (paletteTokens(appearance.palette, calm) ?? { light: {}, dark: {} }),
    [appearance.palette, appearance.customPalette, calm],
  )
  const moved =
    !!recipe &&
    (Object.keys(recipe).some((key) => key !== 'base' && key !== 'pins') ||
      Object.keys(recipe.pins?.light ?? {}).length +
        Object.keys(recipe.pins?.dark ?? {}).length >
        0)

  const move = (change: Partial<PaletteRecipe>) => {
    if (!recipe) return
    const next: PaletteRecipe = { ...recipe, ...change }
    for (const key of Object.keys(next) as (keyof PaletteRecipe)[])
      if (next[key] === undefined) delete next[key]
    const pinned =
      Object.keys(next.pins?.light ?? {}).length +
      Object.keys(next.pins?.dark ?? {}).length
    if (
      Object.keys(next).every((key) => key === 'base' || key === 'pins') &&
      !pinned
    ) {
      setOverrides({
        palette: next.base as typeof appearance.palette,
        customPalette: undefined,
      })
      setMessage('')
      return
    }
    const tokens = generatePalette(next, calm)
    if (!tokens) return
    const parsed = appearanceOverridesSchema.safeParse({
      palette: 'custom',
      customPalette: {
        name: saved?.recipe ? saved.name : `Your ${baseLabel}`,
        light: pick(tokens.light),
        dark: pick(tokens.dark),
        recipe: next,
      },
    })
    if (!parsed.success) {
      setMessage(
        `That would leave text unreadable: ${[...new Set(parsed.error.issues.map((issue) => issue.message))].join(' ')}`,
      )
      return
    }
    setOverrides(parsed.data)
    setMessage('')
  }

  const row = (control: Control) => {
    const value = recipe?.[control.key] ?? start[control.key]
    const own = recipe?.[control.key] !== undefined
    return (
      <SettingsRow
        key={control.key}
        title={control.title}
        description={control.description}
      >
        <div
          className="flex w-72 items-center gap-1.5"
          data-palette-control={control.key}
        >
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <Slider
              aria-label={control.title}
              disabled={!recipe}
              min={control.min}
              max={control.max}
              step={control.step}
              value={[value]}
              onValueChange={(next) => {
                const n = Array.isArray(next) ? next[0] : next
                if (typeof n === 'number')
                  move({ [control.key]: Number(n.toFixed(3)) })
              }}
              getAriaValueText={(_, n) => show(control, n)}
            />
            {control.hue ? (
              <span
                aria-hidden="true"
                className="h-1 rounded-full"
                style={{ background: HUES }}
              />
            ) : null}
          </div>
          <span className="w-10 shrink-0 text-right font-mono text-sm tabular-nums">
            {show(control, value)}
          </span>
          {own ? (
            <button
              type="button"
              aria-label={`Reset ${control.title}`}
              title={`Reset ${control.title} to ${baseLabel}'s`}
              className="inline-flex size-8 shrink-0 items-center justify-center rounded-sm text-ink-muted hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
              onClick={() => move({ [control.key]: undefined })}
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />
            </button>
          ) : (
            <span className="size-8 shrink-0" />
          )}
        </div>
      </SettingsRow>
    )
  }

  return (
    <SettingsSection
      title="Palette colors"
      description={
        recipe
          ? `Made from ${baseLabel}: move a few controls and every colour follows, in both display modes, keeping each readable pair.`
          : 'This palette was set colour by colour. Choose a built-in palette above to make one from it with these controls.'
      }
      action={
        <Button
          size="sm"
          variant="outline"
          disabled={!moved}
          onClick={() =>
            recipe &&
            setOverrides({
              palette: recipe.base as typeof appearance.palette,
              customPalette: undefined,
            })
          }
        >
          Start again from {baseLabel}
        </Button>
      }
    >
      <div className="flex flex-col gap-2 sm:flex-row" data-palette-previews="">
        <PalettePreview colors={shown.light} mode="light" />
        <PalettePreview colors={shown.dark} mode="dark" />
      </div>
      <SettingsBox>{NEUTRALS.map(row)}</SettingsBox>
      <SettingsBox>{ACCENTS.map(row)}</SettingsBox>
      <SettingsBox>{FAMILIES.map(row)}</SettingsBox>
      {message ? (
        <p
          role="alert"
          data-appearance-recipe="metadata"
          className="text-error-ink"
        >
          {message}
        </p>
      ) : null}
      <Collapsible>
        <CollapsibleTrigger className="group flex w-full items-center gap-1 rounded-sm text-left text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-focus">
          <ChevronRight
            aria-hidden="true"
            className="size-3.5 transition-transform group-data-panel-open:rotate-90"
          />
          <span data-appearance-recipe="metadata">
            Advanced: set each colour
          </span>
        </CollapsibleTrigger>
        <CollapsiblePanel keepMounted>
          <div className="pt-2">
            <PaletteRoleColors recipe={recipe} />
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </SettingsSection>
  )
}
