/**
 * Chrome labels. Action labels come from the controller's descriptors, so a
 * registry contribution names itself; these name the surrounding controls.
 */
export interface EditorcnLabels {
  toolbar: string
  selectionToolbar: string
  moreActions: string
  blockType: string
  blockTypeMixed: string
  linkEditor: string
  linkInput: string
  linkInputPlaceholder: string
  linkSave: string
  linkRemove: string
  linkCancel: string
  insertMenu: string
  insertEmpty: string
  addBlock: string
  blockActions: string
  turnInto: string
  dragHandle: string
  /** `{label}`, `{position}` and `{count}` are replaced. */
  moved: string
}

export const DEFAULT_LABELS: EditorcnLabels = {
  toolbar: 'Formatting',
  selectionToolbar: 'Selection formatting',
  moreActions: 'More actions',
  blockType: 'Block type',
  blockTypeMixed: 'Multiple',
  linkEditor: 'Edit link',
  linkInput: 'Link address',
  linkInputPlaceholder: 'https://example.com',
  linkSave: 'Save',
  linkRemove: 'Remove link',
  linkCancel: 'Cancel',
  insertMenu: 'Insert block',
  insertEmpty: 'No matching blocks',
  addBlock: 'Add block',
  blockActions: 'Block actions',
  turnInto: 'Turn into',
  dragHandle: 'Drag to move block',
  moved: 'Moved block to position {position} of {count}',
}

export function format(
  template: string,
  values: Readonly<Record<string, string | number>>,
): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in values ? String(values[key]) : match,
  )
}
