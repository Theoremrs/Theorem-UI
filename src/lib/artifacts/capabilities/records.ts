// SOURCING: zod 4's toJSONSchema for each vocabulary component's properties
// (the schemas the renderer validates against); the vocabulary itself is
// @assistant-ui/generative-ui's default library with this app's overrides
// (elements/generative-ui.tsx); @assistant-ui/generative-ui's A2UI converter
// decides which basic-catalog names map onto it. The records are this app's
// own description of what it renders, so they are written here.
//
// What this interface renders, as capability records Theorem indexes for the
// agent's search and describe. A record never gates what the agent writes: it
// makes a format, library or component findable and gives its contract. Every
// example here runs through the checks of the host that draws it
// (records.test.ts).
import { z } from 'zod'
import { styledGenerativeUILibrary } from '@/components/assistant-ui/elements/generative-ui'
import { APP_LIBRARIES } from '@/lib/blocks/app-libraries'
import { ARTIFACT_RUNTIME_SCHEMA } from '@/lib/blocks/artifact-runtime/types'
import { importMap } from '@/lib/blocks/vendor/manifest'
import { FRAME_BUILTINS } from '@/lib/notebooks/cells'
import type {
  CapabilityExample,
  CapabilityRecord,
  DocSection,
} from './contract'

export const OBSERVABLE = 'format:observable'
export const GENERATIVE_UI = 'format:generative-ui'
export const A2UI = 'format:a2ui'

/** Formats the server holds records for, which this page also displays. */
const SERVER_FORMATS = [
  'format:html-app',
  'format:openui',
  'format:marimo',
] as const

const PRESENT = 'ui.present'
const VIEW = 'ui.view'

/** The version the import map pins for a module, read from its path. */
const pinned = (specifier: string) =>
  /@(\d+\.\d+\.\d+)/.exec(
    (importMap.imports as Record<string, string>)[specifier] ?? '',
  )?.[1] ?? 'unknown'

/** @assistant-ui/generative-ui's version; records.test.ts pins it to the installed package. */
export const RENDERER_VERSION = '0.0.11'

// ── Where a frame is shown ──────────────────────────────────────────────────

/**
 * What a frame is told about where it is shown, as `sandbox/presentation.ts`
 * writes it and the host sends it (`presentation.changed`). One text, because
 * every record whose output draws in a frame reads the same environment: the
 * mode, the room, and what the host lays over it (plan D5, D8).
 */
const PRESENTATION_FACTS = [
  '`theorem.presentation.now()` answers `{ mode, width, height }`: `mode` is `inline` in a reply, `panel` beside the conversation or `expanded` in the focused workspace, and `width` and `height` are the CSS pixels the frame may fill. `theorem.presentation.onChange(listener)` hears each change and returns what stops it. Nothing reloads: the same page, its state and its frame move between them.',
  '',
  'For CSS the same values are on the root element: `data-theorem-presentation` is the mode, `--theorem-available-width` and `--theorem-available-height` are the room, and `window` gets a `theorem:presentation` event after each change.',
  '',
  "In `panel` and `expanded` the host allocates a fixed rectangle and the frame fills it, so a page that fills the workspace takes the room it is given rather than choosing a height of its own. The environment also carries what the host lays over the frame and how it is drawn: `dpr` (device pixels per CSS pixel, for backing buffers only — annotation coordinates stay CSS pixels), `exclusions` (boxes the host draws over the frame, such as its composer and its menu, in CSS pixels from the frame's top left) and `visible` (whether the frame is on screen, since one nobody can see need not draw). Each is optional on `presentation.changed`: read the ones you are sent, keep notes, controls and overlays inside the safe region that is left, and a host that sends none changes nothing.",
].join('\n')

/**
 * Said of every component that reads the presentation as it mounts: the host
 * gives an App that asked the whole stage (`holdClear`), so the rest of the
 * page has to keep itself clear of what the host lays over it.
 */
const takesWholeStage = (component: string) =>
  `Calling \`theorem.presentation.now()\` or \`onChange\` tells the host the page places its own controls clear of what it lays over the expanded stage, and the host then gives the frame the whole of it. \`${component}\` makes that call, so a page that uses it gets the whole stage: keep everything else you draw, such as a heading or a button outside \`${component}\`, inside the safe region too (\`--theorem-safe-area-top\`, \`-right\`, \`-bottom\`, \`-left\`). A page that never calls either is kept clear by the host; reading the CSS values does not count.`

/** The section a record carries when its output draws in a frame; `lead` says how. */
const presentationSection = (lead: string): DocSection => ({
  id: 'presentation',
  title: 'Where it is shown',
  body: [lead, '', PRESENTATION_FACTS].join('\n'),
})

// ── Observable ──────────────────────────────────────────────────────────────

const histogramView = {
  _type: 'View',
  id: 'delivery-times',
  title: 'Delivery times',
  cells: [
    "const bins = view(Inputs.range([5, 40], {label: 'Bins', step: 1, value: 15}))",
    "Plot.plot({marks: [Plot.rectY(data, Plot.binX({y: 'count'}, {x: 'minutes', thresholds: bins, tip: true})), Plot.ruleY([0])]})",
  ],
  data: [
    { minutes: 18 },
    { minutes: 22 },
    { minutes: 25 },
    { minutes: 31 },
    { minutes: 19 },
    { minutes: 42 },
    { minutes: 27 },
    { minutes: 24 },
    { minutes: 35 },
    { minutes: 21 },
  ],
  caption: 'Most deliveries land between 20 and 30 minutes.',
}

const linkedView = {
  _type: 'View',
  id: 'listings',
  cells: [
    "views.linked(data, {x: 'area', y: 'price', id: 'address', fill: 'district', noun: 'listings'})",
  ],
  data: [
    { address: '12 Elm St', area: 82, price: 410, district: 'North' },
    { address: '4 Bay Rd', area: 64, price: 355, district: 'Harbor' },
    { address: '9 Hill Ave', area: 120, price: 620, district: 'North' },
    { address: '31 Mill Ln', area: 95, price: 450, district: 'Harbor' },
  ],
}

const graphView = {
  _type: 'View',
  id: 'service-map',
  cells: ["views.graph(data, {group: 'team'})"],
  data: {
    nodes: [
      { id: 'checkout', label: 'Checkout', team: 'payments' },
      { id: 'ledger', label: 'Ledger', team: 'payments' },
      { id: 'catalog', label: 'Catalog', team: 'store' },
      { id: 'search', label: 'Search', team: 'store' },
    ],
    links: [
      { source: 'checkout', target: 'ledger' },
      { source: 'checkout', target: 'catalog' },
      { source: 'search', target: 'catalog' },
    ],
  },
}

const timelineView = {
  _type: 'View',
  id: 'release-plan',
  cells: ["views.timeline(data, {lane: 'team', label: 'name'})"],
  data: [
    {
      name: 'Design review',
      team: 'Product',
      start: '2026-03-02',
      end: '2026-03-06',
    },
    {
      name: 'Beta',
      team: 'Engineering',
      start: '2026-03-09',
      end: '2026-03-27',
    },
    { name: 'Launch', team: 'Marketing', start: '2026-03-30' },
  ],
}

const treeView = {
  _type: 'View',
  id: 'budget',
  cells: ['views.tree(data)'],
  data: {
    name: 'Budget',
    children: [
      { name: 'Staff', value: 540 },
      {
        name: 'Operations',
        children: [
          { name: 'Rent', value: 120 },
          { name: 'Travel', value: 40 },
        ],
      },
    ],
  },
}

const paramView = {
  _type: 'View',
  id: 'loan',
  cells: [
    "const rate = view(views.param(Inputs.range([1, 10], {label: 'Rate %', step: 0.25, value: 5}), 'rate'))",
    'const payment = (200000 * (rate / 1200)) / (1 - (1 + rate / 1200) ** -360)',
    'md`Monthly payment: **${payment.toFixed(0)}**`',
  ],
}

/** The Observable examples, by what they show; records.test.ts checks every one. */
export const OBSERVABLE_EXAMPLES = {
  histogramView,
  linkedView,
  graphView,
  timelineView,
  treeView,
  paramView,
}

const observableSections: Array<DocSection> = [
  {
    id: 'cells',
    title: 'Writing cells',
    body: [
      'Each string in `cells` is one cell. A cell is an expression (its value is displayed), a block `{ ... }`, or declarations such as `const total = d3.sum(data, (d) => d.value)`, which display nothing, so setup the reader need not see stays in the graph; names a cell declares are read by the cells that use them, in any order, and a cell reruns when a name it reads changes.',
      '',
      'The older Observable dialect also compiles: `total = d3.sum(...)`, `viewof k = Inputs.range(...)`, `mutable count = 0`.',
      '',
      '- One cell defines each name. To change a value from another cell, declare it `mutable x = ...` and assign `mutable x = ...` where it changes.',
      '- An input is read by value with `view(Inputs.range(...))` or `viewof k = Inputs.range(...)`. Without either, cells that read it get the element.',
      "- An input wrapped in `views.param(...)` is also a named control: `app.control` sets it through the setter the person's pointer calls, so the agent's change and the person's change are one change, and a cell that runs again takes its control with it.",
      "- A cell whose first line is `// theorem.stage` (`<!-- theorem.stage -->` in a Markdown cell) is the notebook's stage: where a host fills the surface a saved notebook is shown on, that cell's output takes the room and every other cell stays below it, in the same scroll.",
      '- `display(value)` shows more than one value from a cell; `width` is the frame width; `invalidation` is a promise that resolves when the cell reruns or the view closes, so release timers, observers and WebGL contexts there.',
      '- `md`, `html`, `svg` and `tex` are tagged templates for text, markup and math.',
      "- `theme` is the page's colours: `{mode, ink, inkMuted, inkFaint, line, surface, series, states: {positive, warning, negative}, font}`. A cell that reads it runs again when the person changes theme; Plot's axes and default marks already draw in the page's ink.",
    ].join('\n'),
  },
  {
    id: 'data',
    title: 'Data in, state out',
    body: [
      '`data` is any JSON passed beside `cells`; cells read it as `data`. Keep it to what the view needs: rows of records, `{nodes, links}`, a nested tree.',
      '',
      'What the reader selects in a `views` helper, and every input wrapped in `views.param`, becomes context for their next message, with the records chosen. A view saved with `ui.view` keeps that state and reopens where it was left: `saved` is what it was saved with.',
      '',
      "Notebook Kit's sample datasets (`penguins`, `cars`, `weather`, `olympians`, `aapl`, `miserables` and others) and `FileAttachment` load from the network when a cell reads them.",
    ].join('\n'),
  },
  {
    id: 'imports',
    title: 'Libraries and imports',
    body: [
      'd3, Plot, Inputs and htl are read by name, the versions the frame vendors. `import` with a bare specifier resolves through the frame\'s import map (`d3`, `@observablehq/plot`, `@observablehq/inputs`, `htl`); any other module is a URL the frame imports, as a page would, such as `import confetti from "https://esm.sh/canvas-confetti@1"`.',
      '',
      'Notebook Kit also defines `duckdb`, `aq` (Arquero), `Arrow`, `echarts`, `L` (Leaflet), `mapboxgl`, `vl` (Vega-Lite), `topojson`, `mermaid`, `dot`, `React` and `ReactDOM`; each loads from the network the first time a cell reads it.',
    ].join('\n'),
  },
  {
    id: 'lifecycle',
    title: 'Present, receive, repair, save',
    body: [
      '`ui.present` with a `View` node shows it inline. Give the view an `id`: presenting it again in the same reply with that `id` draws the new revision where the view first appeared and nowhere else, so a repair leaves no broken copy behind. Presented alone, the View is revised inside the paint it stood in; presented in a fuller paint, that paint replaces the earlier one whole. In a later reply the new revision is drawn there.',
      '',
      "The receipt comes once each view has settled, or after 15 seconds. `views` gives, for each, `id` (the revision when it has none), `revision` and `stage`: `accepted` (no page started it), `compiled` (its cells built into a page the frame had not started), `mounted` (cells still running when the wait ended), `ready` (every cell shows its first value), `partial` (some cells failed) or `failed` (every cell failed, or the page did not build). Then `displayed`, `failed` and `pending` list cell ids (`c1` is the first cell), `shows` says what each displayed cell shows (its value as the inspector shows it collapsed, each name it defines with its value, or an element's labelled parts with their mark counts, such as `line ×0`), `errors` holds what the page raised, `waiting` says when pending cells wait on a page the reader is not looking at (a background tab or hidden window), which is no fault in them, and on a page that draws `blocking` names each pending cell the others wait on, with the cells waiting on it: the cell to read when a view stays `mounted`. `warnings` names cells that will not run as written (a parse error, a name two cells define, a name nothing defines) before they run.",
      '',
      '`ui.view` with `{id, action: "inspect"}` answers the same for the view as it is now, with `selection`: the reader\'s words for what they picked, its record `ids` and the `state` they set (moved `params`, brushes, focused nodes). `{id, action: "save"}` saves the view as an App that opens with that state, and answers its `documentId`.',
    ].join('\n'),
  },
]

