// SOURCING: the settings frame (SettingsSection, SettingsBox, SettingsRow), coss ui Switch
// over Base UI Switch, lib/patch/prefs (kept on this browser).
import { Switch } from '@/components/coss/switch'
import {
  SettingsBox,
  SettingsRow,
  SettingsSection,
} from '@/components/settings/settings-frame'
import { useCanvasPrefs } from '@/lib/patch/prefs'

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
