// SOURCING: Astryx's NumberInput, Switch, TextInput and Text, as the dossier's rows use them;
// lib/patch/part-features for what the script's features are and for writing an entry back.
// The scrub on a number's name is the dossier's own (part-dossier.tsx).
//
// A part's features, in the order its script makes them, each opening to a form of the
// entries the script gives it. Nothing here is made for one feature: a number with its
// unit gets a number field, true or false a switch, anything else the script's own text,
// and the parameters an entry reads are named so a press brings their rows in.
import '@astryxdesign/core/astryx.css'
import { NumberInput } from '@astryxdesign/core/NumberInput'
import { Switch } from '@astryxdesign/core/Switch'
import { Text } from '@astryxdesign/core/Text'
import { TextInput } from '@astryxdesign/core/TextInput'
import { useEffect, useState } from 'react'
import {
  entryLabel,
  featureKind,
  featureNames,
  literalText,
  unitMark,
  withEntry,
} from '@/lib/patch/part-features'
import type { Feature, FeatureEntry } from '@/lib/patch/part-features'
import { useScrub } from './part-dossier'

const shownId = (id: string) => id.replace(/"([^"]*)"/g, '$1')

export function FeatureList({
  features,
  script,
  labelOf,
  open,
  onOpen,
  onLive,
  onCommit,
  onBring,
  sketches,
  onEditSketch,
  onAddSketch,
}: {
  features: Array<Feature>
  /** The script the features were read from. */
  script: string
  /** A parameter's label, by name. */
  labelOf: (name: string) => string
  open: number | null
  onOpen: (index: number | null) => void
  /** The script while a value is being dragged, or null when let go. */
  onLive: (script: string | null) => void
  onCommit: (script: string) => void
  /** Brings a parameter's row onto the dossier. */
  onBring: (name: string) => void
  /** The names of the sketches drawn for the part, which open to be drawn in. */
  sketches: Array<string>
  onEditSketch: (name: string) => void
  onAddSketch: () => void
}) {
  const names = featureNames(features)
  return (
    <ul role="list" aria-label="Features" className="col-span-2 m-0 flex list-none flex-col p-0">
      {features.map((feature, index) => {
        const isOpen = open === index
        return (
          <li key={`${feature.start}:${feature.op}`} className="flex flex-col">
            <button
              type="button"
              data-slot="part-feature"
              aria-expanded={isOpen}
              className="-mx-1 flex items-baseline justify-between gap-3 rounded-sm px-1 py-0.5 text-start hover:bg-ink/5 focus-visible:outline-2 focus-visible:outline-focus"
              onClick={() => onOpen(isOpen ? null : index)}
            >
              <Text size="sm" color={isOpen ? 'primary' : 'secondary'}>{names[index]}</Text>
              <span className="truncate text-[11px] text-ink-faint tabular-nums">
                {shownId(feature.id)}
              </span>
            </button>
            {isOpen && sketches.includes(shownId(feature.id)) && (
              <button
                type="button"
                data-slot="part-edit-sketch"
                className="-mx-1 ms-2 self-start rounded-sm px-1 text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
                onClick={() => onEditSketch(shownId(feature.id))}
              >
                <Text size="xsm" color="inherit">Edit sketch</Text>
              </button>
            )}
            {isOpen && (
              <FeatureForm
                feature={feature}
                script={script}
                labelOf={labelOf}
                onLive={onLive}
                onCommit={onCommit}
                onBring={onBring}
              />
            )}
          </li>
        )
      })}
      <li className="flex">
        <button
          type="button"
          data-slot="part-add-sketch"
          className="-mx-1 rounded-sm px-1 text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
          onClick={onAddSketch}
        >
          <Text size="xsm" color="inherit">Add sketch</Text>
        </button>
      </li>
    </ul>
  )
}