const present = (
  title: string,
  view: Record<string, unknown>,
): CapabilityExample => ({
  title,
  operation: PRESENT,
  arguments: view,
})

const observable: CapabilityRecord = {
  id: OBSERVABLE,
  kind: 'format',
  version: `notebook-kit ${pinned('@observablehq/notebook-kit/runtime')}`,
  title: 'Observable view',
  summary:
    'Observable JavaScript cells that run live in the reply, each in a frame of its own: the reader moves inputs, brushes ranges and picks records without a model turn, and what they select comes back as context. Write it around a relationship they can test — what they change, and what the cells show following from it. Cells read `data`, d3, Plot, Inputs and the `views` helpers.',
  affordances: [
    'interactive chart',
    'exploratory analysis',
    'live data exploration',
    'reactive cells',
    'sliders and inputs',
    'what-if parameters',
    'filter and drill down',
    'brush selection',
    'linked views',
    'selection as context',
    'custom visualization',
    'animation',
    'simulation',
    'notebook',
    'save a view with its state',
    'presentation',
    'the room it is given',
    'investigate a claim',
    'what follows a change',
  ],
  related: [
    'library:plot',
    'library:d3',
    'library:inputs',
    'library:htl',
    'component:View',
    'component:views.linked',
    'component:views.graph',
    'component:views.tree',
    'component:views.timeline',
    'component:views.param',
  ],
  accepts:
    '`ui.present` with a `View` node: `{_type: "View", id, cells: string[], data?, title?, caption?, source?, sourceUrl?}`, at the root or nested in a composed tree.',
  language:
    'Observable JavaScript as Notebook Kit compiles it; the older Observable dialect (`viewof`, `mutable`, `x = ...`) also compiles.',
  runsIn:
    "A frame of its own in the reply, sandboxed with allow-scripts, on the reader's page; @observablehq/runtime runs the cells. The frame is told where it is shown (`inline`, `panel` or `expanded`) and the room it has, so `width` is the room's width and a resize does not reload the view.",
  provides: [...FRAME_BUILTINS].filter((name) => !name.startsWith('@')),
  imports:
    "Bare specifiers resolve through the frame's import map (d3, @observablehq/plot, @observablehq/inputs, htl); any other module is imported by URL.",
  dataIn:
    '`data` beside `cells`, read by the cells as `data`; `saved` holds the state a saved view reopens with.',
  resultsOut:
    "The receipt reports each view's id, revision and stage, which cells displayed, failed or are pending, what each displayed cell shows, and the errors the page raised, once the view settles; `ui.view` inspect reads the same later with the reader's selection, which also arrives as context with their next message.",
  lifecycle: [
    { action: 'present', operation: PRESENT },
    { action: 'revise', operation: PRESENT },
    { action: 'inspect', operation: VIEW },
    { action: 'retain', operation: VIEW },
  ],
  requires: { executor: 'browser' },
  retains: [
    'selection',
    'brush extents and chosen records',
    'parameters the reader moved',
  ],
  sections: [
    ...observableSections,
    presentationSection(
      'A saved notebook is one runtime the host owns: the answer, a panel and the focused workspace each show its one frame, and the view that holds it tells it where it is shown, so its cells, their values and their inputs move with it and nothing reloads. `width` is the room the frame was given, and a cell that reads it runs again when the room changes. A cell that nominates itself for the stage takes the room when the host fills the surface, and the rest of the notebook stays below it.',
    ),
  ],
  examples: [
    present('A histogram with a bin-count input', histogramView),
    present('A scatter linked to a table of what the brush holds', linkedView),
    present('A rate the reader moves, and what follows from it', paramView),
  ],
}

// ── Libraries ───────────────────────────────────────────────────────────────

const plot: CapabilityRecord = {
  id: 'library:plot',
  kind: 'library',
  version: pinned('@observablehq/plot'),
  title: 'Observable Plot',
  summary:
    'Concise charts from marks and data: dots, lines, areas, bars, cells, ticks, rules, text and geographic shapes, with binning, grouping, stacking, faceting, tooltips and scales chosen from the data.',
  affordances: [
    'histogram',
    'bar chart',
    'line chart',
    'scatter plot',
    'area chart',
    'heatmap',
    'box plot',
    'small multiples',
    'faceting',
    'distribution',
    'binning',
    'grouping',
    'stacked bars',
    'regression line',
    'density',
    'tooltip',
    'choropleth map',
    'time series',
  ],
  related: [OBSERVABLE, 'library:d3'],
  import: 'Plot',
  formats: [OBSERVABLE],
  reference: 'https://observablehq.com/plot/api',
  examples: [present('Binned counts with a tooltip', histogramView)],
}

const d3: CapabilityRecord = {
  id: 'library:d3',
  kind: 'library',
  version: pinned('d3'),
  title: 'D3',
  summary:
    'The full d3 library: scales, axes, shapes, hierarchies, force simulations, geographic projections, color schemes, brushing, zooming, transitions, and parsing and formatting of numbers, dates and CSV.',
  affordances: [
    'custom visualization',
    'force-directed layout',
    'hierarchy layout',
    'treemap',
    'sunburst',
    'geographic projection',
    'zoom and pan',
    'brushing',
    'transitions',
    'color scale',
    'csv parsing',
    'date formatting',
    'statistics',
    'svg drawing',
  ],
  related: [OBSERVABLE, 'library:plot'],
  import: 'd3',
  formats: [OBSERVABLE],
  reference: 'https://d3js.org/api',
}

const inputs: CapabilityRecord = {
  id: 'library:inputs',
  kind: 'library',
  version: pinned('@observablehq/inputs'),
  title: 'Observable Inputs',
  summary:
    'Form controls a cell reads by value: range sliders, number and text fields, search, select menus, radios, checkboxes, toggles, buttons, date and color pickers, and a table whose selected rows are its value.',
  affordances: [
    'slider',
    'dropdown',
    'checkbox',
    'radio buttons',
    'toggle',
    'text field',
    'search box',
    'date picker',
    'color picker',
    'button',
    'selectable table',
    'form',
  ],
  related: [OBSERVABLE, 'component:views.param'],
  import: 'Inputs',
  formats: [OBSERVABLE],
  reference: 'https://observablehq.com/framework/inputs',
}

const htl: CapabilityRecord = {
  id: 'library:htl',
  kind: 'library',
  version: pinned('htl'),
  title: 'Hypertext Literal',
  summary:
    'Tagged templates that build DOM: `html` and `svg` interpolate values, elements and event handlers safely.',
  affordances: [
    'custom markup',
    'svg markup',
    'event handlers',
    'layout of cell output',
  ],
  related: [OBSERVABLE],
  import: 'htl',
  formats: [OBSERVABLE],
  reference: 'https://github.com/observablehq/htl',
}

const ASTRYX = APP_LIBRARIES['@theorem/ui']!.dependencies['@astryxdesign/core']!

const ui: CapabilityRecord = {
  id: 'library:@theorem/ui',
  kind: 'library',
  version: ASTRYX,
  title: 'Theorem UI',
  summary:
    "Astryx's controls in Theorem's theme for the part of an App or notebook cell where the person changes the subject. A slider, number field, switch, segmented control or selector is an input to one operation, not the interaction model; a Stage is the room the subject is drawn in, and a Dock keeps the few controls that are always there. One given `control` can be read and moved by the agent while the App runs. The frame is told where it is shown and the room it has (`theorem.presentation`: inline, panel or the expanded workspace), so size the picture from that room.",
  affordances: [
    'slider',
    'number input',
    'switch',
    'checkbox',
    'toggle button',
    'button',
    'segmented control',
    'dropdown',
    'text field',
    'investigate a claim',
    'change a condition in the subject',
    'keyboard alternative',
    'floating controls',
    'play and pause',
    'reset',
    'agent-operable controls',
    'theme tokens',
    'responsive layout',
    'fill workspace',
    'safe region',
    'host exclusion',
    'presentation',
    'follow-up edit keeps the session',
    'state handoff',
  ],
  related: ['format:html-app', OBSERVABLE, 'library:@theorem/annotate'],
  import: '@theorem/ui',
  formats: ['format:html-app', OBSERVABLE],
  reference: 'https://astryx.atmeta.com/components',
  sections: [
    {
      id: 'controls',
      title: 'Controls, and the agent reaching them',
      body: [
        'A control is an input to an operation on the subject the App is about, never the interaction model: what it changes is a value the model reads, and the Stage shows what followed from it. `format:html-app` section "explorable" carries that requirement, and `library:@theorem/sdk` the operations it takes.',
        '',
        "`Slider`, `NumberInput`, `Switch`, `CheckboxInput`, `ToggleButton`, `Button`, `SegmentedControl`, `Selector` and `TextInput` take Astryx's props unchanged (https://astryx.atmeta.com/components/<Name>).",
        '',
        'Each also takes `control`, a name. While the App runs, `app.control` lists its named controls with their values and ranges, sets one (a number is clamped to its range and step) or presses a button, and answers with the value read back.',
        '',
        'A control the kit does not have registers itself the same way: `useControl(name, { label, kind, read, set, invoke, min, max, step, options })` in React, or `theorem.controls.register(spec)`, which returns what unregisters it. `kind` is `number`, `boolean`, `choice`, `text` or `action`.',
      ].join('\n'),
    },
    {
      id: 'revisions',
      title: 'A follow-up edit, and what the App keeps',
      body: [
        "When a running App's source is changed, the new revision runs in a new frame, hidden until it is ready, and takes the old one's place. A change that fails to build or check leaves the old frame running as it was.",
        '',
        "The host carries the person's place in form fields on its own: the fields they changed (matched by `id`, else `name`, else position in the form), the focused field, its caret and scroll. Give each field a stable `id` or `name`. Password, file and hidden inputs are never read.",
        '',
        'Everything else starts again (canvas and game state, a camera, a score, a timeline, the open tab, anything in JavaScript variables) unless the App registers a state handoff. Register one in every App that holds such state, as it starts and before it reports ready:',
        '',
        '```ts',
        'window.theorem.handoff.registerExporter(() => ({',
        "  schema: 'bounce/1',",
        '  payload: { score, level, ball },',
        '}))',
        'window.theorem.handoff.registerAdopter((snapshot) => {',
        "  if (snapshot.schema !== 'bounce/1')",
        '    return { ok: false, reason: `Unknown state ${snapshot.schema}.` }',
        '  restore(snapshot.payload)',
        '  return { ok: true }',
        '})',
        '```',
        '',
        'Say when the new revision may take over. Add `<meta name="theorem:readiness" content="explicit">` to the document head, and call `window.theorem.readyForInteraction()` once the App has rendered and registered its handoff. Without the tag the host takes over shortly after the document loads, and waits about two seconds more for an adopter. With the tag, the call is required: until it comes, the old revision stays on screen. A 3D or procedural scene uses `content="scene"` and reports `stateRestored`, `subjectRendered` and `firstSubjectRendered` in that call.',
        '',
        'The exporter runs in the old frame just before the swap and returns JSON, or null when there is nothing to keep. The adopter runs in the new frame before it is shown; it may be async, and draws the restored state before it answers. `{ ok: false, reason }` keeps the old revision on screen. A snapshot with `required: true` also refuses a revision that registers no adopter. Keep the `schema` name from one revision to the next, and read an older one where you can.',
      ].join('\n'),
    },
    {
      id: 'stage',
      title: 'The Stage, and the Dock over it',
      body: [
        '`<Stage aspect="16 / 9" narrowAspect="1">` is the room the subject is drawn in: inline its height comes from that aspect, so a resize never changes what it is drawing; in `panel` and `expanded` it takes the rectangle the host allocates (`--theorem-available-width` and `--theorem-available-height`) with no aspect of its own. A canvas, video or image inside it fills it. The Stage fills the frame it is given, so reset your page\'s body margin and padding or the picture sits inset.',
        '',
        takesWholeStage('Stage'),
        '',
        "`<Dock panel={...}>` floats over the Stage: its children are the few controls that are always there (a primary action first), and Parameters opens `panel`. It is for the controls the person keeps coming back to, not every value the model accepts. `DockRow` spans the panel for presets or secondary actions. The Dock keeps clear of the host's overlays (the composer and host menu, sent as `exclusions`), of a region the App registers with `keepClear` (`@theorem/annotate`'s `<KeepClear>` component is the one that calls it for you), and of every note the layer places: a note registers its own place, so a note and a Dock keep clear of each other. It keeps the corner it took while that corner stays clear; a region that is not showing — a closed panel, a hidden note — is not in the way. When the stage is too short for a panel beside the picture, the panel opens as a sheet over it; the bar wraps rather than shrinking text.",
        '',
        '`<StageCanvas paint>` sizes its backing buffer to the stage and the device pixel ratio and draws in CSS pixels, so circles and data units stay uniform on a wide, square or narrow stage; it pauses while the frame is hidden. `useStageSize()` is the same measured box, dpr and exclusions for an App that drives its own loop.',
        '',
        '```tsx',
        "import { Button, Dock, Slider, Stage, mount } from '@theorem/ui'",
        '',
        "mount(document.getElementById('root')!, (",
        '  <Stage>',
        '    <canvas ref={draw} />',
        '    <Dock panel={<Slider label="Feed" value={feed} min={0.01} max={0.09} step={0.0001} control="feed" onChange={setFeed} />}>',
        "      <Button label={running ? 'Pause' : 'Play'} control=\"pause\" onClick={toggle} />",
        '    </Dock>',
        '  </Stage>',
        '))',
        '```',
      ].join('\n'),
    },
    {
      id: 'notebook',
      title: 'In a notebook cell',
      body: [
        "A cell imports it as any module: `const ui = await import('@theorem/ui')`. `ui.mount(element, node)` renders React into an element in Theorem's theme and returns what unmounts it; pass that to `invalidation` so a re-run leaves nothing registered. As a view, the element's `value` is what other cells read:",
        '',
        '```js',
        "const ui = await import('@theorem/ui')",
        "const { createElement: h, useState } = await import('react')",
        "const root = Object.assign(document.createElement('div'), { value: 3 })",
        'function K() {',
        '  const [k, setK] = useState(3)',
        "  const moved = (v) => { setK(v); root.value = v; root.dispatchEvent(new Event('input')) }",
        "  return h(ui.Slider, { label: 'k', value: k, min: 0, max: 10, control: 'k', onChange: moved })",
        '}',
        'invalidation.then(ui.mount(root, h(K)))',
        'const k = view(root)',
        '```',
      ].join('\n'),
    },
    presentationSection(
      'The frame an App runs in is told where it is shown and the room it has, by `theorem.presentation` and in CSS.',
    ),
  ],
}

