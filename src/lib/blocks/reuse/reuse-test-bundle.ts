// SOURCING: none — a test fixture: ordinary customize bundles.
import { buildArtifactBundle } from '@/lib/customize/authoring'
import {
  REVIEW_REQUIRED_OPERATIONS,
  REVIEW_ROLE_ID,
  REVIEW_ROLE_VERSION,
} from '@/lib/customize/contracts'

export const GROUPER = `
export function groupChanges(input, settings) {
  var other = (settings && settings.otherLabel) || 'Other';
  var groups = {};
  var files = (input && input.files) || [];
  for (var i = 0; i < files.length; i++) {
    var parts = files[i].split('/');
    var key = parts.length > 1 ? parts[0] : other;
    (groups[key] = groups[key] || []).push(files[i]);
  }
  return groups;
}
`

export const bundleOf = (
  moduleId: string,
  source = GROUPER,
  exportFunction = 'groupChanges',
) =>
  buildArtifactBundle({
    moduleId,
    version: '1.0.0',
    roleId: REVIEW_ROLE_ID,
    roleVersion: REVIEW_ROLE_VERSION,
    entryPoint: 'index.js',
    exportFunction,
    files: {
      'index.js': source,
      'index.html': '<!doctype html><div id="root"></div>',
    },
    settingsSchema: [
      { name: 'otherLabel', label: 'Root label', kind: 'text', default: 'Other' },
    ],
    declaredOperations: [...REVIEW_REQUIRED_OPERATIONS],
  })
