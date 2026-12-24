// SOURCING: the settings frame (SettingsSection, SettingsBox, SettingsRow), coss ui Switch
// over Base UI Switch, lib/patch/prefs and lib/studio/settings (kept on this browser).
import { Switch } from '@/components/coss/switch'
import {
  SettingsBox,
  SettingsRow,
  SettingsSection,
} from '@/components/settings/settings-frame'
import { useCanvasPrefs } from '@/lib/patch/prefs'
import {
  STUDIO_PARTS,
  STUDIO_PART_WORDS,
  useStudioSettings,
} from '@/lib/studio/settings'

/**
 * What happens to the things a person puts on a canvas. Adding a picture uses it; it
 * does not put it in the saved pictures unless they say so, here or on the picture.
 */
export function CanvasSection() {
  const saveWhatIAdd = useCanvasPrefs((state) => state.saveWhatIAdd)
  const setSaveWhatIAdd = useCanvasPrefs((state) => state.setSaveWhatIAdd)
  return (
    <SettingsSection
      title="Pictures and files"
      description="Anything you add to a canvas can be used there straight away. Saving is separate: it keeps a picture in your saved pictures so you can find it again from anywhere. Saved on this browser."
    >
      <SettingsBox>
        <SettingsRow
          title="Save what I add"
          description="Off: a picture is saved only when you choose to save it. On: every picture or file you add to a canvas is saved as well."
        >
          <Switch
            aria-label="Save what I add"
            checked={saveWhatIAdd}
            onCheckedChange={setSaveWhatIAdd}
          />
        </SettingsRow>
      </SettingsBox>
    </SettingsSection>
  )
}

/** Studio's parts, each its own switch. Turning one off removes its way in and keeps what was made. */
export function StudioSection() {
  const on = useStudioSettings((state) => state.on)
  const set = useStudioSettings((state) => state.set)
  return (
    <SettingsSection
      title="Interfaces"
      description="An interface is a panel for a graph: its inputs, a Run button and its results. Turning any of these off keeps what you have made. Saved on this browser."
    >
      <SettingsBox>
        {STUDIO_PARTS.map((part) => {
          const { label, about } = STUDIO_PART_WORDS[part]
          return (
            <SettingsRow key={part} title={label} description={about}>
              <Switch
                aria-label={label}
                checked={on[part]}
                onCheckedChange={(next) => set(part, next)}
              />
            </SettingsRow>
          )
        })}
      </SettingsBox>
    </SettingsSection>
  )
}