// ── Theorem's own libraries ─────────────────────────────────────────────────

const annotate: CapabilityRecord = {
  id: 'library:@theorem/annotate',
  kind: 'library',
  version: '1',
  title: 'Theorem annotations',
  summary:
    "Notes, callouts and labels on what a scene draws: a store of anchors the picture writes each frame (where each part is on screen), an annotation layer that places every note beside its subject and keeps it off the floating controls it must not cover, and glass surfaces for the furniture over a picture. The vocabulary of a label and a note over a scene, placed by the App and not by the reader's pointer.",
  affordances: [
    'callout',
    'note on a scene',
    'annotation layer',
    'anchor',
    'anchor store',
    'where a part is on screen',
    'label on a picture',
    'floating controls',
    'leader line',
    'subject outline',
    'pinned note',
    'drag a note',
    'keep clear of controls',
    'safe region',
    'exclusion',
    'automatic placement',
    'glass panel',
    'refraction',
    'presentation',
  ],
  related: ['library:@theorem/ui', 'format:html-app', OBSERVABLE],
  import: '@theorem/annotate',
  formats: ['format:html-app', OBSERVABLE],
  sections: [
    {
      id: 'anchors',
      title: 'Anchors: where the picture says things are',
      body: [
        "`anchorStore()` is a small store the renderer writes each frame: `set(id, anchor)` with an `Anchor` of `{ box, visible, occluded? }`, then `commit()` once the frame is drawn. `get(id)` and `subscribe(listener)` are what reads it. A `Box` is `{ x, y, width, height }` in CSS pixels from the layer's top left, so a renderer projects each part into the layer once and nothing reads the page per frame; `boxAround(points)` is the smallest box holding them.",
        '',
        "`useAnchor(anchors, id, select)` re-reads after each commit (React's `useSyncExternalStore`) and returns what `select` makes of the anchor, for a component that changes with its subject; a note itself is moved by the layer without a render.",
      ].join('\n'),
    },
    {
      id: 'notes',
      title: 'Notes, labels and the layer',
      body: [
        '`<AnnotationLayer anchors={anchors}>` covers its positioned parent: an SVG for subjects and leaders and a plane for the notes, with pointer events passing through except on the notes themselves. `<Annotation anchor="plate" subject connector attach placements gap padding priority pinned offset onPlace yields>` draws into that layer wherever the App writes it, and puts its children in a slot the layer moves.',
        '',
        "`subject` marks what the note is about: `'none'`, `'point'`, `'circle'`, `'rect'`, `'bracket'`, or a function from the box to path data. `connector` joins note to subject: `'none'`, `'line'`, `'elbow'`, `'curve'`, `'leader'` (out from the subject's corner at 45 degrees, one elbow, then level into the note), or a function of its two ends. `attach` is how far below the note's top a leader enters it, or `'bottom'` along a label's rule.",
        '',
        "`pinned` keeps a note shown when its subject leaves the view, at the nearest edge, and makes it draggable by any element marked `data-drag-handle`; `onPlace` reports where the person left it, as its top left from the subject's centre, which `offset` reopens it at. `yields` hides a note rather than cover a reserved control — the Dock's bar and panel among them — or a note of higher `priority`: for labels whose subjects crowd.",
        '',
        "`<Label name values emphasis surface detail>` is the resting tier: a name, the values that matter now, `emphasis` `'quiet'`, `'normal'` or `'strong'`, `surface` `'bare'` (text over the scene with a rule a leader runs into) or `'box'`, and `detail` for hover and focus. `<Note title detail showDetail pinned onPinnedChange onClose expanded onExpandedChange>` is Astryx's card with a title and any controls the App writes; it is nonmodal, focus moves into it only when the person puts it there, and `onClose` gives it a close button and Escape.",
        '',
        "`<KeepClear>` wraps any control that sits over the scene, and no note is placed over it; a `<Dock>` needs no wrapper, since it registers its own bar and panel. `keepClearRegions()` and `onKeepClearChange()` (from `@theorem/ui`) are what a floating control reads to keep off what the frame holds; a region that is disconnected, hidden or inert is left out. `Theme` is re-exported from `@theorem/ui`, so a scene's furniture and its controls share one theme.",
        '',
        takesWholeStage('AnnotationLayer'),
        '',
        '```tsx',
        "import { Annotation, AnnotationLayer, KeepClear, Note, anchorStore } from '@theorem/annotate'",
        '',
        'const anchors = anchorStore()',
        "// each frame, after drawing: anchors.set('plate', { box, visible: true }); anchors.commit()",
        '',
        '<AnnotationLayer anchors={anchors}>',
        '  <KeepClear>{legend}</KeepClear>',
        '  <Annotation anchor="plate" subject="bracket" connector="leader" placements={[\'right-start\', \'right\']}>',
        '    <Note title="Plate 3" detail="Warmest at the edge">{controls}</Note>',
        '  </Annotation>',
        '</AnnotationLayer>',
        '```',
      ].join('\n'),
    },
    {
      id: 'placement',
      title: 'Choosing where a note goes',
      body: [
        "Each note's candidates come from Floating UI's core (`@floating-ui/core`: its placement, the gap, shift back into the layer, hide when the subject leaves it), and `choose(candidates, options)` takes the cheapest: overlap with the subject outweighs overlap with the controls and other notes, leaving the layer costs, and a longer leader costs a little. The side chosen last frame has a small head start, so a note does not flicker between two near-equal sides; among near-ties the order the caller lists wins, which is `PLACEMENTS` (`right`, `left`, `top`, `bottom` and their `-start` and `-end`) or, for a leader, `LEADER_PLACEMENTS` (off a corner first).",
        '',
        'An App that places its own furniture uses the same pieces: `choose`, `cost`, `overlap` and `nearest` over `Placement`, `Candidate` and `PlaceOptions`; and, from the same library, `subjectPath`, `connectorPath`, `connectorEnds`, `leaderEnds` and `attachOffset` with `LEADER_RUN`, over the `Subject`, `Connector`, `Attach` and `Point` types.',
      ].join('\n'),
    },
    {
      id: 'glass',
      title: 'Glass',
      body: [
        "`<Glass />` inside a surface makes that surface glass: liquidGL refracts what is behind it in WebGPU or WebGL, and in CSS `backdrop-filter` where neither runs. Its pane is empty and the surface's content stays live DOM, so a note's buttons and composer work through it. `GLASS` is the default look: `veil` (how much of the surface colour lies over the glass), `frost`, `refraction`, `bevelDepth`, `bevelWidth`, `aberration` and `specular`. `GlassScope snapshot={element} options` says what is refracted, mirroring a canvas under it into a video so the glass follows the scene as it redraws, and `GLASS_Z` is the stacking its canvas takes under the chrome.",
      ].join('\n'),
    },
    {
      id: 'claims',
      title: 'A note that states something about a state',
      body: [
        "A note is about a SUBJECT, not about where the subject is drawn: `@theorem/runtime`'s `SubjectRef` — an object by durable identity and definition (`Construction.subject(id)`), or one moment of a run — and `subjectAnchor(subject)` is the anchor it is placed at (`object:<id>`, or `moment:<run>#<step>`). A camera move, a reorder or a host overlay rewrites where it is and never what it means; a deleted identity never resolves to whatever was drawn in its place.",
        '',
        'A note that states something about a state names the exact moment it read: `evidence` is an `ObservationRef` (run, step, run time) with the state that moment showed, as canonical JSON. `evaluateClaim(binding, scene)` answers what it says now — `current` while the subject shows the state it read, `updated` when it re-read the state through the `derivation` the author declared (`deriveOf(name, version, read)`, reading the state as the codec wrote it), `historical` when it declared none, `invalid` when the `assumption` under its words (`assumptionOf(statement, holds)`) stopped holding, `unresolved` when nothing in the scene is that subject. `bindingProblems(binding)` is the first rule a binding breaks: a claim that reads a value must name the moment it read it.',
        '',
        "The words a person wrote are never rewritten: `<Claim prose verdict>` renders `prose` byte for byte and puts what the derivation read, and why it is no longer current, in their own lines. A label, a note, a highlight and a brace of one subject may all carry the same binding. A claim's derivation and assumption are code (declared where the note is written and named by version), not data a package carries.",
        '',
        '```tsx',
        "import { Claim, deriveOf, evaluateClaim, stateOf } from '@theorem/annotate'",
        '',
        'const binding = {',
        "  subject: construction.subject('mass/a')!,",
        '  evidence: { observation: receipt.at, state: stateOf(subject) },',
        "  derivation: deriveOf('position.x', '1', (state) => (state as { position: { x: number } }).position.x),",
        '}',
        '<Claim',
        '  prose="It is right of the origin because the last step overshot."',
        '  verdict={evaluateClaim(binding, construction)}',
        '  connector="leader"',
        '/>',
        '```',
      ].join('\n'),
    },
    presentationSection(
      'The frame a scene runs in is told where it is shown and the room it has; its notes and floating controls belong inside that room, clear of what the host lays over it and of each other.',
    ),
  ],
}