function FeatureForm({
  feature,
  script,
  labelOf,
  onLive,
  onCommit,
  onBring,
}: {
  feature: Feature
  script: string
  labelOf: (name: string) => string
  onLive: (script: string | null) => void
  onCommit: (script: string) => void
  onBring: (name: string) => void
}) {
  const [openEntity, setOpenEntity] = useState<number | null>(null)
  const counts = new Map<string, number>()
  return (
    <div className="mb-1 ms-2 grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 border-s border-separator ps-2">
      {feature.entries.map((entry) => (
        <Entry
          key={entry.start}
          entry={entry}
          script={script}
          labelOf={labelOf}
          onLive={onLive}
          onCommit={onCommit}
          onBring={onBring}
        />
      ))}
      {feature.sketch.map((entity, index) => {
        const kind = featureKind(entity.op)
        const n = (counts.get(kind) ?? 0) + 1
        counts.set(kind, n)
        const isOpen = openEntity === index
        return (
          <div key={`${entity.start}:${entity.op}`} className="col-span-2 flex flex-col">
            <button
              type="button"
              aria-expanded={isOpen}
              className="-mx-1 rounded-sm px-1 text-start hover:bg-ink/5 focus-visible:outline-2 focus-visible:outline-focus"
              onClick={() => setOpenEntity(isOpen ? null : index)}
            >
              <Text size="xsm" color={isOpen ? 'primary' : 'secondary'}>{`${kind} ${n}`}</Text>
            </button>
            {isOpen && (
              <FeatureForm
                feature={entity}
                script={script}
                labelOf={labelOf}
                onLive={onLive}
                onCommit={onCommit}
                onBring={onBring}
              />
            )}
          </div>
        )
      })}
    </div>
  )
}

function Entry({
  entry,
  script,
  labelOf,
  onLive,
  onCommit,
  onBring,
}: {
  entry: FeatureEntry
  script: string
  labelOf: (name: string) => string
  onLive: (script: string | null) => void
  onCommit: (script: string) => void
  onBring: (name: string) => void
}) {
  const label = entryLabel(entry.key)
  const set = (text: string) => {
    if (text !== entry.text) onCommit(withEntry(script, entry, text))
  }

  if (entry.flag !== null)
    return (
      <div className="col-span-2 flex items-center justify-between">
        <Text size="sm" color="secondary">{label}</Text>
        <Switch
          label={label}
          isLabelHidden
          value={entry.flag}
          onChange={(next: boolean) => set(String(next))}
        />
      </div>
    )

  if (entry.literal)
    return <NumberEntry entry={entry} label={label} script={script} onLive={onLive} onCommit={onCommit} />

  return (
    <div className="col-span-2 flex flex-col gap-0.5">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <Text size="sm" color="secondary">{label}</Text>
        {entry.reads.map((name) => (
          <button
            key={name}
            type="button"
            data-slot="part-reads"
            className="rounded-sm text-ink-muted underline decoration-dotted underline-offset-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
            onClick={() => onBring(name)}
          >
            <Text size="xsm" color="inherit">{labelOf(name)}</Text>
          </button>
        ))}
      </div>
      <TextEntry label={label} text={entry.text} onSet={set} />
    </div>
  )
}

/** The script's own text for an entry, set when Enter is pressed or focus leaves. */
function TextEntry({ label, text, onSet }: { label: string; text: string; onSet: (text: string) => void }) {
  const [draft, setDraft] = useState(text)
  useEffect(() => setDraft(text), [text])
  return (
    <div className="font-mono" onBlur={() => onSet(draft.trim() || text)}>
      <TextInput
        label={label}
        isLabelHidden
        size="sm"
        width="100%"
        value={draft}
        onChange={(next: string) => setDraft(next)}
        onEnter={() => onSet(draft.trim() || text)}
      />
    </div>
  )
}

function NumberEntry({
  entry,
  label,
  script,
  onLive,
  onCommit,
}: {
  entry: FeatureEntry
  label: string
  script: string
  onLive: (script: string | null) => void
  onCommit: (script: string) => void
}) {
  const { value, unit } = entry.literal!
  const step = Number.isInteger(value) ? 1 : 0.1
  const written = (next: number) => withEntry(script, entry, literalText(next, unit))
  const scrub = useScrub({
    value,
    step,
    bounded: (next) => next,
    onLive: (next) => onLive(next === null ? null : written(next)),
    onCommit: (next) => onCommit(written(next)),
  })
  return (
    <>
      <span
        data-slot="part-scrub"
        aria-hidden
        className="-mx-1 cursor-ew-resize select-none rounded-sm px-1"
        style={{ touchAction: 'none' }}
        {...scrub}
      >
        <Text size="sm" color="secondary">{label}</Text>
      </span>
      <NumberInput
        label={label}
        isLabelHidden
        size="sm"
        width={104}
        value={value}
        step={step}
        units={unitMark(unit)}
        onChange={(next: number | null) => {
          if (typeof next === 'number' && next !== value) onCommit(written(next))
        }}
      />
    </>
  )
}
