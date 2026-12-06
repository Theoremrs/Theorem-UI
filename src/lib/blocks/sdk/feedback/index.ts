// SOURCING: none: the visible half of an operation. The framework's identities,
// effects, gestures, runs, ports and adapters were all there; what an author
// still had to invent — and what they fell back to a button for — was what an
// object LOOKS LIKE while a person acts on it. These five modules are that
// layer, and each is a projection over an authority that already exists
// (`PLAN-IMMERSIVE-ARTIFACT-FRAMEWORK-1.0.md`, DR-01):
//
// | primitive      | projects over                                              |
// | -------------- | ---------------------------------------------------------- |
// | `grabbable`    | the gesture transaction (`gesture.ts`/`input.ts`) and the
//                     semantic node (`semantics.ts`): a phase, its words, the
//                     preview state                                |
// | `connection`   | `port.ts`'s verdicts and the scene's `construction.connect`
//                     act: the points, the preview, every reason, the commit |
// | `measure`      | a run's own observations (`run.ts`) and the annotate layer's
//                     evidence binding: a reading with its moment and state |
// | `compare`      | readings: two outcomes with the construction and run each
//                     belongs to, and their difference in the unit         |
// | `edit`         | `Construction.preview`/`dispatch`/`undo` and the effects
//                     table: the consequence before, the undo in words      |
//
// None of them opens a second operation, state or history store, and none of
// them draws: each answers a LOOK — phases, words, candidates, readings — that a
// view renders. `x-` fields on the options travel unread onto each look, which is
// where an adapter or an artifact adds what only it knows.

export { GRAB_ENTRY, GrabFeedback, grabbable } from './grabbable'
export type {
  GrabConstraint,
  GrabFeedbackOptions,
  GrabLook,
  GrabPhase,
} from './grabbable'
export { ConnectionPoint, connectionPoint } from './connection'
export type {
  Attachment,
  ConnectionCandidate,
  ConnectionCommit,
  ConnectionLook,
  ConnectionPointOptions,
} from './connection'
export {
  MEASUREMENT_SCHEMA,
  MeasurementInstrument,
  digestOfMeasurement,
  format,
  instrument,
} from './measure'
export type {
  InstrumentDeclaration,
  InstrumentLook,
  Measurement,
  ReadingSite,
  RunView,
  SamplingState,
} from './measure'
export { COMPARISON_SCHEMA, Comparison, comparison } from './compare'
export type {
  ComparedSide,
  ComparisonLook,
  Difference,
  SideName,
} from './compare'
export { EditFeedback, editable } from './edit'
export type {
  EditFeedbackOptions,
  EditPreview,
  EditResult,
  EditUndo,
} from './edit'