const sdk: CapabilityRecord = {
  id: 'library:@theorem/sdk',
  kind: 'library',
  version: '1',
  title: 'Theorem artifact SDK',
  summary:
    "The authoring layer for an artifact's objects and the acts on them: durable identities, state as a codec writes it, the one validated path every input reaches, gestures, ports and connections, the accessible model, runs a person steers, who has the wheel, measurement and comparison, artifact analysis and the adapter contract. It is what lets an artifact be investigated rather than operated: what the person acts on is an object, the change is an operation with an outcome, and what follows is a reading with its moment or two runs side by side. Durable records are runs, states and packages.",
  affordances: [
    'continue an artifact',
    'extend a saved artifact',
    'add an object',
    'move an object',
    'duplicate an object',
    'delete an object',
    'extract a definition',
    'undo an edit',
    'state codec',
    'migrate state',
    'save a construction',
    'reopen a construction',
    'construction revision',
    'gesture',
    'drag an object',
    'keyboard operation',
    'port',
    'connection',
    'single writer',
    'accessible scene',
    'discovery',
    'steer a run',
    'take control',
    'execution adapter',
    'renderer adapter',
    'couple motion and measurement',
    'analyse artifact state',
    'agent operation',
    'investigate a claim',
    'measure a run',
    'compare two runs',
    'annotate an object or a moment',
  ],
  related: [
    'library:@theorem/scenery',
    'library:@theorem/runtime',
    'library:@theorem/annotate',
    'library:@theorem/rapier',
    'library:@theorem/three',
    'library:@theorem/phaser',
    OBSERVABLE,
    'format:html-app',
  ],
  import: '@theorem/sdk',
  formats: ['format:html-app', OBSERVABLE],
  sections: [
    {
      id: 'investigate',
      title: 'An artifact the person can investigate',
      body: [
        'Give the person a way to investigate the claim the explanation makes. Settle the question, the representation that makes its relationship visible, what the person changes in the subject and the consequence that follows from it traced through the model, and the words that tie that consequence to the claim — before you choose a control or a layout. A control is an input to an operation on the subject, never the interaction model: moving a panel changes the page, not the thing it is about. Where the question is served better by a composition that asks nothing of the person, write that.',
        '',
        'One part carries each decision, and the sections below carry the detail. **Selection and manipulation:** `attachDrag`, `attachNudge` and a typed or stepped value reach one operation on one target, and `entry` says which reached it. **Undo:** one completed act is one undo entry, and going back is a new revision naming the value it returned to, not a rewind. **Annotations:** an anchor names an object, a moment of a run, a saved result or a source revision, and a selection the place inside it — a part, a row, an interval, the wire between two parts (`@theorem/annotate`). **Probes:** an instrument reads one moment of one run and declares its unit and its assumption (`measure`). **Comparisons:** each side keeps the construction revision and the runs it came from (`compare`). **Lifecycle:** a pointer, the keyboard and an agent reach the same operation and an interruption outlives the gesture (`SharedControl`). **Persistence:** the runs, observations and readings are what a save keeps (`durable`, `package`).',
        '',
        'The feedback layer answers what a person sees while they act: `grabbable` (the phase an object is in as it is taken in hand), `connection` (the points a relationship could join, and every reason one cannot), `measure` (a reading with its moment), `compare` (two outcomes kept side by side) and `edit` (what an edit will change before it is made, and the words its undo is said in).',
      ].join('\n'),
    },
    {
      id: 'objects',
      title: 'What an object is',
      body: [
        'A `ComponentDefinition` is an id and a version, the state codec that writes and reads its state, the operations it offers, its ports and its dependency closure. An `ObjectInstance` is a durable id assigned once, the definition ref and version it was made from, the state slot its domain state belongs to, its revision and its state. `Construction` holds the scene: `instantiate`, `object(id)`, `objects()`, `state(id)`, `subject(id)` (identity, definition and revision with the state it showed), and a revision that every accepted edit advances.',
        '',
        "`revision` is the construction log's own time: an observation is written at each edit boundary, never per rendered frame. `resolve(id)` answers a held object, a `deleted` tombstone (an identity is never reused), or `unknown` — a deleted id never comes back as a different object. A state is only ever what a codec makes of it: `readState(stored, codec)` refuses what the codec cannot read and `writeState` writes it.",
      ].join('\n'),
    },
    {
      id: 'operations',
      title: 'The one path every act takes',
      body: [
        "A `SemanticOperation` is an operation on the artifact's own registry (`Operations.define`), so exact-key reuse, receipts, result references and discovery are that owner's. `construction.dispatch(name, { target, args, expectedRevision, entry })` validates — the target exists and is the definition the operation names, the operation is declared, the expected revision is the one held, preconditions hold — and then invokes it. Every call ends in one explicit `outcome`: `accepted`, `rejected`, `cancelled` or `superseded`, with a `Receipt` and, when refused, one `Reason` code. A repeated request is the same edit while nothing else changed the target (`deduped`); pointer, touch, keyboard, precision entry and an agent all arrive here.",
        '',
        "`effect` decides what happens to an edit, and nothing branches on an operation name: `presentation` changes the view (session only, never undoable), `construction` changes the scene (one undo entry per completed act or drag, written to the construction log), `intervention` changes a run (its ordered input samples are kept; undo-edit is not seek-run), `observation` changes history (a stored result). `checkPreconditions`, `refuse(code, message)` and `Refused` are the refusal vocabulary; `discoverOperations(construction)` lists what the scene offers, as '/api' and `/mcp` would find it.",
      ].join('\n'),
    },
    {
      id: 'acts',
      title: 'Creating, duplicating, deleting, extracting',
      body: [
        'The four construction acts are operations like any other (`defineConstructionOperations`, names `construction.create`, `construction.duplicate`, `construction.delete`, `construction.extract`). A create assigns an identity and refuses one already taken; a duplicate makes an independent instance that carries what it can and declares the rest; a delete leaves a tombstone and takes every relationship that named it with it; an extract saves a selection as a definition with its dependency closure and every relationship that crossed its boundary, derived from its members and never from a second copy of their code.',
      ].join('\n'),
    },
    {
      id: 'gestures',
      title: 'Gestures and input',
      body: [
        '`beginGesture` opens a transaction: `update` samples, `commit` ends it as one construction edit (one undo entry, one saved observation, the preview never written), `cancel` ends it without an edit — but an intervention cannot erase physical input that was applied, so its ordered samples are kept. `attachDrag({ surface, operation, target, ... })` binds a pointer on a canvas (capture, screen→model conversion, termination on Escape, focus loss or the surface going) and `attachNudge` binds the arrow keys, one operation per key, to the same validated path.',
      ].join('\n'),
    },
    {
      id: 'durable',
      title: 'Saving and reopening',
      body: [
        "A save is a run: `constructionRun({ artifact })` names the construction log (`x-construction`), and `snapshotOf(construction, artifact)` is the scene at one revision in each object's codec state. `DurableConstruction({ construction, store, artifact, resume })` writes at each edit boundary through the App bridge's artifact store (idempotent acknowledgement) and answers `committed`, `pending` or `failed` — a failed write names the last good revision and asks to be retried, never claiming success. `reopenConstruction` reads the newest acknowledged observation, checks it against its own digest, and reads every object through its codec, refusing the whole open when any state cannot be read; `prepare`/`applyPrepared` carry an edit made against an older revision with its conflict named (TR-08).",
      ].join('\n'),
    },
    {
      id: 'ports',
      title: 'Ports and connections',
      body: [
        'A `PortDescriptor` says direction, `value` or `event`, coordinate frame, sampling, shape and scalar contract, and its single writer. `connectionVerdict` and `writerConflicts` name every disagreement at once and refuse a second writer of one quantity; `compositionVerdict` checks a cross-artifact plan (modes, conversions, zero-delay cycles). Visual containment, physical constraint and signal connection are three separate graphs over the same object refs, never one tree.',
      ].join('\n'),
    },
    {
      id: 'accessibility',
      title: 'The accessible model',
      body: [
        '`projectSemantics` derives a node per object from the scene, its codecs, its graphs and its registry: identity, `domId` from the identity (never the order), revision, role, label, the sentence its state is spoken as, relationships, operations and focus target. `perform` is `dispatch` with the keyboard as its entry; `announcements(was, now)` says one line per object whose words changed; `focusAfterLoss` walks to the container that survives.',
      ].join('\n'),
    },
    {
      id: 'run',
      title: 'Watching and steering a run',
      body: [
        'A run is an `ExecutionAdapter`\u2019s world sampled into the artifact store. `RunCoordinator({ adapter, model, open })` is the vocabulary over it: `steps` is the newest observation\u2019s own `time`, in the run\u2019s own domain, so drawing the run never moves it, and `step(count)` is the only thing that advances it. `stop(at)` advances to exactly that count and refuses one already behind; `apply(object, input)` is an intervention kept in the run; `restart()` puts the world back where it was bound; `latest()` and `observations()` read.',
        '',
        '`seek(at, { change, branch })` is a fork, never a rewind: `forkRun` records a run whose `parent` names the run and the moment, the branch resumes in a world of its own from that moment\u2019s `Checkpoint` (or by replaying the run\u2019s recorded inputs), and the world it forked from keeps every moment it recorded. A branch that does not show the same index, time and state digest is refused. `supported()` says what the provider keeps (`step`, `input`, `restart`, `checkpoint`, `seek`, `replay`) before a caller asks for it.',
      ].join('\n'),
    },
    {
      id: 'control',
      title: 'Who has the wheel',
      body: [
        '`SharedControl({ construction })` hands out one hold per subject. `take(subject, { holder })` is a person putting a hand on it or an agent claiming it for a sequence: a person\u2019s hold outranks an agent\u2019s and takes it over, an agent asking while a person holds is refused, and taking it again is the same hold. `end(lease, end)` is how a hold finishes, `holding(subject)` reads it, and a hold taken for a window lapses at the host\u2019s own clock count (`now`), never one of the layer\u2019s.',
        '',
        'An interruption outlives the gesture that made it and a disconnect: `interrupted(subject)` still answers, and an agent goes on only through `resume(subject)`. An agent\u2019s step is `step({ operation, request })` \u2014 the entry is set to `agent` here, whatever a caller wrote \u2014 and a step that paused on a person\u2019s hold, or that read an older revision, is refused by `dispatch`\u2019s `expectedRevision` rather than written over. `ask(subject)` and `select(subject)` read and hold nothing.',
      ].join('\n'),
    },
    {
      id: 'coupling',
      title: 'Motion and measurement, coupled',
      body: [
        '`Coupling({ plan, world, stepper, run, science, instrument, read, analyse })` drives one cross-artifact composition at its declared boundaries. `boundaryCounts(plan, run)` is how many of the run\u2019s own counts make one boundary, refused rather than rounded when it is not a whole number; `step(model)` advances the run by them, reads each source port the sample holds, writes the reading into the instrument, submits the analysis about it, and answers the `Boundary`. It refuses a run something else advanced, because one boundary would otherwise be stepped twice.',
        '',
        '`CoupledStepper` is the run\u2019s own stepper (`steps`, `step`, `latest`) structurally, so a coupling cannot become a second run clock. A completed analysis reaches the instrument only when it succeeded, its boundary is not older than the one already applied, and its binding still names what the model shows; either way it is retained under its boundary (`readings()`), so a late or superseded result is kept and changes nothing.',
      ].join('\n'),
    },
    {
      id: 'adapters',
      title: 'A running world and a drawn one are projections',
      body: [
        '`ExecutionAdapter` owns a simulation and nothing durable: it advances by its own counts to a `Sample`, records the inputs applied inside the run (`intervene`), `reset`s, samples, and captures a coherent `Checkpoint` \u2014 its own bytes named against a construction revision, a run moment and a digest (`AdapterCheckpoint` adds the revision the scene was read at and what its time counts). `commit(model, object)` is how a run\u2019s state becomes the model\u2019s, through `dispatch`; `dispose` stops everything it started.',
        '',
        '`RendererAdapter` draws the model (`mount`, `resize` keeping the scene, `present`, `drawn`, `pick`, `dispose`) and reads it through `ModelView` \u2014 a projection with no `dispatch`, no `preview`, no `undo` \u2014 so a renderer cannot set a state even by accident. `keeps(engine, capability)` and `requireCapability` are capability honesty: a method whose capability the adapter does not claim is refused, naming what it keeps, and `AdapterLimits` says what a static export cannot carry. `objectAnchor(id)` is `object:<id>` in every renderer: identity, never draw order. The engine and render libraries behind these interfaces are not part of an App build; an App brings the one it chose.',
      ].join('\n'),
    },
    {
      id: 'science',
      title: 'Analysing artifact state',
      body: [
        '`Science({ compute, browser })` submits an `AnalysisRequest` about one object at the revision it was read at, in the run and moment it was read in: `bindingOf(view, { object, run, at })` answers the `ScienceBinding`, its inputs and their digest, so a result that arrives after the model moved on belongs to what it was asked about. It runs on `compute` (theorem-compute\u2019s job interface) or in the page\u2019s own Python \u2014 `submit`, `state`, `cancel`, `receipt`, `output` \u2014 and an analysis is submitted at a declared boundary, never per frame.',
        '',
        'An `AnalysisReceipt` keeps the binding, the environment identity the receipt itself pinned (`lock_digest`, interpreter), every output by reference, and the recipe that reproduces the value. `SCIENCE_LIMITS` (`ScienceLimits`) says what each target really keeps \u2014 durability, what a cancellation costs, what an interruption leaves \u2014 and `stillBinds(binding, view)` is the guard a late result is applied behind. `reopenAnalysis(receipt, compute)` reads a stored result and its outputs back by reference and refuses a host whose environment moved. Nothing here writes the model: a reading is applied through `Construction.dispatch`. The package reader is the host\u2019s, not this surface\u2019s.',
      ].join('\n'),
    },
    {
      id: 'package',
      title: 'A saved artifact is a package',
      body: [
        'An artifact leaves the page as a `theorem.artifact-package/1` directory: `theorem-package.json` (artifact, source revision, entry module, declared runtimes, assets, fixtures, provenance, integrity of every file), `definitions.json` (each component with its codec, operations and ports, and the discovery of those operations), `state/construction.json` (the scene at its revision, its three relationship graphs kept distinct, how it can be recovered), `runs.json` (the runs it holds, each observation with the state it showed), the source modules, a continuation guide and the validation fixtures.',
        '',
        "Import validates the envelope, the paths, the sizes, the checksums and the schema BEFORE any authored code runs, and refuses a package an older reader cannot understand rather than half-reading it; a state any object's codec cannot read refuses the whole open. What a package carries is runs, states and code — never a conversation, a session or a credential.",
      ].join('\n'),
    },
    {
      id: 'continuation',
      title: 'What a continuation must keep true',
      body: [
        'An extension keeps the artifact reopenable by four rules, and they are the ones a saved package states:',
        '',
        '- every object state is written and read by the codec its definition names (`codec.name@version`), with a declared migration when that version changes;',
        '- the artifact runs on the runtimes the package names, at the versions it pins (`@theorem/sdk@1`, `@theorem/runtime@1`);',
        "- an operation an extension adds is registered on the artifact's own `Operations` and named in the definition's `operations`, so discovery and the one validated path find it;",
        '- state changes only through `dispatch` at the revision the caller read (`expectedRevision`), so the construction log and every result reference stay coherent.',
        '',
        "A package also carries a continuation guide; the SDK's entry point is the stable surface an extension imports (`@theorem/sdk`), and nothing in it requires the original page, conversation or session.",
      ].join('\n'),
    },
  ],
}

