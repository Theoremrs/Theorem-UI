// SOURCING: coss Menu (the library's own Views and sort menus use it), the templates lib (notes-index/templates) for the class's templates and its default; useOpenObject to open what a template made. NP-TMPL-01
import { useOpenObject } from '@/components/objects/object-actions'
import type { ObjectType } from '@/components/records/contract'
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from '@/components/coss/menu'
import { Icon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { describeError } from '@/lib/theorem/client'
import {
  defaultTemplateOf,
  openedRef,
  useApplyTemplate,
  useSetDefaultTemplate,
  useTemplates,
} from '@/lib/theorem/notes-index/templates'

/**
 * Starts a new object of a class from one of its templates, and sets which
 * one the plain New button uses. It shows only for a class that has any.
 */
export function NewFromTemplate({ type }: { type: ObjectType }) {
  const templates = useTemplates(type.name_singular)
  const apply = useApplyTemplate()
  const setDefault = useSetDefaultTemplate(type)
  const open = useOpenObject()
  const choices = templates.data ?? []
  if (!choices.length) return null
  const current = defaultTemplateOf(type)
  const error = apply.error ?? setDefault.error
  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            <Button
              size="icon"
              variant="ghost"
              aria-label={`New ${type.label_singular.toLowerCase()} from a template`}
            />
          }
        >
          <Icon.Layout aria-hidden className="size-4" />
        </MenuTrigger>
        <MenuPopup align="start" className="min-w-52">
          <MenuGroup>
            <MenuGroupLabel>New from</MenuGroupLabel>
            {choices.map((choice) => (
              <MenuItem
                key={choice.id}
                disabled={apply.isPending}
                onClick={() =>
                  apply.mutate(
                    {
                      templateId: choice.id,
                      className: type.name_singular,
                      title: `Untitled ${type.label_singular.toLowerCase()}`,
                    },
                    { onSuccess: (made) => open(openedRef(type, made)) },
                  )
                }
              >
                {choice.title}
              </MenuItem>
            ))}
          </MenuGroup>
          <MenuSeparator />
          <MenuSub>
            <MenuSubTrigger>Default template</MenuSubTrigger>
            <MenuSubPopup className="min-w-44">
              <MenuRadioGroup
                value={current ?? ''}
                onValueChange={(value) => setDefault.mutate(value || undefined)}
              >
                <MenuRadioItem value="">None</MenuRadioItem>
                {choices.map((choice) => (
                  <MenuRadioItem key={choice.id} value={choice.id}>
                    {choice.title}
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuSubPopup>
          </MenuSub>
        </MenuPopup>
      </Menu>
      {error != null && (
        <p role="alert" className="text-xs wrap-anywhere text-error-ink">
          {describeError(error)}
        </p>
      )}
    </>
  )
}
