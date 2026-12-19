// SOURCING: the settings frame (SettingsSection, SettingsBox, SettingsRow), coss ui Select over Base UI Select, components/chat/generation-fields (the controls the composer shares), lib/theorem/generation (the account defaults)
import { OutputStyleSelect } from './output-style-select'
import { CountControl, DetailControl } from '@/components/chat/generation-fields'
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from '@/components/coss/select'
import { SettingsBox, SettingsRow, SettingsSection } from '@/components/settings/settings-frame'
import { EFFORT_LEVELS, effortLabel, useGenerationDefaults } from '@/lib/theorem/generation'

/** The radio value of "no level": the model runs at its own default. */
const MODEL_DEFAULT = ''

const EFFORT_ITEMS = [
  { value: MODEL_DEFAULT, label: "Model's default" },
  ...EFFORT_LEVELS.map((value) => ({ value, label: effortLabel(value) })),
]

/**
 * How long and how deep a response may be, for every conversation that does
 * not set its own. They are saved with the account when this Theorem keeps
 * them, and on this browser when it does not.
 */
export function ResponsesSection() {
  const defaults = useGenerationDefaults((s) => s.defaults)
  const onServer = useGenerationDefaults((s) => s.onServer)
  const change = useGenerationDefaults((s) => s.change)
  return (
    <SettingsSection
      title="Output styles and settings"
      description={
        onServer === false
          ? 'This Theorem does not keep defaults for the account yet, so they are saved on this browser.'
          : 'Saved with your account.'
      }
    >
      <SettingsBox>
        <SettingsRow title="Default output style">
          <OutputStyleSelect />
        </SettingsRow>
        <SettingsRow title="Response detail">
          <DetailControl
            value={defaults.responseDetail}
            onChange={(responseDetail) => change({ responseDetail })}
          />
        </SettingsRow>
        <SettingsRow
          title="Reasoning effort"
          description="Models without the chosen level use the nearest supported level."
        >
          <Select
            items={EFFORT_ITEMS}
            value={defaults.effort ?? MODEL_DEFAULT}
            onValueChange={(next) => {
              if (typeof next === 'string') change({ effort: next || undefined })
            }}
          >
            <SelectTrigger aria-label="Default reasoning effort" size="sm" className="w-40 min-w-0">
              <SelectValue />
            </SelectTrigger>
            <SelectPopup>
              {EFFORT_ITEMS.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </SettingsRow>
        <SettingsRow title="Maximum output per call">
          <div className="w-40">
            <CountControl
              label="Maximum output per call"
              value={defaults.maxOutputTokens}
              placeholder="Model's maximum"
              onChange={(maxOutputTokens) => change({ maxOutputTokens })}
            />
          </div>
        </SettingsRow>
        <SettingsRow title="Run budget: output tokens">
          <div className="w-40">
            <CountControl
              label="Run budget output tokens"
              value={defaults.runBudget?.maxOutputTokens}
              placeholder="No cap"
              onChange={(maxOutputTokens) =>
                change({ runBudget: { ...defaults.runBudget, maxOutputTokens } })
              }
            />
          </div>
        </SettingsRow>
        <SettingsRow
          title="Run budget: steps"
          description="Stops and asks when a run reaches this step limit."
        >
          <div className="w-40">
            <CountControl
              label="Run budget steps"
              value={defaults.runBudget?.maxSteps}
              placeholder="No cap"
              onChange={(maxSteps) =>
                change({ runBudget: { ...defaults.runBudget, maxSteps } })
              }
            />
          </div>
        </SettingsRow>
      </SettingsBox>
    </SettingsSection>
  )
}