const runtimeReferences: CapabilityRecord = {
  id: 'library:@theorem/runtime',
  kind: 'library',
  version: ARTIFACT_RUNTIME_SCHEMA,
  title: 'Theorem runtime references',
  summary:
    "The references a durable artifact's surfaces agree on: what is shown and what a question is about (a source revision, a result with how it came to be, or one moment of a run, with a selection the artifact interprets), the operations it can be asked to perform, with whether a kept result can be reused for this invocation and what changed if not, and the criteria and evaluation receipts a candidate is judged by. Exact signal values, canonical JSON and SHA-256 digests sit under all of it.",
  affordances: [
    'durable artifact',
    'context binding',
    'what a question is about',
    'source revision reference',
    'result reference',
    'run moment reference',
    'selection inside a subject',
    'operation descriptor',
    'discoverable operations',
    'results by exact key',
    'reuse verdict',
    'recovery',
    'criterion',
    'evaluation receipt',
    'compare evaluations',
    'canonical JSON',
    'sha256 digest',
    'exact integer text',
    'bits and signal values',
    'observation and checkpoint',
  ],
  related: ['format:html-app', OBSERVABLE],
  import: '@theorem/runtime',
  formats: ['format:html-app', OBSERVABLE],
  sections: [
    {
      id: 'context',
      title: 'What is shown, and what a question is about',
      body: [
        '`ContextBinding` is what is on screen, bound together: `{ schema, presentation: { source, build? }, subject?, selection?, mapping?, latest? }`. `presentation` here is the revision actually rendered — a source and a build, which may be older than the latest source when a newer revision failed — and not where the frame is shown, which is `theorem.presentation`; `subject` is what it shows, `selection` is where inside it, `mapping` is how the presentation reads its subject, and `latest` says why the newest source is not the one on screen.',
        '',
        "`SubjectRef` is `{kind: 'source', source}`, `{kind: 'result', result}` or `{kind: 'moment', observation, run?}`. `ArtifactSourceRef` is a document revision (`documentId`, `position`, `contentDigest`) or a repository commit (`repository`, `commit`, `path?`), immutable once named. `ResultRef` is one output by the digest of its bytes, with how it came to be: `computed` from a source, a build and inputs, or `captured` from somewhere else with what is not known listed. `RunRef`, `ObservationRef` and `CheckpointRef` are the run, one exact moment of it, and a saved state to resume from, for an artifact that executes over time.",
        '',
        '`ContextSession` holds the binding: `set`, `focus(subject, selection?)`, `select`, `capture()` (a copy taken when a question is made, so a later selection, build or newer data never changes what it was about) and `subscribe`. `readContextBinding`, `readSubjectRef`, `readResultRef`, `readSelectionRef`, `readSourceRef` and `readObservationRef` read JSON and refuse anything that is not theirs; `sameSubject` and `subjectLabel` compare and name them. `ENTITY_SELECTOR` is the schema a host uses for a `[data-entity-id]` it saw clicked when the App names no selection of its own.',
      ].join('\n'),
    },
    {
      id: 'operations',
      title: 'Operations, and whether a kept result stands',
      body: [
        '`new Operations({ source, build })` is what an artifact defines and the results it has made: `define(operation)`, `list()` and `describe(name)` for descriptors, `key(name, input)` for the exact key a result is kept under, and `invoke(name, input)`, which answers an `Invocation` — `{ output, result, reused }`, a kept result instead of a run when the operation is `deterministic`.',
        '',
        'An `OperationDescriptor` is `{ name, version, summary, input, output, representation?, reproducibility, recovery, examples?, dependencies?, source?, implementation? }`. `recovery` says how its results can be had again: `rerun`, `input-replay`, `checkpoint-restore`, `reopen`, or an `x-` one an adapter defines. `implementation` is the digest of what its results actually depend on, so a presentation-only revision keeps them and a change to the code is a miss.',
        '',
        "`explain(name, input, previous)` answers a `ReuseVerdict` — `{ reusable: true }`, or `{ reusable: false, changed }` with the `ReuseChange`s (`operation`, `version`, `implementation`, `input`, `source`, `build`) — read from the result's own provenance, so it holds after the App that made it is gone. `adopt` keeps a stored result once that verdict says it stands for this invocation.",
      ].join('\n'),
    },
    {
      id: 'evaluation',
      title: 'Criteria and evaluation receipts',
      body: [
        '`criterion({ name, version, establishes, doesNotEstablish, assumptions, cases, revises? })` answers a `Criterion` whose id is the digest of everything it fixes, so a criterion with another expected value is another criterion; `criterionIdHolds` checks one read back, and a revision names the criterion it revises and why.',
        '',
        "`evaluate(criterion, candidate, evaluator, run)` runs every case and keeps what happened as an `EvaluationReceipt`: each `CaseOutcome` is `pass`, `fail` or `error`, and `establishes` is the criterion's only when every case passed, with `notEstablished` carried either way. `matches(actual, expected, tolerance)` is the comparison, with `absolute` and `relative` `Tolerance`. `evaluationResult(receipt)` turns a receipt into a `ResultRef` (representation `EVALUATION_REPRESENTATION`), so an evaluation is kept and resolved like any other result; `compareEvaluations(before, after, revision?)` answers what an evaluation fixed, broke or left unchanged, and refuses to compare two receipts judged against different criteria.",
      ].join('\n'),
    },
    {
      id: 'exactness',
      title: 'Exact values, digests and kept observations',
      body: [
        'Every count, index and time is decimal integer text, never a JavaScript number, so a 64-bit counter or a hardware cycle past 2^53 crosses JSON exactly: `integerText`, `integerOf`, `isIntegerText`, `bitsOf`, `bitsValue`, `unresolvedBits`, `signalValue` and `signalText` over `SignalValue` (`bits` as hex with unknown and high-Z masks, `integer`, `real`, `text`, `bool`).',
        '',
        '`canonicalJson` (`CANONICAL_JSON`, keys sorted, no whitespace), `digestBytes`, `digestOf` and `isDigest` are how equal states have equal digests; `sha256:` digests are of canonical JSON or of the bytes they name. `SessionObservations` keeps observations for the session only, and `resolve` answers `available` with the value and its lifetime, or `unavailable` with the reason (`not-kept`, `evicted`, `digest-mismatch`, `identity-mismatch`): a dropped moment never resolves as the latest state instead.',
      ].join('\n'),
    },
  ],
}

// ── Theorem's views helpers ─────────────────────────────────────────────────

const accessor = { description: 'A field name, or a function of (row, index).' }
const select = ['select']
const viewProps = (
  properties: Record<string, unknown>,
  required: Array<string> = [],
) => ({
  type: 'object',
  properties: {
    ...properties,
    key: { type: 'string', description: 'The name its state is saved under.' },
    height: { type: 'number' },
  },
  ...(required.length && { required }),
})

const viewsComponents: Array<CapabilityRecord> = [
  {
    id: 'component:views.linked',
    kind: 'component',
    version: '1',
    title: 'Linked scatter and table',
    summary:
      "A Plot of records with a brush, linked to a table of what the brush holds: `views.linked(rows, {x, y, id, fill, label, mark})`. The brushed records become context for the reader's next message.",
    affordances: [
      'brush selection',
      'linked table',
      'scatter plot',
      'compare records',
      'select records',
      'outliers',
    ],
    related: [OBSERVABLE, 'library:plot'],
    formats: [OBSERVABLE],
    props: viewProps(
      {
        x: accessor,
        y: accessor,
        id: accessor,
        label: accessor,
        fill: accessor,
        r: { description: 'Radius: a number or an accessor.' },
        columns: { type: 'array', items: { type: 'string' } },
        noun: {
          type: 'string',
          description: 'What a record is called, in the caption.',
        },
        mark: { enum: ['dot', 'line'] },
      },
      ['x', 'y'],
    ),
    events: select,
    implemented: true,
    retains: ['brush extent', 'selected records'],
    examples: [present('Listings by area and price', linkedView)],
  },
  {
    id: 'component:views.graph',
    kind: 'component',
    version: '1',
    title: 'Force-directed graph',
    summary:
      "Nodes and links laid out by force: `views.graph({nodes, links}, {id, label, group})`, where a link's `source` and `target` name node ids. Choosing a node selects it with its neighbours.",
    affordances: [
      'network graph',
      'relationships between entities',
      'dependencies',
      'neighbours',
      'clusters',
      'node link diagram',
    ],
    related: [OBSERVABLE, 'library:d3', 'component:Graph'],
    formats: [OBSERVABLE],
    props: viewProps({
      id: { type: 'string' },
      label: { type: 'string' },
      group: { type: 'string' },
    }),
    events: select,
    implemented: true,
    retains: ['chosen node'],
    examples: [present('Services and what they call', graphView)],
  },
  {
    id: 'component:views.tree',
    kind: 'component',
    version: '1',
    title: 'Zoomable hierarchy',
    summary:
      'A hierarchy as a zoomable icicle: `views.tree(root, {name, children, value})`. Leaves are sized by `value`; choosing a cell zooms to it and selects it.',
    affordances: [
      'hierarchy',
      'breakdown',
      'part of a whole',
      'drill down',
      'icicle',
      'budget breakdown',
      'file sizes',
    ],
    related: [OBSERVABLE, 'library:d3'],
    formats: [OBSERVABLE],
    props: viewProps({
      name: { type: 'string' },
      children: { type: 'string' },
      value: { type: 'string' },
    }),
    events: select,
    implemented: true,
    retains: ['zoomed cell'],
    examples: [present('A budget, by line', treeView)],
  },
  {
    id: 'component:views.timeline',
    kind: 'component',
    version: '1',
    title: 'Timeline with a brush',
    summary:
      'Events on lanes in time order: `views.timeline(events, {start, end, lane, label, id})`. Brushing along time selects the events the range overlaps.',
    affordances: [
      'timeline',
      'schedule',
      'gantt',
      'events over time',
      'select a time range',
      'lanes',
    ],
    related: [OBSERVABLE, 'component:Timeline'],
    formats: [OBSERVABLE],
    props: viewProps({
      start: { type: 'string' },
      end: { type: 'string' },
      lane: { type: 'string' },
      label: { type: 'string' },
      id: { type: 'string' },
    }),
    events: select,
    implemented: true,
    retains: ['brushed range'],
    examples: [present('A release plan by team', timelineView)],
  },
  {
    id: 'component:views.param',
    kind: 'component',
    version: '1',
    title: 'Parameter the reply assumed',
    summary:
      'Wraps an input the prose was written for: `view(views.param(Inputs.range(...), name))`. When the reader moves it off the value the reply assumed, the view says so, and its value travels with their next message.',
    affordances: [
      'what-if parameter',
      'assumption the reader can change',
      'sensitivity',
      'slider',
    ],
    related: [OBSERVABLE, 'library:inputs'],
    formats: [OBSERVABLE],
    props: {
      type: 'object',
      properties: {
        input: { description: 'An Inputs element.' },
        name: { type: 'string' },
      },
      required: ['input'],
    },
    events: ['input'],
    implemented: true,
    retains: ['value'],
    examples: [present('A loan rate the reader moves', paramView)],
  },
]

// ── The composed-interface vocabulary ───────────────────────────────────────

/**
 * The A2UI basic-catalog names @assistant-ui/generative-ui's converter maps
 * onto the vocabulary, by the vocabulary name they become.
 */
const A2UI_NAMES: Record<string, Array<string>> = {
  Text: ['Text'],
  Image: ['Image'],
  Icon: ['Icon'],
  Row: ['Row', 'List (horizontal)'],
  Col: ['Column'],
  ListView: ['List'],
  Card: ['Card'],
  Divider: ['Divider'],
  Button: ['Button'],
  Input: ['TextField'],
  Checkbox: ['CheckBox'],
  Select: ['ChoicePicker'],
  RadioGroup: ['ChoicePicker'],
  CheckboxGroup: ['ChoicePicker'],
  DatePicker: ['DateTimeInput'],
  Slider: ['Slider'],
  Tabs: ['Tabs'],
}

/** Basic-catalog names the converter keeps but no renderer here draws as themselves. */
const A2UI_UNDRAWN: Record<string, string> = {
  Video: 'A video player.',
  AudioPlayer: 'An audio player.',
  Modal: 'A dialog opened by a trigger component, holding a content component.',
}

const FROM_PROPS =
  'drawn from what it carries: its label and value as one fact (or, when it fires an action, a live button), each other plain property as a fact, then its children'

const ACTION_COMPONENTS = new Set([
  'Button',
  'Select',
  'Input',
  'DatePicker',
  'Checkbox',
  'Slider',
  'RadioGroup',
  'CheckboxGroup',
  'Form',
  'ListViewItem',
])

const schemaOf = (properties: unknown) => {
  try {
    return z.toJSONSchema(properties as z.ZodType, { unrepresentable: 'any' })
  } catch {
    return {}
  }
}

const vocabularyExamples: Record<string, Record<string, unknown>> = {
  Chart: {
    _type: 'Chart',
    variant: 'bar',
    title: 'Orders by weekday',
    data: [
      { label: 'Mon', value: 42 },
      { label: 'Tue', value: 51 },
      { label: 'Wed', value: 47 },
    ],
  },
  Table: {
    _type: 'Table',
    columns: [
      { label: 'Plan' },
      { label: 'Seats', align: 'end' },
      {
        label: 'Price',
        align: 'end',
        format: { kind: 'currency', currency: 'USD' },
      },
    ],
    rows: [
      ['Team', 10, 120],
      ['Business', 50, 540],
    ],
  },
  Timeline: {
    _type: 'Timeline',
    items: [
      { time: '09:00', title: 'Doors open' },
      { time: '10:30', title: 'Keynote' },
    ],
  },
  Graph: {
    _type: 'Graph',
    nodes: [
      { id: 'draft', label: 'Draft' },
      { id: 'review', label: 'Review', dependsOn: ['draft'] },
    ],
  },
  Card: {
    _type: 'Card',
    title: 'Option B',
    children: [
      { _type: 'Fact', label: 'Cost', value: '$1,240' },
      { _type: 'Fact', label: 'Lead time', value: '3 weeks' },
    ],
  },
  View: histogramView,
}

/** The vocabulary components' examples; records.test.ts checks each against its schema. */
export const VOCABULARY_EXAMPLES = vocabularyExamples

const vocabulary: Array<CapabilityRecord> = Object.entries(
  styledGenerativeUILibrary,
).map(([name, definition]) => {
  const a2ui = A2UI_NAMES[name]
  const description = definition.description.trim() || name
  const example = vocabularyExamples[name]
  return {
    id: `component:${name}`,
    kind: 'component',
    version: RENDERER_VERSION,
    title: name,
    summary:
      description.length > 560
        ? `${description.slice(0, 557)}...`
        : description,
    affordances: a2ui ? a2ui.map((alias) => `A2UI ${alias}`) : [],
    related:
      name === 'View'
        ? [GENERATIVE_UI, OBSERVABLE]
        : [GENERATIVE_UI, ...(a2ui ? [A2UI] : [])],
    formats: a2ui ? [GENERATIVE_UI, A2UI] : [GENERATIVE_UI],
    props: schemaOf(definition.properties),
    events: ACTION_COMPONENTS.has(name) ? ['action'] : [],
    implemented: true,
    ...(name === 'View' && { requires: { executor: 'browser' as const } }),
    ...(example && { examples: [present(`A ${name}`, example)] }),
  }
})

const undrawn: Array<CapabilityRecord> = Object.entries(A2UI_UNDRAWN).map(
  ([name, summary]) => ({
    id: `component:a2ui.${name}`,
    kind: 'component',
    version: '0.9',
    title: `A2UI ${name}`,
    summary: `${summary} The A2UI basic catalog names it; no renderer here draws it as itself.`,
    affordances: [`A2UI ${name}`],
    related: [A2UI],
    formats: [A2UI],
    props: { type: 'object' },
    implemented: false,
    fallback: FROM_PROPS,
  }),
)

// ── Composed interfaces and A2UI ────────────────────────────────────────────

const decision = {
  _type: 'Col',
  gap: 3,
  children: [
    { _type: 'Header', text: 'Two ways to ship' },
    {
      _type: 'Row',
      gap: 3,
      children: [
        {
          _type: 'Card',
          title: 'Ship Friday',
          children: [{ _type: 'Fact', label: 'Risk', value: 'Medium' }],
        },
        {
          _type: 'Card',
          title: 'Ship Monday',
          children: [{ _type: 'Fact', label: 'Risk', value: 'Low' }],
        },
      ],
    },
    {
      _type: 'Button',
      label: 'Go with Monday',
      _action: {
        type: 'a2ui:action',
        name: 'choose',
        userMessage: 'Go with Monday.',
      },
    },
  ],
}

const a2uiSurface = {
  a2ui: [
    {
      version: 'v0.9',
      createSurface: {
        surfaceId: 'rsvp',
        catalogId: 'https://a2ui.org/specification/v0_9/basic_catalog.json',
      },
    },
    {
      version: 'v0.9',
      updateComponents: {
        surfaceId: 'rsvp',
        components: [
          { id: 'root', component: 'Column', children: ['title', 'confirm'] },
          { id: 'title', component: 'Text', text: 'Dinner on Thursday at 7?' },
          {
            id: 'confirm',
            component: 'Button',
            child: 'confirm-label',
            action: { event: { name: 'rsvp', context: { answer: 'yes' } } },
          },
          { id: 'confirm-label', component: 'Text', text: 'I will be there' },
        ],
      },
    },
  ],
}

/** The tree and A2UI examples; records.test.ts paints each. */
export const PRESENT_EXAMPLES = { decision, a2uiSurface }

const actionsOut =
  'An `_action` of `{type: "a2ui:action", name, userMessage?, context?}` sends the reader\'s choice as their next message; `{type: "a2ui:functionCall", call: "openUrl", args: {url}}` opens a web address.'

const generativeUi: CapabilityRecord = {
  id: GENERATIVE_UI,
  kind: 'format',
  version: RENDERER_VERSION,
  title: 'Composed interface',
  summary:
    'A tree of components the reply draws: headings, text, facts, cards, rows and columns, tables, lists, steps, timelines, charts, maps, diagrams, tabs, forms and inputs whose choices come back to the agent, and live Observable views.',
  affordances: [
    'layout',
    'comparison of options',
    'summary card',
    'dashboard',
    'form',
    'checklist',
    'table',
    'steps',
    'timeline',
    'chart',
    'map',
    'diagram',
    'tabs',
    'buttons the reader clicks',
    'presentation',
  ],
  related: [A2UI, OBSERVABLE],
  accepts:
    "`ui.present` with a tree: the root's `_type` names a component, its properties sit beside it, and `children` holds nodes or a string.",
  language: 'JSON nodes `{_type, ...properties, children?, _action?}`.',
  runsIn:
    "The reader's page, drawn by @assistant-ui/generative-ui over Theorem's vocabulary; a View node runs its cells in a frame of its own.",
  imports:
    'None: a tree names components. A View node carries Observable cells (format:observable).',
  dataIn: "Inline, in each component's properties.",
  resultsOut: `The receipt names what was painted and warns of any component drawn from its properties rather than as itself. ${actionsOut}`,
  lifecycle: [{ action: 'present', operation: PRESENT }],
  sections: [
    {
      id: 'components',
      title: 'Components',
      body:
        vocabulary
          .map(
            (record) =>
              `- \`${record.title}\`: ${record.summary.split('. ')[0]}.`,
          )
          .join('\n') +
        '\n\nA name the vocabulary does not hold is still drawn, from what it carries. `describe` a component (`component:<Name>`) for its properties.',
    },
    { id: 'actions', title: 'Actions', body: actionsOut },
    presentationSection(
      'The tree is drawn by the page; a View node inside it runs in a frame of its own, which is told where it is shown and the room it has.',
    ),
  ],
  examples: [present('Two options and a choice', decision)],
}

const a2ui: CapabilityRecord = {
  id: A2UI,
  kind: 'format',
  version: 'v0.9, v0.9.1, v1.0',
  title: 'A2UI surface',
  summary:
    "A2UI messages in any catalog, reduced into surfaces the reply draws. The basic catalog maps onto Theorem's vocabulary; a component the vocabulary does not hold is drawn from what it carries, and its actions stay live.",
  affordances: [
    'A2UI',
    'agent to UI protocol',
    'surface',
    'data model binding',
    'custom catalog',
    'form with bound fields',
    'presentation',
  ],
  related: [GENERATIVE_UI, ...undrawn.map((record) => record.id)],
  accepts:
    '`ui.present` with `a2ui`: messages, each stamped `"version"` and holding one of createSurface, updateComponents, updateDataModel or deleteSurface.',
  language:
    'A2UI JSON. A component is a flat object `{id, component: "Type", ...properties}`; a parent names its children by id; one component has the id `root`.',
  runsIn:
    "The reader's page: @assistant-ui/generative-ui reduces the messages and converts each surface to a tree.",
  imports:
    'None. `catalogId` names the catalog; components of any catalog are accepted.',
  dataIn: 'updateDataModel sets values that components bind to by path.',
  resultsOut:
    "The receipt names each painted surface, the reducer's warnings, and every component drawn from its properties rather than as itself. An action the reader fires comes back as their next message with its context; openUrl opens a web address.",
  lifecycle: [{ action: 'present', operation: PRESENT }],
  sections: [
    {
      id: 'basic-catalog',
      title: 'How the basic catalog is drawn',
      body: [
        ...Object.entries(A2UI_NAMES).map(
          ([to, from]) => `- ${from.join(', ')} draws as \`${to}\``,
        ),
        ...Object.keys(A2UI_UNDRAWN).map(
          (name) => `- ${name} is ${FROM_PROPS}`,
        ),
        '',
        `Any other component, in any catalog, is ${FROM_PROPS}.`,
      ].join('\n'),
    },
    presentationSection(
      'A surface is drawn by the page; a View inside it runs in a frame of its own, which is told where it is shown and the room it has.',
    ),
  ],
  examples: [present('An RSVP with a live button', a2uiSurface)],
}

const sceneryLib: CapabilityRecord = {
  id: 'library:@theorem/scenery',
  kind: 'library',
  version: '1',
  title: 'Theorem Scenery 2D interactive authoring layer',
  summary:
    'The first-party 2D interactive foundation built directly on pinned scenerystack@3.0.0 and @theorem/sdk. Provides ScenerySurface, bindScenerySubject, reconcileScenerySubjects, and six complete rendered interaction components (SceneryGrabHandle, SceneryVectorHandle, SceneryRegionBrush, SceneryConnection, SceneryProbeGate, SceneryCompareKeep, SceneryStructuralEdit). New explorable artifacts fill the entire workspace behind the floating composer with the represented subject and MUST NOT use visible slider widgets.',
  affordances: [
    '2D explorable artifact',
    'direct subject manipulation',
    'grab handle',
    'vector handle',
    'paint cells',
    'region brush',
    'connect ports',
    'probe gate',
    'compare outcomes',
    'structural edit',
    'scenery display',
    'full-bleed stage',
    'no sliders',
  ],
  related: [
    'library:@theorem/sdk',
    'library:@theorem/runtime',
    'library:@theorem/annotate',
    'library:@theorem/rapier',
    'format:html-app',
  ],
  import: '@theorem/scenery',
  formats: ['format:html-app'],
  sections: [
    {
      id: 'api',
      title: 'Public API reference (@theorem/scenery + scenerystack@3.0.0)',
      body: [
        'Import `@theorem/scenery` alongside `@theorem/sdk` (and direct `scenerystack/scenery`, `scenerystack/sun`, `scenerystack/tambo`, `scenerystack/axon`, `scenerystack/dot`, `scenerystack/kite`, `scenerystack/tandem` whenever custom geometry or listeners are needed):',
        '- `ScenerySurface` / `mountSceneryDisplay`: mounts a real Scenery `Display` edge-to-edge behind the floating composer with owned `ResizeObserver`, composer-safe input routing, live `surface.exclusions` / `surface.composerRect` / `surface.subscribeExclusions(...)`, single realm UI `stepTimer`, and full disposal.',
        '- `surface.transform.fitSubject(bounds, { padding, exclusions })`: frames the active working subject tightly in the clear viewport area with exact 1:1 mathematical aspect ratio while rendering the full canvas edge-to-edge behind the floating composer. Never mutates semantic state.',
        '- `placeSceneryOverlay` / `computeClearFrameRect` / `SCENERY_CONTROL_TOKENS`: exclusion-aware overlay placement that avoids the floating composer, active subject, and sibling tools without blindly reserving the entire bottom band.',
        '- `SceneryActionBar` / `createSceneryActionBar` / `createSceneryActionButton`: shared contextual controls built on real `scenerystack/sun` `RectangularPushButton` + `FlatAppearanceStrategy` + `nullSoundPlayer`. Enforces screen-sized labels (`13–14px`, clamped `>= 12px`) and hit targets (`38px` desktop, `44px` touch/phone) independent of world zoom — NEVER scale down control trees on mobile; reflow or use contextual disclosure instead.',
        '- `bindScenerySubject` / `reconcileScenerySubjects`: binds canonical `Construction` subject IDs to Scenery `Node`s across program, person, agent, import, and revision entries without creating a second canonical store.',
        '- `SceneryGrabHandle` / `SceneryVectorHandle`: pointer + keyboard (`RichDragListener`) direct manipulation with domain constraints, SI-02 Escape/interrupt cancel fence, and single undo commit.',
        '- `SceneryRegionBrush`: direct cell/region stroke painting on a Scenery grid with live preview and single canonical commit.',
        '- `SceneryConnection`: visible port handles, live compatibility preview, named refusal on invalid targets, and validated connect/disconnect.',
        '- `SceneryProbeGate`: compact-by-default live reading pill near the measured subject; expands via pointer, touch, or keyboard to reveal assumptions and Freeze/Arm controls while staying clear of the subject and composer.',
        '- `SceneryCompareKeep`: keep-first progressive disclosure (single `Keep Outcome` button until a baseline exists); reveals `Compare` / `Clear` and viewport-clamped delta rows with construction revision and run identity intact.',
        '- `SceneryStructuralEdit`: stage-level create/delete/undo using screen-sized `RectangularPushButton` controls with preview, contextual enablement, exclusion-aware placement, and stale-revision protection.',
        '',
        takesWholeStage('ScenerySurface'),
        '',
        'Entry-point & coordinate contract: Always publish explorable artifacts via `write_app` (never `write_file` to the workspace, and never reuse unrelated workspace `.html` files), and use `patch_app` with `documentId` + `revision` for incremental `<script type="text/theorem-source">` module edits on richer builds without resending unchanged files or overwriting the last working revision on a failed check. A TypeScript App is an HTML document containing `<div id="root" style="width:100vw;height:100vh"></div>` and `<script type="text/theorem-source" data-path="main.tsx">`. `main.tsx` executes as a top-level ES module and MUST mount React itself with `createRoot(document.getElementById("root")!).render(<App />)` (exporting `App` alone renders a blank page!), and may call `window.theorem.readyForInteraction()` once hydrated and rendered. There is NO component named `SceneryStack` — `scenerystack/*` is the scene-graph library. Construct `new Construction({ definitions, source: { kind: "document", documentId, position: "1", contentDigest: "sha256:..." } })` inside `useMemo`, register operations with `construction.define(...)`, and instantiate initial subjects before rendering `<ScenerySurface>`. `surface.root` is in **CSS pixels**; built-in `@theorem/scenery` components automatically transform domain coordinates via `surface.transform`, and custom Scenery `Path`/`Circle`/`Rectangle`/`Text` nodes must convert domain coordinates with `surface.transform.modelToViewXY(x, y)` (subscribing to `surface.transform.subscribe(redraw)`).',
        '',
        'Composition rules: frame the active subject prominently at desktop, tablet, and phone sizes using `transform.fitSubject(...)` (no default title header, article column, or control sidebar). Present one clear primary action (`SceneryActionBar`) with secondary options in contextual disclosure and quiet undo; never apply shrinking `scale` transforms to controls on narrow viewports. New first-party explorable artifacts MUST NOT render visible slider widgets; use direct handles, brushes, ports, probes, discrete commands, contextual numeric entry, and keyboard actions.',
      ].join('\n'),
    },
    {
      id: 'example',
      title: 'Executable full-bleed Scenery example',
      body: [
        '```html',
        '<!doctype html>',
        '<html><head><meta charset="utf-8" /><style>html,body,#root{margin:0;width:100%;height:100%;overflow:hidden;background:transparent;}</style></head>',
        '<body><div id="root"></div>',
        '<script type="text/theorem-source" data-path="main.tsx">',
        "import { useMemo } from 'react'",
        "import { createRoot } from 'react-dom/client'",
        "import { Bounds2 } from 'scenerystack/dot'",
        "import { Construction, MASS_DEFINITION, massMove } from '@theorem/sdk'",
        "import { ScenerySurface, createSceneryActionBar, createSceneryGrabHandle } from '@theorem/scenery'",
        '',
        'const SOURCE = {',
        "  kind: 'document' as const,",
        "  documentId: 'explorable-2d',",
        "  position: '1',",
        "  contentDigest: 'sha256:0000000000000000000000000000000000000000000000000000000000000000',",
        '}',
        '',
        'function App() {',
        '  const construction = useMemo(() => {',
        '    const c = new Construction({ definitions: [MASS_DEFINITION], source: SOURCE })',
        '    c.define(massMove)',
        "    c.instantiate({ id: 'point:1', definition: { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version }, args: { x: 0, y: 0 } })",
        '    return c',
        '  }, [])',
        '',
        '  return (',
        '    <ScenerySurface',
        '      artifactId="explorable-2d"',
        '      domainBounds={new Bounds2(-4, -4, 4, 4)}',
        '      onMount={(surface) => {',
        '        const fit = () => surface.transform.fitSubject(new Bounds2(-3, -3, 3, 3), {',
        '          padding: 28,',
        '          exclusions: surface.exclusions,',
        '        })',
        '        fit()',
        '        const unsubExcl = surface.subscribeExclusions(fit)',
        '        const handle = createSceneryGrabHandle({',
        '          surface,',
        '          construction,',
        '          subjectId: "point:1",',
        '          operation: massMove.name,',
        '          readPosition: (s) => (s as { position: { x: number; y: number } }).position,',
        '          toArgs: (p) => ({ x: p.x, y: p.y }),',
        '          label: "Draggable subject point",',
        '        })',
        '        const undoState = () => ({',
        '          enabled: construction.canUndo,',
        '          count: construction.undoDepth,',
        '          onUndo: () => construction.undo(),',
        '        })',
        '        const actions = createSceneryActionBar({',
        '          surface,',
        '          primary: { id: "reset", label: "Reset", icon: "reset", onPress: () => void handle.moveTo(0, 0) },',
        '          undo: undoState(),',
        '          preferredAnchor: "composer-above",',
        '        })',
        '        const unsubUndo = construction.subscribe(() => actions.update({ undo: undoState() }))',
        '        return () => {',
        '          unsubUndo()',
        '          unsubExcl()',
        '          actions.dispose()',
        '          handle.dispose()',
        '        }',
        '      }}',
        '    />',
        '  )',
        '}',
        '',
        "createRoot(document.getElementById('root')!).render(<App />)",
        '</script></body></html>',
        '```',
      ].join('\n'),
    },
  ],
}

const rapierLib: CapabilityRecord = {
  id: 'library:@theorem/rapier',
  kind: 'library',
  version: '1',
  title: 'Theorem Rapier 2D physics adapter',
  summary:
    'Optional Rapier 2D rigid-body execution adapter (`rapierExecution`, `rapierMass`, `RAPIER_ENGINE`) pinned to `@dimforge/rapier2d-compat@0.21.0` with isolated worlds, checkpoints, and physical interventions.',
  affordances: ['2D physics simulation', 'rigid body', 'pendulum', 'rapier world'],
  related: ['library:@theorem/sdk', 'library:@theorem/scenery', 'format:html-app'],
  import: '@theorem/rapier',
  formats: ['format:html-app'],
  sections: [
    {
      id: 'use',
      title: 'Using @theorem/rapier',
      body: 'Import `rapierExecution` from `@theorem/rapier` and pass it to `RunCoordinator` from `@theorem/sdk`. Each artifact owns an isolated Rapier world with explicit fixed-step advancement and checkpoint/restore.',
    },
  ],
}

const threeLib: CapabilityRecord = {
  id: 'library:@theorem/three',
  kind: 'library',
  version: '1',
  title: 'Theorem Three.js 3D renderer adapter',
  summary:
    'Optional Three.js WebGL renderer adapter (`threeRenderer`, `webglSurface`, `threeDisc`) pinned to `three@0.187.0` for 3D constructions with anchor projection and WebGL context-loss recovery.',
  affordances: ['3D scene', 'WebGL renderer', 'three.js'],
  related: ['library:@theorem/sdk', 'library:@theorem/annotate', 'format:html-app'],
  import: '@theorem/three',
  formats: ['format:html-app'],
  sections: [
    {
      id: 'use',
      title: 'Using @theorem/three',
      body: 'Import `threeRenderer` and `webglSurface` from `@theorem/three` to project a `@theorem/sdk` `ModelView` onto a 3D WebGL surface while keeping canonical state in `Construction`.',
    },
  ],
}

const phaserLib: CapabilityRecord = {
  id: 'library:@theorem/phaser',
  kind: 'library',
  version: '1',
  title: 'Theorem Phaser game runtime and renderer adapter',
  summary:
    'Optional Phaser 4 execution and renderer adapter (`phaserExecution`, `phaserRenderer`, `gameSurface`) pinned to `phaser@4.2.1` for rule-based and consequential-choice games.',
  affordances: ['game runtime', 'consequential choice', 'phaser scene', 'discrete rules'],
  related: ['library:@theorem/sdk', 'library:@theorem/annotate', 'format:html-app'],
  import: '@theorem/phaser',
  formats: ['format:html-app'],
  sections: [
    {
      id: 'use',
      title: 'Using @theorem/phaser',
      body: 'Import `phaserExecution` or `phaserRenderer` from `@theorem/phaser` to build rule-based and game-loop artifacts with deterministic seeds, checkpoints, and clean scene replacement.',
    },
  ],
}

const lumaLib: CapabilityRecord = {
  id: 'library:@theorem/luma',
  kind: 'library',
  version: '1',
  title: 'Theorem luma.gl 10.0.0 WebGPU live computation library',
  summary:
    'Qualified luma.gl 10.0.0 WebGPU compute library (`LumaGradientDescentEngine`, `LumaAffineFieldEngine`, `LumaWaveFieldEngine`, `createLumaWebGpuDevice`, `probeLumaWebGpuReadiness`, `runAffineFieldWithoutWebGpu`, `runLumaTabularReduction`, `runLumaPointCloudTransform`) with resident GPU buffers, explicit readback, device identity, and honest unavailability reporting.',
  affordances: [
    'WebGPU compute',
    'luma.gl v10',
    'WGSL shader',
    'resident GPU state',
    'affine and wave field compute',
    'tabular GPU reduction',
    'point cloud GPU transform',
  ],
  related: [
    'library:@theorem/playcanvas',
    'library:@theorem/ascii',
    'library:@theorem/procedural',
    'library:@theorem/sdk',
    'library:@theorem/scenery',
    'library:@theorem/cables',
    'format:html-app',
  ],
  import: '@theorem/luma',
  formats: ['format:html-app'],
  sections: [
    {
      id: 'use',
      title: 'Using @theorem/luma',
      body: 'Import `LumaGradientDescentEngine`, `runLumaTabularReduction`, or `runLumaPointCloudTransform` from `@theorem/luma` (pinned to `@luma.gl/{core,engine,graph,shaders}@10.0.0`, MIT). Always check `probeLumaWebGpuReadiness()` first; CPU fallback is never labelled WebGPU.',
    },
  ],
}

const cablesLib: CapabilityRecord = {
  id: 'library:@theorem/cables',
  kind: 'library',
  version: '1',
  title: 'Theorem cables.gl embedded runtime library',
  summary:
    'Locally packaged pinned cables.gl core runtime (`CablesPatchHost`, `CABLES`, `Patch`, `Op`, `CABLES_RUNTIME_PIN`) supporting real custom operator compilation, typed semantic ports, native patch export/reopen/import, and reusable SubPatchOp extraction.',
  affordances: [
    'cables.gl patch',
    'custom operator',
    'SubPatchOp',
    'native patch export',
    'live signal graph',
  ],
  related: ['library:@theorem/sdk', 'library:@theorem/luma', 'library:@theorem/scenery', 'format:html-app'],
  import: '@theorem/cables',
  formats: ['format:html-app'],
  sections: [
    {
      id: 'use',
      title: 'Using @theorem/cables',
      body: 'Import `CablesPatchHost` from `@theorem/cables` to instantiate a real `CABLES.Patch`, compile custom operators with `registerCustomOp`, expose typed ports via `setPort`/`readPort`, extract reusable `SubPatchOp` definitions, and export/import the native patch closure.',
    },
  ],
}

const playcanvasLib: CapabilityRecord = {
  id: 'library:@theorem/playcanvas',
  kind: 'library',
  version: '2.24.3',
  title: 'Theorem PlayCanvas retained 3D scene provider',
  summary:
    'Qualified PlayCanvas 2.24.3 (MIT) retained 3D scene provider (`PlayCanvasSceneProvider`, `PLAYCANVAS_PIN`) with WebGPU-first / explicit WebGL2 fallback device initialization, hardware instancing for 25,000+ dynamic instances, camera/picking projection, honest resource lifecycle accounting, and device-loss recovery.',
  affordances: [
    'PlayCanvas 3D scene',
    'retained 3D engine',
    'WebGPU renderer',
    'WebGL2 fallback renderer',
    'hardware instancing',
    '3D entity picking',
    'device loss recovery',
    'living 3D organism',
    'procedural 3D stage',
  ],
  related: [
    'library:@theorem/procedural',
    'library:@theorem/luma',
    'library:@theorem/ascii',
    'library:@theorem/sdk',
    'format:html-app',
  ],
  import: '@theorem/playcanvas',
  formats: ['format:html-app'],
  sections: [
    {
      id: 'use',
      title: 'Using @theorem/playcanvas',
      body: 'Import `PlayCanvasSceneProvider` from `@theorem/playcanvas` (pinned to `playcanvas@2.24.3`, MIT) to render procedural worlds, instanced fields, and articulated 3D structures on a retained PlayCanvas `AppBase` with explicit WebGPU-first / WebGL2-fallback reporting, stable entity picking, and lossless device recovery.',
    },
  ],
}

const asciiLib: CapabilityRecord = {
  id: 'library:@theorem/ascii',
  kind: 'library',
  version: '0.18.2',
  title: 'Theorem ASCII raster and semantic glyph presenter',
  summary:
    'Qualified `textmode.js@0.18.2` (MIT) raster ASCII conversion and geometry-aware semantic glyph presenter (`TextmodeAsciiRenderer`, `TEXTMODE_PIN`, `ASCII_FONT_ATLAS_PIN`) with deterministic pinned bitmap font atlas, explicit luminance calibration, live shaded/ASCII/glyph mode switching, and frame-bound semantic cell picking.',
  affordances: [
    'raster ASCII',
    'textmode.js',
    'semantic glyph field',
    'glyph mode switching',
    'ASCII cell picking',
    'deterministic glyph atlas',
    'ASCII export',
  ],
  related: [
    'library:@theorem/playcanvas',
    'library:@theorem/procedural',
    'library:@theorem/luma',
    'format:html-app',
  ],
  import: '@theorem/ascii',
  formats: ['format:html-app'],
  sections: [
    {
      id: 'use',
      title: 'Using @theorem/ascii',
      body: 'Import `TextmodeAsciiRenderer` from `@theorem/ascii` (pinned to `textmode.js@0.18.2`, MIT, with an embedded deterministic 16x16 bitmap atlas) to present shaded PlayCanvas scenes as real-time raster ASCII or geometry-aware semantic glyphs without mutating graph state or breaking semantic selection.',
    },
  ],
}

const proceduralLib: CapabilityRecord = {
  id: 'library:@theorem/procedural',
  kind: 'library',
  version: '1',
  title: 'Theorem live procedural operator graph, shared interaction profile, and 3D line/point renderer',
  summary:
    'Domain-independent procedural graph runtime (`ProceduralWorld`, `ProceduralStageView`, `ProceduralPlayCanvasRenderer`, `ProceduralWebGLRenderer`, `createFieldOperators`) with causal operator networks, retained PlayCanvas + raster/semantic ASCII rendering, fenced parameter & atomic extension mutations (`setNodeParamsFenced`, `activateExtensionAtomic`), reusable component extraction, and durable SHA-256 package persistence (`exportPackageV2`, `saveDurablePackage`).',
  affordances: [
    'procedural scene graph',
    'operator network',
    'depth-occluded line rendering',
    '3D point field',
    'waypoint camera rig',
    'scene-to-image composite',
    'authored custom operator',
    'reusable subpatch component',
    'deterministic time seek',
    'shared artifact dock',
    'open control contribution',
    'compatible presenter slot',
  ],
  related: [
    'library:@theorem/playcanvas',
    'library:@theorem/ascii',
    'library:@theorem/sdk',
    'library:@theorem/cables',
    'library:@theorem/luma',
    'library:@theorem/scenery',
    'format:html-app',
  ],
  import: '@theorem/procedural',
  formats: ['format:html-app'],
  sections: [
    {
      id: 'use',
      title: 'Using @theorem/procedural and Artifact Interaction Profile 0.1',
      body: [
        'Import `ProceduralWorld` and `ProceduralStageView` from `@theorem/procedural` to build causally graph-driven 3D scenes, architectural sequences, or continuous swirling point/trail fields. `ProceduralStageView` provides the shared Artifact Interaction Profile 0.1 automatically (no permanent default top toolbar; one quiet frosted-glass dock dynamically placed above the measured floating composer via host exclusions; contextual spatial handles shown on selection; exact-value Selection Inspector; Construction network; and Dusk/Graphite/Pearl appearance roles). Register unfamiliar domain actions or compatible presenters through `world.registerContribution` / `world.registerPresenter` without editing host code; author missing operators via `world.prepareExtension` / `world.activateExtension`, extract reusable components with `world.extractReusableComponent`, and persist/reopen full packages via `world.exportPackage` / `ProceduralWorld.fromPackage`.',
        '',
        takesWholeStage('ProceduralStageView'),
      ].join('\n'),
    },
  ],
}

export const MIXED_ARTIFACT = 'format:mixed-artifact'

const mixedArtifact: CapabilityRecord = {
  id: MIXED_ARTIFACT,
  kind: 'format',
  title: 'Mixed editable artifact',
  version: '1',
  summary:
    'Procedural source and editable parameters paired with durable content-addressed image slots, revision lineage, and revision-bound feedback across chat, canvas, and documents.',
  affordances: [
    'procedural source',
    'durable image slots',
    'in-place image editing',
    'visual inspection',
    'revision feedback',
  ],
  accepts:
    'create_or_update_mixed_artifact, image_generate, image_edit, inspect_media_asset, and record_artifact_feedback over /api/artifacts/v1/mixed and CHAT.MESSAGE.PART mixed_artifact.',
  language:
    'Structured or procedural source (HTML/SVG/scene/Graph Lisp) paired with typed JSON parameters and named durable media slots.',
  runsIn:
    'The reader page renders MixedArtifactSurface directly in chat, ArtifactPanel, and Canvas EmbedBlocks backed by /api/artifacts/v1/mixed/:artifactId.',
  imports: 'None; media assets resolve through durable /api/media/v1/assets/:assetId refs.',
  dataIn: 'Editable procedural source, parameters, and durable media slot assetIds.',
  resultsOut:
    'Revision-tracked MixedEditableArtifact with content-addressed media asset lineage and structured feedback entries.',
  lifecycle: [
    { action: 'present', operation: 'create_or_update_mixed_artifact' },
    { action: 'revise', operation: 'image_edit' },
    { action: 'inspect', operation: 'inspect_media_asset' },
    { action: 'retain', operation: 'record_artifact_feedback' },
  ],
  sections: [
    {
      id: 'slots',
      title: 'Separating procedural source from durable media slots',
      body: 'Keep structured or procedural source and editable parameters separate from generated media assets. Bind generated or edited PNG assets into named media slots by content-addressed assetId so procedural edits never discard images and image edits never flatten procedural source.',
    },
  ],
}

/** Every record this interface publishes. */
export const INTERFACE_RECORDS: ReadonlyArray<CapabilityRecord> = [
  observable,
  generativeUi,
  a2ui,
  mixedArtifact,
  plot,
  d3,
  inputs,
  htl,
  ui,
  annotate,
  sceneryLib,
  sdk,
  proceduralLib,
  playcanvasLib,
  asciiLib,
  lumaLib,
  cablesLib,
  rapierLib,
  threeLib,
  phaserLib,
  runtimeReferences,
  ...viewsComponents,
  ...vocabulary,
  ...undrawn,
]

/**
 * The record ids this page displays, for each send's clientSurface: its own
 * formats and components, and the formats the server holds records for that
 * the page shows as artifacts. A library has nothing of its own to show.
 */
export const DISPLAYED_CAPABILITIES: ReadonlyArray<string> = [
  ...INTERFACE_RECORDS.filter((record) => record.kind !== 'library').map(
    (record) => record.id,
  ),
  ...SERVER_FORMATS,
]
